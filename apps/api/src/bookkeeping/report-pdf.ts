import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import type { BookkeepingReportFigures } from '@firmivra/types';
import { todayIn } from '../advisory/advisory.common.js';
import { type CsvContext, totalLabel } from './report-figures.js';

// Review 3 (RP02): one report version as a PDF statement. It holds the same lines as the CSV and
// the Excel file: the client, period, basis and source in full (RP01, RP03), each section's lines,
// the totals and the notes. Long text wraps instead of being cut, and only the columns the
// report uses are drawn (a P&L has amounts, a trial balance debits and credits).

const PAGE = { width: 612, height: 792, margin: 48 };
const NAVY = rgb(0.06, 0.13, 0.33);
const INK = rgb(0.1, 0.1, 0.12);
const GREY = rgb(0.4, 0.42, 0.47);
const RULE = rgb(0.85, 0.87, 0.9);
const VALUE_WIDTH = 84;

/** The standard fonts draw WinAnsi only: anything else becomes "?" rather than failing. */
const winAnsi = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');

const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** Splits `text` into lines no wider than `width` points; a word longer than a line is split. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  const lines: string[] = [];
  let line = '';
  for (let word of winAnsi(text).split(/\s+/).filter(Boolean)) {
    while (!fits(word)) {
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut -= 1;
      if (line) lines.push(line);
      lines.push(word.slice(0, cut));
      line = '';
      word = word.slice(cut);
    }
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

type ValueKey = 'debitCents' | 'creditCents' | 'amountCents' | 'count';
const VALUE_COLUMNS: { key: ValueKey; label: string }[] = [
  { key: 'debitCents', label: 'Debit' },
  { key: 'creditCents', label: 'Credit' },
  { key: 'amountCents', label: 'Amount' },
  { key: 'count', label: 'Count' },
];

/** A period with nothing recorded has no totals (not verified zeros), as in the CSV. */
export const nothingRecorded = (f: BookkeepingReportFigures) =>
  f.lineCount === 0 && f.type !== 'BOOKKEEPING_STATUS' && f.type !== 'MISSING_DOCUMENTS';

/** The column a total sits in: debit and credit totals under their own columns. */
export const totalColumn = (key: string): ValueKey =>
  key.endsWith('Count')
    ? 'count'
    : key === 'debitsCents'
      ? 'debitCents'
      : key === 'creditsCents'
        ? 'creditCents'
        : 'amountCents';

/** The value columns any line or total of these figures fills, in the CSV's order. */
export function usedValueColumns(f: BookkeepingReportFigures): ValueKey[] {
  const used = new Set<ValueKey>();
  for (const s of f.sections)
    for (const r of s.rows)
      for (const c of VALUE_COLUMNS) if (r[c.key] !== undefined) used.add(c.key);
  if (!nothingRecorded(f)) for (const k of Object.keys(f.totals)) used.add(totalColumn(k));
  return VALUE_COLUMNS.map((c) => c.key).filter((k) => used.has(k));
}

export async function reportPdf(
  f: BookkeepingReportFigures,
  info: {
    name: string;
    context: CsvContext;
    version: number;
    generatedAt: Date;
    /** The firm's, for the day it was generated. */
    timezone: string;
  },
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(`${info.context.client} - ${info.name}`));
  doc.setProducer('Firmivra');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const left = PAGE.margin;
  const usable = PAGE.width - PAGE.margin * 2;
  const columns = VALUE_COLUMNS.filter((c) => usedValueColumns(f).includes(c.key));
  const lineWidth = usable - columns.length * VALUE_WIDTH;
  const columnRight = (i: number) => left + lineWidth + (i + 1) * VALUE_WIDTH;

  let page: PDFPage = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - PAGE.margin;
  const draw = (s: string, x: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(s, { x, y, size, font, color });
  const drawRight = (s: string, right: number, size: number, font: PDFFont, color = INK) =>
    draw(s, right - font.widthOfTextAtSize(s, size), size, font, color);
  const rule = (color = RULE, thickness = 0.5) =>
    page.drawLine({ start: { x: left, y }, end: { x: left + usable, y }, thickness, color });

  const columnHeader = () => {
    draw('Line', left, 8, bold, NAVY);
    columns.forEach((c, i) => drawRight(c.label, columnRight(i) - 2, 8, bold, NAVY));
    y -= 5;
    rule(NAVY, 0.8);
    y -= 12;
  };
  /** Room for `height` points on this page, or a new page with the column header again. */
  const room = (height: number, header: boolean) => {
    if (y - height >= PAGE.margin + 24) return;
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - PAGE.margin;
    if (header) columnHeader();
  };

  // Title, client, and the context in full.
  for (const l of wrap(info.name, bold, 18, usable)) {
    draw(l, left, 18, bold, NAVY);
    y -= 22;
  }
  for (const l of wrap(info.context.client, bold, 12, usable)) {
    draw(l, left, 12, bold, INK);
    y -= 16;
  }
  y -= 4;
  const labelWidth = 70;
  const contextLines: [string, string][] = [
    ['Period', info.context.period],
    ['Basis', info.context.basis],
    ['Source', info.context.source],
    ['Version', `Version ${info.version}, generated ${todayIn(info.timezone, info.generatedAt)}`],
  ];
  for (const [label, value] of contextLines) {
    draw(label, left, 9, bold, GREY);
    for (const l of wrap(value, regular, 9, usable - labelWidth)) {
      draw(l, left + labelWidth, 9, regular, INK);
      y -= 12;
    }
  }
  y -= 10;

  const empty = nothingRecorded(f);
  if (empty) {
    for (const l of wrap(
      'Nothing is recorded for this period, so there are no totals (not verified zeros).',
      regular,
      10,
      usable,
    )) {
      draw(l, left, 10, regular, GREY);
      y -= 14;
    }
    y -= 6;
  }

  const valueText = (key: ValueKey, v: number) =>
    key === 'count' ? v.toLocaleString('en-US') : money(v);
  const line = (
    label: string,
    values: Partial<Record<ValueKey, number>>,
    font: PDFFont,
    indent: number,
  ) => {
    const lines = wrap(label, font, 9, lineWidth - indent - 8);
    room(lines.length * 12 + 4, true);
    columns.forEach((c, i) => {
      const v = values[c.key];
      if (v !== undefined) drawRight(valueText(c.key, v), columnRight(i) - 2, 9, font);
    });
    lines.forEach((l, i) => {
      draw(l, left + indent, 9, font);
      y -= i === lines.length - 1 ? 4 : 12;
    });
    rule();
    y -= 11;
  };

  if (columns.length || f.sections.some((s) => s.rows.length)) columnHeader();
  for (const s of f.sections) {
    room(30, true);
    for (const l of wrap(s.title, bold, 10, usable)) {
      draw(l, left, 10, bold, NAVY);
      y -= 14;
    }
    if (s.rows.length === 0) {
      draw('No lines', left + 10, 9, regular, GREY);
      y -= 14;
    }
    for (const r of s.rows) line(r.label, r, regular, 10);
    y -= 4;
  }

  const totals = empty ? [] : Object.entries(f.totals);
  if (totals.length) {
    // The totals stay together on one page.
    room(18 + totals.length * 23, true);
    draw('Totals', left, 10, bold, NAVY);
    y -= 14;
    for (const [k, v] of totals) line(totalLabel(k), { [totalColumn(k)]: v }, bold, 10);
    y -= 4;
  }

  // Review 3 (Flow-N10): delivered with the source totals before the draft's adjustments and the
  // change summary, so the client sees both versions and why they differ.
  const before = f.original ? Object.entries(f.original.totals) : [];
  if (before.length) {
    room(18 + before.length * 23, true);
    draw('Totals before adjustments', left, 10, bold, NAVY);
    y -= 14;
    for (const [k, v] of before) line(totalLabel(k), { [totalColumn(k)]: v }, regular, 10);
    y -= 4;
  }
  if (f.changes?.length) {
    room(30, false);
    draw('Changes', left, 10, bold, NAVY);
    y -= 14;
    for (const c of f.changes) {
      const text = `Debit ${c.debit}, credit ${c.credit}, ${money(c.amountCents)}: ${c.reason}`;
      const lines = wrap(text, regular, 9, usable - 10);
      room(lines.length * 12, false);
      for (const l of lines) {
        draw(l, left + 10, 9, regular);
        y -= 12;
      }
      y -= 4;
    }
  }

  const notes = [...(f.basisNote ? [f.basisNote] : []), ...(f.notes ?? [])];
  if (notes.length) {
    room(30, false);
    draw('Notes', left, 10, bold, NAVY);
    y -= 14;
    for (const n of notes) {
      const lines = wrap(n, regular, 9, usable - 10);
      room(lines.length * 12, false);
      for (const l of lines) {
        draw(l, left + 10, 9, regular);
        y -= 12;
      }
      y -= 4;
    }
  }

  // Every page names the client, the report and the version, and counts the pages.
  const pages = doc.getPages();
  const footer = winAnsi(`${info.context.client} - ${info.name} - Version ${info.version}`);
  pages.forEach((p, i) => {
    const count = `Page ${i + 1} of ${pages.length}`;
    const countWidth = regular.widthOfTextAtSize(count, 8);
    const footerLines = wrap(footer, regular, 8, usable - countWidth - 16);
    p.drawText(footerLines[0]!, {
      x: left,
      y: PAGE.margin - 20,
      size: 8,
      font: regular,
      color: GREY,
    });
    p.drawText(count, {
      x: left + usable - countWidth,
      y: PAGE.margin - 20,
      size: 8,
      font: regular,
      color: GREY,
    });
  });
  return Buffer.from(await doc.save());
}
