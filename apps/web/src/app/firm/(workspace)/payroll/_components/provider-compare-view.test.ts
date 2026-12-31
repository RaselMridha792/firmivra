import type { PayrollProviderComparison } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { comparisonSummary, figureGap, rangeError, rangePresets } from './provider-compare-view';

const compared = (over: Partial<PayrollProviderComparison> = {}): PayrollProviderComparison => ({
  provider: 'QuickBooks Payroll',
  payFrom: '2026-01-01',
  payTo: '2026-12-31',
  checkedAt: '2026-12-29T10:00:00.000Z',
  matches: true,
  totals: [],
  runs: [],
  unreadable: 0,
  ...over,
});
const row = (result: 'MATCH' | 'DIFFERENT') => ({
  runId: null,
  periodStart: '2026-01-01',
  periodEnd: '2026-01-31',
  payDate: '2026-02-05',
  result,
  differences: [],
});

describe('Compare with Provider (Payroll Review 3 F09/B02/B03)', () => {
  it('every offered range can be compared, in a leap year too', () => {
    for (const today of ['2026-12-29', '2028-02-29', '2028-12-31', '2027-01-01']) {
      for (const preset of rangePresets(today)) {
        expect(rangeError(preset.range), `${today} ${preset.id}`).toBeNull();
      }
    }
    expect(rangePresets('2026-12-29').map((p) => p.range)).toEqual([
      { payFrom: '2025-12-30', payTo: '2026-12-29' },
      { payFrom: '2026-01-01', payTo: '2026-12-31' },
      { payFrom: '2025-01-01', payTo: '2025-12-31' },
    ]);
  });

  it('says why a range cannot be compared', () => {
    expect(rangeError({ payFrom: '', payTo: '2026-01-01' })).toBe(
      'Choose the first and the last pay date.',
    );
    expect(rangeError({ payFrom: '2026-02-01', payTo: '2026-01-01' })).toBe(
      'The last pay date is before the first.',
    );
    expect(rangeError({ payFrom: '2024-01-01', payTo: '2026-01-01' })).toBe(
      'Compare at most one year at a time.',
    );
  });

  it('a figure missing on one side is different, with no amount made up', () => {
    expect(figureGap({ firmivraCents: 100, providerCents: 250 })).toEqual({
      same: false,
      cents: 150,
    });
    expect(figureGap({ firmivraCents: null, providerCents: 250 })).toEqual({
      same: false,
      cents: null,
    });
    expect(figureGap({ firmivraCents: null, providerCents: null })).toEqual({
      same: true,
      cents: null,
    });
  });

  it('never calls an empty or partly unread range a match', () => {
    expect(comparisonSummary(compared()).state).toBe('NONE');
    expect(comparisonSummary(compared({ runs: [row('MATCH')] })).state).toBe('MATCH');
    expect(
      comparisonSummary(compared({ runs: [row('MATCH')], unreadable: 1, matches: false })),
    ).toEqual({
      state: 'DIFFERENT',
      text: 'The payrolls that could be read match, but not every payroll could be read.',
    });
    expect(
      comparisonSummary(compared({ runs: [row('MATCH'), row('DIFFERENT')], matches: false })).text,
    ).toBe('1 of 2 payrolls do not match.');
  });
});
