import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api.js';

// Flow-N12: the printed lines of a statement PDF, page by page, read with pdfjs-dist (the legacy
// Node build; the web viewer uses the same library). Text PDFs only: a scan has no text layer and
// comes back with no lines. No fonts and no network (v6 compiles nothing with eval): only the text
// and where it sits.
// The text is never logged.

/** One piece of printed text: where it starts on the line and how wide it is, in points. */
export interface StatementCell {
  text: string;
  x: number;
  w: number;
}

/** One printed line: its cells left to right, and the page it is on (from 1). */
export interface StatementTextLine {
  page: number;
  cells: StatementCell[];
}

export type StatementTextResult =
  | { kind: 'TEXT'; pages: number; lines: StatementTextLine[]; characters: number }
  | { kind: 'TOO_LARGE'; pages: number }
  | { kind: 'LOCKED' }
  | { kind: 'UNREADABLE' };

export const STATEMENT_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  maxPages: 50,
  /** The whole read, every page included. */
  timeoutMs: 20_000,
} as const;

/** Text items on the same line sit within this many points of each other. */
const SAME_LINE = 2.5;

const isTextItem = (item: unknown): item is TextItem =>
  typeof item === 'object' && item !== null && 'str' in item && 'transform' in item;

/** A page's text items as lines, top to bottom, each line's cells left to right. */
export function linesOf(
  page: number,
  items: readonly { str: string; x: number; y: number; w: number }[],
): StatementTextLine[] {
  const rows: { y: number; cells: StatementCell[] }[] = [];
  for (const item of items) {
    const text = item.str.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const row = rows.find((r) => Math.abs(r.y - item.y) <= SAME_LINE);
    const cell = { text, x: item.x, w: item.w };
    if (row) row.cells.push(cell);
    else rows.push({ y: item.y, cells: [cell] });
  }
  // PDF y grows upwards: the top line has the largest y.
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => ({ page, cells: r.cells.sort((a, b) => a.x - b.x) }));
}

/** Reads the statement's text; a timeout, a damaged file or anything unexpected is UNREADABLE. */
export async function readStatementText(bytes: Uint8Array): Promise<StatementTextResult> {
  const task = getDocument({
    // pdfjs takes the buffer over: give it a copy.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<'TIMEOUT'>((resolve) => {
    timer = setTimeout(() => resolve('TIMEOUT'), STATEMENT_LIMITS.timeoutMs);
  });
  const work = async (): Promise<StatementTextResult> => {
    const pdf = await task.promise;
    if (pdf.numPages > STATEMENT_LIMITS.maxPages) return { kind: 'TOO_LARGE', pages: pdf.numPages };
    const lines: StatementTextLine[] = [];
    let characters = 0;
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const items = content.items.filter(isTextItem).map((i) => ({
        str: i.str,
        x: i.transform[4] as number,
        y: i.transform[5] as number,
        w: i.width,
      }));
      const found = linesOf(n, items);
      for (const l of found) for (const c of l.cells) characters += c.text.length;
      lines.push(...found);
      page.cleanup();
    }
    return { kind: 'TEXT', pages: pdf.numPages, lines, characters };
  };
  try {
    const result = await Promise.race([work(), timeout]);
    return result === 'TIMEOUT' ? { kind: 'UNREADABLE' } : result;
  } catch (error) {
    return (error as Error | undefined)?.name === 'PasswordException'
      ? { kind: 'LOCKED' }
      : { kind: 'UNREADABLE' };
  } finally {
    clearTimeout(timer);
    await task.destroy().catch(() => undefined);
  }
}
