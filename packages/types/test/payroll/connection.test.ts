import { describe, expect, it } from 'vitest';
import { scheduledPayDate } from '../../src/index.js';

// Payroll Review 3 F06: the next pay date is on or after today. Each period is paid 4 days after
// it ends, so the last one's pay date comes before the current one's.
describe('scheduledPayDate', () => {
  it('keeps a pay date that is today, and moves on the day after', () => {
    // Weekly periods run Monday to Sunday: Jan 4 to 10, 2027 is paid on Thursday Jan 14.
    expect(scheduledPayDate('WEEKLY', '2027-01-14')).toBe('2027-01-14');
    expect(scheduledPayDate('WEEKLY', '2027-01-15')).toBe('2027-01-21');
    // Biweekly: Jan 4 to 17 is paid on Jan 21.
    expect(scheduledPayDate('BIWEEKLY', '2027-01-21')).toBe('2027-01-21');
    expect(scheduledPayDate('BIWEEKLY', '2027-01-22')).toBe('2027-02-04');
    expect(scheduledPayDate('SEMI_MONTHLY', '2027-01-19')).toBe('2027-01-19');
    expect(scheduledPayDate('SEMI_MONTHLY', '2027-01-20')).toBe('2027-02-04');
    expect(scheduledPayDate('MONTHLY', '2027-02-04')).toBe('2027-02-04');
    expect(scheduledPayDate('MONTHLY', '2027-02-05')).toBe('2027-03-04');
  });

  it('is the pay date of the period that just ended while that is still ahead', () => {
    expect(scheduledPayDate('WEEKLY', '2027-01-11')).toBe('2027-01-14');
    // December's payroll, on the first day of the new year.
    expect(scheduledPayDate('MONTHLY', '2027-01-01')).toBe('2027-01-04');
  });
});
