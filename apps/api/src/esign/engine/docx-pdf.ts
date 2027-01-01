import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { checkbox, cutAtMarks, drawMark, markOf, markWidth, symbolText } from './docx-marks.js';
import { MAX_XML_MEMORY, plainXml, xmlMemory } from './docx-limits.js';
import { labelIn, markNumbers } from './docx-numbering.js';
import { EsignEngineError } from './engine.types.js';
import { printableWith } from './pdf-finalize.js';

// FS-C04: a Word (.docx) file as Letter PDF pages that keep its page order and readable layout.
// Every Word page break starts a new PDF page: explicit breaks (<w:br w:type="page"/>), "page
// break before" on a paragraph or its style, and section breaks that are not continuous. Headings,
// bold, italic, underline, lists with their numbers, alignment, indents, paragraph spacing and
// tables with their merged cells are kept; all text of a table cell is drawn, over more pages when it
// is long. Check boxes are drawn (docx-marks.ts).
// Images, headers, footers and notes are not drawn: docxLeavesOut says so, for the sender to see.
// Everything runs in memory on a file of at most 10 MB, at most 50 MB once unzipped, and with no
// more XML than the reader can hold (docx-limits.ts); one file at a time.

const DOCUMENT = 'word/document.xml';
const STYLES = 'word/styles.xml';
const NUMBERING = 'word/numbering.xml';
const PAGE_BREAK_RUN = '<w:r><w:br w:type="page"/></w:r>';

const isOn = (tag: string) => !/w:val="(?:0|false|off)"/.test(tag);

