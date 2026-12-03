import { Registry, Counter, Gauge, Histogram, collectDefaultMetrics } from 'prom-client';

export const register = new Registry();
collectDefaultMetrics({ register });

export const metrics = {
  httpRequests: new Counter({
    name: 'http_requests_total',
    help: 'Total HTTP requests',
    labelNames: ['method', 'route', 'status'],
    registers: [register],
  }),
  httpErrors: new Counter({
    name: 'http_errors_total',
    help: 'HTTP error responses',
    labelNames: ['method', 'route', 'status'],
    registers: [register],
  }),
  escalations: new Counter({
    name: 'escalation_events_total',
    help: 'Escalation events performed by the worker',
    labelNames: ['from_level', 'to_level'],
    registers: [register],
  }),
  breaches: new Counter({
    name: 'sla_breaches_total',
    help: 'Grievances marked Breached',
    registers: [register],
  }),
  autoCloses: new Counter({
    name: 'auto_closes_total',
    help: 'Grievances auto-closed after Resolved',
    registers: [register],
  }),
  workerRuns: new Counter({
    name: 'worker_runs_total',
    help: 'Worker loop completions',
    labelNames: ['worker'],
    registers: [register],
  }),
  workerErrors: new Counter({
    name: 'worker_errors_total',
    help: 'Worker loop failures',
    labelNames: ['worker'],
    registers: [register],
  }),
  outboxPending: new Gauge({
    name: 'outbox_pending_messages',
    help: 'Notification outbox messages awaiting dispatch',
    registers: [register],
  }),
  outboxSent: new Counter({
    name: 'outbox_dispatched_total',
    help: 'Notification outbox dispatches',
    labelNames: ['channel', 'status'],
    registers: [register],
  }),
  escalationQueueDepth: new Gauge({
    name: 'escalation_queue_depth',
    help: 'Grievances currently due for escalation check',
    registers: [register],
  }),
  slaComputation: new Histogram({
    name: 'sla_deadline_computations_seconds',
    help: 'SLA deadline computation latency',
    registers: [register],
  }),
};

export async function renderMetrics(): Promise<string> {
  return register.metrics();
}
