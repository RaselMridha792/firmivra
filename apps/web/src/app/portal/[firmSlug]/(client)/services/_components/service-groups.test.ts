import type { MyService } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { activityWhen, serviceCounts, serviceGroupOf, servicesUnderWay } from './service-groups';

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

describe('Recent Activity times (Client Portal Review 3 R12)', () => {
  // 9:30 PM in Kolkata is 11:00 AM in New York (EST) on the same day.
  const at = '2026-12-07T16:00:00.000Z';

  it('shows an appointment in the time zone the client chose, with its name', () => {
    expect(activityWhen(at, 'America/New_York', 'Eastern')).toEqual({
      day: 'Dec 7, 2026',
      time: '11:00 AM Eastern',
    });
    expect(activityWhen(at, 'Asia/Kolkata', 'Kolkata')).toEqual({
      day: 'Dec 7, 2026',
      time: '9:30 PM Kolkata',
    });
  });

  it('crosses into the next day where the client is', () => {
    expect(activityWhen('2026-12-07T20:00:00.000Z', 'Asia/Dhaka').day).toBe('Dec 8, 2026');
  });

  it('reads a calendar date as that day', () => {
    expect(activityWhen('2026-12-07', 'America/Los_Angeles').day).toBe('Dec 7, 2026');
  });
});
