import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { labelIn, markNumbers } from './docx-numbering.js';
import { EsignEngineError } from './engine.types.js';
import { printableWith } from './pdf-finalize.js';

// FS-C04: a Word (.docx) file as Letter PDF pages that keep its page order and readable layout.
// Every Word page break starts a new PDF page: explicit breaks (<w:br w:type="page"/>), "page
// break before" on a paragraph or its style, and section breaks that are not continuous. Headings,
// bold, italic, underline, lists with their numbers, alignment, indents, paragraph spacing and
// simple tables are kept; all text of a table cell is drawn, over more pages when it is long.
// Images, headers, footers and notes are not drawn: docxLeavesOut says so, for the sender to see.
// Everything runs in memory on a file of at most 10 MB.

const DOCUMENT = 'word/document.xml';
const STYLES = 'word/styles.xml';
const NUMBERING = 'word/numbering.xml';
const PAGE_BREAK_RUN = '<w:r><w:br w:type="page"/></w:r>';

const isOn = (tag: string) => !/w:val="(?:0|false|off)"/.test(tag);

/** The paragraph style ids whose definition says "page break before". */
export function breakBeforeStyles(stylesXml: string): Set<string> {
  const ids = new Set<string>();
  for (const m of stylesXml.matchAll(/<w:style\b[^>]*>[\s\S]*?<\/w:style>/g)) {
    const id = /w:styleId="([^"]+)"/.exec(m[0])?.[1];
    const flag = /<w:pageBreakBefore\b[^>]*>/.exec(m[0]);
    if (id && flag && isOn(flag[0])) ids.add(id);
  }
  return ids;
}

/**
 * document.xml with every Word page break written as an explicit page break, the one kind the
 * Word reader keeps: after a paragraph's properties when it (or its style) breaks before, and as
 * a paragraph of its own after a section that ends with a new page.
 */
export function markPageBreaks(xml: string, styles: Set<string> = new Set()): string {
  // Each section's start type, in order: a break before section n+1 follows section n's last
  // paragraph unless section n+1 is continuous.
  const sections = [...xml.matchAll(/<w:sectPr\b(?:[^>]*\/>|[\s\S]*?<\/w:sectPr>)/g)].map((m) => {
    const type = /<w:type\b[^>]*w:val="([^"]+)"/.exec(m[0])?.[1];
    return type ?? 'nextPage';
  });
  let section = 0;
  let out = '';
  let at = 0;
  const props = /<w:pPr(?:\s[^>/]*)?>([\s\S]*?)<\/w:pPr>/g;
  for (let m = props.exec(xml); m; m = props.exec(xml)) {
    const inner = m[1] ?? '';
    const end = m.index + m[0].length;
    const flag = /<w:pageBreakBefore\b[^>]*>/.exec(inner);
    const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(inner)?.[1];
    const before = flag ? isOn(flag[0]) : !!style && styles.has(style);
    out += xml.slice(at, end) + (before ? PAGE_BREAK_RUN : '');
    at = end;
    if (/<w:sectPr\b/.test(inner)) {
      section += 1;
      const next = sections[section];
      const close = xml.indexOf('</w:p>', end);
      if (close >= 0 && next !== undefined && next !== 'continuous') {
        const after = close + '</w:p>'.length;
        out += xml.slice(at, after) + `<w:p>${PAGE_BREAK_RUN}</w:p>`;
        at = after;
        props.lastIndex = after;
      }
    }
  }
  return out + xml.slice(at);
}

// ---------- Reading the document ----------

interface Style {
  bold: boolean;
  italic: boolean;
  underline: boolean;
}
type Inline = ({ text: string } & Style) | { br: true };
type Kind = 'title' | 'h1' | 'h2' | 'h3' | 'h4' | 'body';
interface Paragraph {
  type: 'paragraph';
  kind: Kind;
  align: 'left' | 'center' | 'right';
  /** What a list puts before it: its number as Word shows it, or a bullet; '' for no list. */
  label: string;
  /** Left indent in points. */
  indent: number;
  inlines: Inline[];
}
interface TableBlock {
  type: 'table';
  rows: string[][];
}
type Block = Paragraph | TableBlock | { type: 'page' };

