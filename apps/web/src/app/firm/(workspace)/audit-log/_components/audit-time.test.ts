import { AuditLogQuery } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { dayBounds, dayIn, intervalText, presetDays, shiftDay, when } from './audit-time';

// Audit Log Review 2, R01a and R01b: times and date filters in the firm's zone, whatever the
// viewer's computer is set to (her browser was Eastern, the firm Central).
describe('audit log times in the firm zone', () => {
  it('shows 20:50Z as 2:50 PM CST for a Chicago firm, with the zone', () => {
    expect(when('2026-11-15T20:50:22.000Z', 'America/Chicago')).toBe('Nov 15, 2026, 2:50 PM CST');
    expect(when('2026-11-15T20:50:22.000Z', 'America/New_York')).toBe('Nov 15, 2026, 3:50 PM EST');
  });

  it('bounds a Chicago day from 06:00Z to 05:59:59.999Z the next day', () => {
    expect(dayBounds('2026-11-15', 'America/Chicago')).toEqual({
      from: '2026-11-15T06:00:00.000Z',
      to: '2026-11-16T05:59:59.999Z',
    });
  });

  it('keeps a daylight-saving day whole: 23 hours in March, 25 in November', () => {
    expect(dayBounds('2026-03-08', 'America/Chicago')).toEqual({
      from: '2026-03-08T06:00:00.000Z',
      to: '2026-03-09T04:59:59.999Z',
    });
    expect(dayBounds('2026-11-01', 'America/Chicago')).toEqual({
      from: '2026-11-01T05:00:00.000Z',
      to: '2026-11-02T05:59:59.999Z',
    });
  });

  it('crosses the year at the firm’s midnight', () => {
    expect(dayBounds('2026-12-31', 'America/Los_Angeles')).toEqual({
      from: '2026-12-31T08:00:00.000Z',
      to: '2027-01-01T07:59:59.999Z',
    });
  });
});

// Audit Log Review 3, AL-R03 and AL-R09: the date shortcuts end today in the firm's zone, and a
// day's edges hold across local midnight and the spring-forward hour.
describe('date shortcuts and day edges', () => {
  it('takes today in the firm zone, not the computer’s', () => {
    // 03:30Z on Dec 17 is still Dec 16 in Chicago.
    expect(dayIn('2026-12-17T03:30:00.000Z', 'America/Chicago')).toBe('2026-12-16');
    expect(dayIn('2026-12-17T03:30:00.000Z', 'Asia/Dhaka')).toBe('2026-12-17');
  });

  it('Day, Week, Month and Year end today and never pass 366 days', () => {
    expect(presetDays('day', '2026-12-17')).toEqual({ from: '2026-12-17', to: '2026-12-17' });
    expect(presetDays('week', '2026-12-17')).toEqual({ from: '2026-12-11', to: '2026-12-17' });
    expect(presetDays('month', '2026-12-17')).toEqual({ from: '2026-11-18', to: '2026-12-17' });
    expect(presetDays('year', '2026-12-17')).toEqual({ from: '2025-12-18', to: '2026-12-17' });
    // March 31 back a month is Feb 28, so the month starts on March 1.
    expect(presetDays('month', '2027-03-31')).toEqual({ from: '2027-03-01', to: '2027-03-31' });
    // A year through Feb 29, 2028: the last 365 days, within the API's 366.
    const leap = presetDays('year', '2028-03-01');
    const b = {
      from: dayBounds(leap.from, 'America/Chicago'),
      to: dayBounds(leap.to, 'America/Chicago'),
    };
    const span = Date.parse(b.to.to) - Date.parse(b.from.from);
    expect(span).toBeLessThanOrEqual(366 * 24 * 60 * 60_000);
    expect(shiftDay('2028-02-29', { years: -1 })).toBe('2027-02-28');
  });

  it('Year on Nov 6, 2028 in Chicago (leap year and the fall-back hour) stays within 366 days', () => {
    // Nov 7, 2027 to Nov 6, 2028 would be 366 days and an hour: the API refuses it.
    const year = presetDays('year', '2028-11-06');
    expect(year).toEqual({ from: '2027-11-08', to: '2028-11-06' });
    for (const zone of ['America/Chicago', 'America/New_York', 'America/Los_Angeles']) {
      const span =
        Date.parse(dayBounds(year.to, zone).to) - Date.parse(dayBounds(year.from, zone).from);
      expect(span).toBeLessThanOrEqual(366 * 24 * 60 * 60_000);
      expect(
        AuditLogQuery.safeParse({
          from: dayBounds(year.from, zone).from,
          to: dayBounds(year.to, zone).to,
        }).success,
      ).toBe(true);
    }
    // Every Year in 2028, in a fall-back zone, is a range the API takes.
    for (let d = Date.UTC(2028, 0, 1); d < Date.UTC(2029, 0, 1); d += 24 * 60 * 60_000) {
      const range = presetDays('year', new Date(d).toISOString().slice(0, 10));
      const query = {
        from: dayBounds(range.from, 'America/Chicago').from,
        to: dayBounds(range.to, 'America/Chicago').to,
      };
      expect(AuditLogQuery.safeParse(query).success, JSON.stringify(query)).toBe(true);
    }
  });

  it('a row a millisecond before local midnight is that day; at midnight, the next', () => {
    const dec16 = dayBounds('2026-12-16', 'America/Chicago');
    expect(dec16.to).toBe('2026-12-17T05:59:59.999Z');
    expect(dayIn('2026-12-17T05:59:59.999Z', 'America/Chicago')).toBe('2026-12-16');
    expect(dayIn('2026-12-17T06:00:00.000Z', 'America/Chicago')).toBe('2026-12-17');
  });

  it('around spring forward, 1:59 AM CST and 3:00 AM CDT are the same day', () => {
    expect(when('2026-03-08T07:59:59.000Z', 'America/Chicago')).toBe('Mar 8, 2026, 1:59 AM CST');
    expect(when('2026-03-08T08:00:00.000Z', 'America/Chicago')).toBe('Mar 8, 2026, 3:00 AM CDT');
    expect(dayIn('2026-03-08T08:00:00.000Z', 'America/Chicago')).toBe('2026-03-08');
  });

  it('says the interval in words', () => {
    expect(intervalText('2026-12-11', '2026-12-17')).toBe('Dec 11, 2026 – Dec 17, 2026');
    expect(intervalText('2026-12-17', '2026-12-17')).toBe('Dec 17, 2026');
  });
});
