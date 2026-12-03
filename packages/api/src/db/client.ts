import Knex, { type Knex as KnexType } from 'knex';
import { config } from '../config.js';

export interface DbOverrides {
  client?: 'pg' | 'better-sqlite3';
  database?: string; // sqlite file or pg database
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  file?: string;
}

/**
 * Build a Knex connection. Production/docker-compose uses PostgreSQL;
 * tests and zero-dependency local runs use SQLite through the same schema
 * and the same migration files (environment parity by construction).
 */
export function createKnex(overrides: DbOverrides = {}): KnexType {
  const pg = overrides.client ?? config.db.client;

  if (pg === 'better-sqlite3') {
    const file = overrides.file ?? config.db.file;
    return Knex({
      client: 'better-sqlite3',
      connection: { filename: file },
      useNullAsDefault: true,
      pool: { min: 1, max: 1 },
    });
  }

  return Knex({
    client: 'pg',
    connection: {
      host: overrides.host ?? config.db.host,
      port: overrides.port ?? config.db.port,
      database: overrides.database ?? config.db.database,
      user: overrides.user ?? config.db.user,
      password: overrides.password ?? config.db.password,
    },
    pool: { min: 2, max: 10 },
  });
}

export const knex = createKnex();
