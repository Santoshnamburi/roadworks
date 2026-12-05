import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();
dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env') });

function env(key: string, fallback = ''): string {
  const v = process.env[key];
  return v === undefined || v === '' ? fallback : v;
}

function envBool(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  return v === 'true' || v === '1' || v === 'yes';
}

function envInt(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  env: env('NODE_ENV', 'development'),
  isProd: env('NODE_ENV', 'development') === 'production',
  port: envInt('PORT', 4000),
  logLevel: env('LOG_LEVEL', 'info'),

  db: {
    client: env('DB_CLIENT', 'pg') as 'pg' | 'better-sqlite3',
    host: env('DB_HOST', 'localhost'),
    port: envInt('DB_PORT', 5432),
    database: env('DB_NAME', 'grievance'),
    user: env('DB_USER', 'grievance'),
    password: env('DB_PASSWORD', 'grievance'),
    file: env('DB_FILE', './data/grievance.sqlite'),
  },

  redisUrl: env('REDIS_URL', ''),

  jwt: {
    accessSecret: env('JWT_ACCESS_SECRET', 'dev-access-secret-change-me'),
    refreshSecret: env('JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me'),
    accessTtl: env('JWT_ACCESS_TTL', '15m'),
    refreshTtl: env('JWT_REFRESH_TTL', '7d'),
  },

  storageDir: env('STORAGE_DIR', './storage'),
  maxUploadMb: envInt('MAX_UPLOAD_MB', 10),

  testClockEnabled: envBool('TEST_CLOCK_ENABLED', env('NODE_ENV', 'development') !== 'production'),

  worker: {
    escalationEnabled: envBool('ESCALATION_WORKER_ENABLED', true),
    escalationIntervalMs: envInt('ESCALATION_WORKER_INTERVAL_MS', 15000),
    dispatcherIntervalMs: envInt('DISPATCHER_INTERVAL_MS', 10000),
  },

  sentryDsn: env('SENTRY_DSN', ''),
  metricsEnabled: envBool('METRICS_ENABLED', true),

  // Business constants
  sla: {
    acknowledgeWorkingDays: 2, // L1 acknowledge
    resolveWorkingDaysL1: 7,
    resolveWorkingDaysHigher: 5, // L2 / L3
    workingStart: '09:30', // IST, Variant B
    workingEnd: '18:00', // IST, roll-over boundary for raising grievances
  },
  highValueAmount: 2_500_000, // Variant A threshold: ₹25,00,000
  duplicateWindowDays: 30, // calendar days
  closeAfterResolveWorkingDays: 10, // auto-close of Resolved grievances
  reopenWindowWorkingDays: 10, // contractor may dispute within this window
};

export type AppConfig = typeof config;
