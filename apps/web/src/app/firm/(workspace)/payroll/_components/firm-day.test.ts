import { describe, expect, it } from 'vitest';
import { daysUntil, firmToday } from './firm-day';

// Payroll Review 3 F06: the firm's day, not the viewer's computer, decides "today" near midnight.
describe("F06: the firm's day", () => {
  it('is the calendar day in the firm time zone on both sides of its midnight', () => {
    // Jan 31 at 11:59 PM in New York is Feb 1 in UTC; one minute later it is Feb 1 there too.
    expect(firmToday('America/New_York', new Date('2027-02-01T04:59:00Z'))).toBe('2027-01-31');
    expect(firmToday('America/New_York', new Date('2027-02-01T05:00:00Z'))).toBe('2027-02-01');
    expect(firmToday('America/Los_Angeles', new Date('2027-01-01T07:59:00Z'))).toBe('2026-12-31');
    expect(firmToday('America/Los_Angeles', new Date('2027-01-01T08:00:00Z'))).toBe('2027-01-01');
  });

  it("is not known before the firm's time zone is: never the device's day", () => {
    expect(firmToday(undefined, new Date('2027-02-01T04:59:00Z'))).toBeUndefined();
  });

  it('counts whole days to a date: 0 on the day, negative after it', () => {
    expect(daysUntil('2027-01-31', '2027-01-31')).toBe(0);
    expect(daysUntil('2027-02-01', '2027-01-31')).toBe(1);
    expect(daysUntil('2026-12-31', '2027-01-01')).toBe(-1);
    expect(daysUntil('2027-03-14', '2027-03-10')).toBe(4);
    expect(daysUntil('2027-11-08', '2027-11-06')).toBe(2);
  });
});
