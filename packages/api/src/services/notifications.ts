import type { Knex } from 'knex';
import { logger } from '../utils/logger.js';
import { metrics } from '../utils/metrics.js';
import { getNow } from './clock.js';

/**
 * Notification outbox (production-shaped):
 *  - every status change / escalation writes a durable row here,
 *  - a dispatcher loop sends in-app (read from the table) and email
 *    (stub sender, real SMTP is a config swap), with bounded retries and a
 *    dead-letter state, so a failed send is observable and retriable.
 */
export interface OutboxMessage {
  recipientId: number | null;
  recipientRole: string | null;
  channel: 'in_app' | 'email';
  type: string;
  title: string;
  body: string | null;
}

export async function enqueueNotification(db: Knex, msg: OutboxMessage, at: Date): Promise<void> {
  await db('notifications').insert({
    recipient_id: msg.recipientId,
    recipient_role: msg.recipientRole,
    channel: msg.channel,
    type: msg.type,
    title: msg.title,
    body: msg.body,
    status: 'pending',
    attempts: 0,
    max_attempts: 5,
    next_attempt_at: at.toISOString(),
    created_at: at.toISOString(),
  });
}

/** Stub email sender. Replace with SMTP/SES in production. */
function sendEmail(msg: { recipientId: number | null; title: string; body: string | null }): void {
  logger.info({ to: msg.recipientId, title: msg.title }, 'email sent (stub sender)');
}

export async function dispatchOutbox(db: Knex): Promise<void> {
  const now = await getNow(db);
  const due = await db('notifications')
    .where('status', 'pending')
    .andWhere('next_attempt_at', '<=', now.toISOString())
    .orderBy('id', 'asc')
    .limit(100);

  for (const n of due) {
    const attempts = n.attempts + 1;
    try {
      if (n.channel === 'email') {
        sendEmail({ recipientId: n.recipient_id, title: n.title, body: n.body });
      }
      await db('notifications')
        .where({ id: n.id, status: 'pending' })
        .update({
          status: 'sent',
          attempts,
          sent_at: now.toISOString(),
          last_error: null,
        });
      metrics.outboxSent.inc({ channel: n.channel, status: 'sent' });
    } catch (err) {
      const lastError = err instanceof Error ? err.message : String(err);
      const dead = attempts >= n.max_attempts;
      await db('notifications').where({ id: n.id }).update({
        status: dead ? 'dead' : 'pending',
        attempts,
        last_error: lastError,
        next_attempt_at: new Date(
          now.getTime() + Math.min(3600_000, 1000 * 60 * attempts * 2) * (dead ? 0 : 1) + (dead ? 0 : 60_000),
        ).toISOString(),
      });
      metrics.outboxSent.inc({ channel: n.channel, status: dead ? 'dead' : 'failed' });
      logger.warn({ notificationId: n.id, attempts, lastError }, 'notification dispatch failed');
    }
  }

  const pending = await db('notifications').where('status', 'pending').count({ c: '*' });
  metrics.outboxPending.set(Number(pending[0].c));
}

export async function listNotifications(
  db: Knex,
  recipientId: number,
  limit = 50,
): Promise<unknown[]> {
  return db('notifications')
    .where({ recipient_id: recipientId, channel: 'in_app' })
    .orderBy('id', 'desc')
    .limit(limit);
}

/** Run the dispatcher once (used by the background loop and tests). */
export async function runDispatcher(db: Knex): Promise<void> {
  try {
    await dispatchOutbox(db);
    metrics.workerRuns.inc({ worker: 'dispatcher' });
  } catch (err) {
    metrics.workerErrors.inc({ worker: 'dispatcher' });
    logger.error({ err }, 'dispatcher loop failed');
  }
}
