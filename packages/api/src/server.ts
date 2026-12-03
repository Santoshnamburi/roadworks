import http from 'http';
import { config } from './config.js';
import { createKnex } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { createApp } from './app.js';
import { logger } from './utils/logger.js';
import { startWorkers, stopWorkers } from './worker/escalationWorker.js';

async function main(): Promise<void> {
  const db = createKnex();

  // Schema is reproducible from a clean DB — run migrations on boot.
  await runMigrations(db);

  const app = createApp(db);
  const server = http.createServer(app);

  // Background workers: escalation sweep + outbox dispatcher.
  await startWorkers(db);

  server.listen(config.port, '0.0.0.0', () => {
    logger.info({ port: config.port, env: config.env }, 'API server listening');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down (graceful)');
    await stopWorkers();
    server.close(() => {
      logger.info('server closed');
      db.destroy().finally(() => process.exit(0));
    });
    // Force-exit if connections hang.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start server');
  process.exit(1);
});
