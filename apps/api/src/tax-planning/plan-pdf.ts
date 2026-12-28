import {
  degrees,
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import { type PlanDocumentTexts, planDocumentTexts, type StrategyCategory } from '@firmivra/types';
import type { PdfLogo } from '../payments/invoices/invoice-logo.js';

// Tax Planning Review 3 (R01): a plan as a PDF, the firm's Preview PDF and Download PDF. It holds
// what the client reads in the portal and nothing else: the firm, the client, the plan's name, tax
// year and version, the note written for the client, each strategy with its category and
// estimate, the projected savings and the disclaimer. Staff notes, the figures with their sources
// and notes, an override's reason, the assumptions, the screening and the plan's files never go
// on it. A kept version is drawn from its own snapshot, so it reads the same after a revision.

/** What a kept version holds, as far as the PDF reads it. */
export interface PlanPdfSnapshot {
  planName: string;
  /** Kept from R01 on; an older version has neither and shows the client's name as it is now. */
  clientName?: string | null;
  clientNotes?: string | null;
  strategies: {
    name: string;
    category?: StrategyCategory | null;
    estimate?: { cents?: number | null } | null;
  }[];
  projectedSavingsCents: number | null;
  disclaimer: string;
}

export interface PlanPdfContent {
  firmName: string;
  clientName: string;
  planName: string;
  taxYear: number;
  /** The kept version drawn; null for a plan that is still being worked on. */
  version: number | null;
  /** Not a kept version: every page is marked Draft (or Working copy, for a closed plan). */
  draft: boolean;
  /**
   * Review 3 (R01, owner's answer Q5): a closed plan drawn as it stands now. It is not the version
   * the client was sent, so it says "Working copy (not the sent version)" instead of Draft and
   * names the final version kept in Version History (`finalVersion`, null when none was kept).
   */
  workingCopy: boolean;
  finalVersion: number | null;
  /** The day the version was kept, or today for a draft (`2026-12-22`). */
  date: string;
  clientNotes: string | null;
  strategies: { name: string; category: string; estimateCents: number | null }[];
  projectedSavingsCents: number | null;
  disclaimer: string;
  /**
   * Review 3 (R02): the document's changeable text (title, "Prepared for" line, headings, the
   * note): the plan's own, or what staff changed it to in the document's layout.
   */
  texts: PlanDocumentTexts;
}

const CATEGORY: Record<StrategyCategory, string> = {
  RETIREMENT: 'Retirement',
  DEDUCTIONS: 'Deductions',
  BUSINESS: 'Business',
  CREDITS: 'Credits',
  ENTITY: 'Entity',
  TIMING: 'Timing',
  INVESTMENT: 'Investment',
  ESTATE_OTHER: 'Estate & Other',
};

/**
 * The client-facing content of a plan, from a snapshot (a kept version's, or the plan as it is
 * now for a draft). Only the fields named here reach the PDF.
 */
export function planPdfContent(
  snapshot: PlanPdfSnapshot,
  about: {
    firmName: string;
    clientName: string;
    taxYear: number;
    version: number | null;
    date: string;
    /** The plan is closed (only read for the plan as it is now, never for a kept version). */
    closed?: boolean;
    /** A closed plan's final kept version: the newest one sent, or else the newest kept. */
    finalVersion?: number | null;
  },
): PlanPdfContent {
  const note = snapshot.clientNotes?.trim();
  const clientName = snapshot.clientName?.trim() || about.clientName;
  return {
    firmName: about.firmName,
    clientName,
    planName: snapshot.planName,
    taxYear: about.taxYear,
    version: about.version,
    draft: about.version === null,
    workingCopy: about.version === null && about.closed === true,
    finalVersion:
      about.version === null && about.closed === true ? (about.finalVersion ?? null) : null,
    date: about.date,
    clientNotes: note ? note : null,
    strategies: snapshot.strategies.map((s) => ({
      name: s.name,
      category: s.category ? (CATEGORY[s.category] ?? 'Other') : 'Other',
      estimateCents: s.estimate?.cents ?? null,
    })),
    projectedSavingsCents: snapshot.projectedSavingsCents,
    disclaimer: snapshot.disclaimer,
    texts: planDocumentTexts({
      planName: snapshot.planName,
      clientName,
      clientNotes: note ? note : null,
    }),
  };
}

/** The words a closed plan's own PDF carries instead of Draft. */
export const WORKING_COPY_LABEL = 'Working copy (not the sent version)';

/**
 * `Fake-2026-Tax-Plan-2026-v2.pdf`, or `...-draft.pdf` (`...-working-copy.pdf` for a closed plan
 * as it stands now): the plan's name, tax year and version.
 */
export function planPdfFileName(
  planName: string,
  taxYear: number,
  version: number | null,
  workingCopy = false,
): string {
  const name =
    planName
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'Tax-Plan';
  const tail = version !== null ? `v${version}` : workingCopy ? 'working-copy' : 'draft';
  return `${name}-${taxYear}-${tail}.pdf`;
}

/** The standard fonts draw WinAnsi only: anything else becomes "?" rather than failing. */
const winAnsi = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?');

const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;

const dayText = (day: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));

