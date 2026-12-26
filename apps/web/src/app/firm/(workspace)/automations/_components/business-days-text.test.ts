import { describe, expect, it } from 'vitest';
import {
  businessHoursText,
  clockLabel,
  closedDayLabel,
  closedDaysText,
} from './business-days-text';

// Automations Review 3 R20: the firm's business-day calendar in words.
const day = (weekday: number, opensAt = '09:00', closesAt = '17:00') => ({
  weekday,
  opensAt,
  closesAt,
});

describe('business days in words (Automations Review 3 R20)', () => {
  it('writes a time on the 12-hour clock', () => {
    expect(clockLabel('09:00')).toBe('9:00 AM');
    expect(clockLabel('17:30')).toBe('5:30 PM');
    expect(clockLabel('12:00')).toBe('12:00 PM');
    expect(clockLabel('00:15')).toBe('12:15 AM');
  });

  it('joins days in a row that share their hours', () => {
    expect(businessHoursText([1, 2, 3, 4, 5].map((d) => day(d)))).toBe(
      'Monday to Friday, 9:00 AM to 5:00 PM',
    );
    expect(businessHoursText([...[1, 2, 3, 4].map((d) => day(d)), day(5, '09:00', '13:00')])).toBe(
      'Monday to Thursday, 9:00 AM to 5:00 PM; Friday, 9:00 AM to 1:00 PM',
    );
    // A weekday the office is closed breaks the range, whatever order the days arrive in.
    expect(businessHoursText([day(5), day(1), day(2), day(4)])).toBe(
      'Monday to Tuesday, 9:00 AM to 5:00 PM; Thursday to Friday, 9:00 AM to 5:00 PM',
    );
  });

  it('names each closed day, or says there are none', () => {
    expect(closedDayLabel('2026-12-25')).toBe('Fri, Dec 25, 2026');
    expect(closedDaysText(['2026-12-25', '2027-01-01'])).toBe(
      'Closed on your firm calendar: Fri, Dec 25, 2026; Fri, Jan 1, 2027.',
    );
    expect(closedDaysText([])).toBe('Your firm calendar has no closed days in the next 12 months.');
  });
});
