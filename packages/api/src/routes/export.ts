import { Router } from 'express';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { buildRegisterExport } from '../services/export.js';

export function exportRoutes(db: Knex): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(db);
  router.use(authenticate);

  // Grievance register export (CSV — opens in Excel). Private fields are
  // stripped based on the caller's role by the service.
  router.get(
    '/grievances',
    asyncHandler(async (req, res) => {
      const csv = await buildRegisterExport(db, req.user!);
      res
        .setHeader('Content-Type', 'text/csv; charset=utf-8')
        .setHeader('Content-Disposition', 'attachment; filename="grievance-register.csv"')
        .send(csv);
    }),
  );

  return router;
}
