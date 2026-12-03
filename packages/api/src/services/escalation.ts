import type { Knex } from 'knex';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { metrics } from '../utils/metrics.js';
import { getNow } from './clock.js';
import { getHolidays, getActiveLeaves } from './calendarData.js';
import { writeAudit } from './audit.js';
import { enqueueNotification } from './notifications.js';
import { escalationDeadline, DEFAULT_SLA_POLICY } from '../domain/sla.js';
import { toISTDate } from '../domain/calendar.js';
import { getVariant } from './settings.js';
import { conflict } from '../utils/errors.js';

/**
 * Escalation worker core.
 *
 * Idempotency design (brief section 4 — must survive restarts and run safely
 * across concurrent replicas):
 *  - every escalation is guarded by an INSERT into `idempotency_keys` with a
 *    UNIQUE (grievance_id, action) constraint, executed in the SAME
 *    transaction as the grievance update,
 *  - `ON CONFLICT DO NOTHING` makes the unique index the arbiter: concurrent
 *    workers / re-runs after a crash race on the insert, exactly one wins and
 *    the others skip,
 *  - the grievance row is re-read inside the transaction and the action is
 *    re-validated against the current state, so a crash rollback can never
 *    leave a half-applied escalation.
 *
 * This is the "at-least-once delivery + idempotency keys" pattern: the worker
 * may be invoked any number of times, but each (grievance, action) happens
 * exactly once.
 */

const ACTIVE_STATUSES = ['Submitted', 'Acknowledged', 'Under review', 'Awaiting contractor', 'Reopened'];

export async function escalateDueGrievances(db: Knex): Promise<number> {
  const now = await getNow(db);
  const due = await db('grievances')
    .select('id')
    .whereIn('status', ACTIVE_STATUSES)
    .where('sla_deadline_at', '<=', now.toISOString());

  metrics.escalationQueueDepth.set(due.length);
  let escalated = 0;

  for (const row of due as { id: number }[]) {
    try {
      const did = await escalateOne(db, row.id);
      if (did) escalated++;
    } catch (err) {
      metrics.workerErrors.inc({ worker: 'escalation' });
      logger.error({ err, grievanceId: row.id }, 'escalation attempt failed');
    }
  }
  return escalated;
}

/**
 * Escalate a single grievance whose deadline has passed.
 * Returns true if this call performed the escalation, false if it was
 * already performed (idempotent skip).
 */
export async function escalateOne(db: Knex, grievanceId: number): Promise<boolean> {
  const now = await getNow(db);
  const grievance = await db('grievances').where({ id: grievanceId }).first();
  if (!grievance) return false;
  if (!ACTIVE_STATUSES.includes(grievance.status as string)) return false;
  if (new Date(grievance.sla_deadline_at as string).getTime() > now.getTime()) return false;

  const nextLevel = (grievance.level as number) + 1;
  const action = nextLevel > 3 ? 'breach' : `escalate_L${nextLevel}`;

  return db.transaction(async (trx) => {
    // Re-read inside the transaction; re-validate eligibility.
    // SELECT ... FOR UPDATE serializes concurrent replicas on Postgres;
    // SQLite serializes writes at the engine level, so the modifier is
    // dialect-gated (SQLite rejects the syntax).
    const grievanceQuery = trx('grievances').where({ id: grievanceId });
    if (trx.client.dialect === 'postgres') grievanceQuery.forUpdate();
    const g = await grievanceQuery.first();
    if (!g) return false;
    if (!ACTIVE_STATUSES.includes(g.status as string)) return false;
    if (new Date(g.sla_deadline_at as string).getTime() > now.getTime()) return false;

    // Atomic claim: the unique idempotency key decides who wins.
    const [claim] = await trx('idempotency_keys')
      .insert({ grievance_id: grievanceId, action, created_at: now.toISOString() })
      .onConflict(['grievance_id', 'action'])
      .ignore();
    if (!claim) return false; // already escalated for this action

    const holidays = await getHolidays(trx);
    const variantB = await getVariant(trx, 'variantB_workingHours');

    if (nextLevel > 3) {
      await applyBreach(trx, g, now);
      metrics.breaches.inc();
      metrics.escalations.inc({ from_level: g.level as number, to_level: 'breached' });
      return true;
    }

    await applyEscalation(trx, g, nextLevel as 1 | 2 | 3, now, holidays, variantB);
    metrics.escalations.inc({ from_level: g.level as number, to_level: nextLevel });
    return true;
  });
}