/** Mammoth's document element (only the fields read here). */
interface DocElement {
  type: string;
  children?: DocElement[];
  value?: string;
  breakType?: string;
  styleName?: string | null;
  styleId?: string | null;
  alignment?: string | null;
  numbering?: { isOrdered?: boolean; level?: string | number } | null;
  indent?: { start?: string | null };
  isBold?: boolean;
  isItalic?: boolean;
  isUnderline?: boolean;
}

function kindOf(p: DocElement): Kind {
  const name = (p.styleName ?? p.styleId ?? '').toLowerCase();
  if (name === 'title') return 'title';
  const level = /heading\s*(\d)/.exec(name)?.[1];
  if (!level) return 'body';
  return level === '1' ? 'h1' : level === '2' ? 'h2' : level === '3' ? 'h3' : 'h4';
}
const alignOf = (a: string | null | undefined): Paragraph['align'] =>
  a === 'center' ? 'center' : a === 'right' || a === 'end' ? 'right' : 'left';
const twipsToPoints = (t: string | null | undefined) => {
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? Math.min(n / 20, 144) : 0;
};

/** The document's blocks in order: paragraphs, tables and page breaks. */
export function blocksOf(root: DocElement): Block[] {
  const blocks: Block[] = [];
  const walk = (el: DocElement) => {
    if (el.type === 'paragraph') return paragraph(el);
    if (el.type === 'table') return void blocks.push({ type: 'table', rows: rowsOf(el) });
    el.children?.forEach(walk);
  };
  const counts: number[] = [];
  const paragraph = (p: DocElement) => {
    const base = {
      type: 'paragraph' as const,
      kind: kindOf(p),
      align: alignOf(p.alignment),
      label: listLabel(p, counts),
      indent: twipsToPoints(p.indent?.start) || Number(p.numbering?.level ?? 0) * 18,
    };
    let current: Paragraph = { ...base, inlines: [] };
    const inline = (el: DocElement, style: Style) => {
      if (el.type === 'text') {
        const text = el.value ?? '';
        if (labelIn(text) === null) current.inlines.push({ text, ...style });
      } else if (el.type === 'tab') current.inlines.push({ text: ' ', ...style });
      else if (el.type === 'break' && el.breakType === 'page') {
        if (current.inlines.length) {
          blocks.push(current);
          // Its number stays with its first part.
          base.label = '';
        }
        blocks.push({ type: 'page' });
        current = { ...base, inlines: [] };
      } else if (el.type === 'break') current.inlines.push({ br: true });
      else if (el.type === 'run') {
        const next = {
          bold: style.bold || !!el.isBold,
          italic: style.italic || !!el.isItalic,
          underline: style.underline || !!el.isUnderline,
        };
        el.children?.forEach((c) => inline(c, next));
      } else el.children?.forEach((c) => inline(c, style));
    };
    p.children?.forEach((c) => inline(c, { bold: false, italic: false, underline: false }));
    // An empty paragraph is still a blank line in Word.
    blocks.push(current);
  };
  walk(root);
  return blocks;
}

/** The number written into a list paragraph (markNumbers), or null. */
function markedLabel(el: DocElement): string | null {
  if (el.type === 'text') return labelIn(el.value ?? '');
  for (const c of el.children ?? []) {
    const found = markedLabel(c);
    if (found !== null) return found;
  }
  return null;
}
/** A list paragraph's number or bullet. An ordered one without its number counts 1, 2, 3 a level. */
function listLabel(p: DocElement, counts: number[]): string {
  const marked = markedLabel(p);
  if (marked !== null) return marked;
  if (!p.numbering) return '';
  if (!p.numbering.isOrdered) return '•';
  const level = Number(p.numbering.level ?? 0) || 0;
  counts.length = Math.min(counts.length, level + 1);
  counts[level] = (counts[level] ?? 0) + 1;
  return `${counts[level]}.`;
}

