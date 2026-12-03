import type { Knex } from 'knex';
import { logger } from '../utils/logger.js';

/**
 * Cached reads of the routing table, holiday calendar and leave table.
 * These are small, read-mostly reference tables — a TTL cache is exactly
 * the "cache where it clearly helps" case from the brief.
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const TTL_MS = 5_000;
const cache = new Map<string, CacheEntry<unknown>>();

async function cached<T>(db: Knex, key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as T;
  const value = await load();
  cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}

export function invalidateCache(): void {
  cache.clear();
}

/** All holiday dates as a Set of 'YYYY-MM-DD' (IST). */
export async function getHolidays(db: Knex): Promise<ReadonlySet<string>> {
  return cached(db, 'holidays', async () => {
    const rows = await db('holidays').select('date');
    return new Set(rows.map((r) => r.date as string));
  });
}

export interface RoutingRuleRow {
  id: number;
  category: string | null;
  package_id: number;
  level1_user_id: number | null;
  level2_user_id: number | null;
  level3_user_id: number | null;
}

export async function getRoutingRules(db: Knex): Promise<RoutingRuleRow[]> {
  return cached(db, 'routing_rules', () => db('routing_rules').select('*'));
}

export interface LeaveRow {
  user_id: number;
  from_date: string;
  to_date: string;
  alternate_user_id: number;
  alternate_name: string;
}

export async function getActiveLeaves(db: Knex, date: string): Promise<LeaveRow[]> {
  // Leave lookups are date-sensitive; the cache key carries the date.
  return cached(db, `leaves_${date}`, async () => {
    const rows = await db('leave_records')
      .select('user_id', 'from_date', 'to_date', 'alternate_user_id')
      .where('from_date', '<=', date)
      .andWhere('to_date', '>=', date);
    const ids = [...new Set(rows.map((r) => r.alternate_user_id))];
    const names: Record<number, string> = {};
    if (ids.length) {
      const users = await db('users').select('id', 'display_name').whereIn('id', ids);
      for (const u of users) names[u.id] = u.display_name as string;
    }
    return rows.map((r) => ({
      user_id: r.user_id,
      from_date: r.from_date,
      to_date: r.to_date,
      alternate_user_id: r.alternate_user_id,
      alternate_name: names[r.alternate_user_id] ?? `User#${r.alternate_user_id}`,
    }));
  });
}

export async function getUserName(db: Knex, userId: number): Promise<string> {
  return cached(db, `user_${userId}`, async () => {
    const row = await db('users').where({ id: userId }).select('display_name').first();
    return row ? (row.display_name as string) : `User#${userId}`;
  });
}

export { logger };