/** Splits `text` into lines no wider than `width` points; a word longer than a line is split. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  const lines: string[] = [];
  for (const paragraph of winAnsi(text).split(/\r?\n/)) {
    let line = '';
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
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
    lines.push(line);
  }
  return lines;
}

const PAGE = { width: 612, height: 792 };
const NAVY = rgb(0.06, 0.13, 0.33);
const INK = rgb(0.1, 0.1, 0.12);
const GREY = rgb(0.4, 0.42, 0.47);
const RULE = rgb(0.85, 0.87, 0.9);
const BAND = rgb(0.96, 0.97, 0.98);
const DRAFT = rgb(0.72, 0.11, 0.11);
const LOGO_BOX = { width: 160, height: 44 };
const ESTIMATE_WIDTH = 110;
const CATEGORY_WIDTH = 120;

/**
 * Review 3 (R02): the document's saved layout, as the PDF draws it: where the logo sits, the
 * margins, and the text boxes and pictures placed on a page (in points from the page's top left
 * corner). A box or picture on a page past the last one goes on the last page.
 */
export type PlanPdfLogoPlace = 'left' | 'center' | 'right' | 'none';
export type PlanPdfMargins = 'narrow' | 'normal' | 'wide';
export interface PlanPdfBox {
  page: number;
  x: number;
  y: number;
  width: number;
  text: string;
}
export interface PlanPdfPicture {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  file: PdfLogo;
}
export interface PlanPdfLayout {
  logo: PlanPdfLogoPlace;
  margins: PlanPdfMargins;
  boxes: PlanPdfBox[];
  pictures: PlanPdfPicture[];
}
export const DEFAULT_PDF_LAYOUT: PlanPdfLayout = {
  logo: 'left',
  margins: 'normal',
  boxes: [],
  pictures: [],
};
/** The page margins in points: 0.5, 1 and 1.5 inches, as in Word and the document view. */
export const MARGIN_POINTS: Record<PlanPdfMargins, number> = { narrow: 36, normal: 72, wide: 108 };
/** A text box's text: 10 points on 13, inside 4 points of padding (as Word and the view). */
export const BOX_TEXT = { size: 10, line: 13, pad: 4 } as const;

/** The firm's brand colour (`#rrggbb`) for the page's accent; navy when it has none. */
export function accentOf(brandColor: string | null | undefined) {
  const hex = /^#([0-9a-f]{6})$/i.exec(brandColor ?? '')?.[1];
  if (!hex) return NAVY;
  const part = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
  return rgb(part(0), part(2), part(4));
}

async function embedImage(doc: PDFDocument, file: PdfLogo): Promise<PDFImage | null> {
  try {
    return file.type === 'image/png'
      ? await doc.embedPng(file.bytes)
      : await doc.embedJpg(file.bytes);
  } catch {
    return null; // a damaged file: the document is made without it
  }
}

async function embedLogo(doc: PDFDocument, logo: PdfLogo | null | undefined) {
  if (!logo) return null;
  const image = await embedImage(doc, logo);
  if (!image) return null; // the firm's name stands alone, as with no logo
  const scale = Math.min(LOGO_BOX.width / image.width, LOGO_BOX.height / image.height, 1);
  return { image, width: image.width * scale, height: image.height * scale };
}

