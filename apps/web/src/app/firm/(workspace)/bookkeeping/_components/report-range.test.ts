import { describe, expect, it } from 'vitest';
import { rangeKind, rangeLabel, reportDatesError } from './report-range';

describe('report From and To (Bookkeeping Review 3, Report Setup)', () => {
  it('names a whole month, quarter or year as the API names its periods', () => {
    expect(rangeKind('2026-11-01', '2026-11-30')).toBe('MONTH');
    expect(rangeLabel('2026-11-01', '2026-11-30')).toBe('November 2026');
    expect(rangeKind('2028-02-01', '2028-02-29')).toBe('MONTH');
    expect(rangeKind('2026-10-01', '2026-12-31')).toBe('QUARTER');
    expect(rangeLabel('2026-10-01', '2026-12-31')).toBe('Q4 2026');
    expect(rangeKind('2026-01-01', '2026-12-31')).toBe('YEAR');
    expect(rangeLabel('2026-01-01', '2026-12-31')).toBe('2026');
  });

  it('names any other range by its days', () => {
    expect(rangeKind('2026-11-03', '2026-11-20')).toBe('CUSTOM');
    expect(rangeLabel('2026-11-03', '2026-11-20')).toBe('Nov 3 – Nov 20, 2026');
    // Two months that are not a quarter.
    expect(rangeKind('2026-11-01', '2026-12-31')).toBe('CUSTOM');
    expect(rangeLabel('2026-12-15', '2027-01-15')).toBe('Dec 15, 2026 – Jan 15, 2027');
  });

  it('needs both dates, To not before From, and a Due Date that is not past', () => {
    const today = '2026-12-12';
    expect(reportDatesError('', '2026-11-30', '', today)?.field).toBe('from');
    expect(reportDatesError('2026-11-01', '', '', today)?.field).toBe('to');
    expect(reportDatesError('2026-11-30', '2026-11-01', '', today)).toEqual({
      field: 'to',
      message: 'To cannot be before From.',
    });
    expect(reportDatesError('2026-11-01', '2026-11-30', '2026-12-11', today)?.field).toBe('due');
    expect(reportDatesError('2026-11-01', '2026-11-30', today, today)).toBeNull();
    expect(reportDatesError('2026-11-01', '2026-11-30', '', today)).toBeNull();
  });
});
