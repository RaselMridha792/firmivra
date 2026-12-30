import {
  type MySchedulesClient,
  type MyServiceSchedules,
  parseInput,
  ServiceSchedule,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { fail } from './compliance-base';

// Compliance Review 3, D01: `api.mySchedules(slug)` in mock mode, one list per firm, so a save stays.
let store: Map<string, MyServiceSchedules> | undefined;

const seed = (): MyServiceSchedules => ({
  items: [
    {
      service: { id: '0199b6a1-0000-7000-8000-00005c000001', name: 'Annual Tax Preparation' },
      preference: null,
    },
    {
      service: { id: '0199b6a1-0000-7000-8000-00005c000002', name: 'Bookkeeping' },
      preference: { cadence: 'MONTHLY', dayOfMonth: 10 },
    },
  ],
});

export function mySchedulesMock(firmSlug: string): MySchedulesClient {
  const mine = () => {
    store ??= new Map();
    const saved = store.get(firmSlug) ?? seed();
    store.set(firmSlug, saved);
    return saved;
  };
  const set = async (serviceId: string, preference: ServiceSchedule | null) => {
    await mockDelay();
    const item = mine().items.find((i) => i.service.id === serviceId);
    if (!item) throw fail(404, 'NOT_FOUND', 'That service was not found.');
    item.preference = preference;
    return structuredClone(mine());
  };
  return {
    list: async () => {
      await mockDelay();
      return structuredClone(mine());
    },
    save: (serviceId, body) => set(serviceId, parseInput(ServiceSchedule, body)),
    remove: (serviceId) => set(serviceId, null),
  };
}
