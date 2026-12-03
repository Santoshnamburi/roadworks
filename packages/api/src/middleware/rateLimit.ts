import rateLimit, { type Store } from 'express-rate-limit';
import { createRequire } from 'module';
import type { Request, Response } from 'express';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';

/**
 * Rate limiting. When REDIS_URL is configured the limiter uses a Redis-backed
 * store so limits are shared across replicas; otherwise it falls back to the
 * in-process store (fine for single-node dev / tests).
 */

interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: string, ttl: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

/**
 * express-rate-limit v7 Store: increment(key) returns the running total and
 * the reset time. The window is captured at construction time (the same
 * pattern used by the reference Redis store adapters).
 */
class RedisRateLimitStore implements Store {
  constructor(
    private client: RedisLike,
    private windowMs: number,
  ) {}

  async get(key: string): Promise<{ totalHits: number; resetTime: Date } | undefined> {
    const raw = await this.client.get(`rl:${key}`);
    if (!raw) return undefined;
    const [totalHits, resetTime] = raw.split(':');
    return { totalHits: Number(totalHits), resetTime: new Date(Number(resetTime)) };
  }

  async increment(key: string): Promise<{ totalHits: number; resetTime: Date }> {
    const resetTime = Date.now() + this.windowMs;
    const raw = await this.client.get(`rl:${key}`);
    const current = raw ? Number(raw.split(':')[0]) : 0;
    const totalHits = current + 1;
    await this.client.set(`rl:${key}`, `${totalHits}:${resetTime}`, 'PX', this.windowMs);
    return { totalHits, resetTime: new Date(resetTime) };
  }

  async decrement(_key: string): Promise<void> {
    /* no-op for fixed window */
  }

  async resetKey(key: string): Promise<void> {
    await this.client.del(`rl:${key}`);
  }
}

function buildStore(windowMs: number): Store | undefined {
  if (!config.redisUrl) return undefined;
  try {
    // Redis is an optional dependency — loaded lazily so the app runs without
    // it installed. In a multi-replica deployment, set REDIS_URL to share limits.
    const require = createRequire(import.meta.url);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const redis = require('redis') as { createClient: (opts: unknown) => RedisLike };
    const client = redis.createClient({ url: config.redisUrl });
    return new RedisRateLimitStore(client, windowMs);
  } catch {
    logger.warn('REDIS_URL set but redis client unavailable — using in-process rate limiter');
    return undefined;
  }
}

function buildLimiter(windowMs: number, max: number) {
  // In tests the in-process limiter is shared across the whole worker and
  // would trip on legitimate login bursts; disable it for the test environment.
  if (config.env === 'test') {
    return (_req: Request, _res: Response, next: () => void) => next();
  }
  return rateLimit({
    max,
    windowMs,
    standardHeaders: true,
    legacyHeaders: false,
    store: buildStore(windowMs) as never,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({ error: 'too_many_requests', message: 'Too many requests, please slow down.' });
    },
  });
}

/** Strict limiter for authentication endpoints. */
export const authLimiter = buildLimiter(15 * 60_000, 20);
/** General API limiter. */
export const apiLimiter = buildLimiter(60_000, 120);
