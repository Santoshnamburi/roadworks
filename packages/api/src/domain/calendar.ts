/**
 * Working-day calendar for the IST (UTC+5:30) business calendar.
 *
 * Rules (from the assignment brief):
 *  - Sundays are non-working.
 *  - The 2nd and 4th Saturdays of each month are non-working.
 *  - The 1st, 3rd and 5th Saturdays ARE working.
 *  - All dates stored in the `holidays` table are non-working.
 *  - All times are IST. A grievance raised after 18:00 IST rolls to the next
 *    working day (see sla.ts).
 *
 * This module is intentionally pure and dependency-free: no DB access, no
 * clock reads. Everything is deterministic and unit-testable.
 */

export const IST_OFFSET_MINUTES = 5 * 60 + 30; // UTC+5:30

export interface CalendarDay {
  /** IST calendar date, YYYY-MM-DD */
  date: string;
}

/** Convert an instant (Date, any TZ) to its IST calendar date string. */
export function toISTDate(instant: Date | string): string {
  const d = typeof instant === 'string' ? new Date(instant) : instant;
  const shifted = new Date(d.getTime() + IST_OFFSET_MINUTES * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** IST time-of-day as minutes since midnight, e.g. "18:00" -> 1080. */
export function istMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** The instant at which the given IST calendar date reaches `time` (minutes). */
export function istInstantOnDate(date: string, timeMinutes: number): Date {
  const [y, m, d] = date.split('-').map(Number);
  const utcMillis = Date.UTC(y, m - 1, d, 0, 0, 0) - IST_OFFSET_MINUTES * 60_000;
  return new Date(utcMillis + timeMinutes * 60_000);
}

/** Current IST minutes-of-day for an instant. */
export function istTimeOfDayMinutes(instant: Date): number {
  const shifted = new Date(instant.getTime() + IST_OFFSET_MINUTES * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** The 1st day of the month for an IST date, YYYY-MM-DD. */
export function firstOfMonth(date: string): string {
  return date.slice(0, 8) + '01';
}

/** Which Saturday of the month a date is (1..5) — only meaningful for Saturdays. */
export function saturdayOrdinal(date: string): number {
  const d = new Date(date + 'T00:00:00Z');
  return Math.ceil(d.getUTCDate() / 7);
}

/** True when the given IST calendar date is a Saturday. */
export function isSaturday(date: string): boolean {
  return new Date(date + 'T00:00:00Z').getUTCDay() === 6;
}

/** True when the given IST calendar date is a Sunday. */
export function isSunday(date: string): boolean {
  return new Date(date + 'T00:00:00Z').getUTCDay() === 0;
}

/**
 * Is the given IST calendar date a working day?
 * `holidays` is a set of 'YYYY-MM-DD' strings loaded from the database.
 */
export function isWorkingDay(date: string, holidays: ReadonlySet<string>): boolean {
  if (holidays.has(date)) return false;
  if (isSunday(date)) return false;
  if (isSaturday(date)) {
    const ordinal = saturdayOrdinal(date);
    if (ordinal === 2 || ordinal === 4) return false; // 2nd & 4th Saturdays closed
    return true; // 1st, 3rd, 5th Saturdays are working
  }
  return true;
}

/** Next IST calendar date strictly after `date` that is a working day. */
export function nextWorkingDay(date: string, holidays: ReadonlySet<string>): string {
  const cur = new Date(date + 'T00:00:00Z');
  for (;;) {
    cur.setUTCDate(cur.getUTCDate() + 1);
    const iso = cur.toISOString().slice(0, 10);
    if (isWorkingDay(iso, holidays)) return iso;
  }
}

/**
 * Add `n` working days to an anchor IST calendar date.
 * The anchor itself counts as day 0; the result is the IST date reached after
 * advancing n working days forward (n > 0 advances, n < 0 rewinds).
 */
export function addWorkingDays(
  anchor: string,
  n: number,
  holidays: ReadonlySet<string>,
): string {
  let cur = anchor;
  if (n > 0) {
    for (let i = 0; i < n; i++) {
      cur = nextWorkingDay(cur, holidays);
    }
  } else if (n < 0) {
    for (let i = 0; i < -n; i++) {
      cur = prevWorkingDay(cur, holidays);
    }
  }
  return cur;
}

/** Previous IST calendar date strictly before `date` that is a working day. */
export function prevWorkingDay(date: string, holidays: ReadonlySet<string>): string {
  const cur = new Date(date + 'T00:00:00Z');
  for (;;) {
    cur.setUTCDate(cur.getUTCDate() - 1);
    const iso = cur.toISOString().slice(0, 10);
    if (isWorkingDay(iso, holidays)) return iso;
  }
}

/** Next IST calendar date (pure calendar-day advance). */
function nextCalendarDay(date: string): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Number of working days in the half-open IST-day interval [startDay, endDay):
 * the pause/ageing day count. The start day counts, the end day does not.
 * Deterministic and timezone-safe. Used for SLA clock pause accounting and
 * dashboard ageing.
 */
export function workingDaysBetween(start: Date, end: Date, holidays: ReadonlySet<string>): number {
  if (end.getTime() <= start.getTime()) return 0;
  const startDay = toISTDate(start);
  const endDay = toISTDate(end);
  let count = 0;
  let cursor = startDay;
  while (cursor < endDay) {
    if (isWorkingDay(cursor, holidays)) count++;
    cursor = nextCalendarDay(cursor);
  }
  return count;
}
