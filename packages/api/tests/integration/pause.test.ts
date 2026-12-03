import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';
import { toISTDate } from '../../src/domain/calendar.js';

describe('SLA clock pause (integration)', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30'); // Friday morning
  });

  it('pauses for N working days and shifts the deadline by exactly N', async () => {
    // Create a grievance (Submitted, L1).
    const create = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Unpaid stage 2 bill', description: 'Bill unpaid 60 days.' });
    expect(create.status).toBe(201);
    const id = create.body.grievance.id as number;

    // Officer acknowledges -> resolve stage, resolve deadline = creation + 7wd.
    await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/review`).set(auth(ctx.tokens.l1));

    const before = (await ctx.db('grievances').where({ id }).first()) as any;
    const originalDeadline = before.sla_deadline_at as string;
    expect(toISTDate(new Date(originalDeadline))).toBe('2026-01-19'); // Fri +7wd (3rd Sat 17th is working)

    // Officer asks for information -> clock pauses.
    await request(ctx.app)
      .post(`/api/grievances/${id}/request-info`)
      .set(auth(ctx.tokens.l1))
      .send({ body: 'Please provide the bill copy.' });

    let row = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(row.status).toBe('Awaiting contractor');
    expect(row.pause_started_at).toBeTruthy();

    // Advance the clock by exactly 2 working days (Fri -> Tue).
    await ctx.setClock('2026-01-13T10:00:00+05:30');

    // Contractor replies -> clock resumes, deadline shifts by exactly 2.
    const reply = await request(ctx.app)
      .post(`/api/grievances/${id}/reply`)
      .set(auth(ctx.tokens.c1))
      .send({ body: 'Bill copy attached.' });
    expect(reply.status).toBe(200);
    expect(reply.body.pausedWorkingDays).toBe(2);
    expect(toISTDate(new Date(reply.body.newDeadline))).toBe('2026-01-21'); // +2wd from 19 Jan

    row = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(row.status).toBe('Under review');
    expect(row.paused_working_days).toBe(2);
    // Both original and current deadlines are preserved and distinct.
    expect(row.sla_deadline_original_at).toBe(originalDeadline);
    expect(row.sla_deadline_at).not.toBe(originalDeadline);
    expect(toISTDate(new Date(row.sla_deadline_at))).toBe('2026-01-21');
  });

  it('a same-day reply does not shift the deadline', async () => {
    const create = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Same day pause test', description: 'Test same-day pause.' });
    const id = create.body.grievance.id as number;
    await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${id}/review`).set(auth(ctx.tokens.l1));
    const before = (await ctx.db('grievances').where({ id }).first()) as any;
    const original = before.sla_deadline_at as string;

    await request(ctx.app).post(`/api/grievances/${id}/request-info`).set(auth(ctx.tokens.l1)).send({ body: 'Need docs.' });
    // Reply later the same working day.
    const reply = await request(ctx.app).post(`/api/grievances/${id}/reply`).set(auth(ctx.tokens.c1)).send({ body: 'Here you go.' });
    expect(reply.body.pausedWorkingDays).toBe(0);
    const after = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(after.sla_deadline_at).toBe(original);
  });
});
