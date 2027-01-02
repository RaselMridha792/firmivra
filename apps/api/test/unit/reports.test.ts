// R55: the Reports engine and its helpers, which need no database: date ranges in the firm's
// zone and their comparisons, filter evaluation, definition checks, the one computation behind the
// cards, chart and table, the CSV, and when a schedule next runs.
import type { TenantContext } from '../../src/common/request-context.js';
import { describe, expect, it } from 'vitest';
import {
  asOfToday,
  checkDefinition,
  chipsOf,
  comparisonOf,
  compute,
  conditionShapeOk,
  matches,
  presetBounds,
  rangeOf,
  statusMatches,
  type DateSpec,
  type Filters,
} from '../../src/reports/engine.js';
import {
  SYSTEM_REPORTS,
  camel,
  snake,
  safeFileName,
  toRow,
  toView,
  requireCustom,
} from '../../src/reports/reports.common.js';
import { toCsv } from '../../src/reports/reports-export.service.js';
import { describeSchedule, nextRun, zonedInstant } from '../../src/reports/schedule-math.js';
import {
  AGING_BUCKETS,
  SOURCES,
  type Row,
  agingBucketOf,
  isRetained,
  daysPastDue,
  sourceOf,
  taskAge,
} from '../../src/reports/sources.js';

const TZ = 'America/New_York';

