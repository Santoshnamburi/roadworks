import type { Knex } from 'knex';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { getNow } from './clock.js';
import { writeAudit } from './audit.js';
import { enqueueNotification } from './notifications.js';
import { getHolidays, getRoutingRules, getActiveLeaves, getUserName, invalidateCache } from './calendarData.js';
import { resolveRouting, type RoutingResolution } from '../domain/routing.js';
import { initialDeadline, resumeAfterPause, DEFAULT_SLA_POLICY } from '../domain/sla.js';
import { toISTDate, workingDaysBetween } from '../domain/calendar.js';
import { isValidTransition, type GrievanceCategory, type GrievanceStatus } from '../domain/types.js';
import { findPotentialDuplicate, linkGrievance } from './duplicates.js';
import { getVariant } from './settings.js';
import { logger } from '../utils/logger.js';
import { insertReturningId } from '../db/helpers.js';

export interface CurrentUser {
  id: number;
  role: string;
  company_id: number | null;
  display_name: string;
}

export interface CreateGrievanceInput {
  packageId: number;
  category: string;
  subject: string;
  description: string;
  amount?: number | null;
  referenceNo?: string | null;
  linkToGrievanceId?: number | null;
}

/**
 * Create a grievance.
 *  - duplicate check (409 with the earlier grievance surfaced for linking),
 *  - Variant A: amount > ₹25,00,000 starts at Level 2,
 *  - routing decision snapshotted (later routing edits don't affect it),
 *  - Variant D leave substitution applied at creation time.
 */
export async function createGrievance(
  db: Knex,
  user: CurrentUser,
  input: CreateGrievanceInput,
  requestId: string | null,
): Promise<number> {
  if (user.role !== 'contractor' || user.company_id === null) {
    throw forbidden('Only contractors can raise grievances');
  }

  const now = await getNow(db);

  // --- Duplicate detection ---
  const duplicate = await findPotentialDuplicate(db, {
    companyId: user.company_id,
    packageId: input.packageId,
    category: input.category,
    subject: input.subject,
  }, now);
  if (duplicate && !input.linkToGrievanceId) {
    throw conflict(
      'A similar grievance was already raised within the last 30 days',
      {
        duplicate: {
          grievanceId: duplicate.grievanceId,
          reference: duplicate.reference,
          subject: duplicate.subject,
          similarity: duplicate.similarity,
          createdAt: duplicate.createdAt,
        },
        resolution: `Re-submit with linkToGrievanceId=${duplicate.grievanceId} to link instead of duplicating`,
      },
    );
  }

  const istDate = toISTDate(now);
  const holidays = await getHolidays(db);
  const rules = await getRoutingRules(db);
  const variantA = await getVariant(db, 'variantA_highValueSkip');
  const variantD = await getVariant(db, 'variantD_officerLeave');

  // Variant A: high-value grievances skip Level 1.
  const amount = input.amount ?? null;
  const isHighValue = amount !== null && Number(amount) > config.highValueAmount;
  const startLevel = variantA && isHighValue ? 2 : 1;

  // Pre-fetch display names for every officer referenced by the routing
  // table, then pass a synchronous lookup to the (pure) resolver.
  const routingUserIds = [
    ...new Set(
      rules.flatMap((r) =>
        [r.level1_user_id, r.level2_user_id, r.level3_user_id].filter((x) => x != null),
      ),
    ),
  ] as number[];
  const nameMap = new Map<number, string>();
  if (routingUserIds.length) {
    const named = await db('users').select('id', 'display_name').whereIn('id', routingUserIds);
    for (const u of named) nameMap.set(u.id as number, u.display_name as string);
  }
  const userIdToName = (id: number): string => nameMap.get(id) ?? `User#${id}`;

  const routing: RoutingResolution = resolveRouting(
    rules,
    variantD ? await getActiveLeaves(db, istDate) : [],
    input.category as GrievanceCategory,
    input.packageId,
    istDate,
    userIdToName,
  );

  const stage = startLevel === 1 ? 'acknowledge' : 'resolve';
  const variantB = await getVariant(db, 'variantB_workingHours');
  const deadline = initialDeadline(now, startLevel, stage, DEFAULT_SLA_POLICY, holidays, variantB);

  const officer = startLevel === 1 ? routing.level1 : startLevel === 2 ? routing.level2 : routing.level3;

  const id = await db.transaction(async (trx) => {
    const newId = await insertReturningId(trx, 'grievances', {
      reference: 'PENDING',
      company_id: user.company_id,
      package_id: input.packageId,
      category: input.category,
      subject: input.subject,
      description: input.description,
      amount,
      reference_no: input.referenceNo ?? null,
      status: 'Submitted',
      level: startLevel,
      officer_level1_id: routing.level1.userId,
      officer_level1_name: routing.level1.name,
      officer_level2_id: routing.level2.userId,
      officer_level2_name: routing.level2.name,
      officer_level3_id: routing.level3.userId,
      officer_level3_name: routing.level3.name,
      officer_id: officer.userId,
      officer_name: officer.name,
      sla_stage: stage,
      sla_deadline_at: deadline.toISOString(),
      sla_deadline_original_at: deadline.toISOString(),
      paused_working_days: 0,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    });
    const reference = `GRV-${String(newId).padStart(6, '0')}`;
    await trx('grievances').where({ id: newId }).update({ reference });

    if (input.linkToGrievanceId) {
      await linkGrievance(trx, newId, input.linkToGrievanceId, 'linked at submission to avoid duplicate', now);
    }

    await enqueueNotification(
      trx,
      {
        recipientId: officer.userId,
        recipientRole: `level${startLevel}`,
        channel: 'in_app',
        type: 'new_grievance',
        title: `New grievance ${reference} assigned to you`,
        body: `"${input.subject}" — acknowledge within the SLA window.`,
      },
      now,
    );

    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action: 'created',
        entityType: 'grievance',
        entityId: newId,
        newValue: { reference, packageId: input.packageId, category: input.category, level: startLevel },
      },
      now,
    );

    if (routing.substitutions.length) {
      await writeAudit(
        trx,
        {
          actorId: null,
          actorRole: 'system',
          action: 'routing_substitution',
          entityType: 'grievance',
          entityId: newId,
          newValue: { substitutions: routing.substitutions },
        },
        now,
      );
    }
    return newId;
  });

  invalidateCache();
  return id;
}

