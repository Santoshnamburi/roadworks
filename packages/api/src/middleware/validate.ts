import type { Request, Response, NextFunction } from 'express';
import { ZodSchema } from 'zod';
import { badRequest } from '../utils/errors.js';

/** Strip control characters (a basic XSS/injection hygiene step) from strings. */
function sanitizeStrings<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/[\u0000-\u001f\u007f]/g, '') as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeStrings(v)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeStrings(v);
    return out as unknown as T;
  }
  return value;
}

/** Validate + sanitise a body/query against a zod schema. */
export function validate<T>(schema: ZodSchema<T>, source: 'body' | 'query' = 'body') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(badRequest('Validation failed', result.error.flatten()));
      return;
    }
    req[source] = sanitizeStrings(result.data);
    next();
  };
}
