import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';

describe('status transitions (integration)', () => {
  let ctx: TestContext;
  let id: number;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
    const create = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Transition test', description: 'Testing transitions.' });
    id = create.body.grievance.id as number;
  });

  it('valid path Submitted -> Acknowledged -> Under review -> Resolved -> Closed', async () => {
    expect((await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1))).status).toBe(200);
    expect((await request(ctx.app).post(`/api/grievances/${id}/review`).set(auth(ctx.tokens.l1))).status).toBe(200);
    expect((await request(ctx.app).post(`/api/grievances/${id}/resolve`).set(auth(ctx.tokens.l1)).send({ reply: 'Fixed.' })).status).toBe(200);
    expect((await request(ctx.app).post(`/api/grievances/${id}/close`).set(auth(ctx.tokens.c1))).status).toBe(200);

    const row = (await ctx.db('grievances').where({ id }).first()) as any;
    expect(row.status).toBe('Closed');
  });

  it('resolving a Submitted (un-acknowledged) grievance is rejected', async () => {
    const res = await request(ctx.app).post(`/api/grievances/${id}/resolve`).set(auth(ctx.tokens.l1)).send({ reply: 'x' });
    expect(res.status).toBe(409);
  });

  it('closing a Submitted grievance is rejected', async () => {
    const res = await request(ctx.app).post(`/api/grievances/${id}/close`).set(auth(ctx.tokens.c1));
    expect(res.status).toBe(409);
  });

  it('reopening a Submitted grievance is rejected', async () => {
    const res = await request(ctx.app).post(`/api/grievances/${id}/reopen`).set(auth(ctx.tokens.c1)).send({ reason: 'Dispute' });
    expect(res.status).toBe(409);
  });

  it('double-acknowledging is rejected', async () => {
    expect((await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1))).status).toBe(200);
    const second = await request(ctx.app).post(`/api/grievances/${id}/acknowledge`).set(auth(ctx.tokens.l1));
    // Acknowledged -> Acknowledged is not a valid transition.
    expect([409]).toContain(second.status);
  });
});
