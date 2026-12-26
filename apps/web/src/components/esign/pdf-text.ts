import { startPdf } from './open-pdf';

/** A piece of printed text as pdf.js gives it, in reading order (PDF y grows upwards). */
export interface PrintedText {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Line {
  text: string;
  y: number;
  /** Where the line ends, to tell a paragraph's last line from a full one. */
  end: number;
}

/** A line that starts a new item: "1.", "2.1", "(a)", "Section 3" or a bullet. */
const ITEM = /^(?:[•●▪◦‣·*-]\s|\d+(?:\.\d+)*[.)]?\s|\([a-z0-9]{1,4}\)\s|(?:section|article)\s+\d)/i;
/** Characters the contract refuses in an agreement (AgreementMarkdown): never visible text. */
const REFUSED = /[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/gu;

/** One page's text as lines, in the order it is printed. */
function linesOf(items: readonly PrintedText[]): Line[] {
  const lines: Line[] = [];
  let last: PrintedText | null = null;
  for (const item of items) {
    const str = item.str.replace(REFUSED, ' ');
    if (!str.trim()) {
      const line = lines.at(-1);
      if (str && line && !line.text.endsWith(' ')) line.text += ' ';
      continue;
    }
    const height = item.height || last?.height || 10;
    const line = lines.at(-1);
    if (line && last && Math.abs(last.y - item.y) <= height / 2) {
      const gap = item.x - (last.x + last.width);
      line.text += gap > height * 0.15 && !line.text.endsWith(' ') ? ` ${str}` : str;
      line.end = item.x + item.width;
    } else {
      lines.push({ text: str, y: item.y, end: item.x + item.width });
    }
    last = item;
  }
  return lines
    .map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text);
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * The pages' text as paragraphs with a blank line between them. A PDF keeps printed lines, not
 * paragraphs, so a line continues the one before unless the space above it is larger than usual,
 * the line before stopped short, or it starts a numbered or bulleted item. The firm checks the
 * result before it publishes.
 */
export function paragraphsOf(pages: readonly (readonly PrintedText[])[]): string {
  const paragraphs: string[] = [];
  let before: Line | null = null;
  for (const items of pages) {
    const lines = linesOf(items);
    const right = Math.max(0, ...lines.map((l) => l.end));
    const usual = median(
      lines.slice(1).flatMap((l, i) => (lines[i]!.y > l.y ? [lines[i]!.y - l.y] : [])),
    );
    lines.forEach((line, i) => {
      const text = line.text.replace(/^[•●▪◦‣·]\s*/, '- ');
      const step = i > 0 ? before!.y - line.y : 0;
      const starts =
        !before ||
        ITEM.test(line.text) ||
        before.end < right * 0.8 ||
        (i === 0 ? /[.:;!?]$/.test(before.text) : step <= 0 || step > usual * 1.35);
      if (starts) paragraphs.push(text);
      else paragraphs.push(`${paragraphs.pop()}${/\w-$/.test(before!.text) ? '' : ' '}${text}`);
      before = line;
    });
  }
  return paragraphs.join('\n\n');
}

/** The text printed in a PDF, read in the browser; empty for a scan, which has only pictures. */
export async function readPdfText(bytes: Uint8Array): Promise<string> {
  const task = await startPdf(bytes);
  try {
    const doc = await task.promise;
    const pages: PrintedText[][] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(
        content.items.flatMap((i) =>
          'str' in i
            ? [
                {
                  str: i.str,
                  x: i.transform[4] as number,
                  y: i.transform[5] as number,
                  width: i.width,
                  height: i.height,
                },
              ]
            : [],
        ),
      );
    }
    return paragraphsOf(pages);
  } finally {
    void task.destroy();
  }
}
