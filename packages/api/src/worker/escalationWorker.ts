import type { Knex } from 'knex';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { runEscalationSweep } from '../services/escalation.js';
import { runDispatcher } from '../services/notifications.js';

/**
 * Background workers.
 *
 * Two independent loops:
 *  1. escalation sweep — moves due grievances to the next level / Breached,
 *     auto-closes long-Resolved ones. Idempotent & restart-safe by design
 *     (see services/escalation.ts).
 *  2. outbox dispatcher — delivers queued notifications with retries.
 *
 * Both loops run in-process here; in a multi-replica deployment you would run
 * the worker as a separate process (npm run worker) and rely on the
 * idempotency keys so every replica can run the sweep concurrently safely.
 */

let escalationTimer: NodeJS.Timeout | null = null;
let dispatcherTimer: NodeJS.Timeout | null = null;

export async function startWorkers(db: Knex): Promise<void> {
  if (!config.worker.escalationEnabled) {
    logger.info('escalation worker disabled by config');
    return;
  }

  const runEscalation = async () => {
    try {
      await runEscalationSweep(db);
    } catch (err) {
      logger.error({ err }, 'escalation sweep error');
    }
  };
  const runDispatch = async () => {
    await runDispatcher(db);
  };

  // Run once immediately, then on the interval.
  await runEscalation();
  await runDispatch();

  escalationTimer = setInterval(() => void runEscalation(), config.worker.escalationIntervalMs);
  dispatcherTimer = setInterval(() => void runDispatch(), config.worker.dispatcherIntervalMs);

  // Never let a timer keep the process alive on shutdown.
  escalationTimer.unref?.();
  dispatcherTimer.unref?.();
  logger.info(
    { escalationMs: config.worker.escalationIntervalMs, dispatcherMs: config.worker.dispatcherIntervalMs },
    'background workers started',
  );
}

export async function stopWorkers(): Promise<void> {
  if (escalationTimer) {
    clearInterval(escalationTimer);
    escalationTimer = null;
  }
  if (dispatcherTimer) {
    clearInterval(dispatcherTimer);
    dispatcherTimer = null;
  }
}
