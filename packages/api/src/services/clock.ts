import type { Knex } from 'knex';
import { config } from '../config.js';
import { unprocessable } from '../utils/errors.js';

/**
 * The system clock. In development the test clock can be pinned by an admin
 * (section 5 of the brief). Every SLA computation and every escalation read
 * `now()` — so the whole engine is deterministic under the test clock.
 */
export async function getNow(db: Knex): Promise<Date> {
  if (!config.testClockEnabled) return new Date();
  const row = await db('system_clock').where({ id: 1 }).first();
  return row ? new Date(row.now) : new Date();
}

/** Set the test clock. Only allowed when TEST_CLOCK_ENABLED is on. */
export async function setTestClock(db: Knex, when: Date): Promise<void> {
  if (!config.testClockEnabled) {
    throw unprocessable('Test clock is disabled on this server (TEST_CLOCK_ENABLED=false)');
  }
  await db('system_clock').where({ id: 1 }).update({ now: when.toISOString() });
}

export async function resetTestClock(db: Knex): Promise<void> {
  if (!config.testClockEnabled) return;
  await db('system_clock').where({ id: 1 }).delete();
}

/** Seed the test clock row so it is readable before the first admin set. */
export async function ensureTestClockRow(db: Knex, when: Date): Promise<void> {
  if (!config.testClockEnabled) return;
  await db('system_clock').where({ id: 1 }).delete();
  await db('system_clock').insert({ id: 1, now: when.toISOString() });
}
