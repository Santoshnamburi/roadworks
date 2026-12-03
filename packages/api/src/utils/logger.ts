import { pino, type Logger } from 'pino';
import { config } from '../config.js';

export const logger: Logger = pino({
  level: config.logLevel,
  base: { service: 'grievance-api' },
  formatters: {
    level: (label) => ({ level: label }),
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'password',
      'passwordHash',
      '*.password',
      '*.passwordHash',
      '*.token',
      'env.*.password',
    ],
    censor: '[REDACTED]',
  },
});

/** Child logger that automatically carries a request id. */
export function requestLogger(requestId: string): Logger {
  return logger.child({ requestId });
}
