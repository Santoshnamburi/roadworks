import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';
import { toISTDate, istTimeOfDayMinutes } from '../../src/domain/calendar.js';

async function setVariants(ctx: TestContext, body: Record<string, boolean>) {
  const res = await request(ctx.app).put('/api/admin/variants').set(auth(ctx.tokens.admin)).send(body);
  expect(res.status).toBe(200);
}

const create = (ctx: TestContext, body: Record<string, unknown>) =>
  request(ctx.app).post('/api/grievances').set(auth(ctx.tokens.c1)).send({
    packageId: 1, category: 'Payment delay', subject: 'Variant test', description: 'Variant behaviour.', ...body,
  });

describe('Variant A — high-value skip', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
  });

  it('amount over ₹25,00,000 starts at Level 2 when enabled', async () => {
    await setVariants(ctx, { variantA_highValueSkip: true });
    const res = await create(ctx, { subject: 'High value bill', amount: 3_000_000 });
    expect(res.status).toBe(201);
    expect(res.body.grievance.level).toBe(2);
    expect(res.body.grievance.slaStage).toBe('resolve');
  });

  it('without the variant, the same amount starts at Level 1', async () => {
    const res = await create(ctx, { subject: 'High value bill', amount: 3_000_000 });
    expect(res.body.grievance.level).toBe(1);
  });
});

describe('Variant B — working hours', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
  });

  it('counts SLA in working hours (09:30-18:00 IST)', async () => {
    await setVariants(ctx, { variantB_workingHours: true });
    const res = await create(ctx, { subject: 'Working hours SLA' });
    expect(res.status).toBe(201);
    // 2 days * 8.5h = 17h from Fri 10:00 -> Tue 13 Jan 10:00 IST.
    const d = new Date(res.body.grievance.slaDeadlineAt as string);
    expect(toISTDate(d)).toBe('2026-01-13');
    expect(istTimeOfDayMinutes(d)).toBe(10 * 60);
  });
});

describe('Variant C — single reopen', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
    await setVariants(ctx, { variantC_singleReopen: true });
  });

  it('first reopen returns to L1; second dispute goes to L3 with 3-day deadline', async () => {
    const g = (await create(ctx, { subject: 'Reopen variant' })).body.grievance as any;
    const id = g.id;

    // First resolve + reopen.
    await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/review`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/resolve`).set(auth(ctx.tokens.l1)).send({ reply: 'Fixed once.' });
    const r1 = await request(ctx.app).post(`/api/grievances/${id}/reopen`).set(auth(ctx.tokens.c1)).send({ reason: 'Not fixed.' });
    expect(r1.status).toBe(200);
    let row = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(row.level).toBe(1);
    expect(row.reopen_count).toBe(1);

    // Resolve again, then a second dispute -> straight to L3, 3 working days.
    await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/review`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/resolve`).set(auth(ctx.tokens.l1)).send({ reply: 'Fixed again.' });
    const r2 = await request(ctx.app).post(`/api/grievances/${id}/reopen`).set(auth(ctx.tokens.c1)).send({ reason: 'Still not fixed.' });
    expect(r2.status).toBe(200);
    row = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(row.level).toBe(3);
    expect(row.reopen_count).toBe(2);
    // 3 working days from Mon 12 Jan 10:00 -> Wed 14 (1), Thu 15 (2), Fri 16 (3).
    expect(toISTDate(new Date(row.sla_deadline_at))).toBe('2026-01-16');
  });
});

describe('Variant D — officer leave', () => {
  let ctx: TestContext;
  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
    // l1 (user 2) is on leave on 9 Jan; alternate is l2 (user 3).
    await ctx.db('leave_records').insert({
      user_id: 2, from_date: '2026-01-09', to_date: '2026-01-09',
      alternate_user_id: 3, reason: 'Test leave', created_at: new Date().toISOString(),
    });
    await setVariants(ctx, { variantD_officerLeave: true });
  });

  it('routes to the named alternate and records both names in history', async () => {
    const res = await create(ctx, { subject: 'Leave routing variant' });
    expect(res.status).toBe(201);
    expect(res.body.grievance.officerId).toBe(3); // alternate (l2)
    expect(res.body.grievance.officerName).toBe('L2 Director');

    // The routing substitution is captured in the audit trail.
    const subs = await ctx.db('audit_log').where({ action: 'routing_substitution', entity_id: res.body.grievance.id }).select('*');
    expect(subs.length).toBe(1);
    expect(JSON.parse(subs[0].new_value as string)).toMatchObject({ substitutions: [{ level: 1, fromUserId: 2, toUserId: 3 }] });
  });
});
