import type { MyService } from '@firmivra/types';

/** My Services' tabs: one place, so every summary of the client's services counts the same (R03). */
export type ServiceGroup = 'active' | 'recurring' | 'completed' | 'cancelled';

export const serviceGroupOf = (s: Pick<MyService, 'status' | 'recurring'>): ServiceGroup =>
  s.status === 'COMPLETED'
    ? 'completed'
    : s.status === 'CANCELLED'
      ? 'cancelled'
      : s.recurring
        ? 'recurring'
        : 'active';

/** How many services each My Services tab shows. */
export function serviceCounts(items: Pick<MyService, 'status' | 'recurring'>[]) {
  const counts: Record<ServiceGroup, number> = {
    active: 0,
    recurring: 0,
    completed: 0,
    cancelled: 0,
  };
  for (const s of items) counts[serviceGroupOf(s)] += 1;
  return counts;
}

/** The services under way, with a stage to show (My Services' milestones). */
export const servicesUnderWay = <T extends Pick<MyService, 'status' | 'stage'>>(items: T[]) =>
  items.filter((s) => s.stage && s.status !== 'COMPLETED' && s.status !== 'CANCELLED');

/**
 * Client Portal Review 3 R12: when something in Recent Activity happened, as the Appointments page
 * shows it: an appointment in the time zone the client chose there (with its name), anything else
 * in the browser's own zone.
 */
export function activityWhen(at: string, timeZone?: string, zoneName?: string) {
  // A calendar date (YYYY-MM-DD) is that day everywhere: read it at noon UTC, shown in UTC.
  const dateOnly = at.length === 10;
  const zone = dateOnly ? { timeZone: 'UTC' } : timeZone ? { timeZone } : {};
  const date = new Date(dateOnly ? at + 'T12:00:00Z' : at);
  return {
    day: date.toLocaleDateString('en-US', {
      ...zone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }),
    time:
      date.toLocaleTimeString('en-US', {
        ...zone,
        hour: 'numeric',
        // On the hour, "10 PM", as the Appointments page writes it.
        ...(date.toLocaleTimeString('en-US', { ...zone, minute: 'numeric' }) === '0'
          ? {}
          : { minute: '2-digit' }),
      }) + (zoneName ? ' ' + zoneName : ''),
  };
}