const textOf = (el: DocElement): string => {
  if (el.type === 'text') {
    const text = el.value ?? '';
    const label = labelIn(text);
    return label === null ? text : label && `${label} `;
  }
  if (el.type === 'tab') return ' ';
  if (el.type === 'break') return '\n';
  const inner = (el.children ?? []).map(textOf).join('');
  if (el.type !== 'paragraph') return inner;
  const bullet = el.numbering && !el.numbering.isOrdered && markedLabel(el) === null;
  return `${bullet ? '• ' : ''}${inner}\n`;
};
function rowsOf(table: DocElement): string[][] {
  return (table.children ?? [])
    .filter((r) => r.type === 'tableRow')
    .map((r) => (r.children ?? []).map((c) => textOf(c).trim()));
}

// ---------- Drawing ----------

const LETTER = { width: 612, height: 792 };
const MARGIN = 54;
const INK = rgb(0.1, 0.1, 0.1);
const SIZES: Record<Kind, number> = { title: 22, h1: 18, h2: 15, h3: 13, h4: 12, body: 10.5 };
const PARAGRAPH_GAP = 8;
const LINE = 1.4;
const CELL_SIZE = 9.5;
const CELL_PAD = 4;
const CELL_LEAD = CELL_SIZE * LINE;
/** The lines of a table row that fit in `height`, its padding counted. */
const cellLines = (height: number) => Math.floor((height - CELL_PAD * 2) / CELL_LEAD + 1e-6);

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}
const fontFor = (f: Fonts, s: Style) =>
  s.bold ? (s.italic ? f.boldItalic : f.bold) : s.italic ? f.italic : f.regular;

interface Word {
  text: string;
  font: PDFFont;
  underline: boolean;
  /** A space goes before it on the same line. */
  spaced: boolean;
}

/** Lines of words that fit `width`; a word longer than a line is cut. */
function wrap(inlines: Inline[], fonts: Fonts, size: number, width: number, heading: boolean) {
  const lines: Word[][] = [[]];
  let pendingSpace = false;
  for (const piece of inlines) {
    if ('br' in piece) {
      lines.push([]);
      pendingSpace = false;
      continue;
    }
    const font = fontFor(fonts, { ...piece, bold: piece.bold || heading });
    const parts = piece.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        pendingSpace = true;
        continue;
      }
      let text = printableWith(font, part);
      while (text) {
        const line = lines[lines.length - 1]!;
        const used = lineWidth(line, size);
        const space = line.length && pendingSpace ? font.widthOfTextAtSize(' ', size) : 0;
        const w = font.widthOfTextAtSize(text, size);
        if (used + space + w <= width) {
          line.push({
            text,
            font,
            underline: piece.underline,
            spaced: line.length > 0 && pendingSpace,
          });
          text = '';
        } else if (line.length) {
          lines.push([]);
        } else {
          // Longer than a whole line: cut it.
          let n = Math.max(1, text.length - 1);
          while (n > 1 && font.widthOfTextAtSize(text.slice(0, n), size) > width) n -= 1;
          line.push({ text: text.slice(0, n), font, underline: piece.underline, spaced: false });
          text = text.slice(n);
          lines.push([]);
        }
        pendingSpace = false;
      }
    }
  }
  while (lines.length > 1 && lines[lines.length - 1]!.length === 0) lines.pop();
  return lines;
}
const lineWidth = (line: Word[], size: number) =>
  line.reduce(
    (sum, w) =>
      sum +
      w.font.widthOfTextAtSize(w.text, size) +
      (w.spaced ? w.font.widthOfTextAtSize(' ', size) : 0),
    0,
  );

