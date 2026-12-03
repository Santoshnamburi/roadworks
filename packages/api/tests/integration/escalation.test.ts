import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';
import { runEscalationSweep, escalateOne } from '../../src/services/escalation.js';

describe('escalation engine (integration)', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
    // Start the clock on a Friday morning (IST).
    await ctx.setClock('2026-01-09T10:00:00+05:30');
  });

  async function createGrievance(subject = 'Payment delay for stage 2 bill') {
    const res = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({
        packageId: 1,
        category: 'Payment delay',
        subject,
        description: 'The stage 2 bill has been unpaid for 60 days.',
      });
    expect(res.status).toBe(201);
    return res.body.grievance as { id: number; reference: string; level: number; status: string; slaDeadlineAt: string };
  }

  it('escalates L1 -> L2 -> L3 -> Breached as deadlines pass', async () => {
    const g = await createGrievance();
    expect(g.level).toBe(1);
    expect(g.status).toBe('Submitted');

    // Jump past the L1 acknowledge deadline (Fri +2wd = Tue 13 Jan 18:00).
    await ctx.setClock('2026-01-13T19:00:00+05:30');
    await runEscalationSweep(ctx.db);

    let row = (await ctx.db('grievances').where({ id: g.id }).first()) as any;
    expect(row.level).toBe(2);
    expect(row.sla_stage).toBe('resolve');
    const l2Deadline = row.sla_deadline_at as string;

    // Jump past the L2 resolve deadline (5 working days).
    await ctx.setClock(new Date(new Date(l2Deadline).getTime() + 86400_000).toISOString());
    await runEscalationSweep(ctx.db);
    row = (await ctx.db('grievances').where({ id: g.id }).first()) as any;
    expect(row.level).toBe(3);
    const l3Deadline = row.sla_deadline_at as string;

    // Jump past the L3 resolve deadline -> Breached.
    await ctx.setClock(new Date(new Date(l3Deadline).getTime() + 86400_000).toISOString());
    await runEscalationSweep(ctx.db);
    row = (await ctx.db('grievances').where({ id: g.id }).first()) as any;
    expect(row.status).toBe('Breached');
    expect(row.breached_at).toBeTruthy();
  });

  it('is idempotent: repeated sweeps never double-escalate', async () => {
    const g = await createGrievance();
    await ctx.setClock('2026-01-13T19:00:00+05:30');

    // Run the sweep many times at the same clock — exactly one L1->L2 escalation.
    for (let i = 0; i < 5; i++) {
      await runEscalationSweep(ctx.db);
    }

    const row = (await ctx.db('grievances').where({ id: g.id }).first()) as any;
    expect(row.level).toBe(2);

    // Exactly one idempotency key per action.
    const keys = await ctx.db('idempotency_keys').where({ grievance_id: g.id }).select('action');
    expect(keys).toHaveLength(1);
    expect(keys[0].action).toBe('escalate_L2');
  });

  it('escalateOne is race-safe: a second call for the same action is a no-op', async () => {
    const g = await createGrievance();
    await ctx.setClock('2026-01-13T19:00:00+05:30');

    const first = await escalateOne(ctx.db, g.id);
    const second = await escalateOne(ctx.db, g.id);
    expect(first).toBe(true);
    expect(second).toBe(false);

    const row = (await ctx.db('grievances').where({ id: g.id }).first()) as any;
    expect(row.level).toBe(2);
  });

  it('survives a restart: keys persist, re-run does not re-escalate', async () => {
    const g = await createGrievance();
    await ctx.setClock('2026-01-13T19:00:00+05:30');
    await runEscalationSweep(ctx.db);

    // Simulate a restart: brand-new app/db handle over the same database.
    const { createApp } = await import('../../src/app.js');
    const app2 = createApp(ctx.db);
    const res = await request(app2).get(`/api/grievances/${g.id}`).set(auth(ctx.tokens.admin));
    expect(res.status).toBe(200);
    expect((res.body.grievance as any).level).toBe(2);

    // Re-run sweep after "restart" -> still exactly one escalation.
    await runEscalationSweep(ctx.db);
    const keys = await ctx.db('idempotency_keys').where({ grievance_id: g.id }).select('action');
    expect(keys).toHaveLength(1);
  });

  it('writes an outbox notification and audit entry on escalation', async () => {
    const g = await createGrievance();
    await ctx.setClock('2026-01-13T19:00:00+05:30');
    await runEscalationSweep(ctx.db);

    const escalationNotifs = await ctx.db('notifications').where('type', 'escalation').count({ c: '*' });
    expect(Number(escalationNotifs[0].c)).toBeGreaterThanOrEqual(2);

    const audit = await ctx.db('audit_log').where({ entity_id: g.id, action: 'escalated' }).select('*');
    expect(audit.length).toBe(1);
  });
});
