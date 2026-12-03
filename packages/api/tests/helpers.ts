import type { Knex } from 'knex';
import type { Express } from 'express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createKnex } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { createApp } from '../src/app.js';
import { ensureTestClockRow } from '../src/services/clock.js';
import { invalidateCache } from '../src/services/calendarData.js';
import { getNow } from '../src/services/clock.js';

export interface TestContext {
  db: Knex;
  app: Express;
  login: (username: string, password: string) => Promise<string>;
  tokens: Record<string, string>;
  setClock: (iso: string) => Promise<void>;
  resetClock: (iso: string) => Promise<void>;
}

const PASSWORD = 'Password@123';
const HASH = bcrypt.hashSync(PASSWORD, 10);

const CATEGORIES = [
  'Payment delay',
  'RFI or inspection delay',
  'Drawing approval delay',
  'Land or site hindrance',
  'Utility shifting',
  'Extension of time',
  'Other',
];

/** A fresh, isolated in-memory database with the schema + baseline data. */
export async function createTestContext(opts: { withHoliday?: string } = {}): Promise<TestContext> {
  const db = createKnex();
  await runMigrations(db);

  const nowIso = new Date().toISOString();

  // companies
  await db('companies').insert([
    { id: 1, name: 'Company One', created_at: nowIso },
    { id: 2, name: 'Company Two', created_at: nowIso },
  ]);

  // users: admin, l1, l2, l3, contractor1 (company 1), contractor2 (company 2)
  await db('users').insert([
    { id: 1, username: 'admin', display_name: 'Admin', email: 'admin@t.io', password_hash: HASH, role: 'admin', company_id: null, active: true, created_at: nowIso },
    { id: 2, username: 'l1', display_name: 'L1 Engineer', email: 'l1@t.io', password_hash: HASH, role: 'level1', company_id: null, active: true, created_at: nowIso },
    { id: 3, username: 'l2', display_name: 'L2 Director', email: 'l2@t.io', password_hash: HASH, role: 'level2', company_id: null, active: true, created_at: nowIso },
    { id: 4, username: 'l3', display_name: 'L3 Chief', email: 'l3@t.io', password_hash: HASH, role: 'level3', company_id: null, active: true, created_at: nowIso },
    { id: 5, username: 'c1', display_name: 'Contractor One', email: 'c1@t.io', password_hash: HASH, role: 'contractor', company_id: 1, active: true, created_at: nowIso },
    { id: 6, username: 'c2', display_name: 'Contractor Two', email: 'c2@t.io', password_hash: HASH, role: 'contractor', company_id: 2, active: true, created_at: nowIso },
  ]);

  // packages
  await db('packages').insert([
    { id: 1, code: 'PKG-1', name: 'Package 1', created_at: nowIso },
    { id: 2, code: 'PKG-2', name: 'Package 2', created_at: nowIso },
  ]);

  // routing rules for every category on package 1 (and a fallback)
  const routingRows: Record<string, unknown>[] = [];
  for (const cat of CATEGORIES) {
    routingRows.push({ category: cat, package_id: 1, level1_user_id: 2, level2_user_id: 3, level3_user_id: 4, created_at: nowIso });
  }
  routingRows.push({ category: null, package_id: 1, level1_user_id: 2, level2_user_id: 3, level3_user_id: 4, created_at: nowIso });
  await db('routing_rules').insert(routingRows);

  // optional holiday (a Monday) for calendar tests
  if (opts.withHoliday) {
    await db('holidays').insert({ date: opts.withHoliday, name: 'Test Holiday' });
  }

  // test clock seeded to a fixed, known instant
  await ensureTestClockRow(db, new Date('2026-01-05T10:00:00+05:30'));

  invalidateCache();

  const app = createApp(db);

  const login = async (username: string, password = PASSWORD): Promise<string> => {
    const res = await request(app).post('/api/auth/login').send({ username, password });
    if (res.status !== 200) throw new Error(`login failed for ${username}: ${res.status} ${res.body}`);
    return res.body.accessToken as string;
  };

  const tokens: Record<string, string> = {};
  for (const u of ['admin', 'l1', 'l2', 'l3', 'c1', 'c2']) {
    tokens[u] = await login(u);
  }

  const setClock = async (iso: string) => {
    await db('system_clock').where({ id: 1 }).update({ now: new Date(iso).toISOString() });
    invalidateCache();
  };
  const resetClock = async (iso: string) => setClock(iso);

  return { db, app, login, tokens, setClock, resetClock };
}

export { getNow, PASSWORD };
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
