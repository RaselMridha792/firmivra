// Pure calendar logic for appointments (R12 step 2): the firm's time zone, free slots on a
// 15-minute grid, the portal's choice of staff member and the client's change window. No
// database here, so the unit tests cover it directly (test/unit/appointments.test.ts).

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Slots start on this grid (System Wiring section 2). */
export const GRID_MINUTES = 15;
/**
 * The change window every appointment type reports and accepts, in hours before the start, until
 * R0 adds appointment_types.cancel_cutoff_hours. Client Portal Review 3 R17: the start, the same
 * as the portal enforces (CLIENT_CHANGE_CUTOFF_HOURS), so the firm's screens never promise a
 * 24-hour rule that no longer applies (the lead's Dec 13 review).
 */
export const DEFAULT_CUTOFF_HOURS = 0;
/**
 * Client Portal Review 3 R17 (decided): a client may cancel any time before the start, and
 * same-day rescheduling is allowed by default, so the client's own change window runs until the
 * start. A new time still keeps the type's Minimum Notice and Booking Window.
 */
export const CLIENT_CHANGE_CUTOFF_HOURS = 0;
/** The firm's time zone when it has no settings row yet (the column's default). */
export const DEFAULT_TIME_ZONE = 'America/New_York';

/** A half-open span of time [start, end) in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

/** One range of a member's regular week; times of day in the firm's time zone. */
export interface WorkingRange {
  weekday: number;
  startsAt: string;
  endsAt: string;
}

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** A time zone Intl knows, else the default (settings only store canonical IANA names). */
export function usableTimeZone(timeZone: string | null | undefined): string {
  if (!timeZone) return DEFAULT_TIME_ZONE;
  try {
    formatter(timeZone);
    return timeZone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** How far `timeZone`'s wall clock is ahead of UTC at `instant`, in ms (New York in July: -4 h). */
export function offsetAt(timeZone: string, instant: number): number {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(instant))) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  const wall = Date.UTC(
    parts['year'] ?? 1970,
    (parts['month'] ?? 1) - 1,
    parts['day'] ?? 1,
    parts['hour'] ?? 0,
    parts['minute'] ?? 0,
    parts['second'] ?? 0,
  );
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant when the wall clock in `timeZone` shows `date` (YYYY-MM-DD) at `minutes` past
 * midnight. A time repeated when the clocks go back maps to its first occurrence. A time skipped
 * when they go forward maps past the gap by the time it was into it (New York's 02:30 on the
 * spring change is 03:30 EDT), and a day whose first hour is skipped starts after the gap
 * (Santiago, 2026-09-06), so a day's span never takes in the hour before it (#102 review).
 */
export function zonedInstant(timeZone: string, date: string, minutes: number): number {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE;
  const before = offsetAt(timeZone, wall - DAY);
  const after = offsetAt(timeZone, wall + DAY);
  const exact = [wall - before, wall - after].filter((t) => t + offsetAt(timeZone, t) === wall);
  return exact.length > 0 ? Math.min(...exact) : wall - Math.min(before, after);
}

/** The local date and time represented as a UTC timestamp for calendar arithmetic. */
export const wallTime = (timeZone: string, instant: number): number =>
  instant + offsetAt(timeZone, instant);

/** The calendar date (YYYY-MM-DD) of `instant` in `timeZone`. */
export function zonedDate(timeZone: string, instant: number): string {
  return new Date(wallTime(timeZone, instant)).toISOString().slice(0, 10);
}

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** 0 = Sunday ... 6 = Saturday, as working_hours.weekday. */
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** "09:30" to 570. */
export function minutesOf(timeOfDay: string): number {
  const [h, m] = timeOfDay.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** A TIME column (Prisma reads it as a date on 1970-01-01, UTC) to "HH:MM", and back. */
export const timeOfDayFromDb = (value: Date) => value.toISOString().slice(11, 16);
export const timeOfDayToDb = (timeOfDay: string) => new Date(`1970-01-01T${timeOfDay}:00.000Z`);

/** One weekday's ranges in minutes, sorted, with touching ranges joined (09-12 and 12-13). */
export function dayRanges(hours: readonly WorkingRange[], weekday: number): [number, number][] {
  const ranges = hours
    .filter((h) => h.weekday === weekday)
    .map((h): [number, number] => [minutesOf(h.startsAt), minutesOf(h.endsAt)])
    .sort((a, b) => a[0] - b[0]);
  const joined: [number, number][] = [];
  for (const [start, end] of ranges) {
    const last = joined.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else joined.push([start, end]);
  }
  return joined;
}

export interface SlotQuery {
  timeZone: string;
  /** First and last calendar date, both included (firm time zone). */
  from: string;
  to: string;
  /** The appointment's length. */
  minutes: number;
  /** Not before this instant (now): a start at or before it is not offered. */
  notBefore: number;
  /** Not after this instant: a later start is not offered. None means no limit. */
  notAfter?: number;
}

/** A type's client booking rules (Appointments Review 2 row 2): Minimum Notice, Booking Window. */
export interface BookingRules {
  minNoticeMinutes: number;
  maxAdvanceDays: number | null;
  /** Hours, for windows shorter than a day; when set it wins over `maxAdvanceDays`. */
  maxWindowHours: number | null;
  /** Review 2 (R4): minutes the staff member keeps free before and after it. */
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}

export const BOOKING_RULES_SELECT = {
  minNoticeMinutes: true,
  maxAdvanceDays: true,
  maxWindowHours: true,
  bufferBeforeMinutes: true,
  bufferAfterMinutes: true,
} as const;

/** Review 2 (R4): the buffers a client's new time keeps (none without a type). */
export const buffersOf = (rules: BookingRules | null) => ({
  before: rules?.bufferBeforeMinutes ?? 0,
  after: rules?.bufferAfterMinutes ?? 0,
});

/**
 * When a client may book a start (portal Book and Reschedule): after now plus the type's Minimum
 * Notice, and no later than now plus its Booking Window (its hours when set, else its days; none
 * is no limit). Without a type, any start after now. The firm's own staff are not limited.
 */
export function bookingSpan(
  rules: BookingRules | null,
  now: number,
): Pick<SlotQuery, 'notBefore' | 'notAfter'> {
  if (!rules) return { notBefore: now };
  const notBefore = now + rules.minNoticeMinutes * MINUTE;
  const window =
    rules.maxWindowHours !== null
      ? rules.maxWindowHours * HOUR
      : rules.maxAdvanceDays !== null
        ? rules.maxAdvanceDays * DAY
        : null;
  return window === null ? { notBefore } : { notBefore, notAfter: now + window };
}

/**
 * Starts on the 15-minute grid of one member's working hours where `minutes` fit inside the
 * range, after `notBefore`, ignoring what is busy. Ranges count from their start, so a range
 * that starts at 09:00 offers 09:00, 09:15, ...
 */
export function gridStarts(query: SlotQuery, hours: readonly WorkingRange[]): Interval[] {
  const out: Interval[] = [];
  const length = query.minutes * MINUTE;
  for (let date = query.from; date <= query.to; date = addDays(date, 1)) {
    for (const [startMin, endMin] of dayRanges(hours, weekdayOf(date))) {
      const rangeEnd = zonedInstant(query.timeZone, date, endMin);
      for (
        let start = zonedInstant(query.timeZone, date, startMin);
        start + length <= rangeEnd;
        start += GRID_MINUTES * MINUTE
      ) {
        if (start > query.notBefore && (query.notAfter === undefined || start <= query.notAfter)) {
          out.push({ start, end: start + length });
        }
      }
    }
  }
  return out;
}

/** The grid starts that overlap nothing in `busy` (appointments, blocked time). */
export function freeStarts(
  query: SlotQuery,
  hours: readonly WorkingRange[],
  busy: readonly Interval[],
): Interval[] {
  return gridStarts(query, hours).filter((slot) => !busy.some((b) => overlaps(b, slot)));
}

export interface Candidate {
  userId: string;
  name: string;
  /** Live appointments that firm-local day. */
  load: number;
}

/**
 * The portal's staff member (R12 Decisions): the client's assigned member when free, otherwise
 * the free member with the fewest appointments that day (then by name, for a stable answer).
 */
export function pickStaff(
  free: readonly Candidate[],
  assignedUserId: string | null,
): Candidate | undefined {
  const assigned = free.find((c) => c.userId === assignedUserId);
  if (assigned) return assigned;
  return [...free].sort(
    (a, b) =>
      a.load - b.load ||
      a.name.localeCompare(b.name) ||
      (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
  )[0];
}

/**
 * The last moment a client may reschedule or cancel: `cutoffHours` before the start (0 = until
 * the start), or null when that is past or the appointment is final.
 */
export function changeableUntil(
  appointment: { status: string; startsAt: Date },
  cutoffHours: number,
  now: number,
): Date | null {
  if (appointment.status !== 'SCHEDULED') return null;
  const last = appointment.startsAt.getTime() - cutoffHours * HOUR;
  return last > now ? new Date(last) : null;
}
