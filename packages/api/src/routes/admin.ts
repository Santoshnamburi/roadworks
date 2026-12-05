import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { setTestClock, resetTestClock, getNow } from '../services/clock.js';
import { getSettings, setAllVariants, VARIANTS, type VariantKey } from '../services/settings.js';
import { invalidateCache } from '../services/calendarData.js';
import { writeAudit, listAudit } from '../services/audit.js';
import { config } from '../config.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/errors.js';
import { insertReturningId } from '../db/helpers.js';

export function adminRoutes(db: Knex): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(db);
  router.use(authenticate, requireRole('admin'));

  // ------------------------------------------------------------ test clock
  const clockSchema = z.object({ now: z.string().datetime().or(z.string().min(1)) });
  router.put(
    '/test-clock',
    validate(clockSchema),
    asyncHandler(async (req, res) => {
      const now = new Date(req.body.now);
      if (Number.isNaN(now.getTime())) throw badRequest('Invalid datetime');
      await setTestClock(db, now);
      res.json({ ok: true, now: now.toISOString() });
    }),
  );

  router.delete(
    '/users/:id',
    asyncHandler(async (req, res) => {
      const userId = Number(req.params.id);
      if (!Number.isInteger(userId) || userId < 1) throw badRequest('Invalid user id');
      if (userId === req.user!.id) throw forbidden('You cannot delete your own account');

      const user = await db('users').where({ id: userId }).first();
      if (!user) throw notFound('User not found');
      if (user.role === 'admin' && user.active) {
        const activeAdmins = await db('users').where({ role: 'admin', active: true }).count<{ count: number | string }>({ count: '*' }).first();
        if (Number(activeAdmins?.count ?? 0) <= 1) throw conflict('The last active administrator cannot be deleted');
      }

      // Historical records must keep their actor and routing references intact.
      const referenceChecks = await Promise.all([
        db('routing_rules').where('level1_user_id', userId).orWhere('level2_user_id', userId).orWhere('level3_user_id', userId).first(),
        db('leave_records').where('user_id', userId).orWhere('alternate_user_id', userId).first(),
        db('grievances').where('officer_level1_id', userId).orWhere('officer_level2_id', userId).orWhere('officer_level3_id', userId).orWhere('officer_id', userId).first(),
        db('grievance_messages').where('author_id', userId).first(),
        db('notes').where('author_id', userId).first(),
        db('attachments').where('uploader_id', userId).first(),
        db('notifications').where('recipient_id', userId).first(),
        db('audit_log').where('actor_id', userId).first(),
      ]);
      if (referenceChecks.some(Boolean)) {
        throw conflict('This user has history or assignments and cannot be deleted. Deactivate the account instead.');
      }

      await db.transaction(async (trx) => {
        await trx('refresh_tokens').where({ user_id: userId }).delete();
        await trx('users').where({ id: userId }).delete();
      });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/test-clock/reset',
    asyncHandler(async (req, res) => {
      await resetTestClock(db);
      res.json({ ok: true, now: (await getNow(db)).toISOString() });
    }),
  );

  router.get(
    '/test-clock',
    asyncHandler(async (_req, res) => {
      res.json({ enabled: config.testClockEnabled, now: (await getNow(db)).toISOString() });
    }),
  );

  // -------------------------------------------------------------- variants
  router.get(
    '/variants',
    asyncHandler(async (_req, res) => {
      const settings = await getSettings(db);
      res.json({
        variants: VARIANTS.map((v) => ({
          key: v.key,
          label: v.label,
          description: v.description,
          enabled: settings[v.key] === 'true',
        })),
      });
    }),
  );

  const variantsSchema = z.object({
    variantA_highValueSkip: z.boolean().optional(),
    variantB_workingHours: z.boolean().optional(),
    variantC_singleReopen: z.boolean().optional(),
    variantD_officerLeave: z.boolean().optional(),
  });
  router.put(
    '/variants',
    validate(variantsSchema),
    asyncHandler(async (req, res) => {
      await setAllVariants(db, req.body as Partial<Record<VariantKey, boolean>>);
      const settings = await getSettings(db);
      res.json({
        variants: VARIANTS.map((v) => ({
          key: v.key,
          label: v.label,
          enabled: settings[v.key] === 'true',
        })),
      });
    }),
  );

  // ------------------------------------------------------------- users
  const userSchema = z.object({
    username: z.string().min(2).max(80),
    displayName: z.string().min(1).max(120),
    email: z.string().email(),
    role: z.enum(['contractor', 'level1', 'level2', 'level3', 'admin']),
    password: z.string().min(8).max(200),
    companyId: z.coerce.number().int().positive().nullable().optional(),
  });

  router.get(
    '/users',
    asyncHandler(async (_req, res) => {
      const users = await db('users').select('id', 'username', 'display_name', 'email', 'role', 'company_id', 'active', 'created_at').orderBy('id');
      res.json({ users });
    }),
  );

  router.post(
    '/users',
    validate(userSchema),
    asyncHandler(async (req, res) => {
      const b = req.body as z.infer<typeof userSchema>;
      const hash = await bcrypt.hash(b.password, 10);
      const id = await insertReturningId(db, 'users', {
        username: b.username,
        display_name: b.displayName,
        email: b.email,
        role: b.role,
        company_id: b.companyId ?? null,
        password_hash: hash,
        active: true,
        created_at: new Date().toISOString(),
      });
      res.status(201).json({ id });
    }),
  );

  router.put(
    '/users/:id',
    asyncHandler(async (req, res) => {
      const b = req.body as Record<string, unknown>;
      const updates: Record<string, unknown> = {};
      if (b.username !== undefined) updates.username = b.username;
      if (b.displayName !== undefined) updates.display_name = b.displayName;
      if (b.email !== undefined) updates.email = b.email;
      if (b.role !== undefined) updates.role = b.role;
      if (b.companyId !== undefined) updates.company_id = b.companyId;
      if (b.active !== undefined) updates.active = b.active;
      if (b.password) updates.password_hash = await bcrypt.hash(b.password as string, 10);
      await db('users').where({ id: Number(req.params.id) }).update(updates);
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------- packages
  router.get('/packages', asyncHandler(async (_req, res) => {
    res.json({ packages: await db('packages').select('*').orderBy('code') });
  }));

  const pkgSchema = z.object({
    code: z.string().min(2).max(40),
    name: z.string().min(1).max(120),
    description: z.string().max(1000).nullable().optional(),
  });
  router.post(
    '/packages',
    validate(pkgSchema),
    asyncHandler(async (req, res) => {
      const id = await insertReturningId(db, 'packages', {
        code: req.body.code,
        name: req.body.name,
        description: req.body.description ?? null,
        created_at: new Date().toISOString(),
      });
      res.status(201).json({ id });
    }),
  );

  // -------------------------------------------------------- routing rules
  router.get('/routing-rules', asyncHandler(async (_req, res) => {
    res.json({ routingRules: await db('routing_rules').select('*').orderBy('id') });
  }));

  const routingSchema = z.object({
    category: z.enum(['Payment delay', 'RFI or inspection delay', 'Drawing approval delay', 'Land or site hindrance', 'Utility shifting', 'Extension of time', 'Other']).nullable(),
    packageId: z.coerce.number().int().positive(),
    level1UserId: z.coerce.number().int().positive().nullable().optional(),
    level2UserId: z.coerce.number().int().positive().nullable().optional(),
    level3UserId: z.coerce.number().int().positive().nullable().optional(),
  });
  router.post(
    '/routing-rules',
    validate(routingSchema),
    asyncHandler(async (req, res) => {
      const b = req.body as z.infer<typeof routingSchema>;
      const id = await insertReturningId(db, 'routing_rules', {
        category: b.category,
        package_id: b.packageId,
        level1_user_id: b.level1UserId ?? null,
        level2_user_id: b.level2UserId ?? null,
        level3_user_id: b.level3UserId ?? null,
        created_at: new Date().toISOString(),
      });
      invalidateCache();
      res.status(201).json({ id });
    }),
  );

  router.put(
    '/routing-rules/:id',
    validate(routingSchema.partial()),
    asyncHandler(async (req, res) => {
      const b = req.body as Partial<z.infer<typeof routingSchema>>;
      const updates: Record<string, unknown> = {};
      if (b.category !== undefined) updates.category = b.category;
      if (b.packageId !== undefined) updates.package_id = b.packageId;
      if (b.level1UserId !== undefined) updates.level1_user_id = b.level1UserId;
      if (b.level2UserId !== undefined) updates.level2_user_id = b.level2UserId;
      if (b.level3UserId !== undefined) updates.level3_user_id = b.level3UserId;
      await db('routing_rules').where({ id: Number(req.params.id) }).update(updates);
      invalidateCache();
      res.json({ ok: true });
    }),
  );

  // ----------------------------------------------------------- holidays
  router.get('/holidays', asyncHandler(async (_req, res) => {
    res.json({ holidays: await db('holidays').select('*').orderBy('date') });
  }));

  const holidaySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().min(1).max(120) });
  router.post(
    '/holidays',
    validate(holidaySchema),
    asyncHandler(async (req, res) => {
      await db('holidays').insert({ date: req.body.date, name: req.body.name }).onConflict('date').ignore();
      invalidateCache();
      res.status(201).json({ ok: true });
    }),
  );

  router.delete(
    '/holidays/:id',
    asyncHandler(async (req, res) => {
      await db('holidays').where({ id: Number(req.params.id) }).delete();
      invalidateCache();
      res.json({ ok: true });
    }),
  );

  // ------------------------------------------------------------ leave (Variant D)
  router.get('/leave-records', asyncHandler(async (_req, res) => {
    res.json({ leaveRecords: await db('leave_records').select('*').orderBy('id') });
  }));

  const leaveSchema = z.object({
    userId: z.coerce.number().int().positive(),
    fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    alternateUserId: z.coerce.number().int().positive(),
    reason: z.string().max(200).nullable().optional(),
  });
  router.post(
    '/leave-records',
    validate(leaveSchema),
    asyncHandler(async (req, res) => {
      const b = req.body as z.infer<typeof leaveSchema>;
      const id = await insertReturningId(db, 'leave_records', {
        user_id: b.userId,
        from_date: b.fromDate,
        to_date: b.toDate,
        alternate_user_id: b.alternateUserId,
        reason: b.reason ?? null,
        created_at: new Date().toISOString(),
      });
      invalidateCache();
      res.status(201).json({ id });
    }),
  );

  // ------------------------------------------------------------ audit log
  router.get(
    '/audit-log',
    asyncHandler(async (req, res) => {
      const entityType = req.query.entityType as string | undefined;
      const entityId = req.query.entityId ? Number(req.query.entityId) : undefined;
      const limit = req.query.limit ? Math.min(Number(req.query.limit), 500) : 200;
      const entries = await listAudit(db, { entityType, entityId, limit });
      res.json({ auditLog: entries });
    }),
  );

  return router;
}
