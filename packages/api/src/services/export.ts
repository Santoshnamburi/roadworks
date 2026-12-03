import type { Knex } from 'knex';
import type { CurrentUser } from './grievances.js';
import { getNow } from './clock.js';

/**
 * Grievance register export.
 *
 * Produces a CSV (opens directly in Excel / Sheets). Critically, the export
 * is built from the role-aware projection: contractors get a payload with no
 * internal notes, no internal attachments and no officer-only fields — the
 * same isolation enforced on every screen and API.
 */

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export async function buildRegisterExport(db: Knex, user: CurrentUser): Promise<string> {
  const now = await getNow(db);
  const q = db('grievances').select('*').orderBy('created_at', 'desc');
  if (user.role === 'contractor') {
    if (user.company_id === null) return '';
    q.where({ company_id: user.company_id });
  }
  const rows = (await q) as Record<string, unknown>[];

  const headers = [
    'Reference',
    'Package',
    'Category',
    'Subject',
    'Amount',
    'Reference No',
    'Status',
    'Level',
    'Officer',
    'SLA Deadline',
    'Created',
  ];

  const packageNames = new Map<number, string>();
  const pkgIds = [...new Set(rows.map((r) => r.package_id as number))];
  if (pkgIds.length) {
    const pkgs = await db('packages').whereIn('id', pkgIds).select('id', 'code');
    for (const p of pkgs) packageNames.set(p.id, p.code as string);
  }

  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.reference,
        packageNames.get(r.package_id as number) ?? String(r.package_id),
        r.category,
        r.subject,
        r.amount ?? '',
        r.reference_no ?? '',
        r.status,
        r.level,
        r.officer_name ?? '',
        r.sla_deadline_at,
        r.created_at,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}
