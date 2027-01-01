import { readStatementText } from '../src/bookkeeping/statement-text.js';

/** The printed text of a PDF, one string per page (its lines top to bottom, joined by a space). */
export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const read = await readStatementText(bytes);
  if (read.kind !== 'TEXT') throw new Error(`The PDF could not be read: ${read.kind}`);
  const pages = Array.from({ length: read.pages }, () => [] as string[]);
  for (const line of read.lines)
    pages[line.page - 1]!.push(line.cells.map((c) => c.text).join(' '));
  return pages.map((lines) => lines.join(' '));
}
