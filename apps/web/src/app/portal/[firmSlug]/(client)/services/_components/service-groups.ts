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
