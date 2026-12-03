import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';

const createGrievance = (ctx: TestContext, subject: string) =>
  request(ctx.app)
    .post('/api/grievances')
    .set(auth(ctx.tokens.c1))
    .send({ packageId: 1, category: 'Payment delay', subject, description: 'Created for the audit immutability test.' });

describe('audit trail immutability (integration)', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
  });

  it('records a creation audit entry', async () => {
    await createGrievance(ctx, 'Audit me');
    const entries = await ctx.db('audit_log').where({ action: 'created' }).select('*');
    expect(entries.length).toBe(1);
    expect(entries[0].actor_role).toBe('contractor');
    expect(entries[0].entity_type).toBe('grievance');
  });

  it('the database rejects UPDATE on the audit log', async () => {
    await createGrievance(ctx, 'Audit immutability');
    const entry = (await ctx.db('audit_log').where({ action: 'created' }).first()) as any;
    expect(entry).toBeTruthy();
    await expect(
      ctx.db('audit_log').where({ id: entry.id }).update({ action: 'tampered' }),
    ).rejects.toThrow();
  });

  it('the database rejects DELETE on the audit log', async () => {
    await createGrievance(ctx, 'Audit delete');
    const entry = (await ctx.db('audit_log').where({ action: 'created' }).first()) as any;
    expect(entry).toBeTruthy();
    await expect(
      ctx.db('audit_log').where({ id: entry.id }).delete(),
    ).rejects.toThrow();
  });

  it('there is no API path to modify the audit log', async () => {
    // No PUT/DELETE/PATCH route is registered for audit entries.
    const put = await request(ctx.app).put('/api/admin/audit-log').set(auth(ctx.tokens.admin)).send({});
    expect([404, 405]).toContain(put.status);
    const del = await request(ctx.app).delete('/api/admin/audit-log/1').set(auth(ctx.tokens.admin));
    expect([404, 405]).toContain(del.status);
  });
});
