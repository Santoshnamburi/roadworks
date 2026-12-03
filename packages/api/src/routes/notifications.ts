import { Router } from 'express';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { createAuthMiddleware } from '../middleware/auth.js';
import { listNotifications } from '../services/notifications.js';

export function notificationRoutes(db: Knex): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(db);
  router.use(authenticate);

  // In-app notifications (the outbox is the durable source; this reads it).
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const limit = req.query.limit ? Math.min(Number(req.query.limit), 200) : 50;
      const items = await listNotifications(db, req.user!.id, limit);
      res.json({ notifications: items });
    }),
  );

  return router;
}
