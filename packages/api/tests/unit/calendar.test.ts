import { describe, it, expect } from 'vitest';
import {
  isWorkingDay,
  addWorkingDays,
  workingDaysBetween,
  toISTDate,
  istInstantOnDate,
} from '../../src/domain/calendar.js';

const NO_HOLIDAYS: ReadonlySet<string> = new Set();
const withHoliday = (d: string) => new Set([d]);

describe('working-day calendar (IST)', () => {
  it('Sundays are non-working', () => {
    expect(isWorkingDay('2026-01-04', NO_HOLIDAYS)).toBe(false); // Sunday
  });

  it('2nd and 4th Saturdays are non-working; 1st/3rd/5th are working', () => {
    expect(isWorkingDay('2026-01-03', NO_HOLIDAYS)).toBe(true); // 1st Sat
    expect(isWorkingDay('2026-01-10', NO_HOLIDAYS)).toBe(false); // 2nd Sat
    expect(isWorkingDay('2026-01-17', NO_HOLIDAYS)).toBe(true); // 3rd Sat
    expect(isWorkingDay('2026-01-24', NO_HOLIDAYS)).toBe(false); // 4th Sat
    expect(isWorkingDay('2026-01-31', NO_HOLIDAYS)).toBe(true); // 5th Sat
  });

  it('database holidays are non-working', () => {
    expect(isWorkingDay('2026-01-13', NO_HOLIDAYS)).toBe(true); // Tuesday
    expect(isWorkingDay('2026-01-13', withHoliday('2026-01-13'))).toBe(false);
  });

  it('addWorkingDays skips weekends and holidays', () => {
    // Friday 9 Jan + 2 working days -> Monday 12, Tuesday 13 (no holiday)
    expect(addWorkingDays('2026-01-09', 2, NO_HOLIDAYS)).toBe('2026-01-13');
    // ... but if Monday 12 is a holiday, it rolls to Wednesday 14
    expect(addWorkingDays('2026-01-09', 2, withHoliday('2026-01-12'))).toBe('2026-01-14');
  });

  it('workingDaysBetween counts the pause day, not the reply day', () => {
    // Paused Mon 12 Jan 10:00, replied Wed 14 Jan 10:00 -> Mon + Tue = 2
    const start = istInstantOnDate('2026-01-12', 10 * 60);
    const end = istInstantOnDate('2026-01-14', 10 * 60);
    expect(workingDaysBetween(start, end, NO_HOLIDAYS)).toBe(2);
    // Same-day pause -> 0
    expect(workingDaysBetween(start, istInstantOnDate('2026-01-12', 18 * 60), NO_HOLIDAYS)).toBe(0);
    // Pause across a holiday does not count it
    expect(workingDaysBetween(istInstantOnDate('2026-01-09', 10 * 60), istInstantOnDate('2026-01-13', 10 * 60), withHoliday('2026-01-12'))).toBe(1); // Fri only (10,11,12 skipped)
  });

  it('toISTDate is UTC+5:30', () => {
    // 2026-01-01T18:30:00Z -> 2026-01-02 00:00 IST
    expect(toISTDate(new Date('2026-01-01T18:30:00Z'))).toBe('2026-01-02');
  });
});
