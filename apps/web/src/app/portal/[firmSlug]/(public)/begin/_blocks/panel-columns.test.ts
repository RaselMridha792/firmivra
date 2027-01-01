import { describe, expect, it } from 'vitest';
import { columnsHeight, panelColumns, panelRows } from './panel-columns';

describe('intake cards in two columns', () => {
  it('gives a card the rows its height and the gap under it need', () => {
    expect(panelRows(100, 20)).toBe(30);
    expect(panelRows(101, 20)).toBe(31);
    expect(panelRows(0, 0)).toBe(1);
  });

  it('starts with one card on each side', () => {
    expect(panelColumns([10, 10])).toEqual([1, 2]);
  });

  it('splits the cards so both columns end close together', () => {
    // Annual Tax step 1: a tall first card, a short second, two mid-size ones. Putting every
    // later card under the short one left a 350px gap on the left; 1+2 | 3+4 leaves almost none.
    const rows = [218, 42, 134, 134];
    const columns = panelColumns(rows);
    expect(columns).toEqual([1, 1, 2, 2]);
    expect(columnsHeight(rows, columns)).toBe(268);
  });

  it('keeps the first card on the left', () => {
    expect(panelColumns([50, 300, 60])[0]).toBe(1);
  });

  it('keeps the cards where they were while a better split saves little', () => {
    const previous = [1, 1, 2] as const;
    // [1, 2, 2] would end 30 rows sooner (110 against 140): within the slack, so nothing moves.
    expect(panelColumns([100, 40, 70], { previous, slack: 30 })).toEqual([1, 1, 2]);
    // With less slack they move.
    expect(panelColumns([100, 40, 70], { previous, slack: 29 })).toEqual([1, 2, 2]);
  });

  it('never moves the card being typed in, nor the first card', () => {
    // 1+2 | 3+4, then the second card grows while the client types in it: it stays on the
    // left under the first card, and the others make room on the right.
    const columns = panelColumns([218, 300, 134, 134], { previous: [1, 1, 2, 2], pinned: 1 });
    expect(columns[0]).toBe(1);
    expect(columns[1]).toBe(1);
    expect(columns).toEqual([1, 1, 2, 2]);
    // Pinned on the right, it stays there.
    expect(panelColumns([100, 400, 100], { previous: [1, 2, 1], pinned: 1 })).toEqual([1, 2, 1]);
  });

  it('ignores places from another set of cards', () => {
    expect(panelColumns([218, 42, 134, 134], { previous: [1, 2], slack: 1000 })).toEqual([
      1, 1, 2, 2,
    ]);
  });

  it('places a long run of cards under the shorter column', () => {
    const rows = Array.from({ length: 20 }, (_, i) => 10 + i);
    const columns = panelColumns(rows);
    expect(columns).toHaveLength(20);
    expect(columns[0]).toBe(1);
    expect(columns[1]).toBe(2);
  });
});

describe('panelColumns kept answers (#1919 review)', () => {
  it('answers the same rows the same way, with a copy the caller may change', () => {
    const rows = [30, 12, 18, 25, 9, 14, 22, 11, 16, 19, 8, 27, 13, 21];
    const first = panelColumns(rows);
    first[1] = first[1] === 1 ? 2 : 1;
    const again = panelColumns(rows);
    expect(again).not.toEqual(first);
    expect(again).toEqual(panelColumns([...rows]));
    expect(panelColumns(rows, { previous: again, slack: 1000 })).toEqual(again);
  });
});
