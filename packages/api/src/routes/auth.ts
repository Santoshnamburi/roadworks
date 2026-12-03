import { Router } from 'express';
import { z } from 'zod';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { login, refresh, changePassword } from '../services/auth.js';

export function authRoutes(db: Knex): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(db);

  const loginSchema = z.object({
    username: z.string().min(1).max(120),
    password: z.string().min(1).max(200),
  });

  router.post(
    '/login',
    validate(loginSchema),
    asyncHandler(async (req, res) => {
      const { username, password } = req.body as { username: string; password: string };
      const tokens = await login(db, username, password);
      res.json(tokens);
    }),
  );

  const refreshSchema = z.object({ refreshToken: z.string().min(1) });
  router.post(
    '/refresh',
    validate(refreshSchema),
    asyncHandler(async (req, res) => {
      const { refreshToken } = req.body as { refreshToken: string };
      const tokens = await refresh(db, refreshToken);
      res.json(tokens);
    }),
  );

  const changeSchema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(200),
  });
  router.post(
    '/change-password',
    authenticate,
    validate(changeSchema),
    asyncHandler(async (req, res) => {
      const user = req.user!;
      const { currentPassword, newPassword } = req.body as { currentPassword: string; newPassword: string };
      await changePassword(db, user.id, currentPassword, newPassword);
      res.json({ ok: true });
    }),
  );

  router.get(
    '/me',
    authenticate,
    asyncHandler(async (req, res) => {
      const user = req.user!;
      res.json({ id: user.id, role: user.role, companyId: user.company_id, displayName: user.display_name });
    }),
  );

  return router;
}