export interface GrievanceView {
  id: number;
  reference: string;
  companyId: number;
  packageId: number;
  category: string;
  subject: string;
  description: string;
  amount: number | null;
  referenceNo: string | null;
  status: string;
  level: number;
  officerId: number | null;
  officerName: string | null;
  officerLevel1Name: string | null;
  officerLevel2Name: string | null;
  officerLevel3Name: string | null;
  slaStage: string;
  slaDeadlineAt: string;
  slaDeadlineOriginalAt: string;
  pauseStartedAt: string | null;
  pausedWorkingDays: number;
  resolvedAt: string | null;
  closedAt: string | null;
  breachedAt: string | null;
  reopenCount: number;
  createdAt: string;
  updatedAt: string;
}

function toView(row: Record<string, unknown>): GrievanceView {
  return {
    id: row.id as number,
    reference: row.reference as string,
    companyId: row.company_id as number,
    packageId: row.package_id as number,
    category: row.category as string,
    subject: row.subject as string,
    description: row.description as string,
    amount: row.amount === null || row.amount === undefined ? null : Number(row.amount),
    referenceNo: (row.reference_no as string) ?? null,
    status: row.status as string,
    level: row.level as number,
    officerId: (row.officer_id as number) ?? null,
    officerName: (row.officer_name as string) ?? null,
    officerLevel1Name: (row.officer_level1_name as string) ?? null,
    officerLevel2Name: (row.officer_level2_name as string) ?? null,
    officerLevel3Name: (row.officer_level3_name as string) ?? null,
    slaStage: row.sla_stage as string,
    slaDeadlineAt: row.sla_deadline_at as string,
    slaDeadlineOriginalAt: row.sla_deadline_original_at as string,
    pauseStartedAt: (row.pause_started_at as string) ?? null,
    pausedWorkingDays: row.paused_working_days as number,
    resolvedAt: (row.resolved_at as string) ?? null,
    closedAt: (row.closed_at as string) ?? null,
    breachedAt: (row.breached_at as string) ?? null,
    reopenCount: row.reopen_count as number,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

/**
 * Load a grievance with tenant isolation enforced at the query layer.
 * For contractors, private fields (internal notes, internal attachments) are
 * stripped from the returned payload entirely.
 */
export async function getGrievanceForUser(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
): Promise<{ grievance: GrievanceView; messages: unknown[]; notes: unknown[]; attachments: unknown[] }> {
  const row = await db('grievances').where({ id: grievanceId }).first();
  if (!row) throw notFound('Grievance not found');

  if (user.role === 'contractor') {
    if (user.company_id === null || row.company_id !== user.company_id) {
      // Do not leak existence: 404, not 403.
      throw notFound('Grievance not found');
    }
  }

  const grievance = toView(row);

  const messages = await db('grievance_messages')
    .where({ grievance_id: grievanceId })
    .orderBy('created_at', 'asc')
    .select('id', 'grievance_id', 'author_id', 'author_role', 'body', 'created_at');

  // Notes are internal-only. Contractors never receive them — from any screen,
  // any API, or any export.
  const notes = user.role === 'contractor' ? [] : await db('notes').where({ grievance_id: grievanceId }).select('*');

  const attachments = await db('attachments').where({ grievance_id: grievanceId }).select('*');
  const visibleAttachments =
    user.role === 'contractor'
      ? attachments.filter((a) => a.visibility === 'public')
      : attachments;

  return { grievance, messages, notes, attachments: visibleAttachments };
}

export interface ListFilter {
  status?: string;
  category?: string;
  level?: number;
  limit?: number;
  offset?: number;
}

export async function listGrievances(db: Knex, user: CurrentUser, filter: ListFilter) {
  const q = db('grievances').select('*').orderBy('created_at', 'desc');

  // Tenant isolation at the query layer: contractors are pinned to their company.
  if (user.role === 'contractor') {
    if (user.company_id === null) return [];
    q.where({ company_id: user.company_id });
  } else if (user.role === 'admin') {
    // admin sees everything
  } else {
    // officers see grievances assigned to them at their level, plus their own company scope n/a
    q.where({ officer_id: user.id });
  }
  if (filter.status) q.where({ status: filter.status });
  if (filter.category) q.where({ category: filter.category });
  if (filter.level) q.where({ level: filter.level });
  if (filter.limit) q.limit(filter.limit);
  if (filter.offset) q.offset(filter.offset);

  const rows = (await q) as Record<string, unknown>[];
  return rows.map(toView);
}

async function loadGrievanceRow(db: Knex, id: number) {
  const row = await db('grievances').where({ id }).first();
  if (!row) throw notFound('Grievance not found');
  return row;
}

async function assertTransition(from: string, to: GrievanceStatus, actor: CurrentUser): Promise<void> {
  const allowed = actor.role === 'contractor'
    ? // contractors only drive: reply (Under review), reopen, accept/close
      (to === 'Under review' || to === 'Reopened' || to === 'Closed')
    : true;
  if (!allowed) throw forbidden('Your role cannot perform this transition');
  if (!isValidTransition(from as GrievanceStatus, to)) {
    throw conflict(`Invalid status transition: ${from} -> ${to}`);
  }
}

/** Officer acknowledges a Submitted grievance. */
export async function acknowledgeGrievance(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  requestId: string | null,
): Promise<void> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  await assertTransition(row.status as string, 'Acknowledged', user);
  if (user.role !== 'admin' && row.officer_id !== user.id) {
    throw forbidden('Only the assigned officer can acknowledge this grievance');
  }

  // Acknowledging moves the SLA from the acknowledge stage to the resolve
  // stage: the resolve deadline is counted from the original creation time.
  const holidays = await getHolidays(db);
  const variantB = await getVariant(db, 'variantB_workingHours');
  const createdAt = new Date(row.created_at as string);
  const resolveDeadline = initialDeadline(
    createdAt,
    row.level as 1 | 2 | 3,
    'resolve',
    DEFAULT_SLA_POLICY,
    holidays,
    variantB,
  );

  await db.transaction(async (trx) => {
    await trx('grievances').where({ id: grievanceId }).update({
      status: 'Acknowledged',
      sla_stage: 'resolve',
      sla_deadline_at: resolveDeadline.toISOString(),
      sla_deadline_original_at: resolveDeadline.toISOString(),
      updated_at: now.toISOString(),
    });
    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action: 'acknowledged',
        entityType: 'grievance',
        entityId: grievanceId,
        oldValue: { status: row.status, sla_stage: row.sla_stage },
        newValue: { status: 'Acknowledged', sla_stage: 'resolve', sla_deadline_at: resolveDeadline.toISOString() },
      },
      now,
    );
  });
  _touch(requestId);
}

