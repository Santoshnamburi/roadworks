import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';
import { runEscalationSweep } from '../../src/services/escalation.js';
import { toISTDate } from '../../src/domain/calendar.js';

/**
 * End-to-end verification of the Section 8 hand-off scenario, driven through
 * the real HTTP API against the full stack (app + database + escalation worker
 * invoked in-process, exactly as the background loop does).
 */
describe('E2E — Section 8 self-verification scenario', () => {
  it('1. Friday 17:00 raise, next Monday a holiday -> deadline from correct day', async () => {
    const ctx = await createTestContext({ withHoliday: '2026-01-12' }); // Monday holiday
    await ctx.setClock('2026-01-09T17:00:00+05:30'); // Friday 17:00 IST

    const res = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Friday raise with Monday holiday', description: 'Verify SLA anchors past the Monday holiday.' });
    expect(res.status).toBe(201);
    const g = res.body.grievance as any;
    // Anchor Fri 9 Jan; +2wd skipping Sat/Sun/Mon-holiday -> Tue 13 (1), Wed 14 (2).
    expect(toISTDate(new Date(g.slaDeadlineOriginalAt))).toBe('2026-01-14');
  });

  it('2. Pause 2 working days, reply -> deadline moves by exactly 2, both shown', async () => {
    const ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');

    const create = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Pause scenario', description: 'Pause for 2 working days.' });
    const id = create.body.grievance.id as number;

    await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/review`).set(auth(ctx.tokens.l1));
    // The "original" deadline is the resolve deadline set on acknowledge (Fri +7wd = 19 Jan).
    const original = (await request(ctx.app).get(`/api/grievances/${id}`).set(auth(ctx.tokens.c1))).body.grievance.slaDeadlineAt as string;
    await request(ctx.app).post(`/api/grievances/${id}/request-info`).set(auth(ctx.tokens.l1)).send({ body: 'Send the bill.' });

    await ctx.setClock('2026-01-13T10:00:00+05:30'); // +2 working days
    const reply = await request(ctx.app).post(`/api/grievances/${id}/reply`).set(auth(ctx.tokens.c1)).send({ body: 'Bill sent.' });
    expect(reply.body.pausedWorkingDays).toBe(2);

    const view = await request(ctx.app).get(`/api/grievances/${id}`).set(auth(ctx.tokens.c1));
    const g = view.body.grievance as any;
    // Both the original and the current deadline are displayed and differ.
    expect(g.slaDeadlineOriginalAt).toBe(original);
    expect(g.slaDeadlineAt).not.toBe(original);
    expect(toISTDate(new Date(g.slaDeadlineAt))).toBe('2026-01-21');
  });

  it('3. Jump past deadline, restart worker, jump again -> exactly one escalation per level', async () => {
    const ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');

    const create = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Escalation scenario', description: 'Escalate across restart.' });
    const id = create.body.grievance.id as number;

    // Jump past the L1 deadline and run the sweep (worker run #1).
    await ctx.setClock('2026-01-13T19:00:00+05:30');
    await runEscalationSweep(ctx.db);

    // "Restart": a fresh app instance over the same DB, then jump & sweep again.
    const { createApp } = await import('../../src/app.js');
    void createApp(ctx.db);
    await ctx.setClock(new Date(new Date((await ctx.db('grievances').where({ id }).first()).sla_deadline_at as string).getTime() + 86400_000).toISOString());
    await runEscalationSweep(ctx.db);

    // One more sweep at the same clock to prove idempotency.
    await runEscalationSweep(ctx.db);

    const keys = await ctx.db('idempotency_keys').where({ grievance_id: id }).select('action');
    // Exactly one escalation per level: one escalate_L2 and one escalate_L3,
    // no duplicates despite the restart and repeated sweeps.
    const actions = keys.map((k: any) => k.action);
    expect(actions.filter((a: string) => a === 'escalate_L2')).toHaveLength(1);
    expect(actions.filter((a: string) => a === 'escalate_L3')).toHaveLength(1);
    expect(keys).toHaveLength(2);
    const row = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(row.level).toBe(3);
  });

  it('4. Contractor cross-tenant access + internal note fetch are refused', async () => {
    const ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');

    // c2's grievance.
    const c2g = (await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c2))
      .send({ packageId: 1, category: 'Payment delay', subject: 'C2 private', description: 'C2 grievance.' })).body.grievance.id as number;

    // c1 tries to read c2's grievance -> 404.
    const cross = await request(ctx.app).get(`/api/grievances/${c2g}`).set(auth(ctx.tokens.c1));
    expect(cross.status).toBe(404);

    // c1 tries to fetch a note on their OWN grievance that is internal -> still stripped.
    const own = (await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'C1 own note test', description: 'C1 grievance.' })).body.grievance.id as number;
    await request(ctx.app).post(`/api/grievances/${own}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${own}/review`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${own}/notes`).set(auth(ctx.tokens.l1)).send({ body: 'TOP-SECRET-INTERNAL' });

    const view = await request(ctx.app).get(`/api/grievances/${own}`).set(auth(ctx.tokens.c1));
    expect(view.body.notes).toHaveLength(0);
    expect(JSON.stringify(view.body)).not.toContain('TOP-SECRET-INTERNAL');
  });

  it('5. The app boots from a clean DB with migrations + seed and serves requests', async () => {
    const ctx = await createTestContext();
    const health = await request(ctx.app).get('/healthz');
    expect(health.status).toBe(200);
    const ready = await request(ctx.app).get('/readyz');
    expect(ready.status).toBe(200);
    // Seed-equivalent: a contractor can log in and list grievances.
    const me = await request(ctx.app).get('/api/auth/me').set(auth(ctx.tokens.c1));
    expect(me.status).toBe(200);
    expect(me.body.role).toBe('contractor');
  });
});