describe('date ranges', () => {
  it('resolve each preset in the firm’s calendar', () => {
    const today = '2026-10-17';
    expect(presetBounds('today', today)).toEqual({ from: today, to: today });
    expect(presetBounds('last_7_days', today)).toEqual({ from: '2026-10-11', to: today });
    expect(presetBounds('last_30_days', today)).toEqual({ from: '2026-09-18', to: today });
    expect(presetBounds('this_month', today)).toEqual({ from: '2026-10-01', to: today });
    expect(presetBounds('last_month', today)).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(presetBounds('this_quarter', today)).toEqual({ from: '2026-10-01', to: today });
    expect(presetBounds('last_quarter', today)).toEqual({ from: '2026-07-01', to: '2026-09-30' });
    expect(presetBounds('this_year', today)).toEqual({ from: '2026-01-01', to: today });
    expect(presetBounds('last_year', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    // January: last month is December, last quarter is Q4 of the year before.
    expect(presetBounds('last_month', '2026-01-10')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(presetBounds('last_quarter', '2026-02-10')).toEqual({
      from: '2025-10-01',
      to: '2025-12-31',
    });
  });

  it('the day is the firm’s day, not UTC', () => {
    // 01:30 UTC on Oct 18 is still Oct 17 in New York.
    const range = rangeOf(
      { rule: 'ROLLING', preset: 'today' },
      TZ,
      new Date('2026-10-18T01:30:00Z'),
    );
    expect(range).toMatchObject({ from: '2026-10-17', to: '2026-10-17', label: 'Today' });
  });

  it('end on the firm’s current day at each boundary (RP-F04, Octavia Oct 28)', () => {
    const today = (iso: string) =>
      rangeOf({ rule: 'ROLLING', preset: 'today' }, TZ, new Date(iso)).to;
    // Her case: 00:08 in New York on Oct 28 is Oct 28 there; a minute before midnight is not.
    expect(today('2026-10-28T04:08:00Z')).toBe('2026-10-28');
    expect(today('2026-10-28T03:59:00Z')).toBe('2026-10-27');
    // Daylight saving starts (Mar 8) and ends (Nov 1): the day turns at local midnight.
    expect(today('2026-03-08T04:59:00Z')).toBe('2026-03-07');
    expect(today('2026-03-08T05:01:00Z')).toBe('2026-03-08');
    expect(today('2026-11-01T03:59:00Z')).toBe('2026-10-31');
    expect(today('2026-11-01T04:01:00Z')).toBe('2026-11-01');
    // A leap day, and the first day of a quarter and of a year.
    expect(presetBounds('last_7_days', '2028-02-29')).toEqual({
      from: '2028-02-23',
      to: '2028-02-29',
    });
    expect(presetBounds('last_30_days', '2028-03-01')).toEqual({
      from: '2028-02-01',
      to: '2028-03-01',
    });
    expect(presetBounds('this_quarter', '2026-04-01')).toEqual({
      from: '2026-04-01',
      to: '2026-04-01',
    });
    expect(presetBounds('last_quarter', '2026-04-01')).toEqual({
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(presetBounds('this_year', '2027-01-01')).toEqual({
      from: '2027-01-01',
      to: '2027-01-01',
    });
    expect(presetBounds('last_year', '2027-01-01')).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    });
  });

  it('compare to the previous period and the same period last year', () => {
    const spec: DateSpec = { rule: 'ROLLING', preset: 'last_month' };
    const range = rangeOf(spec, TZ, new Date('2026-10-17T12:00:00Z'));
    expect(comparisonOf(range, spec, 'PREVIOUS_PERIOD')).toMatchObject({
      from: '2026-08-01',
      to: '2026-08-31',
    });
    expect(comparisonOf(range, spec, 'SAME_PERIOD_LAST_YEAR')).toMatchObject({
      from: '2025-09-01',
      to: '2025-09-30',
    });
    expect(comparisonOf(range, spec, 'NONE')).toBeNull();
    const fixed: DateSpec = { rule: 'FIXED', from: '2026-03-01', to: '2026-03-10' };
    const r2 = rangeOf(fixed, TZ);
    expect(comparisonOf(r2, fixed, 'PREVIOUS_PERIOD')).toMatchObject({
      from: '2026-02-19',
      to: '2026-02-28',
    });
    const year: DateSpec = { rule: 'ROLLING', preset: 'this_year' };
    const r3 = rangeOf(year, TZ, new Date('2026-10-17T12:00:00Z'));
    expect(comparisonOf(r3, year, 'PREVIOUS_PERIOD')).toMatchObject({
      from: '2025-01-01',
      to: '2025-10-17',
    });
  });
});

describe('filters', () => {
  const clients = sourceOf('clients')!;
  const fields = new Map(clients.fields.map((f) => [f.key, f]));
  const row = (cells: Row['cells']): Row => ({ id: 'r', cells, links: [] });
  const f = (over: Partial<Filters>): Filters => ({
    logic: 'AND',
    conditions: [],
    groups: [],
    ...over,
  });
  const test = (r: Row, filters: Filters) => matches(r, filters, fields, '2026-10-17');

  it('evaluate by type: text, status, date, empty', () => {
    const r = row({
      name: 'Jamie Sample',
      status: 'ACTIVE',
      createdOn: '2026-10-01',
      source: null,
    });
    expect(test(r, f({ conditions: [{ field: 'name', op: 'CONTAINS', value: 'sample' }] }))).toBe(
      true,
    );
    expect(test(r, f({ conditions: [{ field: 'name', op: 'STARTS_WITH', value: 'sam' }] }))).toBe(
      false,
    );
    expect(
      test(r, f({ conditions: [{ field: 'name', op: 'NOT_CONTAINS', value: 'riley' }] })),
    ).toBe(true);
    expect(
      test(r, f({ conditions: [{ field: 'status', op: 'IS_ANY_OF', value: ['NEW', 'ACTIVE'] }] })),
    ).toBe(true);
    expect(
      test(r, f({ conditions: [{ field: 'status', op: 'IS_NONE_OF', value: ['ACTIVE'] }] })),
    ).toBe(false);
    expect(
      test(
        r,
        f({
          conditions: [
            { field: 'createdOn', op: 'BETWEEN', value: { from: '2026-09-01', to: '2026-10-05' } },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      test(r, f({ conditions: [{ field: 'createdOn', op: 'AFTER', value: '2026-10-01' }] })),
    ).toBe(false);
    expect(
      test(r, f({ conditions: [{ field: 'createdOn', op: 'RELATIVE', value: 'this_month' }] })),
    ).toBe(true);
    expect(test(r, f({ conditions: [{ field: 'source', op: 'IS_EMPTY' }] }))).toBe(true);
  });

  it('combine by AND, OR and inner groups', () => {
    const r = row({ name: 'Jamie', status: 'NEW' });
    const a = { field: 'name', op: 'EQUALS', value: 'jamie' } as const;
    const b = { field: 'status', op: 'IS', value: 'ACTIVE' } as const;
    expect(test(r, f({ conditions: [a, b] }))).toBe(false);
    expect(test(r, f({ logic: 'OR', conditions: [a, b] }))).toBe(true);
    expect(
      test(
        r,
        f({
          conditions: [a],
          groups: [{ logic: 'OR', conditions: [b, { field: 'status', op: 'IS', value: 'NEW' }] }],
        }),
      ),
    ).toBe(true);
    expect(test(r, f({ conditions: [a], groups: [{ logic: 'AND', conditions: [b] }] }))).toBe(
      false,
    );
    expect(test(r, f({}))).toBe(true);
    // A condition on an unknown field matches nothing: a typo never selects everything.
    expect(test(r, f({ conditions: [{ field: 'nope', op: 'EQUALS', value: 'x' }] }))).toBe(false);
  });

  it('values must fit the operator', () => {
    expect(
      conditionShapeOk('NUMBER', { field: 'a', op: 'BETWEEN', value: { from: 1, to: 5 } }),
    ).toBe(true);
    expect(conditionShapeOk('NUMBER', { field: 'a', op: 'BETWEEN', value: 5 })).toBe(false);
    expect(conditionShapeOk('STATUS', { field: 'a', op: 'IS_ANY_OF', value: [] })).toBe(false);
    expect(conditionShapeOk('TEXT', { field: 'a', op: 'IS_EMPTY' })).toBe(true);
    expect(conditionShapeOk('DATE', { field: 'a', op: 'ON', value: 'yesterday' })).toBe(false);
    expect(conditionShapeOk('DATE', { field: 'a', op: 'RELATIVE', value: 'last_30_days' })).toBe(
      true,
    );
    expect(conditionShapeOk('BOOLEAN', { field: 'a', op: 'IS', value: true })).toBe(true);
  });
});

describe('definitions', () => {
  const clients = sourceOf('clients')!;
  const d = (over: object = {}) => ({
    columns: ['name', 'status'],
    filters: { logic: 'AND' as const, conditions: [], groups: [] },
    groupBy: null,
    sortBy: null,
    showTotals: false,
    showPercentage: false,
    compareTo: 'NONE' as const,
    ...over,
  });

  it('are checked against the source: fields, grouping, sorting, operators, totals', () => {
    expect(checkDefinition(d(), clients, true).problems).toEqual([]);
    expect(checkDefinition(d({ columns: ['nope'] }), clients, true).problems[0]).toMatchObject({
      path: 'columns.0',
    });
    expect(checkDefinition(d({ groupBy: 'createdOn' }), clients, true).problems[0]).toMatchObject({
      path: 'groupBy',
    });
    expect(checkDefinition(d({ sortBy: 'nope' }), clients, true).problems[0]).toMatchObject({
      path: 'sortBy',
    });
    expect(checkDefinition(d({ showTotals: true }), clients, true).problems[0]).toMatchObject({
      path: 'showTotals',
    });
    const bad = checkDefinition(
      d({
        filters: {
          logic: 'AND',
          conditions: [
            { field: 'status', op: 'CONTAINS', value: 'x' },
            { field: 'status', op: 'IS', value: 'MARTIAN' },
          ],
          groups: [],
        },
      }),
      clients,
      true,
    );
    expect(bad.problems.map((p) => p.path)).toEqual([
      'filters.conditions.0.op',
      'filters.conditions.1.value',
    ]);
  });

  it('a sensitive field is forbidden to those who may not see it, not merely unknown', () => {
    const r = checkDefinition(d({ columns: ['name', 'email'] }), clients, false);
    expect(r.forbidden).toEqual(['email']);
    expect(r.problems).toEqual([]);
    expect(checkDefinition(d({ columns: ['name', 'email'] }), clients, true).forbidden).toEqual([]);
  });

  it('every built-in report is valid against its own source', () => {
    for (const s of SYSTEM_REPORTS) {
      const source = sourceOf(s.dataSource)!;
      expect(source.category, s.key).toBe(s.category);
      const { problems } = checkDefinition(
        { ...s.definition, filters: s.definition.filters as Filters },
        source,
        true,
      );
      expect(problems, s.key).toEqual([]);
      expect(s.key).toMatch(/^[a-z][a-z0-9_]{0,59}$/);
    }
  });

  it('are stored as the database wants: snake_case names, filters in an array, no pie', () => {
    expect(snake('assignedTo')).toBe('assigned_to');
    expect(camel('created_on')).toBe('createdOn');
    const view = {
      category: 'CLIENT' as const,
      dataSource: 'clients',
      columns: ['name', 'assignedTo'],
      filters: {
        logic: 'OR' as const,
        conditions: [{ field: 'status', op: 'IS' as const, value: 'ACTIVE' }],
        groups: [],
      },
      groupBy: 'accountType',
      sortBy: 'createdOn',
      sortDescending: true,
      showTotals: true,
      showPercentage: false,
      compareTo: 'PREVIOUS_PERIOD' as const,
      date: { rule: 'FIXED' as const, from: '2026-01-01', to: '2026-02-01' },
      chartType: 'PIE' as const,
      showDataLabels: false,
      showLegend: true,
      includeTaxRevenue: false,
    };
    const row = toRow(view);
    expect(row).toMatchObject({
      columns: ['name', 'assigned_to'],
      groupBy: 'account_type',
      sortBy: 'created_on',
      chartType: 'donut',
      includeComparison: true,
      compareTo: 'previous_period',
      dateRule: 'FIXED',
      datePreset: null,
    });
    expect(Array.isArray(row.filters)).toBe(true);
    const back = toView({ ...row, filters: row.filters as unknown } as never);
    expect(back).toMatchObject({
      columns: ['name', 'assignedTo'],
      groupBy: 'accountType',
      sortBy: 'createdOn',
      compareTo: 'PREVIOUS_PERIOD',
      chartType: 'DONUT',
      date: view.date,
    });
    expect(back.filters.conditions).toHaveLength(1);
    expect(safeFileName('Q3 Revenue: <script>', '2026-07-01', '2026-09-30', 'csv')).toBe(
      'Q3-Revenue-script_2026-07-01_2026-09-30.csv',
    );
  });

  it('the catalog lists lower-case field names the database accepts', () => {
    for (const s of SOURCES) {
      for (const f of s.fields) {
        expect(snake(f.key), `${s.key}.${f.key}`).toMatch(/^[a-z][a-z0-9_.]{0,79}$/);
        expect(snake(f.key)).not.toMatch(/ssn|social|password|token|secret|account_number|routing/);
        expect(camel(snake(f.key))).toBe(f.key);
      }
      // A source ranges by one of its date fields, or (the team roster) by none.
      expect(
        s.dateField === null ||
          s.fields.some(
            (f) => f.key === s.dateField && (f.type === 'DATE' || f.type === 'DATETIME'),
          ),
      ).toBe(true);
      expect(s.defaultColumns.every((k) => s.fields.some((f) => f.key === k))).toBe(true);
    }
  });
});

describe('the computation', () => {
  const invoices = sourceOf('invoices_payments')!;
  const range = { from: '2026-10-01', to: '2026-10-31', timezone: TZ, label: 'x' };
  const mk = (
    id: string,
    issuedOn: string,
    total: number,
    tax: number,
    status = 'OPEN',
    client = 'A',
  ): Row => ({
    id,
    cells: {
      number: id,
      client,
      status,
      total,
      tax,
      subtotal: total - tax,
      issuedOn,
      dueOn: null,
      paidOn: null,
      daysOverdue: null,
      assignedTo: null,
    },
    links: [],
  });
  const rows = [
    mk('1', '2026-10-02', 11_000, 1_000),
    mk('2', '2026-10-15', 22_000, 2_000, 'PAID', 'B'),
    mk('3', '2026-09-20', 99_000, 9_000),
  ];
  const def = (over: object = {}) => ({
    category: 'FINANCIAL' as const,
    dataSource: 'invoices_payments',
    columns: ['number', 'client', 'total'],
    filters: { logic: 'AND' as const, conditions: [], groups: [] },
    groupBy: null,
    sortBy: null,
    sortDescending: false,
    showTotals: true,
    showPercentage: false,
    compareTo: 'NONE' as const,
    date: { rule: 'FIXED' as const, from: range.from, to: range.to },
    chartType: 'AUTO' as const,
    showDataLabels: false,
    showLegend: true,
    includeTaxRevenue: false,
    ...over,
  });
  const input = (over: object = {}) => ({
    source: invoices,
    def: def(),
    rows,
    compareRows: null,
    range,
    comparisonRange: null,
    filters: [def().filters],
    search: undefined,
    sort: undefined,
    includeTax: false,
    page: 1,
    pageSize: 25,
    preview: false,
    ...over,
  });

  it('counts only the range, and the KPIs, chart and table agree', () => {
    const c = compute(input() as never);
    // Tax is left out: 10,000 + 20,000.
    expect(c.total).toBe(2);
    expect(c.totals).toEqual({ total: 30_000 });
    expect(c.kpis.find((k) => k.key === 'total')?.value).toBe(30_000);
    expect(c.kpis[0]).toMatchObject({ key: 'count', value: 2 });
    expect(c.chart?.series[0]?.values.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(30_000);
    expect(c.chart?.labels).toHaveLength(31);
    expect(c.notices).toContain('Amounts exclude tax.');
    const withTax = compute(input({ includeTax: true }) as never);
    expect(withTax.totals).toEqual({ total: 33_000 });
    expect(withTax.notices).not.toContain('Amounts exclude tax.');
  });

  it('groups, adds percentages that total 100, and sorts', () => {
    const c = compute(
      input({ def: def({ groupBy: 'status', showPercentage: true, columns: ['total'] }) }) as never,
    );
    expect(c.columns.map((x) => x.key)).toEqual([
      'status',
      'count',
      'total',
      'countPct',
      'totalPct',
    ]);
    expect(c.all.map((r) => r.cells.status)).toEqual(['OPEN', 'PAID']);
    expect(c.all.reduce((n, r) => n + (r.cells.totalPct as number), 0)).toBeCloseTo(100, 0);
    const sorted = compute(input({ sort: { field: 'total', descending: true } }) as never);
    expect(sorted.all.map((r) => r.cells.number)).toEqual(['2', '1']);
    const searched = compute(input({ search: 'b' }) as never);
    expect(searched.all).toHaveLength(1);
  });

  it('compares with the other period and says so in an insight only when it moved enough', () => {
    const prev = [mk('p1', '2026-09-05', 10_000, 0)];
    const cmp = { from: '2026-09-01', to: '2026-09-30', timezone: TZ, label: 'y' };
    const c = compute(
      input({
        def: def({ compareTo: 'PREVIOUS_PERIOD' }),
        compareRows: prev,
        comparisonRange: cmp,
      }) as never,
    );
    expect(c.kpis.find((k) => k.key === 'total')).toMatchObject({
      value: 30_000,
      previous: 10_000,
      deltaPercent: 200,
    });
    expect(c.chart?.series).toHaveLength(2);
    expect(c.insights[0]).toMatchObject({ key: 'change_vs_comparison', value: 200 });
    const flat = compute(
      input({
        def: def({ compareTo: 'PREVIOUS_PERIOD' }),
        compareRows: [mk('q', '2026-09-05', 30_000, 0)],
        comparisonRange: cmp,
      }) as never,
    );
    expect(flat.insights).toEqual([]);
    // RP-Y12: a comparison period with nothing in it is said, not turned into a percentage.
    const empty = compute(
      input({
        def: def({ compareTo: 'PREVIOUS_PERIOD' }),
        compareRows: [],
        comparisonRange: cmp,
      }) as never,
    );
    expect(empty.insights).toEqual([
      expect.objectContaining({ key: 'comparison_has_nothing', value: null }),
    ]);
    expect(empty.kpis.find((k) => k.key === 'total')?.deltaPercent ?? null).toBeNull();
    // A comparison that was asked for but not possible is a notice, never a made-up number.
    expect(
      compute(input({ def: def({ compareTo: 'PREVIOUS_PERIOD' }) }) as never).notices.join(' '),
    ).toMatch(/Comparison is not available/);
  });

  it('the search narrows the cards, the chart and the table alike (RP-F20, Octavia Oct 28)', () => {
    const c = compute(input({ search: 'b' }) as never);
    expect(c.kpis[0]).toMatchObject({ key: 'count', value: 1 });
    expect(c.kpis.find((k) => k.key === 'total')?.value).toBe(20_000);
    expect(c.chart?.series[0]?.values.reduce<number>((a, b) => a + (b ?? 0), 0)).toBe(20_000);
    expect(c.totals).toEqual({ total: 20_000 });
    expect(c.all.map((r) => r.cells.number)).toEqual(['2']);
    // The comparison period is searched the same way.
    const cmp = { from: '2026-09-01', to: '2026-09-30', timezone: TZ, label: 'y' };
    const compared = compute(
      input({
        search: 'b',
        def: def({ compareTo: 'PREVIOUS_PERIOD' }),
        compareRows: [
          mk('p1', '2026-09-05', 10_000, 0),
          mk('p2', '2026-09-06', 7_000, 0, 'OPEN', 'B'),
        ],
        comparisonRange: cmp,
      }) as never,
    );
    expect(compared.kpis.find((k) => k.key === 'total')?.previous).toBe(7_000);
  });

  it('the search finds the statuses the report shows, by value or label, never a hidden one (Item 20)', () => {
    const shown = { def: def({ columns: ['number', 'client', 'status', 'total'] }) };
    const found = (search: string, over: object = shown) =>
      compute(input({ ...over, search }) as never).all.map((r) => r.cells.number);
    expect(found('OPEN')).toEqual(['1']);
    expect(found('open')).toEqual(['1']);
    expect(found('PAID')).toEqual(['2']);
    // The cards and totals follow the same rows.
    const paid = compute(input({ ...shown, search: 'Paid' }) as never);
    expect(paid.kpis[0]).toMatchObject({ key: 'count', value: 1 });
    expect(paid.totals).toEqual({ total: 20_000 });
    // Without the Status column a match could not be seen, so there is none.
    expect(found('OPEN', {})).toEqual([]);
    // Grouped by it, the status is on the page.
    const grouped = compute(
      input({ def: def({ columns: ['total'], groupBy: 'status' }), search: 'open' }) as never,
    );
    expect(grouped.all.map((r) => r.cells.status)).toEqual(['OPEN']);
  });

  it('a status is found from the start of a word, with or without its underscore (Item 20)', () => {
    const status = sourceOf('tax_plans')!.fields.find((f) => f.key === 'status')!;
    expect(statusMatches(status, 'IN_PROGRESS', 'in progress')).toBe(true);
    expect(statusMatches(status, 'IN_PROGRESS', 'in_prog')).toBe(true);
    expect(statusMatches(status, 'IN_PROGRESS', 'progress')).toBe(true);
    expect(statusMatches(status, 'IN_PROGRESS', 'ogress')).toBe(false);
    expect(statusMatches({ ...status, options: [] }, 'UNPAID', 'paid')).toBe(false);
    expect(statusMatches(status, null, 'draft')).toBe(false);
  });

  it('a money filter is in cents, alone or with a status (RP-F10, Octavia Oct 28)', () => {
    const above = (conditions: object[]) => {
      const filters = { logic: 'AND' as const, conditions, groups: [] };
      return compute(input({ def: def({ filters }), filters: [filters] }) as never).all.map(
        (r) => r.cells.number,
      );
    };
    // $150.00 is 15,000 cents: only the $220 invoice (its total without tax is $200).
    expect(above([{ field: 'total', op: 'GREATER_THAN', value: 15_000 }])).toEqual(['2']);
    expect(
      above([
        { field: 'total', op: 'GREATER_THAN', value: 15_000 },
        { field: 'status', op: 'IS', value: 'PAID' },
      ]),
    ).toEqual(['2']);
    expect(
      above([
        { field: 'total', op: 'GREATER_THAN', value: 15_000 },
        { field: 'status', op: 'IS', value: 'OPEN' },
      ]),
    ).toEqual([]);
  });

  it('pages and previews', () => {
    const many = Array.from({ length: 30 }, (_, i) => mk(String(i), '2026-10-10', 1_000, 0));
    const page = compute(input({ rows: many, page: 2, pageSize: 10 }) as never);
    expect(page.total).toBe(30);
    expect(page.rows).toHaveLength(10);
    const preview = compute(input({ rows: many, pageSize: 25, preview: true }) as never);
    expect(preview.rows).toHaveLength(10);
  });
});

describe('AR Aging (Reports Review 3 R04)', () => {
  const source = sourceOf('receivables')!;
  const today = '2026-12-27';
  const daysAgo = (n: number) =>
    new Date(Date.parse(today) - n * 86_400_000).toISOString().slice(0, 10);
  const report = SYSTEM_REPORTS.find((r) => r.key === 'ar_aging')!;
  const row = (id: string, late: number | null, total: number, paid = 0): Row => {
    const dueOn = late === null ? null : daysAgo(late);
    return {
      id,
      cells: {
        number: id,
        client: 'A',
        agingBucket: agingBucketOf(dueOn, today),
        balanceDue: total - paid,
        total,
        paid,
        dueOn,
        daysOverdue: daysPastDue(dueOn, today) || null,
        issuedOn: '2026-01-01',
        assignedTo: null,
      },
      links: [],
    };
  };
  const run = (rows: Row[], over: object = {}) =>
    compute({
      source,
      def: {
        ...report.definition,
        category: 'FINANCIAL',
        dataSource: 'receivables',
        date: { rule: 'ROLLING', preset: 'this_year' },
      },
      rows,
      compareRows: null,
      range: asOfToday(TZ, new Date('2026-12-27T17:00:00Z')),
      comparisonRange: null,
      filters: [report.definition.filters],
      search: undefined,
      sort: undefined,
      includeTax: false,
      page: 1,
      pageSize: 25,
      preview: false,
      ...over,
    } as never);

  it('buckets by days past the due date, at each edge; not due, due today or no due date is Current', () => {
    const edges: [number | null, string][] = [
      [null, 'Current'],
      [-20, 'Current'],
      [0, 'Current'],
      [1, '1-30 days'],
      [30, '1-30 days'],
      [31, '31-60 days'],
      [60, '31-60 days'],
      [61, '61-90 days'],
      [90, '61-90 days'],
      [91, '91+ days'],
      [400, '91+ days'],
    ];
    for (const [late, bucket] of edges)
      expect(agingBucketOf(late === null ? null : daysAgo(late), today), String(late)).toBe(bucket);
  });

  it('adds up what is left to pay per bucket, in aging order, and reconciles', () => {
    const c = run([
      row('late', 120, 9_000),
      row('new', -5, 5_000, 2_000),
      row('mid', 45, 1_000),
      row('late2', 95, 500),
      row('first', 3, 20_000, 1_000),
    ]);
    expect(c.all.map((r) => [r.cells.agingBucket, r.cells.count, r.cells.balanceDue])).toEqual([
      ['Current', 1, 3_000],
      ['1-30 days', 1, 19_000],
      ['31-60 days', 1, 1_000],
      ['91+ days', 2, 9_500],
    ]);
    // Total less paid is the balance, and the cards, the breakdown and the totals agree.
    expect(c.totals).toEqual({ count: 5, balanceDue: 32_500, total: 35_500, paid: 3_000 });
    expect(c.kpis.find((k) => k.key === 'balanceDue')?.value).toBe(32_500);
    expect(c.breakdown?.labels).toEqual(['Current', '1-30 days', '31-60 days', '91+ days']);
    expect(c.breakdown?.series[0]?.values).toEqual([3_000, 19_000, 1_000, 9_500]);
    // Oldest first when the heading is clicked: the aging order, reversed.
    const oldest = run([row('a', 0, 1), row('b', 100, 1), row('c', 5, 1)], {
      sort: { field: 'agingBucket', descending: true },
    });
    expect(oldest.all.map((r) => r.cells.agingBucket)).toEqual([
      '91+ days',
      '1-30 days',
      'Current',
    ]);
  });

  it('is as of today: every row whatever its dates, no chart over time, and its basis said', () => {
    const c = run([row('old', 700, 1_000)]);
    expect(c.total).toBe(1);
    expect(c.chart).toBeNull();
    expect(c.notices.join(' ')).toMatch(/as of today, aged from each invoice’s due date/);
    // 01:30 UTC on Dec 28 is still Dec 27 for a firm in New York.
    expect(asOfToday(TZ, new Date('2026-12-28T01:30:00Z'))).toEqual({
      from: today,
      to: today,
      timezone: TZ,
      label: 'As of Dec 27, 2026',
    });
    expect(source.fields.find((f) => f.key === 'agingBucket')?.options.map((o) => o.value)).toEqual(
      [...AGING_BUCKETS],
    );
  });
});

describe('Task Age (Reports Review 3 R-N02)', () => {
  const today = '2026-12-27';
  const age = (status: string, createdOn: string, completedOn: string | null = null) =>
    taskAge({ status, createdOn, completedOn }, today);

  it('starts the day the task is created and stops the day it is completed', () => {
    expect(age('OPEN', '2026-12-27')).toBe(0);
    expect(age('OPEN', '2026-12-17')).toBe(10);
    // Completed: it stays what it was, however long ago.
    expect(age('DONE', '2026-10-01', '2026-10-05')).toBe(4);
    expect(age('DONE', '2026-10-01', '2026-10-01')).toBe(0);
    // Across the end of daylight saving (Nov 1), still whole days.
    expect(age('DONE', '2026-10-31', '2026-11-02')).toBe(2);
    // Canceled: when is not recorded, so no age is made up.
    expect(age('CANCELLED', '2026-10-01')).toBeNull();
  });

  it('is never summed, and its rule is said on a report that shows it', () => {
    const source = sourceOf('tasks')!;
    expect(source.fields.find((f) => f.key === 'taskAge')).toMatchObject({
      label: 'Task Age (days)',
      aggregatable: false,
      sortable: true,
      filterable: true,
    });
    const notices = (columns: string[], groupBy: string | null = null) =>
      compute({
        source,
        def: {
          ...SYSTEM_REPORTS.find((r) => r.key === 'overdue_tasks')!.definition,
          category: 'TEAM_PRODUCTIVITY',
          dataSource: 'tasks',
          columns,
          groupBy,
          date: { rule: 'ROLLING', preset: 'this_year' },
        },
        rows: [],
        compareRows: null,
        range: rangeOf({ rule: 'ROLLING', preset: 'this_year' }, TZ),
        comparisonRange: null,
        filters: [],
        search: undefined,
        sort: undefined,
        includeTax: false,
        page: 1,
        pageSize: 25,
        preview: false,
      } as never).notices.join(' ');
    expect(notices(['title', 'taskAge'])).toMatch(/from the day a task is created/);
    expect(notices(['title'])).toBe('');
    expect(notices(['title', 'taskAge'], 'status')).toBe('');
  });
});

describe('the filter chips', () => {
  it('say the condition in words: money in dollars, a status by its label, a range by its name', () => {
    const fields = new Map(sourceOf('invoices_payments')!.fields.map((f) => [f.key, f]));
    const chips = chipsOf(
      [
        { field: 'total', op: 'GREATER_THAN', value: 50_000 },
        { field: 'total', op: 'BETWEEN', value: { from: 10_000, to: 25_050 } },
        { field: 'status', op: 'IS_ANY_OF', value: ['OPEN', 'PAID'] },
        { field: 'issuedOn', op: 'AFTER', value: '2026-10-24' },
        { field: 'issuedOn', op: 'RELATIVE', value: 'last_30_days' },
        { field: 'client', op: 'IS_EMPTY' },
      ],
      fields,
    );
    expect(chips.map((c) => `${c.label} ${c.value}`)).toEqual([
      'Invoiced Total greater than $500.00',
      'Invoiced Total between $100.00 and $250.50',
      'Status is any of Open, Paid',
      'Invoice Date after Oct 24, 2026',
      'Invoice Date in Last 30 Days',
      'Client is empty',
    ]);
  });
});

describe('the CSV', () => {
  it('quotes every cell, writes money as dollars, totals last, and defuses formulas', () => {
    const csv = toCsv({
      columns: [
        { key: 'name', label: 'Client "Name"', type: 'TEXT', locked: true, sortable: true },
        { key: 'total', label: 'Total', type: 'MONEY', locked: false, sortable: true },
      ],
      all: [
        { cells: { name: '=SUM(A1)', total: 12_345 }, links: [] },
        { cells: { name: '+cmd', total: null }, links: [] },
        { cells: { name: 'Fine, "ok"', total: 0 }, links: [] },
      ],
      totals: { total: 12_345 },
    }).toString('utf8');
    expect(csv.startsWith('﻿"Client ""Name""","Total"\r\n')).toBe(true);
    expect(csv).toContain(`"'=SUM(A1)","123.45"`);
    expect(csv).toContain(`"'+cmd",""`);
    expect(csv).toContain('"Fine, ""ok""","0.00"');
    expect(csv.trim().split('\r\n').at(-1)).toBe('"Total","123.45"');
  });
});

describe('schedules', () => {
  it('turn a wall-clock time in the zone into the right instant, either side of daylight saving', () => {
    expect(zonedInstant('2026-01-15', '08:00', TZ).toISOString()).toBe('2026-01-15T13:00:00.000Z');
    expect(zonedInstant('2026-07-15', '08:00', TZ).toISOString()).toBe('2026-07-15T12:00:00.000Z');
    expect(zonedInstant('2026-03-08', '09:00', TZ).toISOString()).toBe('2026-03-08T13:00:00.000Z');
    // 2:30 AM does not exist that day: 3:30 AM, never an hour early.
    expect(zonedInstant('2026-03-08', '02:30', TZ).toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect(zonedInstant('2026-03-08', '01:30', TZ).toISOString()).toBe('2026-03-08T06:30:00.000Z');
    expect(zonedInstant('2026-03-08', '03:00', TZ).toISOString()).toBe('2026-03-08T07:00:00.000Z');
  });

  it('find the next run for each frequency', () => {
    const after = new Date('2026-10-17T16:00:00Z');
    const base = { weekday: null, dayOfMonth: null, monthOfYear: null, runTime: '08:00' };
    expect(nextRun({ ...base, frequency: 'DAILY' }, TZ, after).toISOString()).toBe(
      '2026-10-18T12:00:00.000Z',
    );
    // Saturday Oct 17: the next Monday is Oct 19.
    expect(nextRun({ ...base, frequency: 'WEEKLY', weekday: 1 }, TZ, after).toISOString()).toBe(
      '2026-10-19T12:00:00.000Z',
    );
    expect(nextRun({ ...base, frequency: 'MONTHLY', dayOfMonth: 1 }, TZ, after).toISOString()).toBe(
      '2026-11-01T13:00:00.000Z',
    );
    // A day past the month's end is its last day.
    expect(
      nextRun(
        { ...base, frequency: 'MONTHLY', dayOfMonth: 31 },
        TZ,
        new Date('2026-11-05T00:00:00Z'),
      ).toISOString(),
    ).toBe('2026-11-30T13:00:00.000Z');
    expect(
      nextRun({ ...base, frequency: 'QUARTERLY', dayOfMonth: 15 }, TZ, after).toISOString(),
    ).toBe('2027-01-15T13:00:00.000Z');
    expect(
      nextRun(
        { ...base, frequency: 'ANNUAL', monthOfYear: 3, dayOfMonth: 31 },
        TZ,
        after,
      ).toISOString(),
    ).toBe('2027-03-31T12:00:00.000Z');
    // Today's run time already passed: tomorrow's.
    expect(
      nextRun({ ...base, frequency: 'DAILY' }, TZ, new Date('2026-10-17T12:30:00Z')).toISOString(),
    ).toBe('2026-10-18T12:00:00.000Z');
    expect(
      nextRun({ ...base, frequency: 'DAILY' }, TZ, new Date('2026-10-17T11:30:00Z')).toISOString(),
    ).toBe('2026-10-17T12:00:00.000Z');
  });

  it('custom ones count from their first date, at the same local time across daylight saving', () => {
    const custom = (
      intervalCount: number,
      intervalUnit: 'DAY' | 'WEEK' | 'MONTH',
      from: string,
    ) => ({
      frequency: 'CUSTOM' as const,
      weekday: null,
      dayOfMonth: null,
      monthOfYear: null,
      intervalCount,
      intervalUnit,
      startsOn: from,
      runTime: '08:00',
    });
    const at = (rule: ReturnType<typeof custom>, after: string) =>
      nextRun(rule, TZ, new Date(after)).toISOString();
    const twoWeeks = custom(2, 'WEEK', '2026-10-26');
    // Before it starts: the first date itself, never earlier.
    expect(at(twoWeeks, '2026-09-01T00:00:00Z')).toBe('2026-10-26T12:00:00.000Z');
    // At that moment: two weeks on, now in standard time; the Monday between is skipped.
    expect(at(twoWeeks, '2026-10-26T12:00:00Z')).toBe('2026-11-09T13:00:00.000Z');
    expect(at(twoWeeks, '2026-11-02T18:00:00Z')).toBe('2026-11-09T13:00:00.000Z');
    // Years after: still on the same count.
    expect(at(twoWeeks, '2028-10-25T00:00:00Z')).toBe('2028-11-06T13:00:00.000Z');
    expect(at(custom(10, 'DAY', '2026-12-28'), '2026-12-29T00:00:00Z')).toBe(
      '2027-01-07T13:00:00.000Z',
    );
    // From a 31st: a short month's last day, and back to the 31st after it.
    const months = custom(1, 'MONTH', '2026-12-31');
    expect(at(months, '2027-02-01T00:00:00Z')).toBe('2027-02-28T13:00:00.000Z');
    expect(at(months, '2027-03-01T00:00:00Z')).toBe('2027-03-31T12:00:00.000Z');
    expect(at(custom(3, 'MONTH', '2026-12-31'), '2027-01-01T00:00:00Z')).toBe(
      '2027-03-31T12:00:00.000Z',
    );
    expect(describeSchedule(twoWeeks)).toBe('Every 2 weeks on Monday at 8:00 AM');
    expect(describeSchedule(custom(1, 'WEEK', '2026-12-25'))).toBe(
      'Every week on Friday at 8:00 AM',
    );
    expect(describeSchedule(custom(10, 'DAY', '2026-12-28'))).toBe('Every 10 days at 8:00 AM');
    expect(describeSchedule(months)).toBe('Every month on the 31st at 8:00 AM');
  });

  it('are custom only for an Owner or an Admin; a standard one has no such rule', () => {
    const as = (role: string) => ({ kind: 'staff', role }) as unknown as TenantContext;
    for (const role of ['OWNER', 'ADMIN'])
      expect(() => requireCustom(as(role), 'CUSTOM')).not.toThrow();
    for (const role of ['MANAGER', 'STAFF', 'BOOKKEEPER', 'READ_ONLY']) {
      expect(() => requireCustom(as(role), 'CUSTOM')).toThrow();
      // To or from a custom one.
      expect(() => requireCustom(as(role), 'WEEKLY', 'CUSTOM')).toThrow();
      expect(() => requireCustom(as(role), 'WEEKLY')).not.toThrow();
    }
  });

  it('describe themselves in words', () => {
    const base = { weekday: null, dayOfMonth: null, monthOfYear: null };
    expect(describeSchedule({ ...base, frequency: 'DAILY', runTime: '00:05' })).toBe(
      'Every day at 12:05 AM',
    );
    expect(describeSchedule({ ...base, frequency: 'WEEKLY', weekday: 5, runTime: '17:30' })).toBe(
      'Every Friday at 5:30 PM',
    );
    expect(
      describeSchedule({ ...base, frequency: 'MONTHLY', dayOfMonth: 22, runTime: '08:00' }),
    ).toBe('Monthly on the 22nd at 8:00 AM');
    expect(
      describeSchedule({
        ...base,
        frequency: 'ANNUAL',
        monthOfYear: 12,
        dayOfMonth: 31,
        runTime: '12:00',
      }),
    ).toBe('Every year on December 31 at 12:00 PM');
  });
});

describe('Client Retention (Reports Review 3 R04, Item 11)', () => {
  const source = sourceOf('client_retention')!;
  const report = SYSTEM_REPORTS.find((r) => r.key === 'client_retention')!;
  const row = (id: string, joinedOn: string, stage: string): Row => ({
    id,
    links: [],
    cells: {
      client: id,
      cohort: joinedOn.slice(0, 7),
      joinedOn,
      stage,
      retained: isRetained(stage) ? 1 : 0,
      left: isRetained(stage) ? 0 : 1,
      retentionRate: null,
    },
  });
  const run = (rows: Row[], over: object = {}, compareRows: Row[] | null = null) =>
    compute({
      source,
      def: {
        ...report.definition,
        category: 'CLIENT',
        dataSource: 'client_retention',
        date: { rule: 'FIXED', from: '2020-01-01', to: '2020-12-31' },
        ...over,
      },
      rows,
      compareRows,
      range: rangeOf({ rule: 'FIXED', from: '2020-01-01', to: '2020-12-31' }, TZ),
      comparisonRange: compareRows
        ? rangeOf({ rule: 'FIXED', from: '2019-01-01', to: '2019-12-31' }, TZ)
        : null,
      filters: [],
      includeTax: false,
      page: 1,
      pageSize: 25,
      preview: false,
    } as never);

  it('only an archived or Inactive client has left; On Hold is still a client', () => {
    expect(isRetained('ON_HOLD')).toBe(true);
    expect(isRetained('NEW')).toBe(true);
    expect(isRetained('INACTIVE')).toBe(false);
    expect(isRetained('ARCHIVED')).toBe(false);
  });

  it('works the rate out for each month, the total and the card, and never adds rates up', () => {
    const r = run([
      row('a', '2020-01-05', 'ACTIVE'),
      row('b', '2020-01-20', 'ARCHIVED'),
      row('c', '2020-01-21', 'INACTIVE'),
      row('d', '2020-03-01', 'ON_HOLD'),
    ]);
    expect(r.rows.map((x) => x.cells)).toEqual([
      { cohort: '2020-01', count: 3, retained: 1, left: 2, retentionRate: 33.3 },
      { cohort: '2020-03', count: 1, retained: 1, left: 0, retentionRate: 100 },
    ]);
    expect(r.totals).toEqual({ count: 4, retained: 2, left: 2, retentionRate: 50 });
    expect(r.kpis.find((k) => k.key === 'retentionRate')).toMatchObject({
      label: 'Retention Rate',
      type: 'PERCENT',
      value: 50,
    });
  });

  it('has no rate with no clients, and beside an earlier period gives both rates, not a change', () => {
    const none = run([]);
    expect(none.kpis.some((k) => k.key === 'retentionRate')).toBe(false);
    expect(none.totals).toEqual({ count: 0, retained: 0, left: 0 });
    const both = run([row('a', '2020-01-05', 'ACTIVE')], { compareTo: 'SAME_PERIOD_LAST_YEAR' }, [
      row('b', '2019-01-05', 'ACTIVE'),
      row('c', '2019-01-06', 'ARCHIVED'),
    ]);
    expect(both.kpis.find((k) => k.key === 'retentionRate')).toMatchObject({
      value: 100,
      previous: 50,
      deltaPercent: null,
    });
  });
});
