import { config } from '../config.js';
import { createKnex } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { logger } from '../utils/logger.js';
import { startWorkers, stopWorkers } from './escalationWorker.js';

/**
 * Standalone worker process: `npm run worker`.
 * Runs the escalation sweep + outbox dispatcher without the HTTP server.
 * Safe to run one per replica — the idempotency keys make concurrent sweeps
 * deterministic (exactly one escalation per level per grievance).
 */
async function main(): Promise<void> {
  const db = createKnex();
  await runMigrations(db);
  await startWorkers(db);
  logger.info({ env: config.env }, 'standalone worker running');

  const shutdown = async () => {
    await stopWorkers();
    await db.destroy();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  logger.fatal({ err }, 'worker failed to start');
  process.exit(1);
});
