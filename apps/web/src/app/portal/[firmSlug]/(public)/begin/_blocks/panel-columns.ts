// Where Begin Online cards sit in two columns (PanelRun). Plain functions, so they have unit tests.

/** The height (px) of the rows that place the cards; a card spans as many as it needs. */
export const ROW = 4;

/** How many rows a card of this height takes, with the gap under it. */
export function panelRows(height: number, gap: number, row = ROW): number {
  return Math.max(1, Math.ceil((height + gap) / row));
}

/**
 * Which of two columns each card sits in, from the rows each one takes: the shorter column so far
 * (the left one on a tie), so the columns end close together. Each card then starts no higher than
 * the one before it, so the cards still read top to bottom in their order.
 */
export function panelColumns(rows: readonly number[]): (1 | 2)[] {
  const height = [0, 0];
  return rows.map((r) => {
    const column = height[1]! < height[0]! ? 2 : 1;
    height[column - 1]! += r;
    return column;
  });
}
