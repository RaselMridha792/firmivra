import {
  type ChartColor,
  chartShapes,
  paginatePlanDoc,
  PLAN_DOC_BODY,
  PLAN_DOC_BOX_PAD,
  PLAN_DOC_CELL,
  PLAN_DOC_END,
  PLAN_DOC_HEAD,
  PLAN_DOC_OBJECT_GAP,
  PLAN_DOC_PAGE,
  PLAN_DOC_TEXT,
  PLAN_DOC_TITLE,
  type PlanDoc,
  type PlanDocBlock,
  planDocLogoSize,
  planDocPageHead,
  type PlanDocParagraph,
  type PlanDocUnit,
} from '@firmivra/types';
import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  rgb,
  StandardFonts,
} from 'pdf-lib';

// Business Advisory Review 3 BP-05: the plan's paged document as a PDF. Text is set in Helvetica
// with the sizes the editor uses (PLAN_DOC_TEXT) and pages break by the same rule (paginatePlanDoc),
// so the PDF reads as the editor shows it.

export interface PlanDocPdfPicture {
  bytes: Uint8Array;
  type: 'image/png' | 'image/jpeg';
}
export interface PlanDocPdfInput {
  title: string;
  document: PlanDoc;
  /** By picture id; one that could not be read is left out, its space kept. */
  pictures: ReadonlyMap<string, PlanDocPdfPicture>;
  /** "Version 2 · Approved by the client on 2026-01-05." */
  status: string;
  disclaimer: string;
}

const hex = (h: string) =>
  rgb(...([1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]));
// The design system's own colours (packages/ui/src/styles.css): text, heading, muted, border.
const INK = hex('#273444');
const HEAD = hex('#001b36');
const GREY = hex('#52647a');
const RULE = hex('#d6e3ef');
const SHADE = hex('#f8fafc');
const CHART: Record<ChartColor, ReturnType<typeof rgb>> = {
  0: hex('#005fcc'),
  1: hex('#3cb275'),
  2: hex('#6d28d9'),
  3: hex('#eb055f'),
  4: hex('#9cabca'),
  grid: hex('#e8ecf1'),
  axis: hex('#52647a'),
};

