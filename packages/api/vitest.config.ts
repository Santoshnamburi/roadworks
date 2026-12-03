import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Environment for the whole test run: tests use in-memory SQLite, the
    // test clock is enabled, and background workers are driven manually so
    // tests are deterministic.
    env: {
      NODE_ENV: 'test',
      DB_CLIENT: 'better-sqlite3',
      DB_FILE: ':memory:',
      TEST_CLOCK_ENABLED: 'true',
      ESCALATION_WORKER_ENABLED: 'false',
      JWT_ACCESS_SECRET: 'test-access',
      JWT_REFRESH_SECRET: 'test-refresh',
      LOG_LEVEL: 'error',
    },
    pool: 'forks',
    testTimeout: 30_000,
  },
});
