import { MAX_BUSINESS_DAY_OFFSET } from '@firmivra/types';
import { addDays, wallTime, zonedDate, zonedInstant } from '../appointments/calendar.js';

/**
 * Automations Review 3 R20: a delay in business days. The firm's time zone, the firm's opening
 * hours (its main office's, else Monday to Friday 9:00 to 17:00) and the days the firm calendar
 * closes the whole firm (a firm-wide blocked time over a day's opening hours, as a holiday is).
 */
export interface BusinessCalendar {
  timezone: string;
  /** Opening and closing in minutes from midnight, per weekday 0 (Sunday) to 6; absent: closed. */
  hours: ReadonlyMap<number, { open: number; close: number }>;
  /** Firm-wide closed time on the firm calendar (a holiday). */
  closed: readonly { startsAt: Date; endsAt: Date }[];
}

/** Earliest day whose closure can change a due moment within the maximum offset. */
export function businessCalendarLookbackStart(now: Date, timezone: string): Date {
  const today = zonedDate(timezone, now.getTime());
  // Two calendar days per business day conservatively covers weekends and holiday gaps.
  return new Date(zonedInstant(timezone, addDays(today, -MAX_BUSINESS_DAY_OFFSET * 2), 0));
}

/** Monday to Friday, 9:00 to 17:00. */
export const STANDARD_HOURS: ReadonlyMap<number, { open: number; close: number }> = new Map(
  [1, 2, 3, 4, 5].map((d) => [d, { open: 9 * 60, close: 17 * 60 }]),
);

/** A firm's office hours as one opening per weekday (its earliest opening and latest closing). */
export function hoursOf(
  rows: { weekday: number; opensAt: Date; closesAt: Date }[],
): ReadonlyMap<number, { open: number; close: number }> {
  if (rows.length === 0) return STANDARD_HOURS;
  const m = (t: Date) => t.getUTCHours() * 60 + t.getUTCMinutes();
  const out = new Map<number, { open: number; close: number }>();
  for (const r of rows) {
    const was = out.get(r.weekday);
    out.set(r.weekday, {
      open: Math.min(was?.open ?? Infinity, m(r.opensAt)),
      close: Math.max(was?.close ?? -Infinity, m(r.closesAt)),
    });
  }
  return out;
}

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Is the firm open on this day (its zone): a weekday with hours, not closed on the calendar? */
export function isBusinessDay(cal: BusinessCalendar, date: string): boolean {
  const h = cal.hours.get(weekdayOf(date));
  if (!h || h.close <= h.open) return false;
  const open = zonedInstant(cal.timezone, date, h.open);
  const close = zonedInstant(cal.timezone, date, h.close);
  return !cal.closed.some((b) => b.startsAt.getTime() <= open && b.endsAt.getTime() >= close);
}

function nextBusinessDay(cal: BusinessCalendar, date: string): string {
  let d = date;
  // Two years of closed days would be a calendar mistake; stop rather than loop.
  for (let i = 0; i < 731; i++) {
    d = addDays(d, 1);
    if (isBusinessDay(cal, d)) return d;
  }
  throw new Error('No business day in the next two years');
}

function previousBusinessDay(cal: BusinessCalendar, date: string): string {
  let d = date;
  for (let i = 0; i < 731; i++) {
    d = addDays(d, -1);
    if (isBusinessDay(cal, d)) return d;
  }
  throw new Error('No business day in the previous two years');
}

/**
 * The moment `days` business days after `from`. Inside opening hours the same day counts as the
 * start (a 10:00 Monday change, 1 business day: 10:00 Tuesday). Before opening it starts at
 * opening; after closing, or on a closed day, it rolls to the next business day at opening. The
 * time of day is kept, but never outside the opening hours of the day it lands on.
 */
export function businessDaysLater(from: Date, days: number, cal: BusinessCalendar): Date {
  let date = zonedDate(cal.timezone, from.getTime());
  const local = (wallTime(cal.timezone, from.getTime()) - Date.parse(`${date}T00:00:00Z`)) / 60_000;
  const today = cal.hours.get(weekdayOf(date));
  let at: number;
  if (today && isBusinessDay(cal, date) && local < today.close) {
    at = Math.max(local, today.open);
  } else {
    date = nextBusinessDay(cal, date);
    at = cal.hours.get(weekdayOf(date))!.open;
  }
  for (let i = 0; i < Math.max(0, Math.floor(days)); i++) date = nextBusinessDay(cal, date);
  const h = cal.hours.get(weekdayOf(date))!;
  return new Date(zonedInstant(cal.timezone, date, Math.min(Math.max(at, h.open), h.close)));
}

/** Shift a moment by business days in either direction, keeping its local wall time in hours. */
export function businessDaysShifted(from: Date, days: number, cal: BusinessCalendar): Date {
  if (days >= 0) return businessDaysLater(from, days, cal);
  let date = zonedDate(cal.timezone, from.getTime());
  let local = (wallTime(cal.timezone, from.getTime()) - Date.parse(`${date}T00:00:00Z`)) / 60_000;
  const h = cal.hours.get(weekdayOf(date));
  let remaining = Math.abs(Math.floor(days));
  if (!h || !isBusinessDay(cal, date) || local < h.open) {
    // Before opening, or on a closed day, the anchor is the previous business day's close.
    // Reaching it crosses no business day, so the full count still applies: one business day
    // before Monday 8:59 is Thursday 17:00, right next to Friday 9:00 from Monday 9:00.
    date = previousBusinessDay(cal, date);
    local = cal.hours.get(weekdayOf(date))!.close;
  }
  while (remaining-- > 0) date = previousBusinessDay(cal, date);
  const target = cal.hours.get(weekdayOf(date))!;
  return new Date(
    zonedInstant(cal.timezone, date, Math.min(Math.max(local, target.open), target.close)),
  );
}

/**
 * Shift a date-only anchor by business dates and return the firm's opening time on that date.
 * The anchor is a YYYY-MM-DD stored at UTC midnight; interpreting it as an instant in a western
 * time zone would incorrectly move it to the previous date.
 */
export function businessDateShifted(anchor: Date, days: number, cal: BusinessCalendar): Date {
  let date = anchor.toISOString().slice(0, 10);
  let remaining = Math.abs(Math.floor(days));
  const move = days < 0 ? previousBusinessDay : nextBusinessDay;
  if (!isBusinessDay(cal, date)) {
    date = days < 0 ? previousBusinessDay(cal, date) : nextBusinessDay(cal, date);
    remaining = Math.max(0, remaining - 1);
  }
  while (remaining-- > 0) date = move(cal, date);
  const hours = cal.hours.get(weekdayOf(date))!;
  return new Date(zonedInstant(cal.timezone, date, hours.open));
}

/** The minutes a delay of business days is kept as (the amount; the moment is worked out above). */
export const BUSINESS_DAY_MINUTES = 1_440;
