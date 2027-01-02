import { describe, expect, it } from 'vitest';
import { dueRange } from './list-view';

const TODAY = '2026-11-12';

describe('dueRange (BK-D03)', () => {
  it('a custom period takes both ends, included, start first', () => {
    expect(dueRange('CUSTOM', TODAY, '2026-11-01', '2026-11-30')).toEqual({
      reportDueFrom: '2026-11-01',
      reportDueTo: '2026-11-30',
    });
    expect(dueRange('CUSTOM', TODAY, '2026-11-01', '')).toEqual({ reportDueFrom: '2026-11-01' });
    expect(dueRange('CUSTOM', TODAY, '2026-12-01', '2026-11-01')).toBeNull();
  });

  it("counts the set windows from the firm's today", () => {
    expect(dueRange('', TODAY)).toEqual({});
    expect(dueRange('OVERDUE', TODAY)).toEqual({ reportDueTo: '2026-11-11' });
    expect(dueRange('WEEK', TODAY)).toEqual({
      reportDueFrom: '2026-11-12',
      reportDueTo: '2026-11-19',
    });
    expect(dueRange('MONTH', TODAY)).toEqual({
      reportDueFrom: '2026-11-12',
      reportDueTo: '2026-12-13',
    });
  });
});
