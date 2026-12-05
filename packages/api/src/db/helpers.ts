import type { Knex } from 'knex';

/**
 * Insert a row and return its generated numeric `id` across both PostgreSQL
 * (requires `.returning('id')`) and SQLite (`better-sqlite3`).
 */
export async function insertReturningId(
  db: Knex | Knex.Transaction,
  table: string,
  row: Record<string, unknown>,
): Promise<number> {
  const res = await db(table).insert(row).returning('id');
  const first = res[0] as unknown;
  if (typeof first === 'object' && first !== null && 'id' in first) {
    return Number((first as { id: number | string }).id);
  }
  return Number(first);
}

/**
 * Atomically claim an idempotency key `(grievance_id, action)`.
 * Returns `true` if this caller won the claim, `false` if already claimed.
 */
export async function claimIdempotencyKey(
  trx: Knex.Transaction,
  grievanceId: number,
  action: string,
  now: Date,
): Promise<boolean> {
  const rows = await trx('idempotency_keys')
    .insert({ grievance_id: grievanceId, action, created_at: now.toISOString() })
    .onConflict(['grievance_id', 'action'])
    .ignore()
    .returning('id');
  return Array.isArray(rows) && rows.length > 0;
}
