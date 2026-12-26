import { zonedDayKey } from '../../../../../lib/firm-zone';

/**
 * Payroll Review 3 F06: the firm's calendar day ("2027-01-31") at `now`, in the firm's time zone
 * (the device's until the zone has loaded), so "today", "In 3 days" and "days past" follow the
 * firm's day near midnight, never the viewer's computer.
 */
export const firmToday = (zone: string | undefined, now: Date = new Date()): string =>
  zonedDayKey(now.toISOString(), zone);

/** Whole days from the firm's `today` to `date`, both calendar days: 0 on the day, negative after. */
export const daysUntil = (date: string, today: string): number =>
  Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
