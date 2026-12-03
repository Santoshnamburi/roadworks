import type { Knex } from 'knex';
import { logger } from '../utils/logger.js';
import { createKnex } from './client.js';

/**
 * Minimal, deterministic migration runner (Flyway-style):
 *  - migration files live in ./migrations, named NNN_name.ts, exporting
 *    { up(knex), down(knex) }.
 *  - applied files are tracked in `knex_migrations_rodic`.
 *  - re-running only applies files that are not yet recorded.
 *
 * Schema changes are therefore reproducible from a clean database with
 * `npm run migrate` in both Postgres and SQLite.
 */
export async function runMigrations(db: Knex = createKnex()): Promise<void> {
  if (!(await db.schema.hasTable('knex_migrations_rodic'))) {
    await db.schema.createTable('knex_migrations_rodic', (t) => {
      t.increments('id').primary();
      t.string('name').notNullable().unique();
      t.timestamp('applied_at').defaultTo(db.fn.now());
    });
  }

  const applied = new Set(
    (await db('knex_migrations_rodic').select('name')).map((r: { name: string }) => r.name),
  );

  const files = (await import('./migrations/index.js')).migrations;
  for (const file of files) {
    if (applied.has(file.name)) continue;
    logger.info({ migration: file.name }, 'applying migration');
    await db.transaction(async (trx) => {
      await file.up(trx);
      await trx('knex_migrations_rodic').insert({ name: file.name });
    });
  }
}

// CLI entry: `npm run migrate`
if (process.argv[1] && /migrate\.(ts|js)$/.test(process.argv[1])) {
  const db = createKnex();
  runMigrations(db).then(
    () => {
      void db.destroy();
      process.exit(0);
    },
    (err) => {
      logger.error({ err }, 'migration failed');
      void db.destroy();
      process.exit(1);
    },
  );
}
