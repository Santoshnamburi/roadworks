import { Router } from 'express';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { getDashboard } from '../services/dashboard.js';

export function dashboardRoutes(db: Knex): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(db);
  router.use(authenticate);

  router.get(
    '/',
    requireRole('admin', 'level1', 'level2', 'level3'),
    asyncHandler(async (req, res) => {
      // Officers see the whole-org dashboard; admins can scope by company.
      const companyId =
        req.user!.role === 'admin' && req.query.companyId
          ? Number(req.query.companyId)
          : undefined;
      const data = await getDashboard(db, { companyId });
      res.json(data);
    }),
  );

  return router;
}
