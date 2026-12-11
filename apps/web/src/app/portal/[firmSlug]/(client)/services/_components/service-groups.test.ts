import type { MyService } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { serviceCounts, serviceGroupOf, servicesUnderWay } from './service-groups';

const s = (status: string, recurring = false, stage: string | null = null) =>
  ({ status, recurring, stage }) as Pick<MyService, 'status' | 'recurring' | 'stage'>;

describe('service groups (My Services tabs; R03 Intake summary counts the same)', () => {
  it('puts each service in one tab', () => {
    expect(serviceGroupOf(s('ACTIVE'))).toBe('active');
    expect(serviceGroupOf(s('PENDING'))).toBe('active');
    expect(serviceGroupOf(s('ACTIVE', true))).toBe('recurring');
    expect(serviceGroupOf(s('COMPLETED', true))).toBe('completed');
    expect(serviceGroupOf(s('CANCELLED'))).toBe('cancelled');
  });

  it('counts the tabs and lists the services under way', () => {
    const items = [
      s('ACTIVE', false, 'Preparing return'),
      s('PENDING'),
      s('ACTIVE', true, 'Monthly close'),
      s('COMPLETED', false, 'Filed'),
    ];
    expect(serviceCounts(items)).toEqual({ active: 2, recurring: 1, completed: 1, cancelled: 0 });
    expect(servicesUnderWay(items).map((i) => i.stage)).toEqual([
      'Preparing return',
      'Monthly close',
    ]);
  });
});
