/**
 * Client Portal Review 3 R11: the reminder time of a note, from the datetime-local value. The
 * browser's year box takes up to six digits, so typing a date and time straight through can put
 * the time into the year (202603-12-15T14:06): that, a half-typed time and a past time are each
 * asked for in plain words here, before the API sees them.
 */
export type ReminderTime = { ok: true; iso: string } | { ok: false; issue: string };

/**
 * The latest value the input takes: a four-digit year, so the browser moves on to the time. A day
 * short of the last one, so the time is still a four-digit year in UTC from any time zone.
 */
export const REMINDER_MAX = '9999-12-30T23:59';

const SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

export function reminderTime(value: string, now: Date = new Date()): ReminderTime {
  if (!value) return { ok: false, issue: 'Pick the date and time for your reminder' };
  const at = new Date(value);
  if (!SHAPE.test(value) || Number.isNaN(at.getTime()) || !/^\d{4}-/.test(at.toISOString())) {
    return {
      ok: false,
      issue: 'Check the reminder date: the year has four digits, for example 12/15/2026, 3:26 PM',
    };
  }
  if (at.getTime() <= now.getTime()) {
    return { ok: false, issue: 'Pick a reminder time in the future' };
  }
  return { ok: true, iso: at.toISOString() };
}

/** A datetime-local value ("2026-10-20T09:00") for a time, in this browser's time zone. */
export function toLocalInput(d: Date): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
