import type { PayrollRunLine, PayrollRunRow } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { compareRuns, pickRuns } from './run-compare';

const line = (
  id: string,
  name: string,
  o: Partial<{
    rate: number | null;
    hours: number;
    other: number;
    total: number;
    regular: number;
  }> = {},
): PayrollRunLine =>
  ({
    id: `line-${id}`,
    worker: {
      id,
      displayName: name,
      workerType: 'FULL_TIME',
      status: 'ACTIVE',
      payType: 'HOURLY',
      rateCents: o.rate === undefined ? 2000 : o.rate,
    },
    hours: o.hours ?? 80,
    regularPayCents: o.regular ?? (o.hours ?? 80) * 2000,
    overtimePayCents: 0,
    otherEarningsCents: o.other ?? 0,
    deductionsCents: 0,
    totalPayCents: o.total ?? 160000,
    status: 'OK',
    note: null,
  }) as unknown as PayrollRunLine;

const run = (id: string, status: string, start: string, end: string) =>
  ({ id, status, periodStart: start, periodEnd: end }) as unknown as PayrollRunRow;

describe('What Changed (Payroll Review 3, Flow-N2)', () => {
  it('picks the run being prepared and the last completed one before it', () => {
    const runs = [
      run('a', 'COMPLETED', '2026-11-01', '2026-11-14'),
      run('b', 'COMPLETED', '2026-11-15', '2026-11-28'),
      run('c', 'DRAFT', '2026-11-29', '2026-12-12'),
    ];
    expect(pickRuns(runs)).toEqual({ current: runs[2], previous: runs[1] });
    expect(pickRuns([runs[2]!])).toEqual({ current: runs[2], previous: null });
  });

  it('flags added and removed workers, rate changes, bonuses, unusual hours and total', () => {
    const before = [
      line('1', 'Ana'),
      line('2', 'Bo', { hours: 80 }),
      line('3', 'Cy'),
      line('4', 'Di', { other: 0 }),
    ];
    const now = [
      line('1', 'Ana', { rate: 2200, regular: 80 * 2200 }),
      line('2', 'Bo', { hours: 50 }),
      line('4', 'Di', { other: 50000, total: 400000 }),
      line('5', 'Ed', { other: 10000 }),
    ];
    const c = compareRuns(now, before);
    expect(c.added).toEqual(['Ed']);
    expect(c.removed).toEqual(['Cy']);
    expect(c.rates).toEqual([{ name: 'Ana', from: 2000, to: 2200 }]);
    expect(c.bonuses).toEqual([
      { name: 'Di', cents: 50000, before: 0 },
      { name: 'Ed', cents: 10000, before: 0 },
    ]);
    expect(c.hours).toEqual([{ name: 'Bo', from: 80, to: 50 }]);
    expect(c.total.unusual).toBe(true);
  });

  it('says nothing changed for the same lines', () => {
    const same = [line('1', 'Ana'), line('2', 'Bo')];
    expect(compareRuns(same, same)).toEqual({
      added: [],
      removed: [],
      rates: [],
      bonuses: [],
      hours: [],
      total: { from: 320000, to: 320000, change: 0, unusual: false },
    });
  });
});