async function applyEscalation(
  trx: Knex.Transaction,
  g: Record<string, unknown>,
  nextLevel: 1 | 2 | 3,
  now: Date,
  holidays: ReadonlySet<string>,
  variantB: boolean,
): Promise<void> {
  const deadline = escalationDeadline(now, nextLevel, DEFAULT_SLA_POLICY, holidays, variantB);
  const istDate = toISTDate(now);

  // Variant D: if the snapshot officer for the target level is on leave now,
  // route to their named alternate (both names go to the history).
  let officerId = g[`officer_level${nextLevel}_id`] as number | null;
  let officerName = g[`officer_level${nextLevel}_name`] as string | null;
  const variantD = await getVariant(trx, 'variantD_officerLeave');
  let substitution = null as null | { from: string; to: string };
  if (variantD && officerId) {
    const leaves = await getActiveLeaves(trx, istDate);
    const onLeave = leaves.find((l) => l.user_id === officerId);
    if (onLeave) {
      officerId = onLeave.alternate_user_id;
      officerName = onLeave.alternate_name;
      substitution = { from: String(g[`officer_level${nextLevel}_name`]), to: onLeave.alternate_name };
    }
  }

  await trx('grievances').where({ id: g.id }).update({
    level: nextLevel,
    officer_id: officerId,
    officer_name: officerName,
    sla_stage: 'resolve',
    sla_deadline_at: deadline.toISOString(),
    sla_deadline_original_at: deadline.toISOString(),
    pause_started_at: null,
    updated_at: now.toISOString(),
  });

  await enqueueNotification(
    trx,
    {
      recipientId: officerId,
      recipientRole: `level${nextLevel}`,
      channel: 'in_app',
      type: 'escalation',
      title: `Grievance ${g.reference} escalated to Level ${nextLevel}`,
      body: `"${g.subject}" has been escalated to you. Deadline: ${deadline.toISOString()}.`,
    },
    now,
  );
  await enqueueNotification(
    trx,
    {
      recipientId: g.company_id as number,
      recipientRole: 'contractor',
      channel: 'in_app',
      type: 'escalation',
      title: `Your grievance ${g.reference} was escalated`,
      body: `It has moved to Level ${nextLevel}. A new deadline of ${deadline.toISOString()} applies.`,
    },
    now,
  );

  await writeAudit(
    trx,
    {
      actorId: null,
      actorRole: 'system',
      action: 'escalated',
      entityType: 'grievance',
      entityId: g.id as number,
      oldValue: { level: g.level, officer: g.officer_name, sla_deadline_at: g.sla_deadline_at },
      newValue: { level: nextLevel, officer: officerName, sla_deadline_at: deadline.toISOString(), substitution },
    },
    now,
  );
  logger.info(
    { grievanceId: g.id, from: g.level, to: nextLevel, substitution },
    'grievance escalated',
  );
}

async function applyBreach(trx: Knex.Transaction, g: Record<string, unknown>, now: Date): Promise<void> {
  await trx('grievances').where({ id: g.id }).update({
    status: 'Breached',
    breached_at: now.toISOString(),
    updated_at: now.toISOString(),
  });
  await enqueueNotification(
    trx,
    {
      recipientId: g.company_id as number,
      recipientRole: 'contractor',
      channel: 'in_app',
      type: 'breach',
      title: `Grievance ${g.reference} has breached SLA`,
      body: 'It was not resolved through all levels within the allowed time and is marked Breached.',
    },
    now,
  );
  await writeAudit(
    trx,
    {
      actorId: null,
      actorRole: 'system',
      action: 'breached',
      entityType: 'grievance',
      entityId: g.id as number,
      newValue: { breached_at: now.toISOString() },
    },
    now,
  );
}

/**
 * Auto-close: a Resolved grievance with no contractor reply for
 * `closeAfterResolveWorkingDays` working days closes automatically.
 * Same idempotency-key pattern as escalation.
 */
export async function autoCloseResolved(db: Knex): Promise<number> {
  const now = await getNow(db);
  const holidays = await getHolidays(db);
  const { workingDaysBetween } = await import('../domain/calendar.js');

  const resolved = await db('grievances').select('id').where({ status: 'Resolved' });
  let closed = 0;
  for (const row of resolved as { id: number }[]) {
    try {
      const g = await db('grievances').where({ id: row.id }).first();
      if (!g || g.status !== 'Resolved') continue;
      const elapsed = workingDaysBetween(new Date(g.resolved_at as string), now, holidays);
      if (elapsed < config.closeAfterResolveWorkingDays) continue;

      const did = await db.transaction(async (trx) => {
        const gg = await trx('grievances').where({ id: row.id }).first();
        if (!gg || gg.status !== 'Resolved') return false;
        const [claim] = await trx('idempotency_keys')
          .insert({ grievance_id: row.id, action: 'auto_close', created_at: now.toISOString() })
          .onConflict(['grievance_id', 'action'])
          .ignore();
        if (!claim) return false;
        await trx('grievances').where({ id: row.id }).update({
          status: 'Closed',
          closed_at: now.toISOString(),
          updated_at: now.toISOString(),
        });
        await enqueueNotification(
          trx,
          {
            recipientId: gg.company_id as number,
            recipientRole: 'contractor',
            channel: 'in_app',
            type: 'auto_close',
            title: `Grievance ${gg.reference} auto-closed`,
            body: 'No reply was received within the allowed window, so it is now closed.',
          },
          now,
        );
        await writeAudit(
          trx,
          {
            actorId: null,
            actorRole: 'system',
            action: 'auto_closed',
            entityType: 'grievance',
            entityId: row.id,
            newValue: { closed_at: now.toISOString() },
          },
          now,
        );
        return true;
      });
      if (did) {
        metrics.autoCloses.inc();
        closed++;
      }
    } catch (err) {
      metrics.workerErrors.inc({ worker: 'autoclose' });
      logger.error({ err, grievanceId: row.id }, 'auto-close attempt failed');
    }
  }
  return closed;
}

/** Run the full escalation + auto-close sweep once (loop body + tests). */
export async function runEscalationSweep(db: Knex): Promise<void> {
  try {
    const escalated = await escalateDueGrievances(db);
    const closed = await autoCloseResolved(db);
    metrics.workerRuns.inc({ worker: 'escalation' });
    if (escalated || closed) {
      logger.info({ escalated, autoClosed: closed }, 'escalation sweep complete');
    }
  } catch (err) {
    metrics.workerErrors.inc({ worker: 'escalation' });
    logger.error({ err }, 'escalation sweep failed');
    throw conflict('escalation sweep failed');
  }
}