class Writer {
  page: PDFPage;
  y: number;
  /** Something is drawn on this page. */
  used = false;
  constructor(private readonly doc: PDFDocument) {
    this.page = doc.addPage([LETTER.width, LETTER.height]);
    this.y = LETTER.height - MARGIN;
  }
  newPage() {
    this.page = this.doc.addPage([LETTER.width, LETTER.height]);
    this.y = LETTER.height - MARGIN;
    this.used = false;
  }
  /** Room for `height` more points, on a new page if needed. */
  room(height: number) {
    if (this.y - height < MARGIN && this.used) this.newPage();
  }
}

function drawParagraph(w: Writer, p: Paragraph, fonts: Fonts) {
  const size = SIZES[p.kind];
  const heading = p.kind !== 'body';
  const lead = size * LINE;
  const label = p.label && printableWith(fonts.regular, p.label);
  const labelIndent = label
    ? Math.max(14, fonts.regular.widthOfTextAtSize(label, size) + size * 0.4)
    : 0;
  const left = MARGIN + p.indent + labelIndent;
  const width = LETTER.width - MARGIN - left;
  if (heading && w.used) w.y -= size * 0.5;
  const lines = wrap(p.inlines, fonts, size, width, heading);
  lines.forEach((line, i) => {
    w.room(lead);
    const used = lineWidth(line, size);
    let x =
      p.align === 'center'
        ? left + (width - used) / 2
        : p.align === 'right'
          ? left + width - used
          : left;
    const base = w.y - size;
    if (i === 0 && label) {
      w.page.drawText(label, {
        x: left - labelIndent,
        y: base,
        size,
        font: fonts.regular,
        color: INK,
      });
    }
    for (const word of line) {
      if (word.spaced) x += word.font.widthOfTextAtSize(' ', size);
      w.page.drawText(word.text, { x, y: base, size, font: word.font, color: INK });
      const wide = word.font.widthOfTextAtSize(word.text, size);
      if (word.underline) {
        w.page.drawLine({
          start: { x, y: base - 1.5 },
          end: { x: x + wide, y: base - 1.5 },
          thickness: 0.6,
          color: INK,
        });
      }
      x += wide;
    }
    w.y -= lead;
    if (line.length || label) w.used = true;
  });
  // A blank paragraph is a blank line; it starts nothing on an empty page.
  if (!p.inlines.length && !w.used) w.y += lead;
  w.y -= PARAGRAPH_GAP;
}

function drawTable(w: Writer, t: TableBlock, fonts: Fonts) {
  const columns = Math.max(1, ...t.rows.map((r) => r.length));
  const colWidth = (LETTER.width - MARGIN * 2) / columns;
  const wholePage = cellLines(LETTER.height - MARGIN * 2);
  for (const row of t.rows) {
    const cells = Array.from({ length: columns }, (_, i) =>
      wrap(
        (row[i] ?? '')
          .split('\n')
          .flatMap((text, n): Inline[] => [
            ...(n ? [{ br: true as const }] : []),
            { text, bold: false, italic: false, underline: false },
          ]),
        fonts,
        CELL_SIZE,
        colWidth - CELL_PAD * 2,
        false,
      ),
    );
    const total = Math.max(...cells.map((c) => c.length));
    // A row that fits a page stays whole; a longer one goes on over the next pages.
    if (total <= wholePage) w.room(total * CELL_LEAD + CELL_PAD * 2);
    else if (cellLines(w.y - MARGIN) < 3) w.newPage();
    for (let from = 0; from < total;) {
      const count = Math.min(total - from, Math.max(1, cellLines(w.y - MARGIN)));
      drawRow(
        w,
        cells.map((c) => c.slice(from, from + count)),
        count,
        colWidth,
      );
      from += count;
      if (from < total) w.newPage();
    }
  }
  w.y -= PARAGRAPH_GAP;
}