/**
 * The parts of the document a page can start with, the same names in the PDF and the Word file
 * (which anchors a page's text boxes and pictures to that part): `top`, `notes-h`, `note-{n}` (a
 * line of the note), `strategies-h`, `none` (no strategies), `row-{n}`, `total`, `important-h`.
 */
export type PlanPart = string;

/**
 * Draws the document. A row of the strategies table is never split across two pages, the table's
 * header is drawn again on each new page, and the totals and the disclaimer each stay whole.
 * Also says which part starts each page.
 */
async function drawPlanPdf(
  content: PlanPdfContent,
  branding: { brandColor?: string | null; logo?: PdfLogo | null },
  layout: PlanPdfLayout,
): Promise<{ doc: PDFDocument; starts: PlanPart[] }> {
  const doc = await PDFDocument.create();
  const { texts } = content;
  const unkept = content.workingCopy ? 'Working copy' : 'Draft';
  const label = content.workingCopy
    ? WORKING_COPY_LABEL
    : content.draft
      ? 'Draft'
      : `Version ${content.version}`;
  doc.setTitle(winAnsi(`${content.planName} - ${content.taxYear} - ${label}`));
  doc.setAuthor(winAnsi(content.firmName));
  doc.setProducer('Firmivra');
  doc.setCreator('Firmivra');
  // A kept version carries its own day, so the same version gives the same file every time.
  const stamp = new Date(`${content.date.slice(0, 10)}T00:00:00Z`);
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const accent = accentOf(branding.brandColor);
  const margin = MARGIN_POINTS[layout.margins];
  const left = margin;
  const right = PAGE.width - margin;
  const usable = right - left;
  const nameWidth = usable - CATEGORY_WIDTH - ESTIMATE_WIDTH;
  /** Content never runs below this line: the footer sits under it. */
  const floor = margin + 22;

  const starts: PlanPart[] = [];
  let part: PlanPart = 'top';
  let page!: PDFPage;
  let y = 0;
  const newPage = () => {
    page = doc.addPage([PAGE.width, PAGE.height]);
    starts.push(part);
    // The firm's colour heads every page.
    page.drawRectangle({ x: 0, y: PAGE.height - 10, width: PAGE.width, height: 10, color: accent });
    y = PAGE.height - margin;
  };
  newPage();
  const draw = (s: string, x: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(s, { x, y, size, font, color });
  const drawRight = (s: string, xEnd: number, size: number, font: PDFFont, color = INK) =>
    draw(s, xEnd - font.widthOfTextAtSize(s, size), size, font, color);
  const rule = (color = RULE, thickness = 0.5) =>
    page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness, color });
  /** Room for `height` points on this page, or a new page (true when one was started). */
  const room = (height: number): boolean => {
    if (y - height >= floor) return false;
    newPage();
    return true;
  };
  const paragraph = (text: string, size: number, font: PDFFont, color = INK) => {
    for (const l of wrapText(text, font, size, usable)) {
      room(size + 4);
      draw(l, left, size, font, color);
      y -= size + 4;
    }
  };
  const heading = (text: string) => {
    const lines = wrapText(text, bold, 12, usable);
    room(24 + lines.length * 16);
    lines.forEach((l, i) => {
      if (i > 0) y -= 16;
      draw(l, left, 12, bold, NAVY);
    });
    y -= 6;
    rule(accent, 1);
    y -= 16;
  };

  // The firm: its logo where the staff member placed it, with its name under it; or its name.
  const place = layout.logo === 'none' ? 'left' : layout.logo;
  const xFor = (width: number) =>
    place === 'center' ? left + (usable - width) / 2 : place === 'right' ? right - width : left;
  const logo = layout.logo === 'none' ? null : await embedLogo(doc, branding.logo);
  if (logo) {
    page.drawImage(logo.image, {
      x: xFor(logo.width),
      y: y + 10 - logo.height,
      width: logo.width,
      height: logo.height,
    });
    y -= logo.height + 4;
    for (const l of wrapText(content.firmName, regular, 10, usable).slice(0, 2)) {
      draw(l, xFor(regular.widthOfTextAtSize(l, 10)), 10, regular, GREY);
      y -= 13;
    }
  } else {
    for (const l of wrapText(content.firmName, bold, 15, usable).slice(0, 2)) {
      draw(l, xFor(bold.widthOfTextAtSize(l, 15)), 15, bold, accent);
      y -= 19;
    }
  }
  y -= 12;
  draw('TAX PLAN', left, 9, bold, NAVY);
  y -= 24;
  for (const l of wrapText(texts.title, bold, 20, usable)) {
    draw(l, left, 20, bold, INK);
    y -= 25;
  }
  for (const l of wrapText(texts.preparedFor, regular, 12, usable)) {
    draw(l, left, 12, regular, INK);
    y -= 16;
  }
  y -= 8;

  // Tax year, version and date, in one band.
  const facts: [string, string][] = [
    ['Tax year', String(content.taxYear)],
    ['Version', content.draft ? unkept : String(content.version)],
    [content.draft ? `${unkept} as of` : 'Date', dayText(content.date)],
  ];
  page.drawRectangle({ x: left, y: y - 34, width: usable, height: 44, color: BAND });
  facts.forEach(([name, value], i) => {
    const x = left + 12 + (i * (usable - 24)) / facts.length;
    page.drawText(name, { x, y: y - 6, size: 8, font: bold, color: GREY });
    page.drawText(value, {
      x,
      y: y - 22,
      size: 12,
      font: bold,
      color: content.draft && i === 1 ? DRAFT : INK,
    });
  });
  y -= 50;
  if (content.workingCopy) {
    paragraph(
      `${WORKING_COPY_LABEL}: this plan is closed, and this copy shows it as it stands now. ${
        content.finalVersion === null
          ? 'No final version was kept.'
          : `The final PDF is Version ${content.finalVersion} in the plan's Version History.`
      }`,
      10,
      bold,
      DRAFT,
    );
  } else if (content.draft) {
    paragraph(
      'Draft: this plan has not been finalized. It may change before it is final.',
      10,
      bold,
      DRAFT,
    );
  }
  y -= 12;

  if (texts.notes) {
    part = 'notes-h';
    heading(texts.notesHeading);
    texts.notes.split(/\r?\n/).forEach((line, n) => {
      part = `note-${n}`;
      paragraph(line, 10, regular);
    });
    y -= 14;
  }

  // The strategies: name, category, estimate.
  const tableHeader = () => {
    draw('Strategy', left + 6, 9, bold, NAVY);
    draw('Category', left + nameWidth + 6, 9, bold, NAVY);
    drawRight('Estimated savings', right - 6, 9, bold, NAVY);
    y -= 6;
    rule(NAVY, 0.8);
    y -= 14;
  };
  part = 'strategies-h';
  heading(texts.strategiesHeading);
  if (content.strategies.length === 0) {
    part = 'none';
    paragraph('This plan lists no strategies.', 10, regular, GREY);
  } else {
    tableHeader();
    content.strategies.forEach((s, i) => {
      const nameLines = wrapText(s.name, regular, 10, nameWidth - 12);
      const categoryLines = wrapText(s.category, regular, 10, CATEGORY_WIDTH - 12);
      const lines = Math.max(nameLines.length, categoryLines.length);
      const height = lines * 13 + 9;
      part = `row-${i}`;
      if (room(height)) tableHeader();
      if (i % 2 === 1)
        page.drawRectangle({
          x: left,
          y: y - height + 10,
          width: usable,
          height,
          color: BAND,
        });
      const top = y;
      nameLines.forEach((l, n) =>
        page.drawText(l, { x: left + 6, y: top - n * 13, size: 10, font: regular, color: INK }),
      );
      categoryLines.forEach((l, n) =>
        page.drawText(l, {
          x: left + nameWidth + 6,
          y: top - n * 13,
          size: 10,
          font: regular,
          color: GREY,
        }),
      );
      drawRight(
        s.estimateCents === null ? 'Not estimated' : money(s.estimateCents),
        right - 6,
        10,
        regular,
        s.estimateCents === null ? GREY : INK,
      );
      y -= height;
    });
    // The total stays with the table's last lines.
    if (content.projectedSavingsCents !== null) {
      part = 'total';
      if (room(34)) tableHeader();
      y += 4;
      rule(NAVY, 0.8);
      y -= 16;
      draw('Projected savings (estimated)', left + 6, 11, bold, INK);
      drawRight(money(content.projectedSavingsCents), right - 6, 11, bold, INK);
      y -= 16;
    }
  }
  y -= 14;

  // The disclaimer, whole on one page.
  const disclaimer = wrapText(content.disclaimer, regular, 9, usable);
  part = 'important-h';
  room(30 + disclaimer.length * 12);
  heading(texts.importantHeading);
  for (const l of disclaimer) {
    draw(l, left, 9, regular, GREY);
    y -= 12;
  }

  // Every page names the plan, its tax year and its version, and counts the pages; a draft (or a
  // closed plan's working copy) is marked across each page.
  const pages = doc.getPages();
  const footer = `${content.firmName} - ${content.planName} - Tax year ${content.taxYear} - ${label}`;
  pages.forEach((p, i) => {
    const count = `Page ${i + 1} of ${pages.length}`;
    const countWidth = regular.widthOfTextAtSize(count, 8);
    p.drawLine({
      start: { x: left, y: margin - 6 },
      end: { x: right, y: margin - 6 },
      thickness: 0.5,
      color: RULE,
    });
    p.drawText(wrapText(footer, regular, 8, usable - countWidth - 16)[0] ?? '', {
      x: left,
      y: margin - 20,
      size: 8,
      font: regular,
      color: GREY,
    });
    p.drawText(count, {
      x: right - countWidth,
      y: margin - 20,
      size: 8,
      font: regular,
      color: GREY,
    });
    if (content.draft)
      p.drawText(content.workingCopy ? 'WORKING COPY' : 'DRAFT', {
        x: content.workingCopy ? 110 : 150,
        y: content.workingCopy ? 190 : 250,
        size: content.workingCopy ? 72 : 120,
        font: bold,
        color: DRAFT,
        opacity: 0.12,
        rotate: degrees(45),
      });
  });

  // Review 3 (R02): the pictures and text boxes staff placed, over the page, where they put them.
  const onPage = (n: number) => pages[Math.min(n, pages.length) - 1]!;
  for (const picture of layout.pictures) {
    const image = await embedImage(doc, picture.file);
    if (!image) continue;
    onPage(picture.page).drawImage(image, {
      x: picture.x,
      y: PAGE.height - picture.y - picture.height,
      width: picture.width,
      height: picture.height,
    });
  }
  for (const box of layout.boxes) {
    const target = onPage(box.page);
    let baseline = PAGE.height - box.y - BOX_TEXT.pad - BOX_TEXT.size;
    for (const l of wrapText(box.text, regular, BOX_TEXT.size, box.width - BOX_TEXT.pad * 2)) {
      if (baseline < 0) break; // the rest is off the page, as in the view
      target.drawText(l, {
        x: box.x + BOX_TEXT.pad,
        y: baseline,
        size: BOX_TEXT.size,
        font: regular,
        color: INK,
      });
      baseline -= BOX_TEXT.line;
    }
  }
  return { doc, starts };
}

/** The PDF's bytes, laid out as saved (the default layout when none was). */
export async function renderPlanPdf(
  content: PlanPdfContent,
  branding: { brandColor?: string | null; logo?: PdfLogo | null } = {},
  layout: PlanPdfLayout = DEFAULT_PDF_LAYOUT,
): Promise<Uint8Array> {
  return (await drawPlanPdf(content, branding, layout)).doc.save();
}

/**
 * Review 3 (R02): which part of the document starts each page, in the PDF's flow. The Word file
 * anchors a page's text boxes and pictures to that part, so they land on the same page.
 */
export async function planPageStarts(
  content: PlanPdfContent,
  branding: { brandColor?: string | null; logo?: PdfLogo | null },
  layout: Pick<PlanPdfLayout, 'logo' | 'margins'>,
): Promise<PlanPart[]> {
  return (await drawPlanPdf(content, branding, { ...layout, boxes: [], pictures: [] })).starts;
}
