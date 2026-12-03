import { randomUUID } from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { requestLogger } from '../utils/logger.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
    }
  }
}

/** Attach a request id to every request and echo it in the response header. */
export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  req.requestId = (req.headers['x-request-id'] as string) || randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  (req as Request & { log: ReturnType<typeof requestLogger> }).log = requestLogger(req.requestId);
  next();
}
