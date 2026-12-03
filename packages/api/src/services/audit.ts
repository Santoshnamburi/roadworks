import type { Knex } from 'knex';

/**
 * Audit trail — append-only. There is no application code path that updates or
 * deletes audit rows, and the database triggers (see migration 001) reject
 * UPDATE/DELETE at the engine level in both Postgres and SQLite.
 */
export interface AuditEntry {
  actorId: number | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: number | null;
  oldValue?: unknown;
  newValue?: unknown;
  requestId?: string | null;
}

export async function writeAudit(db: Knex, entry: AuditEntry, at: Date): Promise<void> {
  await db('audit_log').insert({
    actor_id: entry.actorId,
    actor_role: entry.actorRole,
    action: entry.action,
    entity_type: entry.entityType,
    entity_id: entry.entityId,
    old_value: entry.oldValue === undefined ? null : JSON.stringify(entry.oldValue),
    new_value: entry.newValue === undefined ? null : JSON.stringify(entry.newValue),
    request_id: entry.requestId ?? null,
    at: at.toISOString(),
  });
}

export async function listAudit(
  db: Knex,
  filter: { entityType?: string; entityId?: number; limit?: number },
): Promise<unknown[]> {
  const q = db('audit_log').select('*').orderBy('id', 'desc');
  if (filter.entityType) q.where({ entity_type: filter.entityType });
  if (filter.entityId) q.where({ entity_id: filter.entityId });
  if (filter.limit) q.limit(filter.limit);
  return q;
}
