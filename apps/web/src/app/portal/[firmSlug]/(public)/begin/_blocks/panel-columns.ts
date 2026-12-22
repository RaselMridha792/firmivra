// Where Begin Online cards sit in two columns (PanelRun). Plain functions, so they have unit tests.

/** The height (px) of the rows that place the cards; a card spans as many as it needs. */
export const ROW = 4;

/** Beyond this many cards in a run, the shorter-column rule places them (2^n splits to try). */
const MOST_TRIED = 14;

/** How many rows a card of this height takes, with the gap under it. */
export function panelRows(height: number, gap: number, row = ROW): number {
  return Math.max(1, Math.ceil((height + gap) / row));
}

export type Column = 1 | 2;

/** How tall the taller column is when the cards sit in these columns. */
export function columnsHeight(rows: readonly number[], columns: readonly Column[]): number {
  const height = [0, 0];
  rows.forEach((r, i) => {
    height[(columns[i] ?? 1) - 1]! += r;
  });
  return Math.max(height[0]!, height[1]!);
}

export interface KeepPlace {
  /** Where the cards sat last time (same cards, same order). */
  previous?: readonly Column[] | undefined;
  /** A card being typed in (its index): it stays in its column. */
  pinned?: number | undefined;
  /** Keep the previous places unless a new split is this many rows shorter. */
  slack?: number | undefined;
}

/**
 * Which of two columns each card sits in, from the rows each one takes (PM, Dec 16): the split that
 * ends the two columns closest together, so neither leaves a large gap under it. Each column keeps
 * its cards in their order, and the first card always starts the left column. A card being typed
 * in keeps its column. The cards keep their places while a better split would gain no more than
 * `slack` rows, so they don't jump about while a client types or opens a question.
 */
export function panelColumns(rows: readonly number[], keep: KeepPlace = {}): Column[] {
  // #1919 review (Dec 17): a resize asks again with the same rows most of the time, so the answer
  // is kept (up to 2^14 splits each time otherwise).
  const key = JSON.stringify([rows, keep.previous ?? null, keep.pinned ?? null, keep.slack ?? 0]);
  const kept = answers.get(key);
  if (kept) return [...kept];
  const answer = searchColumns(rows, keep);
  if (answers.size >= MOST_KEPT) answers.delete(answers.keys().next().value!);
  answers.set(key, answer);
  return [...answer];
}

/** The last answers of panelColumns, oldest first. */
const answers = new Map<string, Column[]>();
const MOST_KEPT = 64;

function searchColumns(rows: readonly number[], keep: KeepPlace): Column[] {
  const n = rows.length;
  const { previous, pinned, slack = 0 } = keep;
  const known = previous?.length === n ? previous : undefined;
  const fixed = pinned !== undefined && known ? { at: pinned, column: known[pinned]! } : undefined;
  if (n > MOST_TRIED) return shorterColumn(rows);
  let best: Column[] = [];
  let bestHeight = Infinity;
  for (let mask = 0; mask < 1 << n; mask += 1) {
    // The first card always starts the left column, so the form opens where it always does.
    if (mask & 1) continue;
    const columns = rows.map((_, i): Column => (mask & (1 << i) ? 2 : 1));
    if (fixed && columns[fixed.at] !== fixed.column) continue;
    const height = columnsHeight(rows, columns);
    if (height < bestHeight) {
      best = columns;
      bestHeight = height;
    }
  }
  if (known && columnsHeight(rows, known) - bestHeight <= slack) return [...known];
  return best;
}

/** Each card under whichever column is shorter so far (the left one on a tie). */
function shorterColumn(rows: readonly number[]): Column[] {
  const height = [0, 0];
  return rows.map((r) => {
    const column: Column = height[1]! < height[0]! ? 2 : 1;
    height[column - 1]! += r;
    return column;
  });
}
