import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';
import { config } from '../config.js';
import { metrics } from '../utils/metrics.js';

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({ error: 'not_found', message: `No route for ${req.method} ${req.path}` });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const status = err instanceof ApiError ? err.status : 500;
  const code = err instanceof ApiError ? err.code : 'internal_error';
  const message = err instanceof Error ? err.message : 'Internal server error';

  if (status >= 500) {
    metrics.httpErrors.inc({ method: req.method, route: req.route?.path ?? 'unmatched', status: String(status) });
    logger.error({ err, requestId: req.requestId, path: req.path }, 'request failed');
  } else {
    logger.warn({ err, requestId: req.requestId, path: req.path }, 'request rejected');
  }

  let details: unknown = undefined;
  if (err instanceof ApiError) details = err.details;
  else if (err instanceof ZodError) details = err.flatten();

  res.status(status).json({ error: code, message, details });
}

/** Wrap async route handlers so rejections reach the error handler. */
export function asyncHandler<T extends Request>(fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req as T, res, next).catch(next);
  };
}

export { config };