/** Officer starts/continues review (Acknowledged/Under review/Reopened -> Under review). */
export async function startReview(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  requestId: string | null,
): Promise<void> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  await assertTransition(row.status as string, 'Under review', user);
  if (user.role !== 'admin' && row.officer_id !== user.id) {
    throw forbidden('Only the assigned officer can work this grievance');
  }
  await updateStatus(db, user, row, 'Under review', 'review_started', requestId, now);
}

/** Officer asks the contractor for more information -> SLA clock pauses. */
export async function requestInformation(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  body: string,
  requestId: string | null,
): Promise<void> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  await assertTransition(row.status as string, 'Awaiting contractor', user);
  if (user.role !== 'admin' && row.officer_id !== user.id) {
    throw forbidden('Only the assigned officer can request information');
  }

  await db.transaction(async (trx) => {
    await trx('grievance_messages').insert({
      grievance_id: grievanceId,
      author_id: user.id,
      author_role: user.role,
      body,
      created_at: now.toISOString(),
    });
    await trx('grievances').where({ id: grievanceId }).update({
      status: 'Awaiting contractor',
      pause_started_at: now.toISOString(),
      updated_at: now.toISOString(),
    });
    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action: 'status_change',
        entityType: 'grievance',
        entityId: grievanceId,
        oldValue: { status: row.status },
        newValue: { status: 'Awaiting contractor', pause_started_at: now.toISOString() },
      },
      now,
    );
    await enqueueNotification(
      trx,
      {
        recipientId: row.company_id as number,
        recipientRole: 'contractor',
        channel: 'in_app',
        type: 'awaiting_info',
        title: `Action needed on grievance ${row.reference}`,
        body: body,
      },
      now,
    );
  });
  _touch(requestId);
}

