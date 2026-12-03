import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';

describe('duplicate detection (integration)', () => {
  let ctx: TestContext;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
  });

  const submit = (subject: string, link?: number) =>
    request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({
        packageId: 1,
        category: 'Payment delay',
        subject,
        description: 'A grievance about a payment delay.',
        linkToGrievanceId: link,
      });

  it('surfaces an earlier grievance instead of creating a duplicate', async () => {
    const first = await submit('Bill unpaid for 60 days');
    expect(first.status).toBe(201);

    const second = await submit('Bill unpaid for 60 days'); // identical subject
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('conflict');
    expect(second.body.details.duplicate.reference).toBe(first.body.grievance.reference);
  });

  it('allows linking to the earlier grievance instead of duplicating', async () => {
    const first = await submit('RFI inspection not done');
    expect(first.status).toBe(201);

    const linked = await submit('RFI inspection not done', first.body.grievance.id);
    expect(linked.status).toBe(201);

    const links = await ctx.db('grievance_links').where({ grievance_id: linked.body.grievance.id }).select('*');
    expect(links).toHaveLength(1);
    expect(links[0].linked_grievance_id).toBe(first.body.grievance.id);
  });

  it('similar (not identical) subject within 30 days is flagged', async () => {
    await submit('Payment delay for stage 2 bill');
    const similar = await submit('Payment delay for stage 2 bill invoice');
    expect(similar.status).toBe(409);
  });

  it('a different category is not a duplicate', async () => {
    await submit('Payment delay for stage 2 bill');
    const res = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'RFI or inspection delay', subject: 'Payment delay for stage 2 bill', description: 'A different category grievance.' });
    expect(res.status).toBe(201);
  });

  it('a different contractor company is not a duplicate', async () => {
    await submit('Payment delay for stage 2 bill');
    const res = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c2))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Payment delay for stage 2 bill', description: 'A different category grievance.' });
    expect(res.status).toBe(201);
  });
});
