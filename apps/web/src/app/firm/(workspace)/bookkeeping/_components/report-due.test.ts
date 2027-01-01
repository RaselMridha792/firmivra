import { describe, expect, it } from 'vitest';
import { dayIn, reportDueLabel } from './report-due';

describe('reportDueLabel (Bookkeeping Review 3, report due status)', () => {
  it('says Due Today on the day, Overdue after it, nothing before or without a date', () => {
    expect(reportDueLabel('2026-12-01', '2026-12-01')).toEqual({
      text: 'Due Today',
      tone: 'warning',
    });
    expect(reportDueLabel('2026-11-30', '2026-12-01')).toEqual({ text: 'Overdue', tone: 'danger' });
    expect(reportDueLabel('2026-12-02', '2026-12-01')).toBeNull();
    expect(reportDueLabel(null, '2026-12-01')).toBeNull();
  });

  it("takes today in the firm's time zone", () => {
    // 03:00 UTC on Dec 2 is still Dec 1 in Chicago.
    const at = new Date('2026-12-02T03:00:00Z');
    expect(dayIn('America/Chicago', at)).toBe('2026-12-01');
    expect(dayIn('Asia/Dhaka', at)).toBe('2026-12-02');
  });
});
