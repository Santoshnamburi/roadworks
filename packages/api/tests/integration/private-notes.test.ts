import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createTestContext, auth, type TestContext } from '../helpers.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

describe('private-note & internal-attachment isolation (security)', () => {
  let ctx: TestContext;
  let grievanceId: number;

  beforeEach(async () => {
    ctx = await createTestContext();
    await ctx.setClock('2026-01-09T10:00:00+05:30');
    const create = await request(ctx.app)
      .post('/api/grievances')
      .set(auth(ctx.tokens.c1))
      .send({ packageId: 1, category: 'Payment delay', subject: 'Isolated grievance', description: 'For isolation tests.' });
    grievanceId = create.body.grievance.id as number;
    await request(ctx.app).post(`/api/grievances/${grievanceId}/acknowledge`).set(auth(ctx.tokens.l1));
    await request(ctx.app).post(`/api/grievances/${grievanceId}/review`).set(auth(ctx.tokens.l1));
  });

  it('officer adds an internal note visible only to officers', async () => {
    await request(ctx.app)
      .post(`/api/grievances/${grievanceId}/notes`)
      .set(auth(ctx.tokens.l1))
      .send({ body: 'INTERNAL: do not tell the contractor about the pending audit.' });

    const officerView = await request(ctx.app).get(`/api/grievances/${grievanceId}`).set(auth(ctx.tokens.l1));
    expect(officerView.status).toBe(200);
    expect(officerView.body.notes).toHaveLength(1);
    expect(officerView.body.notes[0].body).toContain('INTERNAL');

    const contractorView = await request(ctx.app).get(`/api/grievances/${grievanceId}`).set(auth(ctx.tokens.c1));
    expect(contractorView.status).toBe(200);
    expect(contractorView.body.notes).toHaveLength(0); // stripped entirely
    // And the raw payload must not contain the note text anywhere.
    expect(JSON.stringify(contractorView.body)).not.toContain('INTERNAL');
  });

  it('contractor cannot fetch an internal attachment (404, no existence leak)', async () => {
    const up = await request(ctx.app)
      .post(`/api/grievances/${grievanceId}/attachments`)
      .set(auth(ctx.tokens.l1))
      .field('visibility', 'internal')
      .attach('file', PDF, 'internal.pdf');
    expect(up.status).toBe(201);
    const attachmentId = up.body.id as number;

    // Officer can fetch it.
    const officerGet = await request(ctx.app)
      .get(`/api/grievances/${grievanceId}/attachments/${attachmentId}`)
      .set(auth(ctx.tokens.l1));
    expect(officerGet.status).toBe(200);

    // Contractor is refused with 404 (not 403) so existence is not leaked.
    const contractorGet = await request(ctx.app)
      .get(`/api/grievances/${grievanceId}/attachments/${attachmentId}`)
      .set(auth(ctx.tokens.c1));
    expect(contractorGet.status).toBe(404);
  });

  it('contractor export contains no internal notes or attachments', async () => {
    await request(ctx.app)
      .post(`/api/grievances/${grievanceId}/notes`)
      .set(auth(ctx.tokens.l1))
      .send({ body: 'SECRET-NOTE-TOKEN-XYZ' });

    const exportRes = await request(ctx.app).get('/api/export/grievances').set(auth(ctx.tokens.c1));
    expect(exportRes.status).toBe(200);
    expect(exportRes.text).not.toContain('SECRET-NOTE-TOKEN-XYZ');
    expect(exportRes.text).not.toContain('notes');
  });

  it('a contractor cannot add an internal attachment', async () => {
    const up = await request(ctx.app)
      .post(`/api/grievances/${grievanceId}/attachments`)
      .set(auth(ctx.tokens.c1))
      .field('visibility', 'internal')
      .attach('file', PDF, 'evil.pdf');
    expect(up.status).toBe(403);
  });
});
