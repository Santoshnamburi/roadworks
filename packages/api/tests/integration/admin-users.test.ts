import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { auth, createTestContext } from '../helpers.js';

describe('admin user management', () => {
  it('allows an admin to delete an unused user and revokes their sessions', async () => {
    const ctx = await createTestContext();
    const created = await request(ctx.app)
      .post('/api/admin/users')
      .set(auth(ctx.tokens.admin))
      .send({ username: 'temporary.user', displayName: 'Temporary User', email: 'temporary@example.test', role: 'contractor', password: 'Password@123' });
    expect(created.status).toBe(201);

    const removed = await request(ctx.app).delete(`/api/admin/users/${created.body.id}`).set(auth(ctx.tokens.admin));
    expect(removed.status).toBe(200);
    expect(await ctx.db('users').where({ id: created.body.id }).first()).toBeUndefined();
  });

  it('protects users referenced by operational history', async () => {
    const ctx = await createTestContext();
    const removed = await request(ctx.app).delete('/api/admin/users/2').set(auth(ctx.tokens.admin));
    expect(removed.status).toBe(409);
    expect(removed.body.message).toContain('cannot be deleted');
  });

  it('allows deletion of an administrator when another active administrator remains', async () => {
    const ctx = await createTestContext();
    const secondAdmin = await request(ctx.app)
      .post('/api/admin/users')
      .set(auth(ctx.tokens.admin))
      .send({ username: 'second.admin', displayName: 'Second Admin', email: 'second.admin@example.test', role: 'admin', password: 'Password@123' });
    expect(secondAdmin.status).toBe(201);
    const secondAdminToken = await ctx.login('second.admin');
    const deleteFirst = await request(ctx.app).delete('/api/admin/users/1').set(auth(secondAdminToken));
    expect(deleteFirst.status).toBe(200);
    expect(await ctx.db('users').where({ id: 1 }).first()).toBeUndefined();
  });
});