/** Text as Helvetica can write it (Windows-1252); anything else is a question mark. */
export const pdfText = (s: string) =>
  s
    .replace(/\t/g, '    ')
    .replace(/[\u2010\u2011\u2212]/g, '-')
    .replace(/[\u2000-\u200A\u202F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(
      /[^\n\x20-\x7E\xA0-\xFF\u20AC\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026\u2122]/gu,
      '?',
    );

export interface PlanDocFonts {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}
interface Piece {
  text: string;
  font: PDFFont;
  underline: boolean;
}
export interface PlanDocLine {
  pieces: (Piece & { x: number; width: number })[];
  width: number;
}

/**
 * Styled text broken into lines of at most `width` points: at spaces, at a line break the writer
 * made, and inside a word only when the word alone is wider than the line.
 */
export function breakLines(
  runs: PlanDocParagraph['runs'],
  fonts: PlanDocFonts,
  size: number,
  width: number,
  bold = false,
): PlanDocLine[] {
  const lines: PlanDocLine[] = [];
  let line: PlanDocLine = { pieces: [], width: 0 };
  let word: Piece[] = [];
  let spaces: Piece[] = [];
  const wide = (p: Piece) => p.font.widthOfTextAtSize(p.text, size);
  const total = (ps: Piece[]) => ps.reduce((n, p) => n + wide(p), 0);
  const put = (p: Piece) => {
    const w = wide(p);
    line.pieces.push({ ...p, x: line.width, width: w });
    line.width += w;
  };
  const next = () => {
    lines.push(line);
    line = { pieces: [], width: 0 };
  };
  const endWord = () => {
    if (word.length === 0) return;
    const gap = total(spaces);
    const w = total(word);
    if (line.pieces.length > 0 && line.width + gap + w > width) {
      next(); // the spaces the line broke at are not written
    } else spaces.forEach(put);
    spaces = [];
    if (line.width + w <= width) word.forEach(put);
    else
      for (const p of word)
        for (const ch of p.text) {
          if (line.pieces.length > 0 && line.width + wide({ ...p, text: ch }) > width) next();
          put({ ...p, text: ch });
        }
    word = [];
  };
  for (const r of runs) {
    const strong = bold || r.b;
    const font = strong
      ? r.i
        ? fonts.boldItalic
        : fonts.bold
      : r.i
        ? fonts.italic
        : fonts.regular;
    const underline = r.u === true;
    for (const text of pdfText(r.text).split(/(\n| +)/)) {
      if (!text) continue;
      if (text === '\n') {
        endWord();
        spaces = [];
        next();
      } else if (text.startsWith(' ')) {
        endWord();
        spaces.push({ text, font, underline });
      } else word.push({ text, font, underline });
    }
  }
  endWord();
  lines.push(line);
  return lines;
}

/** The baseline in a line box, as the browser sets Arial or Helvetica in it. */
const baseline = (line: number, size: number) => line / 2 + size * 0.3465;

/** Writes at a distance from a unit's top, on the page that distance falls on. */
interface Pen {
  at(offset: number): { page: PDFPage; y: number };
}
interface Unit extends PlanDocUnit {
  draw(pen: Pen): void;
}
const LEFT = PLAN_DOC_PAGE.margin;

export async function renderPlanDocPdf(input: PlanDocPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfText(input.title));
  pdf.setProducer('Firmivra');
  const fonts: PlanDocFonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const images = new Map<string, PDFImage>();
  for (const [id, file] of input.pictures) {
    try {
      images.set(
        id,
        file.type === 'image/png' ? await pdf.embedPng(file.bytes) : await pdf.embedJpg(file.bytes),
      );
    } catch {
      // A damaged file: the document is made without it.
    }
  }

  /** A paragraph's height and how to draw it; `number` is its place in a numbered list. */
  const paragraph = (p: PlanDocParagraph, x: number, width: number, number: number) => {
    const t = PLAN_DOC_TEXT[p.style];
    const lines = breakLines(p.runs, fonts, t.size, width - t.indent, t.bold);
    const color = p.style === 'h1' || p.style === 'h2' ? HEAD : INK;
    return {
      height: lines.length * t.line,
      gap: t.gap,
      draw(pen: Pen, from = 0) {
        lines.forEach((line, i) => {
          const { page, y } = pen.at(from + i * t.line);
          const base = y - baseline(t.line, t.size);
          const free = width - t.indent - line.width;
          const start =
            x + t.indent + (p.align === 'center' ? free / 2 : p.align === 'right' ? free : 0);
          if (i === 0 && (p.style === 'bullet' || p.style === 'number'))
            page.drawText(p.style === 'bullet' ? '\u2022' : `${number}.`, {
              x: x + 4,
              y: base,
              size: t.size,
              font: fonts.regular,
              color,
            });
          if (p.style === 'quote')
            page.drawRectangle({ x: x + 6, y: y - t.line, width: 2, height: t.line, color: RULE });
          for (const piece of line.pieces) {
            page.drawText(piece.text, {
              x: start + piece.x,
              y: base,
              size: t.size,
              font: piece.font,
              color,
            });
            if (piece.underline)
              page.drawLine({
                start: { x: start + piece.x, y: base - 1.5 },
                end: { x: start + piece.x + piece.width, y: base - 1.5 },
                thickness: 0.6,
                color,
              });
          }
        });
      },
    };
  };
  /** Each paragraph's number: a numbered list counts on until another kind of paragraph. */
  const numbers = (ps: PlanDocParagraph[]) => {
    let n = 0;
    return ps.map((p) => (n = p.style === 'number' ? n + 1 : 0));
  };

  const units: Unit[] = [];
  let breakNext = false;
  const add = (u: Unit) => {
    units.push(breakNext ? { ...u, breakBefore: true } : u);
    breakNext = false;
  };

  const block = (b: PlanDocBlock) => {
    if (b.type === 'break') {
      breakNext = true;
      return;
    }
    if (b.type === 'text') {
      const at = numbers(b.paragraphs);
      b.paragraphs.forEach((p, i) =>
        add({
          ...paragraph(p, LEFT, PLAN_DOC_BODY.width, at[i]!),
          keepWithNext: p.style === 'h1' || p.style === 'h2',
        }),
      );
      return;
    }
    const x = LEFT + b.x;
    if (b.type === 'box') {
      const at = numbers(b.paragraphs);
      const pad = PLAN_DOC_BOX_PAD;
      let y = pad;
      const parts = b.paragraphs.map((p, i) => {
        const part = paragraph(p, x + pad, b.width - pad * 2, at[i]!);
        const from = y + (i > 0 ? part.gap : 0);
        y = from + part.height;
        return { part, from };
      });
      const height = Math.max(b.height, y + pad);
      add({
        height,
        gap: PLAN_DOC_OBJECT_GAP,
        draw(pen) {
          const { page, y: top } = pen.at(0);
          // A box longer than a page runs on without its frame: no text is ever lost.
          if (b.look !== 'plain' && height <= PLAN_DOC_BODY.height)
            page.drawRectangle({
              x,
              y: top - height,
              width: b.width,
              height,
              borderColor: RULE,
              borderWidth: 1,
              ...(b.look === 'shaded' ? { color: SHADE } : {}),
            });
          for (const { part, from } of parts) part.draw(pen, from);
        },
      });
      return;
    }
    if (b.type === 'table') {
      const c = PLAN_DOC_CELL;
      b.rows.forEach((row, r) => {
        const strong = b.header && r === 0;
        const cells = row.map((text, i) =>
          breakLines(
            text ? [{ text }] : [],
            fonts,
            c.size,
            b.columns[i]! * b.width - c.padX * 2,
            strong,
          ),
        );
        const height = Math.max(...cells.map((l) => l.length)) * c.line + c.padY * 2;
        add({
          height,
          gap: r === 0 ? PLAN_DOC_OBJECT_GAP : 0,
          keepWithNext: strong,
          draw(pen) {
            const { page, y } = pen.at(0);
            let left = x;
            cells.forEach((lines, i) => {
              const width = b.columns[i]! * b.width;
              page.drawRectangle({
                x: left,
                y: y - height,
                width,
                height,
                borderColor: RULE,
                borderWidth: 0.75,
                ...(strong ? { color: SHADE } : {}),
              });
              lines.forEach((line, n) => {
                for (const piece of line.pieces)
                  page.drawText(piece.text, {
                    x: left + c.padX + piece.x,
                    y: y - c.padY - n * c.line - baseline(c.line, c.size),
                    size: c.size,
                    font: piece.font,
                    color: strong ? HEAD : INK,
                  });
              });
              left += width;
            });
          },
        });
      });
      return;
    }
    add({
      height: b.height,
      gap: PLAN_DOC_OBJECT_GAP,
      draw(pen) {
        const { page, y } = pen.at(0);
        if (b.type === 'picture') {
          const image = images.get(b.pictureId);
          if (image)
            page.drawImage(image, { x, y: y - b.height, width: b.width, height: b.height });
          return;
        }
        for (const s of chartShapes(b)) {
          if (s.k === 'rect')
            page.drawRectangle({
              x: x + s.x,
              y: y - s.y - s.h,
              width: s.w,
              height: s.h,
              color: CHART[s.color],
            });
          else if (s.k === 'line')
            page.drawLine({
              start: { x: x + s.x1, y: y - s.y1 },
              end: { x: x + s.x2, y: y - s.y2 },
              thickness: s.w,
              color: CHART[s.color],
            });
          else if (s.k === 'dot')
            page.drawCircle({ x: x + s.x, y: y - s.y, size: s.r, color: CHART[s.color] });
          else if (s.k === 'path')
            page.drawSvgPath(s.d, {
              x,
              y,
              color: CHART[s.color],
              borderColor: rgb(1, 1, 1),
              borderWidth: 1,
            });
          else {
            const font = s.strong ? fonts.bold : fonts.regular;
            const text = pdfText(s.text);
            const w = font.widthOfTextAtSize(text, s.size);
            page.drawText(text, {
              x: x + s.x - (s.anchor === 'end' ? w : s.anchor === 'middle' ? w / 2 : 0),
              y: y - s.y,
              size: s.size,
              font,
              color: s.strong ? HEAD : GREY,
            });
          }
        }
      },
    });
  };

  for (const section of input.document.sections) {
    if (section.newPage) breakNext = true;
    const title = section.title.trim();
    if (title) {
      const t = PLAN_DOC_TITLE;
      const lines = breakLines([{ text: title }], fonts, t.size, PLAN_DOC_BODY.width, true);
      add({
        height: lines.length * t.line,
        gap: t.gap,
        keepWithNext: true,
        draw(pen) {
          lines.forEach((line, i) => {
            const { page, y } = pen.at(i * t.line);
            for (const piece of line.pieces)
              page.drawText(piece.text, {
                x: LEFT + piece.x,
                y: y - baseline(t.line, t.size),
                size: t.size,
                font: piece.font,
                color: HEAD,
              });
          });
        },
      });
    }
    section.blocks.forEach(block);
  }

  const e = PLAN_DOC_END;
  const end = [input.status, input.disclaimer]
    .filter(Boolean)
    .flatMap((text) => breakLines([{ text }], fonts, e.size, PLAN_DOC_BODY.width));
  breakNext = false; // a break at the very end adds no page for the closing lines
  add({
    height: end.length * e.line,
    gap: e.gap,
    draw(pen) {
      end.forEach((line, i) => {
        const { page, y } = pen.at(i * e.line);
        for (const piece of line.pieces)
          page.drawText(piece.text, {
            x: LEFT + piece.x,
            y: y - baseline(e.line, e.size),
            size: e.size,
            font: piece.font,
            color: GREY,
          });
      });
    },
  });

  const { spots, pages } = paginatePlanDoc(units);
  const sheets = Array.from({ length: pages }, () =>
    pdf.addPage([PLAN_DOC_PAGE.width, PLAN_DOC_PAGE.height]),
  );
  units.forEach((u, i) => {
    const spot = spots[i]!;
    u.draw({
      at(offset) {
        const down = spot.y + offset;
        const over = Math.floor((down + 0.01) / PLAN_DOC_BODY.height);
        const page = sheets[Math.min(spot.page + over, sheets.length - 1)]!;
        return {
          page,
          y: PLAN_DOC_PAGE.height - PLAN_DOC_PAGE.margin - (down - over * PLAN_DOC_BODY.height),
        };
      },
    });
  });

  // BP-08: the margins of every page: the logo, the header and footer, and the page number.
  const letterhead = input.document.letterhead;
  const logo = letterhead?.logo ? images.get(letterhead.logo.pictureId) : undefined;
  const logoSize = planDocLogoSize(letterhead?.logo?.ratio ?? 1);
  const h = PLAN_DOC_HEAD;
  const line = (page: PDFPage, text: string, top: number, side: 'left' | 'right', room: number) =>
    breakLines(text ? [{ text }] : [], fonts, h.size, room).forEach((l, i) => {
      const start = side === 'left' ? LEFT : LEFT + PLAN_DOC_BODY.width - l.width;
      for (const piece of l.pieces)
        page.drawText(piece.text, {
          x: start + piece.x,
          y: PLAN_DOC_PAGE.height - top - i * h.line - baseline(h.line, h.size),
          size: h.size,
          font: piece.font,
          color: GREY,
        });
    });
  sheets.forEach((page, i) => {
    const shows = planDocPageHead(letterhead, i + 1, pages);
    const side = letterhead?.logo?.side ?? 'left';
    if (shows.logo && logo)
      page.drawImage(logo, {
        x: side === 'left' ? LEFT : LEFT + PLAN_DOC_BODY.width - logoSize.width,
        y: PLAN_DOC_PAGE.height - h.logo.top - logoSize.height,
        ...logoSize,
      });
    // Beside the logo where there is one, so the two never meet.
    const beside = shows.logo && side === 'left' ? 'right' : 'left';
    const taken = shows.logo ? logoSize.width + 12 : 0;
    line(page, shows.header, h.header, beside, PLAN_DOC_BODY.width - taken);
    line(page, shows.footer, h.footer, 'left', PLAN_DOC_BODY.width - 90);
    line(page, shows.number, h.footer, 'right', 90);
  });
  return pdf.save();
}
