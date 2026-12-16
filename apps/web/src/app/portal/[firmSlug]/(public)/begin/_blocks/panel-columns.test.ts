import { describe, expect, it } from 'vitest';
import { panelColumns, panelRows } from './panel-columns';

describe('intake cards in two columns', () => {
  it('gives a card the rows its height and the gap under it need', () => {
    expect(panelRows(100, 20)).toBe(30);
    expect(panelRows(101, 20)).toBe(31);
    expect(panelRows(0, 0)).toBe(1);
  });

  it('starts with one card on each side', () => {
    expect(panelColumns([10, 10])).toEqual([1, 2]);
  });

  it('puts the next card under the shorter column, so a short card leaves no gap', () => {
    // A tall first card, a short second: the third and fourth go under the short one until
    // that side is the taller.
    expect(panelColumns([300, 50, 100, 100, 100, 100])).toEqual([1, 2, 2, 2, 2, 1]);
  });

  it('reads top to bottom in order: no card starts above the one before it', () => {
    const rows = [120, 40, 200, 10, 90, 300, 15];
    const height = [0, 0];
    let lastTop = 0;
    panelColumns(rows).forEach((column, i) => {
      const top = height[column - 1]!;
      expect(top).toBeGreaterThanOrEqual(lastTop);
      lastTop = top;
      height[column - 1] = top + rows[i]!;
    });
  });
});
