import { describe, expect, it } from 'vitest';
import { monthStart, rangeKind, rangeLabel, reportDatesError, summaryLabel } from './report-range';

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
    expect(reportDatesError('PROFIT_LOSS', '', '2026-11-30', '', today)?.field).toBe('from');
    expect(reportDatesError('PROFIT_LOSS', '2026-11-01', '', '', today)?.field).toBe('to');
    expect(reportDatesError('PROFIT_LOSS', '2026-11-30', '2026-11-01', '', today)).toEqual({
      field: 'to',
      message: 'To cannot be before From.',
    });
    expect(
      reportDatesError('PROFIT_LOSS', '2026-11-01', '2026-11-30', '2026-12-11', today)?.field,
    ).toBe('due');
    expect(reportDatesError('PROFIT_LOSS', '2026-11-01', '2026-11-30', today, today)).toBeNull();
    expect(reportDatesError('PROFIT_LOSS', '2026-11-01', '2026-11-30', '', today)).toBeNull();
  });

  it('a Balance Sheet needs only its As of day, and its period starts that month', () => {
    expect(reportDatesError('BALANCE_SHEET', '', '2026-11-30', '', '2026-12-12')).toBeNull();
    expect(reportDatesError('BALANCE_SHEET', '', '', '', '2026-12-12')?.message).toBe(
      'Choose the day the balances are as of.',
    );
    expect(monthStart('2026-11-20')).toBe('2026-11-01');
  });

  it('a Year-to-Date Summary starts on January 1 and ends in the same year', () => {
    const today = '2026-12-12';
    expect(reportDatesError('YEAR_TO_DATE_SUMMARY', '2026-11-03', '2026-11-20', '', today)).toEqual(
      {
        field: 'from',
        message: 'A Year-to-Date Summary starts on January 1.',
      },
    );
    expect(
      reportDatesError('YEAR_TO_DATE_SUMMARY', '2026-01-01', '2027-01-31', '', today)?.field,
    ).toBe('to');
    expect(
      reportDatesError('YEAR_TO_DATE_SUMMARY', '2026-01-01', '2026-11-20', '', today),
    ).toBeNull();
  });
});

describe('summaryLabel (Rasel, #1866): a summary skips its period only when the label gives back its dates', () => {
  const today = '2026-12-12';
  it('Quarterly Review: only a calendar quarter', () => {
    expect(summaryLabel('QUARTERLY_REVIEW', '2026-10-01', '2026-12-31', today)).toBe('Q4 2026');
    expect(summaryLabel('QUARTERLY_REVIEW', '2026-11-03', '2026-11-20', today)).toBeNull();
    expect(summaryLabel('QUARTERLY_REVIEW', '2026-10-01', '2026-11-30', today)).toBeNull();
  });

  it('Year-to-Date: January 1 to the year end, or to today in this year', () => {
    expect(summaryLabel('YEAR_TO_DATE_SUMMARY', '2026-01-01', '2026-12-12', today)).toBe('2026');
    expect(summaryLabel('YEAR_TO_DATE_SUMMARY', '2025-01-01', '2025-12-31', today)).toBe('2025');
    // The API would read these as January 1 to today, not the days chosen.
    expect(summaryLabel('YEAR_TO_DATE_SUMMARY', '2026-01-01', '2026-11-20', today)).toBeNull();
    expect(summaryLabel('YEAR_TO_DATE_SUMMARY', '2026-01-01', '2026-12-31', today)).toBeNull();
    expect(summaryLabel('YEAR_TO_DATE_SUMMARY', '2026-11-03', '2026-11-20', today)).toBeNull();
  });

  it('every other report always takes the period path', () => {
    expect(summaryLabel('PROFIT_LOSS', '2026-10-01', '2026-12-31', today)).toBeNull();
  });
});
