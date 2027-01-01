import type { ReportDefinitionView } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { versionChanges } from './version-changes';

const sources = [
  {
    key: 'invoices_payments',
    label: 'Invoices & Payments',
    fields: [
      { key: 'client', label: 'Client', type: 'TEXT' },
      { key: 'amount', label: 'Amount', type: 'MONEY' },
      {
        key: 'status',
        label: 'Status',
        type: 'STATUS',
        options: [{ value: 'PAID', label: 'Paid' }],
      },
    ],
  },
] as never;
const def = (over: object = {}): ReportDefinitionView =>
  ({
    category: 'FINANCIAL',
    dataSource: 'invoices_payments',
    columns: ['client', 'amount'],
    filters: { logic: 'AND', conditions: [], groups: [] },
    groupBy: null,
    sortBy: null,
    sortDescending: true,
    showTotals: true,
    showPercentage: false,
    compareTo: 'NONE',
    date: { rule: 'ROLLING', preset: 'this_year' },
    chartType: 'AUTO',
    showDataLabels: false,
    showLegend: true,
    includeTaxRevenue: false,
    ...over,
  }) as ReportDefinitionView;

describe('versionChanges (Reports Review 3 row 14)', () => {
  it('says nothing for the same definition', () => {
    expect(versionChanges(def(), def(), sources)).toEqual([]);
  });

  it('names only what differs, in words and not in keys or cents', () => {
    const then = def({
      columns: ['client'],
      groupBy: 'status',
      date: { rule: 'FIXED', from: '2026-01-01', to: '2026-03-31' },
      filters: {
        logic: 'OR',
        conditions: [
          { field: 'amount', op: 'GREATER_THAN', value: 50_050 },
          { field: 'status', op: 'IS_ANY_OF', value: ['PAID'] },
        ],
        groups: [],
      },
    });
    expect(versionChanges(def(), then, sources)).toEqual([
      { label: 'Columns', now: 'Client, Amount', then: 'Client' },
      {
        label: 'Filters',
        now: 'None',
        then: 'Amount greater than $500.50 or Status is any of Paid',
      },
      { label: 'Dates', now: 'This Year', then: 'Jan 1, 2026 – Mar 31, 2026' },
      { label: 'Group by', now: 'No grouping', then: 'Status' },
    ]);
  });

  it('still shows a field the source no longer has', () => {
    expect(versionChanges(def(), def({ columns: ['client', 'gone'] }), sources)).toEqual([
      { label: 'Columns', now: 'Client, Amount', then: 'Client, gone' },
    ]);
  });
});
