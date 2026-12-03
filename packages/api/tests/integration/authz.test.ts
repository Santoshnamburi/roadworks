import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';

describe('authorization & tenant isolation (security)', () => {
  let ctx: TestContext;
  let c1Grievance: number;
  let c2Grievance: number;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');

    c1Grievance = (await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'C1 grievance', description: 'C1 owns this.' }))
      .body.grievance.id as number;

    c2Grievance = (await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c2))
      .send({ packageId: 1, category: 'Payment delay', subject: 'C2 grievance', description: 'C2 owns this.' }))
      .body.grievance.id as number;
  });

  it('a contractor cannot read another company grievance (404, no leak)', async () => {
    const res = await request(ctx.app).get(`/api/grievances/${c2Grievance}`).set(auth(ctx.tokens.c1));
    expect(res.status).toBe(404);
  });

  it('a contractor only lists their own company grievances', async () => {
    const res = await request(ctx.app).get('/api/grievances').set(auth(ctx.tokens.c1));
    expect(res.status).toBe(200);
    const ids = res.body.grievances.map((g: { id: number }) => g.id);
    expect(ids).toContain(c1Grievance);
    expect(ids).not.toContain(c2Grievance);
  });

  it('a contractor cannot reach admin endpoints', async () => {
    const res = await request(ctx.app).get('/api/admin/users').set(auth(ctx.tokens.c1));
    expect(res.status).toBe(403);
  });

  it('a contractor cannot acknowledge/resolve a grievance', async () => {
    const ack = await request(ctx.app).post(`/api/grievances/${c1Grievance}/acknowledge`).set(auth(ctx.tokens.c1));
    expect(ack.status).toBe(403);
    const resolve = await request(ctx.app).post(`/api/grievances/${c1Grievance}/resolve`).set(auth(ctx.tokens.c1)).send({ reply: 'x' });
    expect(resolve.status).toBe(403);
  });

  it('an unauthenticated request is rejected', async () => {
    const res = await request(ctx.app).get('/api/grievances');
    expect(res.status).toBe(401);
  });

  it('a tampered/invalid token is rejected', async () => {
    const res = await request(ctx.app).get('/api/grievances').set(auth('not.a.real.token'));
    expect(res.status).toBe(401);
  });

  it('an officer cannot act on a grievance not assigned to them', async () => {
    // l2 is not the assigned officer (l1 is) -> forbidden to acknowledge.
    const res = await request(ctx.app).post(`/api/grievances/${c1Grievance}/acknowledge`).set(auth(ctx.tokens.l2));
    expect(res.status).toBe(403);
  });

  it('input validation rejects bad payloads', async () => {
    const res = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Not a real category', subject: 'x', description: 'y' });
    expect(res.status).toBe(400);
  });
});
