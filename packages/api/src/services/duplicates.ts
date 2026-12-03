import type { Knex } from 'knex';
import { config } from '../config.js';

/**
 * Duplicate detection: same contractor company + package + category, similar
 * subject, within the last `duplicateWindowDays` calendar days.
 * Similarity is a case/punctuation-insensitive token-Jaccard ratio; an
 * exact normalized match always counts as a duplicate.
 */

export function normalizeSubject(subject: string): string {
  return subject
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function jaccard(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter(Boolean));
  const tb = new Set(b.split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

export const SIMILARITY_THRESHOLD = 0.8;

export interface PotentialDuplicate {
  grievanceId: number;
  reference: string;
  subject: string;
  similarity: number;
  createdAt: string;
}

export async function findPotentialDuplicate(
  db: Knex,
  input: { companyId: number; packageId: number; category: string; subject: string },
  now: Date,
): Promise<PotentialDuplicate | null> {
  // Window is counted from the server's current time (the test clock in dev),
  // not wall-clock, so the rule is consistent with SLA/escalation timing.
  const since = new Date(now.getTime() - config.duplicateWindowDays * 86400_000).toISOString();
  const rows = (await db('grievances')
    .select('id', 'reference', 'subject', 'created_at')
    .where({
      company_id: input.companyId,
      package_id: input.packageId,
      category: input.category,
    })
    .where('created_at', '>=', since)) as { id: number; reference: string; subject: string; created_at: string }[];

  const norm = normalizeSubject(input.subject);
  for (const r of rows as { id: number; reference: string; subject: string; created_at: string }[]) {
    if (normalizeSubject(r.subject) === norm) {
      return { grievanceId: r.id, reference: r.reference, subject: r.subject, similarity: 1, createdAt: r.created_at };
    }
  }
  let best: PotentialDuplicate | null = null;
  for (const r of rows as { id: number; reference: string; subject: string; created_at: string }[]) {
    const sim = jaccard(norm, normalizeSubject(r.subject));
    if (sim >= SIMILARITY_THRESHOLD && (!best || sim > best.similarity)) {
      best = { grievanceId: r.id, reference: r.reference, subject: r.subject, similarity: sim, createdAt: r.created_at };
    }
  }
  return best;
}

/** Link a grievance to an earlier one (dedup provenance). */
export async function linkGrievance(
  db: Knex,
  grievanceId: number,
  linkedGrievanceId: number,
  reason: string | null,
  at: Date,
): Promise<void> {
  await db('grievance_links')
    .insert({
      grievance_id: grievanceId,
      linked_grievance_id: linkedGrievanceId,
      reason,
      created_at: at.toISOString(),
    })
    .onConflict(['grievance_id', 'linked_grievance_id'])
    .ignore();
}

export async function getLinks(db: Knex, grievanceId: number): Promise<unknown[]> {
  return db('grievance_links').where({ grievance_id: grievanceId }).select('*');
}