/** The paragraph style ids whose definition says "page break before". */
export function breakBeforeStyles(stylesXml: string): Set<string> {
  const ids = new Set<string>();
  for (const m of stylesXml.matchAll(/<w:style(?:\s[^>]*)?(?<!\/)>[\s\S]*?<\/w:style>/g)) {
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
  const sections = [...xml.matchAll(/<w:sectPr(?=[\s/>])(?:[^>]*\/>|[\s\S]*?<\/w:sectPr>)/g)].map(
    (m) => {
      const type = /<w:type\b[^>]*w:val="([^"]+)"/.exec(m[0])?.[1];
      return type ?? 'nextPage';
    },
  );
  const lastClose = xml.lastIndexOf('</w:p>');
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
      if (next === undefined || next === 'continuous' || end > lastClose) continue;
      const close = xml.indexOf('</w:p>', end);
      if (close >= 0) {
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
interface Cell {
  text: string;
  /** Its first column, and how many it covers. */
  column: number;
  span: number;
  /** Its first and last row: a cell merged down has its words in the first and is open below. */
  first: boolean;
  last: boolean;
}
interface TableBlock {
  type: 'table';
  rows: Cell[][];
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
  /** A check box. */
  checked?: boolean;
  /** A run's. */
  font?: string | null;
  /** A table cell's. */
  colSpan?: number;
  rowSpan?: number;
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

/** Every box and check mark typed in a symbol font, as the mark it shows. */
function readSymbols(el: DocElement, font?: string | null): void {
  if (el.type === 'text') el.value = symbolText(font, el.value ?? '');
  else el.children?.forEach((c) => readSymbols(c, el.type === 'run' ? el.font : font));
}

/** The document's blocks in order: paragraphs, tables and page breaks. */
export function blocksOf(root: DocElement): Block[] {
  readSymbols(root);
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
      } else if (el.type === 'checkbox')
        current.inlines.push({ text: checkbox(el.checked), ...style });
      else if (el.type === 'tab') current.inlines.push({ text: ' ', ...style });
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
  if (el.type === 'checkbox') return checkbox(el.checked);
  if (el.type === 'tab') return ' ';
  if (el.type === 'break') return '\n';
  const inner = (el.children ?? []).map(textOf).join('');
  if (el.type !== 'paragraph') return inner;
  const bullet = el.numbering && !el.numbering.isOrdered && markedLabel(el) === null;
  return `${bullet ? '• ' : ''}${inner}\n`;
};
/** Word's own limit of columns. */
const MAX_COLUMNS = 63;
/** The table's rows with each cell in its own column, past the cells merged into this row. */
function rowsOf(table: DocElement): Cell[][] {
  /** Cells merged down from the rows above, by column: what they cover and the rows left. */
  let open = new Map<number, { span: number; left: number }>();
  return (table.children ?? [])
    .filter((r) => r.type === 'tableRow')
    .map((r) => {
      const row: Cell[] = [];
      const below: typeof open = new Map();
      let column = 0;
      const goOn = (at: number, { span, left }: { span: number; left: number }) => {
        row.push({ text: '', column: at, span, first: false, last: left === 1 });
        if (left > 1) below.set(at, { span, left: left - 1 });
        column = at + span;
      };
      for (const c of (r.children ?? []).filter((e) => e.type === 'tableCell')) {
        for (let m = open.get(column); m; m = open.get(column)) goOn(column, m);
        const span = Math.min(Math.max(1, c.colSpan ?? 1), MAX_COLUMNS);
        const down = c.rowSpan ?? 1;
        row.push({ text: textOf(c).trim(), column, span, first: true, last: down <= 1 });
        if (down > 1) below.set(column, { span, left: down - 1 });
        column += span;
      }
      for (const [at, m] of [...open].sort(([a], [b]) => a - b)) if (at >= column) goOn(at, m);
      open = below;
      return row;
    });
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
const wordWidth = (w: Pick<Word, 'text' | 'font'>, size: number) =>
  markOf(w.text) ? markWidth(size) : w.font.widthOfTextAtSize(w.text, size);
function drawWord(page: PDFPage, w: Word, x: number, y: number, size: number) {
  const mark = markOf(w.text);
  if (mark) drawMark(page, mark, x, y, size);
  else page.drawText(w.text, { x, y, size, font: w.font, color: INK });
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
    const parts = piece.text.split(/(\s+)/).flatMap(cutAtMarks);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        pendingSpace = true;
        continue;
      }
      let text = markOf(part) ? part : printableWith(font, part);
      while (text) {
        const line = lines[lines.length - 1]!;
        const used = lineWidth(line, size);
        const space = line.length && pendingSpace ? font.widthOfTextAtSize(' ', size) : 0;
        const w = wordWidth({ text, font }, size);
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
        } else if (markOf(text)) {
          line.push({ text, font, underline: false, spaced: false });
          text = '';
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
    (sum, w) => sum + wordWidth(w, size) + (w.spaced ? w.font.widthOfTextAtSize(' ', size) : 0),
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
  const text = markOf(p.label) ? p.label : p.label && printableWith(fonts.regular, p.label);
  const label: Word | null = text
    ? { text, font: fonts.regular, underline: false, spaced: false }
    : null;
  const labelIndent = label ? Math.max(14, wordWidth(label, size) + size * 0.4) : 0;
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
    if (i === 0 && label) drawWord(w.page, label, left - labelIndent, base, size);
    for (const word of line) {
      if (word.spaced) x += word.font.widthOfTextAtSize(' ', size);
      drawWord(w.page, word, x, base, size);
      const wide = wordWidth(word, size);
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
  const columns = Math.max(1, ...t.rows.flat().map((c) => c.column + c.span));
  const colWidth = (LETTER.width - MARGIN * 2) / columns;
  const wholePage = cellLines(LETTER.height - MARGIN * 2);
  for (const row of t.rows) {
    const cells = row.map((cell) => ({
      ...cell,
      lines: wrap(
        cell.text
          .split('\n')
          .flatMap((text, n): Inline[] => [
            ...(n ? [{ br: true as const }] : []),
            { text, bold: false, italic: false, underline: false },
          ]),
        fonts,
        CELL_SIZE,
        colWidth * cell.span - CELL_PAD * 2,
        false,
      ),
    }));
    const total = Math.max(1, ...cells.map((c) => c.lines.length));
    // A row that fits a page stays whole; a longer one goes on over the next pages.
    if (total <= wholePage) w.room(total * CELL_LEAD + CELL_PAD * 2);
    else if (cellLines(w.y - MARGIN) < 3) w.newPage();
    for (let from = 0; from < total;) {
      const count = Math.min(total - from, Math.max(1, cellLines(w.y - MARGIN)));
      drawRow(
        w,
        cells.map((c) => ({ ...c, lines: c.lines.slice(from, from + count) })),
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
function drawRow(
  w: Writer,
  cells: (Cell & { lines: Word[][] })[],
  count: number,
  colWidth: number,
) {
  const height = count * CELL_LEAD + CELL_PAD * 2;
  const top = w.y;
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    w.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.5, color: INK });
  const pageTop = top === LETTER.height - MARGIN;
  cells.forEach((cell) => {
    const x = MARGIN + cell.column * colWidth;
    const right = x + cell.span * colWidth;
    line(x, top, x, top - height);
    line(right, top, right, top - height);
    // A cell merged down has no line inside it.
    if (cell.first || pageTop) line(x, top, right, top);
    if (cell.last) line(x, top - height, right, top - height);
    cell.lines.forEach((words, n) => {
      let cx = x + CELL_PAD;
      for (const word of words) {
        if (word.spaced) cx += word.font.widthOfTextAtSize(' ', CELL_SIZE);
        drawWord(w.page, word, cx, top - CELL_PAD - n * CELL_LEAD - CELL_SIZE, CELL_SIZE);
        cx += wordWidth(word, CELL_SIZE);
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
      : b.type === 'table' && b.rows.some((r) => r.some((c) => c.text !== '')),
  );

/** A Word file's parts together, unzipped. One over it is refused before anything is read. */
const MAX_UNZIPPED = 50 * 1024 * 1024;
/** The parts the Word reader reads as XML; the others (images, fonts) are never opened. */
const isXml = (name: string) => /\.(?:xml|rels)$/i.test(name);
/** The Word file's parts. Throws for one that is no ZIP, or is too large to read (see above). */
async function openDocx(bytes: Uint8Array): Promise<JSZip> {
  const zip = await JSZip.loadAsync(bytes);
  const files = Object.values(zip.files).filter((f) => !f.dir);
  const tooLarge = () => new EsignEngineError('WORD_UNREADABLE');
  // First the sizes the file states, then the real ones, counted without keeping the parts: what
  // a file states about itself may be wrong.
  const stated = files.map(
    (f) => (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0,
  );
  if (stated.reduce((a, b) => a + b, 0) > MAX_UNZIPPED) throw tooLarge();
  let size = 0;
  const xml = xmlMemory();
  for (const file of files)
    await new Promise<void>((resolve, reject) => {
      const part = file.nodeStream();
      part.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (isXml(file.name)) xml.add(chunk);
        if (size <= MAX_UNZIPPED && xml.bytes <= MAX_XML_MEMORY) return;
        part.pause();
        reject(tooLarge());
      });
      part.on('end', resolve);
      part.on('error', reject);
    });
  return zip;
}

/** A part's XML as the patterns here can read it, '' when the file has none. */
async function xmlOf(zip: JSZip, name: string): Promise<string> {
  const xml = plainXml((await zip.file(name)?.async('string')) ?? '');
  if (xml === null) throw new EsignEngineError('WORD_UNREADABLE');
  return xml;
}

/**
 * document.xml without what its pages do not show: the old settings that a tracked change to a
 * paragraph, row or section holds, and bookmarks, which Word may put between a row's cells.
 */
const shownOnly = (xml: string) =>
  xml
    .replace(/<w:(pPr|trPr|sectPr)Change(?=[\s/>])(?:[^>]*\/>|[\s\S]*?<\/w:\1Change>)/g, '')
    .replace(/<\/?w:bookmark(?:Start|End)\b[^>]*>/g, '');

/** A row that starts after empty columns, given an empty cell over them. */
const fillGridBefore = (xml: string) =>
  xml.replace(/<w:trPr(?:\s[^>]*)?(?<!\/)>(?:(?!<\/w:trPr>)[\s\S])*<\/w:trPr>/g, (props) => {
    const columns = Number(/<w:gridBefore\b[^>]*w:val="(\d{1,2})"/.exec(props)?.[1] ?? 0);
    return columns
      ? `${props}<w:tc><w:tcPr><w:gridSpan w:val="${columns}"/></w:tcPr><w:p></w:p></w:tc>`
      : props;
  });

/** The Word file's blocks, page breaks and list numbers marked. */
async function blocksIn(bytes: Uint8Array): Promise<Block[]> {
  const zip = await openDocx(bytes);
  const styles = await xmlOf(zip, STYLES);
  const main = fillGridBefore(shownOnly(await xmlOf(zip, DOCUMENT)));
  if (main) {
    const numbered = markNumbers(main, await xmlOf(zip, NUMBERING), styles);
    zip.file(DOCUMENT, markPageBreaks(numbered, breakBeforeStyles(styles)));
  }
  // The reader gets only XML, checked and counted as it reads it (the page breaks and numbers
  // above add some), never an image or the parts about the file that it has no use for.
  // (Not their folders: removing one removes what is in it.)
  const counted = xmlMemory();
  for (const part of Object.values(zip.files)) {
    if (part.dir) continue;
    if (!isXml(part.name) || /^(?:customXml|docProps)\//i.test(part.name)) {
      zip.remove(part.name);
      continue;
    }
    const xml = await xmlOf(zip, part.name);
    counted.add(Buffer.from(xml));
    if (counted.bytes > MAX_XML_MEMORY) throw new EsignEngineError('WORD_UNREADABLE');
    zip.file(part.name, xml);
  }
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  let root: DocElement | undefined;
  await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })),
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
    const zip = await openDocx(bytes);
    if (/<w:(?:drawing|pict|object)\b/.test(await xmlOf(zip, DOCUMENT))) return true;
    for (const file of zip.file(/^word\/(?:header|footer|footnotes|endnotes)\d*\.xml$/)) {
      const xml = await xmlOf(zip, file.name);
      if (/<w:(?:drawing|pict|object|fldSimple|instrText)\b/.test(xml)) return true;
      for (const t of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]+)/g)) if (t[1]?.trim()) return true;
    }
    return false;
  } catch {
    // Its pages say it can't be read.
    return false;
  }
}

/** The file before this one: each holds its XML in memory, so they take turns. */
let last: Promise<unknown> = Promise.resolve();
/**
 * Converts a DOCX Word document to Letter PDF pages, one or more per Word page. People sign these
 * pages: a file that can't be read, or has no text, is refused (WORD_UNREADABLE), never blank.
 */
export function docxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const pages = last.then(() => convert(bytes));
  last = pages.catch(() => undefined);
  return pages;
}

async function convert(bytes: Uint8Array): Promise<Uint8Array> {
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
