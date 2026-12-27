import { api } from '../../../../../lib/api';
import { useFirmZone, zonedDay, zonedDayKey } from '../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../lib/query';

/**
 * Payroll Review 3 F06: the firm's calendar day ("2027-01-31") at `now`, in the firm's time zone,
 * so "today", "In 3 days" and "days past" follow the firm's day near midnight, never the viewer's
 * computer. Undefined until the zone is known: the device's day is never a stand-in.
 */
export const firmToday = (zone: string | undefined, now: Date = new Date()): string | undefined =>
  zone ? zonedDayKey(now.toISOString(), zone) : undefined;

/** The firm's day for a screen (the shared `availability` query); `failed`: it can't be read. */
export function useFirmDay(): { today: string | undefined; failed: boolean } {
  const zone = useApiQuery(['availability'], () => api.availability.get());
  return { today: firmToday(zone.data?.timezone), failed: zone.isError };
}

/** A moment as its day in the firm's time zone ("Oct 5, 2026"); a dash until the zone is known. */
export function useFirmDayText(): (iso: string) => string {
  const zone = useFirmZone();
  return (iso) => (zone ? zonedDay(iso, zone) : '—');
}

/** Whole days from the firm's `today` to `date`, both calendar days: 0 on the day, negative after. */
export const daysUntil = (date: string, today: string): number =>
  Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