/** Contractor replies -> SLA clock resumes, deadline shifts by paused days. */
export async function contractorReply(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  body: string,
  requestId: string | null,
): Promise<{ pausedWorkingDays: number; newDeadline: string }> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  if (user.role !== 'contractor' || row.company_id !== user.company_id) {
    throw notFound('Grievance not found');
  }
  await assertTransition(row.status as string, 'Under review', user);

  const holidays = await getHolidays(db);
  const variantB = await getVariant(db, 'variantB_workingHours');

  let pausedDays = 0;
  let newDeadline = row.sla_deadline_at as string;
  if (row.pause_started_at) {
    // Clock pause: shift the deadline by exactly the working days paused.
    pausedDays = workingDaysBetween(new Date(row.pause_started_at as string), now, holidays);
    const resumed = resumeAfterPause(
      new Date(row.sla_deadline_at as string),
      pausedDays,
      holidays,
      variantB,
      DEFAULT_SLA_POLICY,
    );
    newDeadline = resumed.toISOString();
  }

  await db.transaction(async (trx) => {
    await trx('grievance_messages').insert({
      grievance_id: grievanceId,
      author_id: user.id,
      author_role: user.role,
      body,
      created_at: now.toISOString(),
    });
    await trx('grievances').where({ id: grievanceId }).update({
      status: 'Under review',
      sla_deadline_at: newDeadline,
      paused_working_days: (row.paused_working_days as number) + pausedDays,
      pause_started_at: null,
      updated_at: now.toISOString(),
    });
    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action: 'replied',
        entityType: 'grievance',
        entityId: grievanceId,
        newValue: { pausedWorkingDays: pausedDays, sla_deadline_at: newDeadline },
      },
      now,
    );
    await enqueueNotification(
      trx,
      {
        recipientId: row.officer_id as number,
        recipientRole: `level${row.level}`,
        channel: 'in_app',
        type: 'contractor_replied',
        title: `Contractor replied on ${row.reference}`,
        body: body,
      },
      now,
    );
  });
  return { pausedWorkingDays: pausedDays, newDeadline };
}

/** Officer resolves the grievance with a written reply. */
export async function resolveGrievance(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  reply: string,
  requestId: string | null,
): Promise<void> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  await assertTransition(row.status as string, 'Resolved', user);
  if (user.role !== 'admin' && row.officer_id !== user.id) {
    throw forbidden('Only the assigned officer can resolve this grievance');
  }
  await db.transaction(async (trx) => {
    await trx('grievance_messages').insert({
      grievance_id: grievanceId,
      author_id: user.id,
      author_role: user.role,
      body: reply,
      created_at: now.toISOString(),
    });
    await trx('grievances').where({ id: grievanceId }).update({
      status: 'Resolved',
      resolved_at: now.toISOString(),
      pause_started_at: null,
      updated_at: now.toISOString(),
    });
    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action: 'resolved',
        entityType: 'grievance',
        entityId: grievanceId,
        oldValue: { status: row.status },
        newValue: { status: 'Resolved', resolved_at: now.toISOString() },
      },
      now,
    );
    await enqueueNotification(
      trx,
      {
        recipientId: row.company_id as number,
        recipientRole: 'contractor',
        channel: 'in_app',
        type: 'resolved',
        title: `Grievance ${row.reference} resolved`,
        body: reply,
      },
      now,
    );
  });
  _touch(requestId);
}

