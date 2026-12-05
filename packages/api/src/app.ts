import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import type { Knex } from 'knex';
import { requestIdMiddleware } from './middleware/requestId.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authLimiter, apiLimiter } from './middleware/rateLimit.js';
import { authRoutes } from './routes/auth.js';
import { grievanceRoutes } from './routes/grievances.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { adminRoutes } from './routes/admin.js';
import { notificationRoutes } from './routes/notifications.js';
import { exportRoutes } from './routes/export.js';
import { healthRoutes } from './routes/health.js';
import { metrics } from './utils/metrics.js';

export function createApp(db: Knex): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use(requestIdMiddleware);

  // Metrics + health are unauthenticated (orchestrator probes): /healthz,
  // /readyz, /metrics.
  app.use(healthRoutes(db));

  // Auth endpoints get the strict limiter; everything else the general one.
  app.use('/api/auth', authLimiter, authRoutes(db));
  app.use('/api', apiLimiter);

  app.use('/api/grievances', grievanceRoutes(db));
  app.use('/api/dashboard', dashboardRoutes(db));
  app.use('/api/notifications', notificationRoutes(db));
  app.use('/api/export', exportRoutes(db));
  app.use('/api/admin', adminRoutes(db));

  // request counter
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.on('finish', () => {
      const route = req.route?.path ?? 'unmatched';
      metrics.httpRequests.inc({ method: req.method, route, status: String(res.statusCode) });
    });
    next();
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
