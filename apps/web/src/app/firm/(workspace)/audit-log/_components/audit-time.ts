import { zonedInstant } from '@firmivra/types';

/**
 * Audit Log Review 2, R01: the log's times in the firm's time zone, whatever the viewer's
 * computer is set to. Stored times stay UTC; only the display and the date filter use the zone.
 */

/** An entry's time with the zone shown: "Nov 15, 2026, 2:50 PM CST". */
export const when = (iso: string, timeZone: string | undefined) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(iso));

/** The calendar day after `day` (YYYY-MM-DD). */
const nextDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

/**
 * A day in the firm's zone, from its first to its last moment, as the API's instants: Nov 15 in
 * America/Chicago is 06:00:00.000Z to Nov 16 05:59:59.999Z. A daylight-saving day is 23 or 25
 * hours long; its end is the next day's first moment less a millisecond.
 */
export function dayBounds(day: string, timeZone: string): { from: string; to: string } {
  const end = zonedInstant(nextDay(day), '00:00', timeZone).getTime() - 1;
  return {
    from: zonedInstant(day, '00:00', timeZone).toISOString(),
    to: new Date(end).toISOString(),
  };
}

/** Audit Log Review 3, AL-R03: today's date in the firm's zone (YYYY-MM-DD). */
export function dayIn(at: Date | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(at));
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value;
  return `${p('year')}-${p('month')}-${p('day')}`;
}

/** A calendar day moved by whole days, months or years (a missing day ends its month). */
export function shiftDay(day: string, by: { days?: number; months?: number; years?: number }) {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const year = y + (by.years ?? 0);
  const month = m - 1 + (by.months ?? 0);
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const moved = new Date(Date.UTC(year, month, Math.min(d, last) + (by.days ?? 0)));
  return moved.toISOString().slice(0, 10);
}

/** AL-R03: the date shortcuts beside Custom date range. */
export const PRESETS = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
] as const;
export type Preset = (typeof PRESETS)[number]['id'];

/**
 * A shortcut's days, ending today in the firm's zone: Day is today; Week the last 7 days; Month
 * from the day after this date last month; Year the last 365 days. A calendar year back can be
 * 366 days in a leap year, and a 366-day range that holds the fall-back hour is 366 days and an
 * hour, which the API (366 days at most) refuses: 365 days always fit.
 */
export function presetDays(preset: Preset, today: string): { from: string; to: string } {
  const from =
    preset === 'day'
      ? today
      : preset === 'week'
        ? shiftDay(today, { days: -6 })
        : preset === 'month'
          ? shiftDay(shiftDay(today, { months: -1 }), { days: 1 })
          : shiftDay(today, { days: -364 });
  return { from, to: today };
}

/** "Dec 11, 2026" for a calendar day (no zone shift). */
export const dayText = (day: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${day}T00:00:00Z`));

/** "Dec 11 – Dec 17, 2026", or one day. */
export function intervalText(from: string, to: string): string {
  return from === to ? dayText(from) : `${dayText(from)} – ${dayText(to)}`;
}
