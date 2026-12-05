import type { Knex } from 'knex';

/**
 * Initial schema for the Contractor Grievance Redressal system.
 * Written to run identically on PostgreSQL (production) and SQLite (tests),
 * so the same migration is the single source of truth for both environments.
 * Timestamps are ISO-8601 TEXT in both dialects (sortable, timezone-explicit).
 * Indexes are declared inside createTable for cross-dialect parity.
 */
export const name = '001_init';

const GRIEVANCE_CATEGORIES = [
  'Payment delay',
  'RFI or inspection delay',
  'Drawing approval delay',
  'Land or site hindrance',
  'Utility shifting',
  'Extension of time',
  'Other',
];
const GRIEVANCE_STATUSES = [
  'Submitted',
  'Acknowledged',
  'Under review',
  'Awaiting contractor',
  'Resolved',
  'Closed',
  'Reopened',
  'Breached',
];
const ROLES = ['contractor', 'level1', 'level2', 'level3', 'admin'];

export async function up(knex: Knex): Promise<void> {
  // ------------------------------------------------------------------ companies & users
  await knex.schema.createTable('companies', (t) => {
    t.increments('id').primary();
    t.string('name').notNullable().unique();
    t.text('created_at').notNullable();
  });

  await knex.schema.createTable('users', (t) => {
    t.increments('id').primary();
    t.string('username').notNullable().unique();
    t.string('display_name').notNullable();
    t.string('email').notNullable().unique();
    t.string('password_hash').notNullable();
    t.string('role').notNullable().checkIn(ROLES);
    t.integer('company_id').nullable().references('companies.id');
    t.boolean('active').notNullable().defaultTo(true);
    t.text('created_at').notNullable();
  });

  await knex.schema.createTable('refresh_tokens', (t) => {
    t.increments('id').primary();
    t.integer('user_id').notNullable().references('users.id');
    t.string('jti').notNullable().unique();
    t.text('expires_at').notNullable();
    t.boolean('revoked').notNullable().defaultTo(false);
    t.text('created_at').notNullable();
  });

  // -------------------------------------------------------------- packages
  await knex.schema.createTable('packages', (t) => {
    t.increments('id').primary();
    t.string('code').notNullable().unique();
    t.string('name').notNullable();
    t.text('description').nullable();
    t.text('created_at').notNullable();
  });

  // ------------------------------------------------------------- holidays
  await knex.schema.createTable('holidays', (t) => {
    t.increments('id').primary();
    t.string('date').notNullable().unique();
    t.string('name').notNullable();
  });

  // ----------------------------------------------------------- routing
  await knex.schema.createTable('routing_rules', (t) => {
    t.increments('id').primary();
    t.string('category').nullable(); // nullable = package-wide fallback rule
    t.integer('package_id').notNullable().references('packages.id');
    t.integer('level1_user_id').nullable().references('users.id');
    t.integer('level2_user_id').nullable().references('users.id');
    t.integer('level3_user_id').nullable().references('users.id');
    t.text('created_at').notNullable();
    t.index(['package_id', 'category'], 'idx_routing_lookup');
  });

  // ------------------------------------------------------------- leave (Variant D)
  await knex.schema.createTable('leave_records', (t) => {
    t.increments('id').primary();
    t.integer('user_id').notNullable().references('users.id');
    t.string('from_date').notNullable();
    t.string('to_date').notNullable();
    t.integer('alternate_user_id').notNullable().references('users.id');
    t.text('reason').nullable();
    t.text('created_at').notNullable();
    t.index(['user_id', 'from_date', 'to_date'], 'idx_leave_user_range');
  });

  // --------------------------------------------------------- grievances
  await knex.schema.createTable('grievances', (t) => {
    t.increments('id').primary();
    t.string('reference').notNullable().unique();
    t.integer('company_id').notNullable().references('companies.id');
    t.integer('package_id').notNullable().references('packages.id');
    t.string('category').notNullable().checkIn(GRIEVANCE_CATEGORIES);
    t.string('subject').notNullable();
    t.text('description').notNullable();
    t.decimal('amount', 14, 2).nullable();
    t.string('reference_no').nullable();
    t.string('status').notNullable().checkIn(GRIEVANCE_STATUSES);
    t.integer('level').notNullable();
    // Routing snapshot — set at creation, never changes afterwards.
    t.integer('officer_level1_id').nullable().references('users.id');
    t.string('officer_level1_name').nullable();
    t.integer('officer_level2_id').nullable().references('users.id');
    t.string('officer_level2_name').nullable();
    t.integer('officer_level3_id').nullable().references('users.id');
    t.string('officer_level3_name').nullable();
    t.integer('officer_id').nullable().references('users.id');
    t.string('officer_name').nullable();
    // SLA
    t.string('sla_stage').notNullable().checkIn(['acknowledge', 'resolve']);
    t.text('sla_deadline_at').notNullable();
    t.text('sla_deadline_original_at').notNullable();
    t.text('pause_started_at').nullable();
    t.integer('paused_working_days').notNullable().defaultTo(0);
    t.text('resolved_at').nullable();
    t.text('closed_at').nullable();
    t.text('breached_at').nullable();
    t.integer('reopen_count').notNullable().defaultTo(0);
    t.text('created_at').notNullable();
    t.text('updated_at').notNullable();
    t.index(['status', 'sla_deadline_at'], 'idx_grievances_worker');
    t.index(['company_id', 'status'], 'idx_grievances_tenant');
    t.index(['package_id', 'category'], 'idx_grievances_pkg_cat');
    t.index(['officer_id', 'status'], 'idx_grievances_officer');
    t.index(['created_at'], 'idx_grievances_created');
  });

  // ----------------------------------------------------- grievance messages
  await knex.schema.createTable('grievance_messages', (t) => {
    t.increments('id').primary();
    t.integer('grievance_id').notNullable().references('grievances.id');
    t.integer('author_id').notNullable().references('users.id');
    t.string('author_role').notNullable();
    t.text('body').notNullable();
    t.text('created_at').notNullable();
    t.index(['grievance_id', 'created_at'], 'idx_messages_grievance');
  });

  // -------------------------------------------------- internal notes (private)
  await knex.schema.createTable('notes', (t) => {
    t.increments('id').primary();
    t.integer('grievance_id').notNullable().references('grievances.id');
    t.integer('author_id').notNullable().references('users.id');
    t.text('body').notNullable();
    t.text('created_at').notNullable();
    t.index(['grievance_id', 'created_at'], 'idx_notes_grievance');
  });

  // ------------------------------------------------------------ attachments
  await knex.schema.createTable('attachments', (t) => {
    t.increments('id').primary();
    t.integer('grievance_id').notNullable().references('grievances.id');
    t.integer('uploader_id').notNullable().references('users.id');
    t.string('filename').notNullable();
    t.string('stored_path').notNullable();
    t.string('mime_type').notNullable();
    t.integer('size_bytes').notNullable();
    t.string('visibility').notNullable().checkIn(['public', 'internal']);
    t.text('created_at').notNullable();
    t.index(['grievance_id', 'visibility'], 'idx_attachments_grievance');
  });

  // ------------------------------------------------------- duplicate links
  await knex.schema.createTable('grievance_links', (t) => {
    t.increments('id').primary();
    t.integer('grievance_id').notNullable().references('grievances.id');
    t.integer('linked_grievance_id').notNullable().references('grievances.id');
    t.string('reason').nullable();
    t.text('created_at').notNullable();
    t.unique(['grievance_id', 'linked_grievance_id'], 'uq_grievance_links');
  });

  // --------------------------------------------------------- notifications
  await knex.schema.createTable('notifications', (t) => {
    t.increments('id').primary();
    t.integer('recipient_id').nullable().references('users.id');
    t.string('recipient_role').nullable();
    t.string('channel').notNullable().checkIn(['in_app', 'email']);
    t.string('type').notNullable();
    t.string('title').notNullable();
    t.text('body').nullable();
    t.string('status').notNullable().checkIn(['pending', 'sent', 'failed', 'dead']);
    t.integer('attempts').notNullable().defaultTo(0);
    t.integer('max_attempts').notNullable().defaultTo(5);
    t.text('next_attempt_at').nullable();
    t.text('last_error').nullable();
    t.text('sent_at').nullable();
    t.text('created_at').notNullable();
    t.index(['status', 'next_attempt_at'], 'idx_notifications_dispatch');
    t.index(['recipient_id', 'created_at'], 'idx_notifications_recipient');
  });

  // -------------------------------------------------------------- audit
  await knex.schema.createTable('audit_log', (t) => {
    t.increments('id').primary();
    t.integer('actor_id').nullable().references('users.id');
    t.string('actor_role').nullable();
    t.string('action').notNullable();
    t.string('entity_type').notNullable();
    t.integer('entity_id').nullable();
    t.text('old_value').nullable();
    t.text('new_value').nullable();
    t.string('request_id').nullable();
    t.text('at').notNullable();
    t.index(['entity_type', 'entity_id'], 'idx_audit_entity');
    t.index(['at'], 'idx_audit_at');
  });

  // ----------------------------------- idempotency keys (escalation safety)
  await knex.schema.createTable('idempotency_keys', (t) => {
    t.increments('id').primary();
    t.integer('grievance_id').notNullable().references('grievances.id');
    t.string('action').notNullable();
    t.text('created_at').notNullable();
    t.unique(['grievance_id', 'action'], 'uq_idempotency');
  });

  // --------------------------------------------------------- app settings
  await knex.schema.createTable('app_settings', (t) => {
    t.string('key').primary();
    t.text('value').notNullable();
    t.text('updated_at').notNullable();
  });

  // --------------------------------------------------------- system clock
  await knex.schema.createTable('system_clock', (t) => {
    t.integer('id').primary();
    t.text('now').notNullable();
  });

  // --------------------------------------------------------- satisfaction (stretch)
  await knex.schema.createTable('grievance_ratings', (t) => {
    t.increments('id').primary();
    t.integer('grievance_id').notNullable().references('grievances.id');
    t.integer('rating').notNullable();
    t.text('comment').nullable();
    t.text('created_at').notNullable();
  });

  // ---- Audit log immutability: database-level triggers on UPDATE/DELETE.
  if (knex.client.dialect === 'postgresql' || knex.client.dialect === 'postgres') {
    await knex.raw(`
      CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit_log is append-only: % is not permitted', TG_OP;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await knex.raw(`
      CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log
      FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
      CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log
      FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
    `);
  } else {
    await knex.raw(`
      CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log is append-only: update is not permitted'); END;
    `);
    await knex.raw(`
      CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit_log is append-only: delete is not permitted'); END;
    `);
  }
}

export async function down(knex: Knex): Promise<void> {
  if (knex.client.dialect === 'postgresql' || knex.client.dialect === 'postgres') {
    await knex.raw('DROP TRIGGER IF EXISTS trg_audit_no_update ON audit_log');
    await knex.raw('DROP TRIGGER IF EXISTS trg_audit_no_delete ON audit_log');
    await knex.raw('DROP FUNCTION IF EXISTS audit_log_immutable()');
  } else {
    await knex.raw('DROP TRIGGER IF EXISTS trg_audit_no_update');
    await knex.raw('DROP TRIGGER IF EXISTS trg_audit_no_delete');
  }
  for (const table of [
    'grievance_ratings',
    'system_clock',
    'app_settings',
    'idempotency_keys',
    'audit_log',
    'notifications',
    'grievance_links',
    'attachments',
    'notes',
    'grievance_messages',
    'grievances',
    'leave_records',
    'routing_rules',
    'holidays',
    'packages',
    'refresh_tokens',
    'companies',
    'users',
  ]) {
    await knex.schema.dropTableIfExists(table);
  }
}
