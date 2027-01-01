import { type PDFPage, rgb } from 'pdf-lib';

// Firm Sign Word files (FS-C04): the boxes and check marks a form has ("☒ Joint ☐ Single"). The
// PDF's fonts have none of them, so they are drawn as lines; what is ticked is never lost.

interface Mark {
  box: boolean;
  sign: 'none' | 'cross' | 'tick';
}
const MARKS = new Map<string, Mark>();
const add = (chars: string, mark: Mark) => [...chars].forEach((c) => MARKS.set(c, mark));
add('☐□▢◻⬜❏❐❑❒🗆🞎🞏', { box: true, sign: 'none' });
add('☒⊠⌧⮽🗵🗷', { box: true, sign: 'cross' });
add('☑✅🗹', { box: true, sign: 'tick' });
add('✓✔🗸', { box: false, sign: 'tick' });
add('✕✖✗✘🗴🗶', { box: false, sign: 'cross' });

export const markOf = (text: string): Mark | undefined => MARKS.get(text);

/** `text` cut so that every mark is a piece of its own. */
export const cutAtMarks = (text: string): string[] => {
  const out: string[] = [];
  let plain = '';
  // U+FE0E and U+FE0F only choose how the mark before them looks.
  for (const c of text.replace(/[\uFE0E\uFE0F]/g, '')) {
    if (!MARKS.has(c)) {
      plain += c;
      continue;
    }
    if (plain) out.push(plain);
    out.push(c);
    plain = '';
  }
  if (plain) out.push(plain);
  return out;
};

/** A check box as Word's checkbox control shows it. */
export const checkbox = (checked: boolean | undefined) => (checked ? '☒' : '☐');

const SYMBOLS: Record<string, string> = {
  'Wingdings:6F': '☐',
  'Wingdings:71': '☐',
  'Wingdings:72': '☐',
  'Wingdings:A8': '☐',
  'Wingdings:FC': '✓',
  'Wingdings:FB': '✗',
  'Wingdings:FD': '☒',
  'Wingdings:FE': '☑',
  'Wingdings 2:A3': '☐',
  'Wingdings 2:52': '☑',
  'Wingdings 2:53': '☒',
  'Wingdings 2:54': '☒',
  'Wingdings 2:50': '✓',
  'Wingdings 2:4F': '✗',
};
const symbol = (font: string | undefined, code: number) =>
  SYMBOLS[`${font}:${code.toString(16).toUpperCase().padStart(2, '0')}`];
/** Text typed in a symbol font, its boxes and check marks as the marks they show in Word. */
export const symbolText = (font: string | null | undefined, text: string): string =>
  font?.startsWith('Wingdings')
    ? [...text]
        .map((c) => {
          const code = c.charCodeAt(0);
          // Word writes them as the font's own code, or 0xF000 above it.
          const own = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
          return symbol(font, own) ?? c;
        })
        .join('')
    : text;
/** The mark a list's bullet is (`level`: its w:lvl), or null for an ordinary bullet. */
export function bulletMark(level: string, text: string): string | null {
  if (MARKS.has(text)) return text;
  const font = /<w:rFonts\b[^>]*\bw:(?:ascii|hAnsi)="([^"]+)"/.exec(level)?.[1];
  const code = text.length === 1 ? text.charCodeAt(0) & 0xff : 0;
  return symbol(font, code) ?? null;
}

const INK = rgb(0.1, 0.1, 0.1);
const SIDE = 0.78;
export const markWidth = (size: number) => size * (SIDE + 0.1);

/** Draws the mark with its left edge at `x` on the text line `base`. */
export function drawMark(page: PDFPage, mark: Mark, x: number, base: number, size: number): void {
  const side = size * SIDE;
  const y = base - size * 0.08;
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    page.drawLine({
      start: { x: x + side * x1, y: y + side * y1 },
      end: { x: x + side * x2, y: y + side * y2 },
      thickness: size * 0.08,
      color: INK,
    });
  if (mark.box)
    page.drawRectangle({
      ...{ x, y, width: side, height: side },
      borderColor: INK,
      borderWidth: size * 0.07,
    });
  if (mark.sign === 'cross') {
    line(0.18, 0.18, 0.82, 0.82);
    line(0.18, 0.82, 0.82, 0.18);
  } else if (mark.sign === 'tick') {
    line(0.18, 0.5, 0.42, 0.2);
    line(0.42, 0.2, 0.84, 0.82);
  }
}
