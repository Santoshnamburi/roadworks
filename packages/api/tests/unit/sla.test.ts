import { describe, it, expect } from 'vitest';
import {
  initialDeadline,
  resumeAfterPause,
  addWorkingHours,
  DEFAULT_SLA_POLICY,
} from '../../src/domain/sla.js';
import { istInstantOnDate, toISTDate, istTimeOfDayMinutes } from '../../src/domain/calendar.js';

const NO_HOLIDAYS = new Set<string>();
const MON_HOLIDAY = new Set(['2026-01-12']);

describe('SLA engine', () => {
  it('Friday 17:00 with a Monday holiday counts from the next working day', () => {
    // Raised Friday 9 Jan 17:00 IST; Monday 12 Jan is a DB holiday.
    // Anchor = Fri 9 Jan. +2 working days skipping Sat/Sun/Mon-holiday ->
    // Tue 13 (day 1), Wed 14 (day 2). Deadline = 18:00 IST on Wed 14 Jan.
    const raisedAt = istInstantOnDate('2026-01-09', 17 * 60);
    const deadline = initialDeadline(raisedAt, 1, 'acknowledge', DEFAULT_SLA_POLICY, MON_HOLIDAY, false);
    expect(toISTDate(deadline)).toBe('2026-01-14');
    expect(istTimeOfDayMinutes(deadline)).toBe(18 * 60);
  });

  it('raised after 18:00 IST rolls to the next working day', () => {
    const before = istInstantOnDate('2026-01-09', 17 * 60); // 17:00
    const after = istInstantOnDate('2026-01-09', 19 * 60); // 19:00
    const d1 = initialDeadline(before, 1, 'acknowledge', DEFAULT_SLA_POLICY, NO_HOLIDAYS, false);
    const d2 = initialDeadline(after, 1, 'acknowledge', DEFAULT_SLA_POLICY, NO_HOLIDAYS, false);
    // 17:00 anchors Friday -> deadline Tue 13; 19:00 anchors Monday -> Wed 14
    expect(toISTDate(d1)).toBe('2026-01-13');
    expect(toISTDate(d2)).toBe('2026-01-14');
  });

  it('pause shifts the deadline by exactly the paused working days', () => {
    const current = istInstantOnDate('2026-01-14', 18 * 60);
    const resumed = resumeAfterPause(current, 2, NO_HOLIDAYS, false, DEFAULT_SLA_POLICY);
    // 14 Jan +2 working days -> 15 (1), 16 (2)
    expect(toISTDate(resumed)).toBe('2026-01-16');
    expect(istTimeOfDayMinutes(resumed)).toBe(18 * 60);
  });

  it('pause across a holiday skips the holiday', () => {
    const current = istInstantOnDate('2026-01-09', 18 * 60);
    const resumed = resumeAfterPause(current, 2, MON_HOLIDAY, false, DEFAULT_SLA_POLICY);
    // 9 Jan +2 skipping 10/11/12 -> 13 (1), 14 (2)
    expect(toISTDate(resumed)).toBe('2026-01-14');
  });

  it('Variant B counts working hours (09:30-18:00 IST)', () => {
    // Start Fri 9 Jan 17:00 (in window). 8.5h = 1h today + 7.5h next working day.
    const start = istInstantOnDate('2026-01-09', 17 * 60);
    const result = addWorkingHours(start, 8.5, NO_HOLIDAYS);
    expect(toISTDate(result)).toBe('2026-01-12'); // next working day
    expect(istTimeOfDayMinutes(result)).toBe(17 * 60); // 17:00
  });

  it('initialDeadline honours the working-hours variant', () => {
    const raisedAt = istInstantOnDate('2026-01-09', 10 * 60);
    const wd = initialDeadline(raisedAt, 1, 'acknowledge', DEFAULT_SLA_POLICY, NO_HOLIDAYS, false);
    const wh = initialDeadline(raisedAt, 1, 'acknowledge', DEFAULT_SLA_POLICY, NO_HOLIDAYS, true);
    // Working days: anchor Fri 9 Jan, +2wd -> Mon 12 (1), Tue 13 (2) -> Tue 13 18:00.
    // Working hours: 17h from 10:00 Fri = 8h Fri + 8.5h Mon + 0.5h Tue -> Tue 13 10:00.
    expect(toISTDate(wd)).toBe('2026-01-13');
    expect(istTimeOfDayMinutes(wd)).toBe(18 * 60);
    expect(toISTDate(wh)).toBe('2026-01-13');
    expect(istTimeOfDayMinutes(wh)).toBe(10 * 60);
  });
});
