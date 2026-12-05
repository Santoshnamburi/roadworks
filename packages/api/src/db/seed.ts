import bcrypt from 'bcryptjs';
import type { Knex } from 'knex';
import { createKnex } from './client.js';
import { runMigrations } from './migrate.js';
import { logger } from '../utils/logger.js';
import { ensureTestClockRow } from '../services/clock.js';
import { invalidateCache } from '../services/calendarData.js';
import { toISTDate } from '../domain/calendar.js';
import { initialDeadline, DEFAULT_SLA_POLICY } from '../domain/sla.js';
import { insertReturningId } from './helpers.js';

/**
 * Seed realistic sample data: companies, demo users for every role, packages,
 * a holiday calendar, the routing table, a leave record (Variant D demo), and
 * a handful of grievances in different states. Idempotent — safe to re-run.
 */

async function seed(db: Knex): Promise<void> {
  const existing = await db('users').count({ c: '*' }).first();
  if (Number(existing?.c ?? 0) > 0) {
    logger.info('seed skipped: data already present');
    return;
  }

  const now = new Date();
  const at = (iso: string) => iso;

  // ---- companies -------------------------------------------------------
  const companies = await db('companies').insert([
    { name: 'RoadWorks India Pvt Ltd', created_at: at(now.toISOString()) },
    { name: 'BridgeBuilders Co', created_at: at(now.toISOString()) },
  ]);
  const [c1, c2] = await db('companies').select('id').orderBy('id');

  // ---- packages --------------------------------------------------------
  await db('packages').insert([
    { code: 'PKG-001', name: 'Mumbai–Pune Expressway Stretch A', description: '6-lane expressway package A', created_at: at(now.toISOString()) },
    { code: 'PKG-002', name: 'Mumbai–Pune Expressway Stretch B', description: '6-lane expressway package B', created_at: at(now.toISOString()) },
    { code: 'PKG-003', name: 'Urban Road Renovation — Sector 9', description: 'inner-city road renovation', created_at: at(now.toISOString()) },
  ]);
  const pkgs = await db('packages').select('id', 'code').orderBy('code');

  // ---- users -----------------------------------------------------------
  const hash = await bcrypt.hash('Password@123', 10);
  const mkUser = (u: Record<string, unknown>) => ({ password_hash: hash, active: true, created_at: at(now.toISOString()), ...u });
  await db('users').insert([
    mkUser({ username: 'admin', display_name: 'System Admin', email: 'admin@rodic.test', role: 'admin', company_id: null }),
    mkUser({ username: 'l1.engineer', display_name: 'A. Package Engineer', email: 'l1@rodic.test', role: 'level1', company_id: null }),
    mkUser({ username: 'l2.director', display_name: 'B. Project Director', email: 'l2@rodic.test', role: 'level2', company_id: null }),
    mkUser({ username: 'l3.chief', display_name: 'C. Chief Engineer', email: 'l3@rodic.test', role: 'level3', company_id: null }),
    mkUser({ username: 'l1.alternate', display_name: 'D. Alternate Engineer', email: 'l1alt@rodic.test', role: 'level1', company_id: null }),
    mkUser({ username: 'contractor.roadworks', display_name: 'RoadWorks Contractor', email: 'c1@roadworks.test', role: 'contractor', company_id: c1.id }),
    mkUser({ username: 'contractor.bridge', display_name: 'BridgeBuilders Contractor', email: 'c2@bridge.test', role: 'contractor', company_id: c2.id }),
  ]);
  const users = await db('users').select('id', 'username', 'display_name', 'role', 'company_id').orderBy('id');
  const byName = (name: string) => users.find((u) => u.username === name)!;

  // ---- holidays (includes a Monday, to exercise the working-day engine)
  const nextMonday = new Date(now);
  const day = nextMonday.getUTCDay();
  const add = (8 - (day === 0 ? 7 : day)) % 7 || 7;
  nextMonday.setUTCDate(nextMonday.getUTCDate() + add);
  await db('holidays').insert([
    { date: toISTDate(nextMonday), name: 'Client Holiday — Office Closure' },
    { date: '2026-01-26', name: 'Republic Day' },
    { date: '2026-10-02', name: 'Gandhi Jayanti' },
  ]);

  // ---- routing table (category x package -> officers) --------------------
  const categories = ['Payment delay', 'RFI or inspection delay', 'Drawing approval delay', 'Land or site hindrance', 'Utility shifting', 'Extension of time', 'Other'];
  const routing: Record<string, { l1: number; l2: number; l3: number }> = {
    'Payment delay': { l1: byName('l1.engineer').id, l2: byName('l2.director').id, l3: byName('l3.chief').id },
    default: { l1: byName('l1.engineer').id, l2: byName('l2.director').id, l3: byName('l3.chief').id },
  };
  const routingRows: Record<string, unknown>[] = [];
  for (const p of pkgs) {
    for (const cat of categories) {
      const r = routing[cat] ?? routing.default;
      routingRows.push({
        category: cat,
        package_id: p.id,
        level1_user_id: r.l1,
        level2_user_id: r.l2,
        level3_user_id: r.l3,
        created_at: at(now.toISOString()),
      });
    }
    // package-level fallback rule
    routingRows.push({
      category: null,
      package_id: p.id,
      level1_user_id: routing.default.l1,
      level2_user_id: routing.default.l2,
      level3_user_id: routing.default.l3,
      created_at: at(now.toISOString()),
    });
  }
  await db('routing_rules').insert(routingRows);

  // ---- leave record (Variant D demo: L1 engineer on leave) -------------
  const tomorrow = toISTDate(new Date(now.getTime() + 86400_000));
  await db('leave_records').insert({
    user_id: byName('l1.engineer').id,
    from_date: tomorrow,
    to_date: tomorrow,
    alternate_user_id: byName('l1.alternate').id,
    reason: 'Demo leave for Variant D',
    created_at: at(now.toISOString()),
  });

  // ---- test clock seeded to now ------------------------------------------
  await ensureTestClockRow(db, now);

  // ---- sample grievances -------------------------------------------------
  const holidaysSet = new Set((await db('holidays').select('date')).map((h) => h.date as string));
  const mkGrievance = async (g: Record<string, unknown>) => {
    const raisedAt = new Date(g.raisedAt as string);
    const deadline = initialDeadline(raisedAt, 1, 'acknowledge', DEFAULT_SLA_POLICY, holidaysSet, false);
    const id = await insertReturningId(db, 'grievances', {
      reference: 'PENDING',
      company_id: g.company_id,
      package_id: g.package_id,
      category: g.category,
      subject: g.subject,
      description: g.description,
      amount: g.amount ?? null,
      reference_no: g.reference_no ?? null,
      status: g.status,
      level: g.level,
      officer_level1_id: byName('l1.engineer').id,
      officer_level1_name: byName('l1.engineer').display_name,
      officer_level2_id: byName('l2.director').id,
      officer_level2_name: byName('l2.director').display_name,
      officer_level3_id: byName('l3.chief').id,
      officer_level3_name: byName('l3.chief').display_name,
      officer_id: g.officer_id,
      officer_name: g.officer_name,
      sla_stage: g.sla_stage,
      sla_deadline_at: g.sla_deadline_at ?? deadline.toISOString(),
      sla_deadline_original_at: g.sla_deadline_at ?? deadline.toISOString(),
      paused_working_days: 0,
      created_at: raisedAt.toISOString(),
      updated_at: raisedAt.toISOString(),
      resolved_at: g.resolved_at ?? null,
      closed_at: g.closed_at ?? null,
    });
    const reference = `GRV-${String(id).padStart(6, '0')}`;
    await db('grievances').where({ id }).update({ reference });
    return id;
  };

  const roadworks = byName('contractor.roadworks');
  const rw = byName('l1.engineer');

  // A live Submitted grievance (fresh, on-time)
  await mkGrievance({
    company_id: roadworks.company_id, package_id: pkgs[0].id,
    category: 'Payment delay', subject: 'Bill unpaid for 60 days on Stretch A',
    description: 'Stage 2 bill worth ₹18,00,000 is unpaid for 60 days despite repeated reminders.',
    amount: 1800000, reference_no: 'BILL-2026-0112',
    status: 'Submitted', level: 1, officer_id: rw.id, officer_name: rw.display_name,
    sla_stage: 'acknowledge', raisedAt: new Date(now.getTime() - 3600_000).toISOString(),
  });

  // A resolved one
  await mkGrievance({
    company_id: roadworks.company_id, package_id: pkgs[1].id,
    category: 'RFI or inspection delay', subject: 'RFI for culvert inspection not acted upon',
    description: 'RFI-0098 raised two weeks ago has not been inspected by the engineer.',
    amount: null, reference_no: 'RFI-0098',
    status: 'Resolved', level: 1, officer_id: rw.id, officer_name: rw.display_name,
    sla_stage: 'resolve',
    sla_deadline_at: new Date(now.getTime() + 86400_000).toISOString(),
    raisedAt: new Date(now.getTime() - 12 * 86400_000).toISOString(),
    resolved_at: new Date(now.getTime() - 5 * 86400_000).toISOString(),
  });

  // An awaiting-contractor one
  await mkGrievance({
    company_id: roadworks.company_id, package_id: pkgs[2].id,
    category: 'Drawing approval delay', subject: 'Drawing stuck in review for sector 9',
    description: 'Drawing D-44 for sector 9 has been in review for over a month.',
    amount: null, reference_no: 'DWG-D44',
    status: 'Awaiting contractor', level: 1, officer_id: rw.id, officer_name: rw.display_name,
    sla_stage: 'resolve',
    sla_deadline_at: new Date(now.getTime() + 3 * 86400_000).toISOString(),
    raisedAt: new Date(now.getTime() - 9 * 86400_000).toISOString(),
  });

  // A second contractor's grievance (tenant isolation demo)
  await mkGrievance({
    company_id: byName('contractor.bridge').company_id, package_id: pkgs[0].id,
    category: 'Land or site hindrance', subject: 'Land not handed over at chainage 12',
    description: 'The agreed land at chainage 12 has not been handed over, blocking piling.',
    amount: null, reference_no: 'LAND-12',
    status: 'Under review', level: 1, officer_id: rw.id, officer_name: rw.display_name,
    sla_stage: 'resolve',
    sla_deadline_at: new Date(now.getTime() + 2 * 86400_000).toISOString(),
    raisedAt: new Date(now.getTime() - 6 * 86400_000).toISOString(),
  });

  invalidateCache();
  logger.info('seed complete — demo data loaded');
}

async function main(): Promise<void> {
  const db = createKnex();
  await runMigrations(db);
  await seed(db);
  await db.destroy();
}

if (process.argv[1] && /seed\.(ts|js)$/.test(process.argv[1])) {
  main().then(
    () => process.exit(0),
    (err) => {
      logger.error({ err }, 'seed failed');
      process.exit(1);
    },
  );
}

export { seed };
