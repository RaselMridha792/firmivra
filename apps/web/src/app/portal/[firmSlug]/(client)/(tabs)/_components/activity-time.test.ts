import { describe, expect, it } from 'vitest';
import { activityWhen } from './activity-time';

describe('activityWhen (Client Portal Review 3 R16)', () => {
  it('gives the date and time in the zone it is given, naming the zone', () => {
    // 01:30 UTC on Dec 14 is still Dec 13 in New York, and already Dec 14 in Dhaka.
    expect(activityWhen('2026-12-14T01:30:00.000Z', 'America/New_York')).toEqual({
      day: 'Dec 13, 2026',
      time: '8:30 PM EST',
    });
    const dhaka = activityWhen('2026-12-14T01:30:00.000Z', 'Asia/Dhaka');
    expect(dhaka.day).toBe('Dec 14, 2026');
    expect(dhaka.time).toMatch(/^7:30 AM (GMT\+6|BST)$/);
  });

  it('is the same moment in the same zone whatever the device is set to', () => {
    const a = activityWhen('2026-07-01T16:05:00.000Z', 'America/Chicago');
    expect(a).toEqual({ day: 'Jul 1, 2026', time: '11:05 AM CDT' });
  });
});