/** Contractor accepts a resolved grievance -> Closed. */
export async function closeGrievance(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  requestId: string | null,
): Promise<void> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  await assertTransition(row.status as string, 'Closed', user);
  if (user.role !== 'contractor' || row.company_id !== user.company_id) {
    throw notFound('Grievance not found');
  }
  await updateStatus(db, user, row, 'Closed', 'closed_by_contractor', requestId, now);
}

/**
 * Contractor disputes a resolved grievance within the reopen window.
 * Variant C: only one reopen is allowed; a second dispute goes straight to
 * Level 3 with a 3-working-day deadline.
 */
export async function reopenGrievance(
  db: Knex,
  user: CurrentUser,
  grievanceId: number,
  reason: string,
  requestId: string | null,
): Promise<void> {
  const now = await getNow(db);
  const row = await loadGrievanceRow(db, grievanceId);
  if (user.role !== 'contractor' || row.company_id !== user.company_id) {
    throw notFound('Grievance not found');
  }
  await assertTransition(row.status as string, 'Reopened', user);

  const holidays = await getHolidays(db);
  const variantC = await getVariant(db, 'variantC_singleReopen');
  const reopenCount = (row.reopen_count as number) ?? 0;

  let targetLevel: 1 | 3;
  let stage: 'acknowledge' | 'resolve' = 'acknowledge';
  let days = config.sla.acknowledgeWorkingDays;

  if (variantC && reopenCount >= 1) {
    // Second dispute -> straight to Level 3, 3-working-day deadline.
    targetLevel = 3;
    stage = 'resolve';
    days = 3;
  } else {
    targetLevel = 1;
    stage = 'acknowledge';
    days = config.sla.acknowledgeWorkingDays;
  }

  const variantB = await getVariant(db, 'variantB_workingHours');
  const deadline = initialDeadline(now, targetLevel, stage, { ...DEFAULT_SLA_POLICY, acknowledgeWorkingDays: days }, holidays, variantB);
  const officerId = targetLevel === 1 ? (row.officer_level1_id as number) : (row.officer_level3_id as number);
  const officerName = targetLevel === 1 ? (row.officer_level1_name as string) : (row.officer_level3_name as string);

  await db.transaction(async (trx) => {
    await trx('grievance_messages').insert({
      grievance_id: grievanceId,
      author_id: user.id,
      author_role: user.role,
      body: `Reopened: ${reason}`,
      created_at: now.toISOString(),
    });
    await trx('grievances').where({ id: grievanceId }).update({
      status: 'Reopened',
      level: targetLevel,
      officer_id: officerId,
      officer_name: officerName,
      sla_stage: stage,
      sla_deadline_at: deadline.toISOString(),
      sla_deadline_original_at: deadline.toISOString(),
      reopen_count: reopenCount + 1,
      resolved_at: null,
      pause_started_at: null,
      updated_at: now.toISOString(),
    });
    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action: 'reopened',
        entityType: 'grievance',
        entityId: grievanceId,
        newValue: { level: targetLevel, reopenCount: reopenCount + 1, sla_deadline_at: deadline.toISOString() },
      },
      now,
    );
    await enqueueNotification(
      trx,
      {
        recipientId: officerId,
        recipientRole: `level${targetLevel}`,
        channel: 'in_app',
        type: 'reopened',
        title: `Grievance ${row.reference} reopened`,
        body: reason,
      },
      now,
    );
  });
  _touch(requestId);
}

async function updateStatus(
  db: Knex,
  user: CurrentUser,
  row: Record<string, unknown>,
  status: GrievanceStatus,
  action: string,
  requestId: string | null,
  now: Date,
): Promise<void> {
  await db.transaction(async (trx) => {
    await trx('grievances').where({ id: row.id }).update({
      status,
      updated_at: now.toISOString(),
    });
    await writeAudit(
      trx,
      {
        actorId: user.id,
        actorRole: user.role,
        action,
        entityType: 'grievance',
        entityId: row.id as number,
        oldValue: { status: row.status },
        newValue: { status },
      },
      now,
    );
  });
  _touch(requestId);
}

function _touch(requestId: string | null): void {
  if (requestId) logger.debug({ requestId }, 'grievance action');
}
