/**
 * SLA engine — pure, deterministic deadline computation.
 *
 * Two counting modes:
 *  - Working days (default): deadlines land at 18:00 IST on the Nth working
 *    day. A grievance raised after 18:00 IST anchors to the next working day.
 *  - Working hours (Variant B): deadlines land inside the 09:30–18:00 IST
 *    window, counting 8.5 working hours per working day.
 *
 * No DB access, no clock reads — the "now" and holiday calendar are inputs.
 */

import {
  addWorkingDays,
  istInstantOnDate,
  istMinutes,
  istTimeOfDayMinutes,
  isWorkingDay,
  nextWorkingDay,
  toISTDate,
} from './calendar.js';

export type HolidayCalendar = ReadonlySet<string>;

export const WORKING_START_MINUTES = istMinutes('09:30'); // 570
export const WORKING_END_MINUTES = istMinutes('18:00'); // 1080
export const ROLLOVER_MINUTES = istMinutes('18:00'); // 1080

export type SlaLevel = 1 | 2 | 3;

export interface SlaPolicy {
  acknowledgeWorkingDays: number;
  resolveWorkingDaysL1: number;
  resolveWorkingDaysHigher: number;
  workingHoursPerDay: number; // Variant B
}

export const DEFAULT_SLA_POLICY: SlaPolicy = {
  acknowledgeWorkingDays: 2,
  resolveWorkingDaysL1: 7,
  resolveWorkingDaysHigher: 5,
  workingHoursPerDay: (WORKING_END_MINUTES - WORKING_START_MINUTES) / 60, // 8.5
};

/**
 * The anchor instant from which working-day counting starts.
 *  - raised at/before 18:00 IST on a working day  -> that day
 *  - raised after 18:00 IST or on a non-working day -> next working day
 */
export function anchorDay(raisedAt: Date, holidays: HolidayCalendar): string {
  const day = toISTDate(raisedAt);
  const minutes = istTimeOfDayMinutes(raisedAt);
  if (minutes > ROLLOVER_MINUTES) {
    return nextWorkingDay(day, holidays);
  }
  return isWorkingDay(day, holidays) ? day : nextWorkingDay(day, holidays);
}

/**
 * Working-day deadline: 18:00 IST on the day reached by advancing `n`
 * working days from the anchor day.
 */
export function workingDayDeadline(raisedAt: Date, n: number, holidays: HolidayCalendar): Date {
  const anchor = anchorDay(raisedAt, holidays);
  const day = addWorkingDays(anchor, n, holidays);
  return istInstantOnDate(day, ROLLOVER_MINUTES);
}

/**
 * Variant B: add `hours` of working time starting at `start`, inside the
 * 09:30–18:00 IST window on working days only. If `start` falls outside the
 * window (or on a non-working day), counting begins at 09:30 of the next
 * working day.
 */
export function addWorkingHours(start: Date, hours: number, holidays: HolidayCalendar): Date {
  let remaining = hours;
  let cursor = start;

  for (;;) {
    const day = toISTDate(cursor);
    if (!isWorkingDay(day, holidays)) {
      cursor = istInstantOnDate(nextWorkingDay(day, holidays), WORKING_START_MINUTES);
      continue;
    }
    const minutes = istTimeOfDayMinutes(cursor);
    let windowStart = WORKING_START_MINUTES;
    let cursorMinutes = minutes;
    if (minutes < WORKING_START_MINUTES) {
      // Before the window opens today -> start at 09:30 today.
      cursorMinutes = WORKING_START_MINUTES;
    } else if (minutes >= WORKING_END_MINUTES) {
      // After the window closes -> start at 09:30 next working day.
      cursor = istInstantOnDate(nextWorkingDay(day, holidays), WORKING_START_MINUTES);
      continue;
    } else {
      windowStart = minutes; // resume mid-window
    }
    const available = WORKING_END_MINUTES - windowStart; // minutes left today
    if (remaining * 60 <= available) {
      return istInstantOnDate(day, windowStart + remaining * 60);
    }
    remaining -= available / 60;
    cursor = istInstantOnDate(nextWorkingDay(day, holidays), WORKING_START_MINUTES);
  }
}

/**
 * Initial SLA deadline for a newly raised grievance.
 *
 * @param raisedAt     instant the grievance was raised
 * @param level        level that owns it (Variant A may pass 2 directly)
 * @param stage        'acknowledge' (Submitted) or 'resolve'
 * @param policy       SLA policy
 * @param holidays     holiday calendar
 * @param workingHoursVariant  Variant B toggle
 */
export function initialDeadline(
  raisedAt: Date,
  level: SlaLevel,
  stage: 'acknowledge' | 'resolve',
  policy: SlaPolicy,
  holidays: HolidayCalendar,
  workingHoursVariant: boolean,
): Date {
  if (workingHoursVariant) {
    const hours =
      stage === 'acknowledge'
        ? policy.acknowledgeWorkingDays * policy.workingHoursPerDay
        : stage === 'resolve' && level === 1
          ? policy.resolveWorkingDaysL1 * policy.workingHoursPerDay
          : policy.resolveWorkingDaysHigher * policy.workingHoursPerDay;
    return addWorkingHours(raisedAt, hours, holidays);
  }
  const days =
    stage === 'acknowledge'
      ? policy.acknowledgeWorkingDays
      : stage === 'resolve' && level === 1
        ? policy.resolveWorkingDaysL1
        : policy.resolveWorkingDaysHigher;
  return workingDayDeadline(raisedAt, days, holidays);
}

/**
 * Resume a paused SLA clock: move `currentDeadline` forward by exactly the
 * number of working days the clock was paused (Variant B shifts by paused
 * working hours instead). Returns the new deadline.
 */
export function resumeAfterPause(
  currentDeadline: Date,
  pausedWorkingDays: number,
  holidays: HolidayCalendar,
  workingHoursVariant: boolean,
  policy: SlaPolicy,
): Date {
  if (pausedWorkingDays <= 0) return currentDeadline;
  if (workingHoursVariant) {
    return addWorkingHours(currentDeadline, pausedWorkingDays * policy.workingHoursPerDay, holidays);
  }
  const day = toISTDate(currentDeadline);
  const shifted = addWorkingDays(day, pausedWorkingDays, holidays);
  // Keep the original time-of-day of the deadline (usually 18:00 IST).
  return istInstantOnDate(shifted, istTimeOfDayMinutes(currentDeadline));
}

/**
 * Resolve the deadline for a grievance escalated at `at` to `level`:
 * always the resolve-stage deadline (L2/L3 act directly).
 */
export function escalationDeadline(
  at: Date,
  level: SlaLevel,
  policy: SlaPolicy,
  holidays: HolidayCalendar,
  workingHoursVariant: boolean,
): Date {
  return initialDeadline(at, level, 'resolve', policy, holidays, workingHoursVariant);
}
