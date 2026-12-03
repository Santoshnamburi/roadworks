import { Router } from 'express';
import type { Knex } from 'knex';
import { asyncHandler } from '../middleware/errorHandler.js';
import { config } from '../config.js';
import { renderMetrics } from '../utils/metrics.js';

/**
 * Health checks for containers/orchestrators:
 *  - /healthz  liveness (process is up)
 *  - /readyz   readiness (database reachable)
 *  - /metrics  Prometheus metrics
 */
export function healthRoutes(db: Knex): Router {
  const router = Router();

  router.get('/healthz', (_req, res) => {
    res.json({ status: 'alive' });
  });

  router.get(
    '/readyz',
    asyncHandler(async (_req, res) => {
      try {
        await db.raw('SELECT 1');
        res.json({ status: 'ready' });
      } catch {
        res.status(503).json({ status: 'not_ready', reason: 'database unreachable' });
      }
    }),
  );

  router.get(
    '/metrics',
    asyncHandler(async (_req, res) => {
      if (!config.metricsEnabled) {
        res.status(404).json({ error: 'metrics_disabled' });
        return;
      }
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      res.send(await renderMetrics());
    }),
  );

  return router;
}
