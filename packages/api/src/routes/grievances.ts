import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import {
  createGrievance,
  getGrievanceForUser,
  listGrievances,
  acknowledgeGrievance,
  startReview,
  requestInformation,
  contractorReply,
  resolveGrievance,
  closeGrievance,
  reopenGrievance,
} from '../services/grievances.js';
import { saveAttachment, getAttachmentForUser } from '../services/attachments.js';
import { writeAudit } from '../services/audit.js';
import { getNow } from '../services/clock.js';
import { config } from '../config.js';
import { badRequest, forbidden } from '../utils/errors.js';
import { CATEGORIES } from '../domain/types.js';
import { insertReturningId } from '../db/helpers.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 5 },
});

export function grievanceRoutes(db: Knex): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(db);

  router.use(authenticate);

  // Package reference list (read-only, any authenticated role) — needed by the
  // grievance submission form and admin screens.
  router.get(
    '/packages',
    asyncHandler(async (_req, res) => {
      const packages = await db('packages').select('id', 'code', 'name').orderBy('code');
      res.json({ packages });
    }),
  );

  // ------------------------------------------------------------ list / create
  const listSchema = z.object({
    status: z.enum(['Submitted', 'Acknowledged', 'Under review', 'Awaiting contractor', 'Resolved', 'Closed', 'Reopened', 'Breached'] as const).optional(),
    category: z.enum(CATEGORIES).optional(),
    level: z.coerce.number().int().min(1).max(3).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  });

  router.get(
    '/',
    validate(listSchema, 'query'),
    asyncHandler(async (req, res) => {
      const filter = req.query as {
        status?: string;
        category?: string;
        level?: number;
        limit?: number;
        offset?: number;
      };
      const rows = await listGrievances(db, req.user!, filter);
      res.json({ grievances: rows });
    }),
  );

  const createSchema = z.object({
    packageId: z.coerce.number().int().positive(),
    category: z.enum(CATEGORIES),
    subject: z.string().min(3).max(300),
    description: z.string().min(5).max(5000),
    amount: z.coerce.number().positive().nullable().optional(),
    referenceNo: z.string().max(120).nullable().optional(),
    linkToGrievanceId: z.coerce.number().int().positive().nullable().optional(),
  });

  router.post(
    '/',
    requireRole('contractor'),
    validate(createSchema),
    asyncHandler(async (req, res) => {
      const id = await createGrievance(db, req.user!, req.body as never, req.requestId);
      const { grievance } = await getGrievanceForUser(db, req.user!, id);
      res.status(201).json({ grievance });
    }),
  );

  // --------------------------------------------------------------- read one
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const data = await getGrievanceForUser(db, req.user!, id);
      res.json(data);
    }),
  );

  // ---------------------------------------------------------------- actions
  router.post(
    '/:id/acknowledge',
    requireRole('level1', 'level2', 'level3', 'admin'),
    asyncHandler(async (req, res) => {
      await acknowledgeGrievance(db, req.user!, Number(req.params.id), req.requestId);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/:id/review',
    requireRole('level1', 'level2', 'level3', 'admin'),
    asyncHandler(async (req, res) => {
      await startReview(db, req.user!, Number(req.params.id), req.requestId);
      res.json({ ok: true });
    }),
  );

  const infoSchema = z.object({ body: z.string().min(1).max(5000) });
  router.post(
    '/:id/request-info',
    requireRole('level1', 'level2', 'level3', 'admin'),
    validate(infoSchema),
    asyncHandler(async (req, res) => {
      await requestInformation(db, req.user!, Number(req.params.id), req.body.body, req.requestId);
      res.json({ ok: true });
    }),
  );

  const replySchema = z.object({ body: z.string().min(1).max(5000) });
  router.post(
    '/:id/reply',
    requireRole('contractor'),
    validate(replySchema),
    asyncHandler(async (req, res) => {
      const result = await contractorReply(db, req.user!, Number(req.params.id), req.body.body, req.requestId);
      res.json(result);
    }),
  );

  const resolveSchema = z.object({ reply: z.string().min(1).max(5000) });
  router.post(
    '/:id/resolve',
    requireRole('level1', 'level2', 'level3', 'admin'),
    validate(resolveSchema),
    asyncHandler(async (req, res) => {
      await resolveGrievance(db, req.user!, Number(req.params.id), req.body.reply, req.requestId);
      res.json({ ok: true });
    }),
  );

  router.post(
    '/:id/close',
    requireRole('contractor'),
    asyncHandler(async (req, res) => {
      await closeGrievance(db, req.user!, Number(req.params.id), req.requestId);
      res.json({ ok: true });
    }),
  );

  const reopenSchema = z.object({ reason: z.string().min(3).max(1000) });
  router.post(
    '/:id/reopen',
    requireRole('contractor'),
    validate(reopenSchema),
    asyncHandler(async (req, res) => {
      await reopenGrievance(db, req.user!, Number(req.params.id), req.body.reason, req.requestId);
      res.json({ ok: true });
    }),
  );

  // -------------------------------------------------------------- internal notes
  const noteSchema = z.object({ body: z.string().min(1).max(5000) });
  router.post(
    '/:id/notes',
    requireRole('level1', 'level2', 'level3', 'admin'),
    validate(noteSchema),
    asyncHandler(async (req, res) => {
      const grievanceId = Number(req.params.id);
      const grievance = await db('grievances').where({ id: grievanceId }).first();
      if (!grievance) {
        res.status(404).json({ error: 'not_found', message: 'Grievance not found' });
        return;
      }
      if (req.user!.role !== 'admin' && grievance.officer_id !== req.user!.id) {
        throw forbidden('Only the assigned officer can add notes');
      }
      const now = await getNow(db);
      await db.transaction(async (trx) => {
        const noteId = await insertReturningId(trx, 'notes', {
          grievance_id: grievanceId,
          author_id: req.user!.id,
          body: req.body.body,
          created_at: now.toISOString(),
        });
        await writeAudit(
          trx,
          {
            actorId: req.user!.id,
            actorRole: req.user!.role,
            action: 'internal_note_added',
            entityType: 'grievance',
            entityId: grievanceId,
            newValue: { noteId },
          },
          now,
        );
      });
      res.status(201).json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------- attachments
  router.post(
    '/:id/attachments',
    requireRole('contractor', 'level1', 'level2', 'level3', 'admin'),
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) throw badRequest('No file uploaded');
      let visibility: 'public' | 'internal';
      if (req.user!.role === 'contractor') {
        // Contractors may only attach public evidence; an explicit request for
        // an internal attachment is refused outright.
        if (req.body && req.body.visibility === 'internal') {
          throw forbidden('Contractors can only add public attachments');
        }
        visibility = 'public';
      } else {
        visibility = (req.body && (req.body.visibility as 'public' | 'internal')) ?? 'internal';
      }
      const now = await getNow(db);
      const stored = await saveAttachment(
        db,
        req.user!,
        Number(req.params.id),
        req.file.originalname,
        req.file.mimetype,
        req.file.size,
        req.file.buffer,
        visibility,
        now,
      );
      res.status(201).json(stored);
    }),
  );

  router.get(
    '/:id/attachments/:attachmentId',
    asyncHandler(async (req, res) => {
      const file = await getAttachmentForUser(db, req.user!, Number(req.params.attachmentId));
      res.sendFile(file.path, {
        headers: {
          'Content-Disposition': `inline; filename="${encodeURIComponent(file.filename)}"`,
          'Content-Type': file.mimeType,
        },
      });
    }),
  );

  return router;
}