/** One table row, or the part of it on this page: `count` lines high. */
function drawRow(w: Writer, cells: Word[][][], count: number, colWidth: number) {
  const height = count * CELL_LEAD + CELL_PAD * 2;
  const top = w.y;
  cells.forEach((lines, i) => {
    const x = MARGIN + i * colWidth;
    w.page.drawRectangle({
      x,
      y: top - height,
      width: colWidth,
      height,
      borderColor: INK,
      borderWidth: 0.5,
    });
    lines.forEach((line, n) => {
      let cx = x + CELL_PAD;
      for (const word of line) {
        if (word.spaced) cx += word.font.widthOfTextAtSize(' ', CELL_SIZE);
        w.page.drawText(word.text, {
          x: cx,
          y: top - CELL_PAD - n * CELL_LEAD - CELL_SIZE,
          size: CELL_SIZE,
          font: word.font,
          color: INK,
        });
        cx += word.font.widthOfTextAtSize(word.text, CELL_SIZE);
      }
    });
  });
  w.y = top - height;
  w.used = true;
}

const hasText = (blocks: Block[]) =>
  blocks.some((b) =>
    b.type === 'paragraph'
      ? b.inlines.some((i) => 'text' in i && i.text.trim() !== '')
      : b.type === 'table' && b.rows.some((r) => r.some((c) => c.trim() !== '')),
  );

/** The Word file's blocks, page breaks and list numbers marked. */
async function blocksIn(bytes: Uint8Array): Promise<Block[]> {
  const zip = await JSZip.loadAsync(bytes);
  const part = async (name: string) => (await zip.file(name)?.async('string')) ?? '';
  const styles = await part(STYLES);
  // A tracked change to a paragraph's settings holds the old ones, which are not shown.
  const main = (await part(DOCUMENT)).replace(/<w:pPrChange\b[\s\S]*?<\/w:pPrChange>/g, '');
  if (main) {
    const numbered = markNumbers(main, await part(NUMBERING), styles);
    zip.file(DOCUMENT, markPageBreaks(numbered, breakBeforeStyles(styles)));
  }
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  let root: DocElement | undefined;
  await mammoth.convertToHtml(
    { buffer },
    {
      transformDocument: (el: DocElement) => {
        root = el;
        return el;
      },
    },
  );
  return root ? blocksOf(root) : [];
}

/**
 * Whether the Word file has something its PDF pages do not show: an image or drawing, or a header,
 * footer, footnote or endnote with something in it.
 */
export async function docxLeavesOut(bytes: Uint8Array): Promise<boolean> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const drawn = /<w:(?:drawing|pict|object)\b/;
    if (drawn.test((await zip.file(DOCUMENT)?.async('string')) ?? '')) return true;
    const filled =
      /<w:t\b[^>]*>[^<]*[^<\s][^<]*<\/w:t>|<w:(?:drawing|pict|object|fldSimple|instrText)\b/;
    for (const file of zip.file(/^word\/(?:header|footer|footnotes|endnotes)\d*\.xml$/))
      if (filled.test(await file.async('string'))) return true;
    return false;
  } catch {
    // Its pages say it can't be read.
    return false;
  }
}

/**
 * Converts a DOCX Word document to Letter PDF pages, one or more per Word page. People sign these
 * pages: a file that can't be read, or has no text, is refused (WORD_UNREADABLE), never blank.
 */
export async function docxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const blocks = await blocksIn(bytes).catch((): Block[] => []);
  if (!hasText(blocks)) throw new EsignEngineError('WORD_UNREADABLE');
  const doc = await PDFDocument.create({ updateMetadata: false });
  const fonts: Fonts = {
    regular: doc.embedStandardFont(StandardFonts.Helvetica),
    bold: doc.embedStandardFont(StandardFonts.HelveticaBold),
    italic: doc.embedStandardFont(StandardFonts.HelveticaOblique),
    boldItalic: doc.embedStandardFont(StandardFonts.HelveticaBoldOblique),
  };
  const w = new Writer(doc);
  for (const block of blocks) {
    if (block.type === 'page') {
      if (w.used) w.newPage();
    } else if (block.type === 'table') drawTable(w, block, fonts);
    else drawParagraph(w, block, fonts);
  }
  return doc.save({ useObjectStreams: false });
}
