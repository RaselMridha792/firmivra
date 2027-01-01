import { describe, expect, it } from 'vitest';
import { linkedFilters, sourceFilters, sourceHref } from './report-source';

const BK = '0199c0f0-b100-7000-8000-000000000001';
const CAT = '0199c0f0-b600-7000-8000-000000000001';
const period = { start: '2026-11-01', end: '2026-11-30' };

describe('sourceHref (Bookkeeping Review 3, Flow-N11)', () => {
  it("opens the client's Transactions with the row's filter and the report's dates", () => {
    expect(sourceHref(BK, { categoryId: CAT }, period)).toBe(
      `/bookkeeping/clients/${BK}?tab=transactions&categoryId=${CAT}&from=2026-11-01&to=2026-11-30`,
    );
    expect(sourceHref(BK, { status: 'UNCATEGORIZED' }, period)).toBe(
      `/bookkeeping/clients/${BK}?tab=transactions&status=UNCATEGORIZED&from=2026-11-01&to=2026-11-30`,
    );
    expect(sourceHref(BK, { kind: 'TRANSFER' }, period)).toContain('kind=TRANSFER');
  });

  it('reads back only the filters a row sets', () => {
    const url = new URL(`http://x${sourceHref(BK, { categoryId: CAT }, period)}&page=3`);
    expect(sourceFilters(url.searchParams)).toEqual({
      categoryId: CAT,
      from: '2026-11-01',
      to: '2026-11-30',
    });
  });

  it('leaves out a hand-edited value the tab does not offer', () => {
    const p = new URLSearchParams(
      'status=LOST&kind=TRANSFER&accountId=x1&categoryId=' + CAT + '&from=Nov&to=2026-11-30',
    );
    expect(linkedFilters(p)).toEqual({ kind: 'TRANSFER', categoryId: CAT, to: '2026-11-30' });
  });
});
