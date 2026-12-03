import type { Knex } from 'knex';
import { getNow } from './clock.js';
import { getHolidays } from './calendarData.js';
import { workingDaysBetween } from '../domain/calendar.js';

export interface AgeingBuckets {
  '0-7': number;
  '8-15': number;
  '16-30': number;
  'over 30': number;
}

/**
 * Dashboard aggregates. Ageing is computed in working days (IST calendar),
 * using the same pure calendar module as the SLA engine — no SQL-side
 * calendar math, so Postgres and SQLite return identical numbers.
 */
export async function getDashboard(db: Knex, scope: { companyId?: number | null } = {}) {
  const now = await getNow(db);
  const holidays = await getHolidays(db);

  const q = db('grievances').select('*');
  if (scope.companyId !== undefined && scope.companyId !== null) {
    q.where({ company_id: scope.companyId });
  }
  const rows = (await q) as Record<string, unknown>[];

  const openByLevel = { 1: 0, 2: 0, 3: 0 } as Record<number, number>;
  const openByCategory: Record<string, number> = {};
  const ageing: AgeingBuckets = { '0-7': 0, '8-15': 0, '16-30': 0, 'over 30': 0 };

  const officerOpen: Record<number, number> = {};
  const officerBreached: Record<number, number> = {};
  const officerResolvedDays: Record<number, number[]> = {};

  for (const r of rows) {
    const status = r.status as string;
    if (status === 'Closed' || status === 'Resolved') continue; // open = everything else
    const level = r.level as number;
    openByLevel[level] = (openByLevel[level] ?? 0) + 1;
    const cat = r.category as string;
    openByCategory[cat] = (openByCategory[cat] ?? 0) + 1;

    if (status !== 'Breached') {
      const age = workingDaysBetween(new Date(r.created_at as string), now, holidays);
      if (age <= 7) ageing['0-7']++;
      else if (age <= 15) ageing['8-15']++;
      else if (age <= 30) ageing['16-30']++;
      else ageing['over 30']++;
    }

    const officerId = r.officer_id as number | null;
    if (officerId) {
      officerOpen[officerId] = (officerOpen[officerId] ?? 0) + 1;
    }
  }

  // Breach rate per officer (over ALL grievances they touched, open or closed).
  for (const r of rows) {
    const officerId = r.officer_id as number | null;
    if (officerId) {
      officerBreached[officerId] = (officerBreached[officerId] ?? 0) + (r.status === 'Breached' ? 1 : 0);
      if (r.resolved_at) {
        const days = workingDaysBetween(new Date(r.created_at as string), new Date(r.resolved_at as string), holidays);
        (officerResolvedDays[officerId] ??= []).push(days);
      }
    }
  }

  const officers = await db('users').select('id', 'display_name', 'role');
  const officerStats = officers.map((u) => {
    const open = officerOpen[u.id] ?? 0;
    const breached = officerBreached[u.id] ?? 0;
    const resolved = officerResolvedDays[u.id] ?? [];
    const avgResolution = resolved.length
      ? Math.round((resolved.reduce((a, b) => a + b, 0) / resolved.length) * 100) / 100
      : null;
    return {
      userId: u.id,
      name: u.display_name,
      role: u.role,
      openGrievances: open,
      breachedGrievances: breached,
      breachRate: open + breached > 0 ? Math.round((breached / (open + breached)) * 10000) / 100 : 0,
      avgResolutionWorkingDays: avgResolution,
    };
  });

  const resolvedRows = rows.filter((r) => r.resolved_at);
  const allResolvedDays: number[] = [];
  for (const r of resolvedRows) {
    allResolvedDays.push(
      workingDaysBetween(new Date(r.created_at as string), new Date(r.resolved_at as string), holidays),
    );
  }

  return {
    openByLevel,
    openByCategory,
    ageingBuckets: ageing,
    officers: officerStats,
    avgResolutionWorkingDays: allResolvedDays.length
      ? Math.round((allResolvedDays.reduce((a, b) => a + b, 0) / allResolvedDays.length) * 100) / 100
      : null,
    totalGrievances: rows.length,
    generatedAt: now.toISOString(),
  };
}
