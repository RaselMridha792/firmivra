import { z } from 'zod';
import { AdvisoryPlanSection } from './plan-outline.js';

// Business Advisory Review 3 BP-05: the business plan's paged document (`advisory_plans.document`).
// Sections in the staff's own order, each a flow of blocks: formatted text, text boxes, tables,
// charts, pictures and page breaks. A block keeps its place in the flow, its distance from the
// left margin and its size, so nothing ever overlaps; where pages break is worked out from the
// blocks' heights by `paginatePlanDoc`, the same in the editor and in the PDF. Everything is in points
// (1/72 inch) on a US Letter page.

export const PLAN_DOC_PAGE = { width: 612, height: 792, margin: 72 } as const;
/** The room for the document's own content on a page. */
export const PLAN_DOC_BODY = {
  width: PLAN_DOC_PAGE.width - PLAN_DOC_PAGE.margin * 2,
  height: PLAN_DOC_PAGE.height - PLAN_DOC_PAGE.margin * 2,
} as const;

export const PLAN_DOC_LIMITS = {
  /**
   * The document as JSON, in UTF-8 bytes (413 DOCUMENT_TOO_LARGE above it). The column takes
   * 500 KB as Postgres stores it, which is larger than the JSON.
   */
  maxBytes: 300_000,
  sections: 40,
  blocks: 150,
  paragraphs: 200,
  paragraphChars: 3_000,
  runs: 200,
  boxParagraphs: 30,
  boxChars: 1_500,
  titleChars: 200,
  headChars: 120,
  columns: 8,
  rows: 60,
  cellChars: 300,
  chartLabels: 12,
  chartSeries: 4,
  pieSlices: 5,
  pictures: 30,
  pictureMaxBytes: 5 * 1024 * 1024,
  /** The narrowest text box, table column and picture or chart side. */
  minBox: 144,
  minColumn: 40,
  minPicture: 24,
  minChart: { width: 200, height: 140 },
} as const;

/** How each kind of paragraph is set: size, line height, and the space above it. */
export const PLAN_DOC_TEXT = {
  p: { size: 11, line: 15.5, gap: 7, indent: 0, bold: false },
  h1: { size: 16, line: 21, gap: 14, indent: 0, bold: true },
  h2: { size: 13, line: 17.5, gap: 11, indent: 0, bold: true },
  bullet: { size: 11, line: 15.5, gap: 3, indent: 18, bold: false },
  number: { size: 11, line: 15.5, gap: 3, indent: 18, bold: false },
  quote: { size: 11, line: 15.5, gap: 7, indent: 18, bold: false },
} as const;
/** A section's title, and the space above objects (text boxes, tables, charts, pictures). */
export const PLAN_DOC_TITLE = { size: 20, line: 26, gap: 22 } as const;
export const PLAN_DOC_OBJECT_GAP = 12;
export const PLAN_DOC_CELL = { size: 10, line: 13, padX: 5, padY: 4 } as const;
export const PLAN_DOC_BOX_PAD = 8;
/** The closing lines (the version and the disclaimer). */
export const PLAN_DOC_END = { size: 9, line: 12, gap: 20 } as const;

const points = (min: number, max: number) => z.number().finite().min(min).max(max);
const EDGE = 0.5;
const BlockId = z.uuid();

export const PlanDocRun = z.strictObject({
  text: z.string().min(1).max(PLAN_DOC_LIMITS.paragraphChars),
  b: z.literal(true).optional(),
  i: z.literal(true).optional(),
  u: z.literal(true).optional(),
});
export type PlanDocRun = z.infer<typeof PlanDocRun>;

export const PlanDocParagraphStyle = z.enum(['p', 'h1', 'h2', 'bullet', 'number', 'quote']);
export type PlanDocParagraphStyle = z.infer<typeof PlanDocParagraphStyle>;
export const PlanDocAlign = z.enum(['left', 'center', 'right']);
export type PlanDocAlign = z.infer<typeof PlanDocAlign>;

export const PlanDocParagraph = z
  .strictObject({
    style: PlanDocParagraphStyle,
    align: PlanDocAlign,
    runs: z.array(PlanDocRun).max(PLAN_DOC_LIMITS.runs),
  })
  .refine(
    (p) => p.runs.reduce((n, r) => n + r.text.length, 0) <= PLAN_DOC_LIMITS.paragraphChars,
    `Keep a paragraph to ${PLAN_DOC_LIMITS.paragraphChars.toLocaleString('en-US')} characters; start a new one for the rest`,
  );
export type PlanDocParagraph = z.infer<typeof PlanDocParagraph>;

/** The distance from the left margin and the width; together never past the right margin. */
const place = (minWidth: number) => ({
  x: points(0, PLAN_DOC_BODY.width - minWidth),
  width: points(minWidth, PLAN_DOC_BODY.width),
});
const onPage = (b: { x: number; width: number }) => b.x + b.width <= PLAN_DOC_BODY.width + EDGE;
const OFF_PAGE = { path: ['width'], message: 'Keep it inside the page margins' };

export const PlanDocTextBlock = z.strictObject({
  id: BlockId,
  type: z.literal('text'),
  paragraphs: z.array(PlanDocParagraph).min(1).max(PLAN_DOC_LIMITS.paragraphs),
});
export type PlanDocTextBlock = z.infer<typeof PlanDocTextBlock>;

/** A text box grows with its text; `height` is the least it takes. */
export const PlanDocBox = z
  .strictObject({
    id: BlockId,
    type: z.literal('box'),
    ...place(PLAN_DOC_LIMITS.minBox),
    height: points(24, PLAN_DOC_BODY.height),
    look: z.enum(['outline', 'shaded', 'plain']),
    paragraphs: z.array(PlanDocParagraph).min(1).max(PLAN_DOC_LIMITS.boxParagraphs),
  })
  .refine(onPage, OFF_PAGE)
  .refine(
    (b) =>
      b.paragraphs.reduce((n, p) => n + p.runs.reduce((m, r) => m + r.text.length, 0), 0) <=
      PLAN_DOC_LIMITS.boxChars,
    `Keep a text box to ${PLAN_DOC_LIMITS.boxChars.toLocaleString('en-US')} characters`,
  );
export type PlanDocBox = z.infer<typeof PlanDocBox>;

export const PlanDocTable = z
  .strictObject({
    id: BlockId,
    type: z.literal('table'),
    ...place(PLAN_DOC_LIMITS.minColumn),
    /** The first row is the heading row. */
    header: z.boolean(),
    /** Each column's share of the width; they add up to 1. */
    columns: z.array(z.number().finite().positive().max(1)).min(1).max(PLAN_DOC_LIMITS.columns),
    rows: z
      .array(z.array(z.string().max(PLAN_DOC_LIMITS.cellChars)).min(1).max(PLAN_DOC_LIMITS.columns))
      .min(1)
      .max(PLAN_DOC_LIMITS.rows),
  })
  .refine(onPage, OFF_PAGE)
  .refine((t) => t.rows.every((r) => r.length === t.columns.length), {
    path: ['rows'],
    message: 'Every row needs a cell for every column',
  })
  .refine((t) => Math.abs(t.columns.reduce((n, c) => n + c, 0) - 1) < 0.01, {
    path: ['columns'],
    message: 'The columns must fill the table',
  });
export type PlanDocTable = z.infer<typeof PlanDocTable>;

export const PlanDocChartKind = z.enum(['bar', 'line', 'pie']);
export type PlanDocChartKind = z.infer<typeof PlanDocChartKind>;
export const PlanDocChart = z
  .strictObject({
    id: BlockId,
    type: z.literal('chart'),
    ...place(PLAN_DOC_LIMITS.minChart.width),
    height: points(PLAN_DOC_LIMITS.minChart.height, PLAN_DOC_BODY.height),
    kind: PlanDocChartKind,
    title: z.string().max(PLAN_DOC_LIMITS.titleChars),
    format: z.enum(['number', 'currency', 'percent']),
    labels: z.array(z.string().max(60)).min(1).max(PLAN_DOC_LIMITS.chartLabels),
    series: z
      .array(
        z.strictObject({
          name: z.string().max(60),
          values: z.array(z.number().finite().min(-1e12).max(1e12)),
        }),
      )
      .min(1)
      .max(PLAN_DOC_LIMITS.chartSeries),
  })
  .refine(onPage, OFF_PAGE)
  .refine((c) => c.series.every((s) => s.values.length === c.labels.length), {
    path: ['series'],
    message: 'Every series needs a value for every label',
  })
  .refine(
    (c) =>
      c.kind !== 'pie' ||
      (c.series.length === 1 &&
        c.labels.length <= PLAN_DOC_LIMITS.pieSlices &&
        c.series[0]!.values.every((v) => v >= 0)),
    {
      path: ['kind'],
      message: `A pie chart takes one series of at most ${PLAN_DOC_LIMITS.pieSlices} values, none below zero`,
    },
  );
export type PlanDocChart = z.infer<typeof PlanDocChart>;

/** A picture uploaded for this plan; the file itself stays in the firm's own storage. */
export const PlanDocPicture = z
  .strictObject({
    id: BlockId,
    type: z.literal('picture'),
    pictureId: z.uuid(),
    /** What it shows, for someone who cannot see it. */
    alt: z.string().max(300),
    ...place(PLAN_DOC_LIMITS.minPicture),
    height: points(PLAN_DOC_LIMITS.minPicture, PLAN_DOC_BODY.height),
  })
  .refine(onPage, OFF_PAGE);
export type PlanDocPicture = z.infer<typeof PlanDocPicture>;

export const PlanDocBreak = z.strictObject({ id: BlockId, type: z.literal('break') });
export type PlanDocBreak = z.infer<typeof PlanDocBreak>;

export const PlanDocBlock = z.discriminatedUnion('type', [
  PlanDocTextBlock,
  PlanDocBox,
  PlanDocTable,
  PlanDocChart,
  PlanDocPicture,
  PlanDocBreak,
]);
export type PlanDocBlock = z.infer<typeof PlanDocBlock>;

export const PlanDocSection = z.strictObject({
  id: BlockId,
  title: z.string().max(PLAN_DOC_LIMITS.titleChars),
  /** Starts on a new page. */
  newPage: z.boolean(),
  blocks: z.array(PlanDocBlock).max(PLAN_DOC_LIMITS.blocks),
});
export type PlanDocSection = z.infer<typeof PlanDocSection>;

/**
 * BP-08: what stands in the pages' margins: the business's logo (one picture, shown on the pages
 * chosen), a header and a footer line, and the page number.
 */
export const PlanDocLetterhead = z.strictObject({
  logo: z
    .strictObject({
      pictureId: z.uuid(),
      /** Its own shape: width over height. */
      ratio: z.number().finite().min(0.02).max(50),
      side: z.enum(['left', 'right']),
      /** The first page, every page, or the pages in `pages`. */
      on: z.enum(['cover', 'all', 'selected']),
      /** Page numbers from 1; one past the document's end shows nothing. */
      pages: z.array(z.number().int().min(1).max(500)).max(100),
    })
    .nullable(),
  header: z.string().max(PLAN_DOC_LIMITS.headChars),
  footer: z.string().max(PLAN_DOC_LIMITS.headChars),
  pageNumbers: z.enum(['none', 'number', 'of']),
  /** The first page (a cover) carries no header, footer or page number. */
  skipFirst: z.boolean(),
});
export type PlanDocLetterhead = z.infer<typeof PlanDocLetterhead>;
export const NO_LETTERHEAD: PlanDocLetterhead = {
  logo: null,
  header: '',
  footer: '',
  pageNumbers: 'none',
  skipFirst: false,
};
/** The letterhead's measures, in points from the page's top left corner. */
export const PLAN_DOC_HEAD = {
  size: 9,
  line: 12,
  /** The logo's box: as large as fits in it, in its own shape. */
  logo: { top: 20, height: 40, width: 160 },
  /** The top of the header's and of the footer's first line. */
  header: 26,
  footer: PLAN_DOC_PAGE.height - 46,
} as const;

/** The logo's size in the top margin. */
export function planDocLogoSize(ratio: number): { width: number; height: number } {
  const box = PLAN_DOC_HEAD.logo;
  const width = Math.min(box.width, box.height * ratio);
  return { width, height: width / ratio };
}

/** What a page (from 1) shows in its margins. */
export function planDocPageHead(
  head: PlanDocLetterhead | undefined,
  page: number,
  pages: number,
): { logo: boolean; header: string; footer: string; number: string } {
  const h = head ?? NO_LETTERHEAD;
  const lines = !(h.skipFirst && page === 1);
  return {
    logo:
      h.logo !== null &&
      (h.logo.on === 'all' || (h.logo.on === 'cover' ? page === 1 : h.logo.pages.includes(page))),
    header: lines ? h.header.trim() : '',
    footer: lines ? h.footer.trim() : '',
    number:
      !lines || h.pageNumbers === 'none'
        ? ''
        : h.pageNumbers === 'of'
          ? `Page ${page} of ${pages}`
          : String(page),
  };
}

export const PlanDoc = z
  .strictObject({
    sections: z.array(PlanDocSection).max(PLAN_DOC_LIMITS.sections),
    letterhead: PlanDocLetterhead.optional(),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    let pictures = 0;
    doc.sections.forEach((s, i) => {
      for (const [id, path] of [
        [s.id, ['sections', i, 'id']],
        ...s.blocks.map((b, j) => [b.id, ['sections', i, 'blocks', j, 'id']] as const),
      ] as const) {
        if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [...path], message: 'Used twice' });
        seen.add(id);
      }
      pictures += s.blocks.filter((b) => b.type === 'picture').length;
    });
    if (pictures > PLAN_DOC_LIMITS.pictures)
      ctx.addIssue({
        code: 'custom',
        path: ['sections'],
        message: `A document takes at most ${PLAN_DOC_LIMITS.pictures} pictures`,
      });
  });
export type PlanDoc = z.infer<typeof PlanDoc>;

export const EMPTY_PLAN_DOC: PlanDoc = { sections: [] };

export const planDocBytes = (doc: PlanDoc): number =>
  new TextEncoder().encode(JSON.stringify(doc)).byteLength;

/** Every picture the document shows. */
export const planDocPictures = (doc: PlanDoc): string[] => [
  ...new Set([
    ...(doc.letterhead?.logo ? [doc.letterhead.logo.pictureId] : []),
    ...doc.sections.flatMap((s) =>
      s.blocks.flatMap((b) => (b.type === 'picture' ? [b.pictureId] : [])),
    ),
  ]),
];

const hasText = (paragraphs: PlanDocParagraph[]) =>
  paragraphs.some((p) => p.runs.some((r) => r.text.trim()));
/** Nothing written yet: such a plan's PDF is made from the builder's steps instead. */
export const planDocIsEmpty = (doc: PlanDoc): boolean =>
  doc.sections.every((s) =>
    s.blocks.every((b) =>
      b.type === 'text' || b.type === 'box' ? !hasText(b.paragraphs) : b.type === 'break',
    ),
  );

// ---------- BP-12: the executive summary ----------

/**
 * A Comprehensive plan's executive summary is written last and stands first on the pages. Its words
 * are the plan's own `EXECUTIVE_SUMMARY` section (plan-outline.ts), one text for the builder and the
 * editor; the pages show it as a section of this fixed id, never kept in the document itself.
 */
export const PLAN_DOC_SUMMARY_ID = '00000000-0000-4000-8000-000000000012';
const SUMMARY_TEXT_ID = '00000000-0000-4000-8000-000000000013';

/** The document as the pages and the PDF show it: the executive summary first, when it has words. */
export function withPlanDocSummary(
  doc: PlanDoc,
  summary: { title: string; text: string | null } | null,
): PlanDoc {
  const lines = (summary?.text ?? '').split(/\r?\n/).filter((l) => l.trim());
  if (!summary || lines.length === 0) return doc;
  const section: PlanDocSection = {
    id: PLAN_DOC_SUMMARY_ID,
    title: summary.title,
    newPage: false,
    blocks: [
      {
        id: SUMMARY_TEXT_ID,
        type: 'text',
        paragraphs: lines.map((text) => ({ style: 'p', align: 'left', runs: [{ text }] })),
      },
    ],
  };
  return { ...doc, sections: [section, ...doc.sections] };
}

// ---------- Where pages break ----------

export interface PlanDocUnit {
  height: number;
  /** The space above it, left out at the top of a page. */
  gap: number;
  /** Starts a new page. */
  breakBefore?: boolean;
  /** Never the last thing on a page: it moves along with what follows (a heading). */
  keepWithNext?: boolean;
}
export interface PlanDocSpot {
  /** From 0. */
  page: number;
  /** From the top of the page's content. */
  y: number;
}

/**
 * Where each unit (a paragraph, a table row, an object) goes. A unit is never cut: one that does
 * not fit goes to the next page; one taller than a page starts a page and runs on. A break on a
 * page that is still empty adds none, so a break and a "new page" section never leave a blank one.
 */
export function paginatePlanDoc(
  units: readonly PlanDocUnit[],
  pageHeight: number = PLAN_DOC_BODY.height,
) {
  const spots: PlanDocSpot[] = [];
  let page = 0;
  let y = 0;
  units.forEach((u, i) => {
    // What must stay together: this unit, any that hold on to the next one, and that next one.
    let group = u.height;
    for (let j = i; units[j]?.keepWithNext && units[j + 1] && !units[j + 1]!.breakBefore; j += 1)
      group += units[j + 1]!.gap + units[j + 1]!.height;
    const need = group <= pageHeight ? group : u.height;
    if (y > 0 && (u.breakBefore || y + u.gap + need > pageHeight + 0.01)) {
      page += 1;
      y = 0;
    }
    const top = y > 0 ? y + u.gap : 0;
    spots.push({ page, y: top });
    y = top + u.height;
    while (y > pageHeight + 0.01) {
      page += 1;
      y -= pageHeight;
    }
  });
  return { spots, pages: page + 1 };
}

// ---------- Charts ----------

/** Series colours by position (the web maps them to its tokens, the PDF to the same values). */
export type ChartColor = 0 | 1 | 2 | 3 | 4 | 'grid' | 'axis';
export type ChartShape =
  | { k: 'rect'; x: number; y: number; w: number; h: number; color: ChartColor; tip: string }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; w: number; color: ChartColor }
  | { k: 'dot'; x: number; y: number; r: number; color: ChartColor; tip: string }
  | { k: 'path'; d: string; color: ChartColor; tip: string }
  | {
      k: 'text';
      x: number;
      /** The baseline. */
      y: number;
      text: string;
      size: number;
      anchor: 'start' | 'middle' | 'end';
      strong?: boolean;
    };

export function chartNumber(value: number, format: PlanDocChart['format']): string {
  const abs = Math.abs(value);
  const [n, unit] =
    abs >= 1e9
      ? [abs / 1e9, 'B']
      : abs >= 1e6
        ? [abs / 1e6, 'M']
        : abs >= 1e4
          ? [abs / 1e3, 'K']
          : [abs, ''];
  const body = `${n.toLocaleString('en-US', { maximumFractionDigits: unit && n < 100 ? 1 : 2 })}${unit}`;
  const sign = value < 0 ? '-' : '';
  return format === 'currency'
    ? `${sign}$${body}`
    : `${sign}${body}${format === 'percent' ? '%' : ''}`;
}

/** Round axis steps (1, 2, 2.5 or 5 times a power of ten) that hold every value and zero. */
export function chartTicks(values: readonly number[]): number[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  if (high === low) return [0, 1];
  const span = high - low;
  const rough = span / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough * 0.999)!;
  const from = Math.floor(low / step + 1e-9);
  const to = Math.max(from + 1, Math.ceil(high / step - 1e-9));
  return Array.from({ length: to - from + 1 }, (_, i) =>
    Number(((from + i) * step).toPrecision(12)),
  );
}

const SIZE = 9;
/** About how wide a text is in Helvetica; labels are cut to fit with it. */
const wide = (text: string, size = SIZE) => text.length * size * 0.54;
const cut = (text: string, width: number, size = SIZE) => {
  const n = Math.max(1, Math.floor(width / (size * 0.54)));
  return text.length <= n ? text : `${text.slice(0, Math.max(1, n - 2)).trimEnd()}..`;
};

/** The chart as shapes in points from its top left corner: the web and the PDF draw the same. */
export function chartShapes(chart: PlanDocChart): ChartShape[] {
  const { width: W, height: H, format } = chart;
  const out: ChartShape[] = [];
  let top = 4;
  if (chart.title.trim()) {
    out.push({
      k: 'text',
      x: 0,
      y: top + 11,
      text: cut(chart.title.trim(), W, 11),
      size: 11,
      anchor: 'start',
      strong: true,
    });
    top += 20;
  }
  const name = (i: number) => chart.series[i]!.name.trim() || `Series ${i + 1}`;

  if (chart.kind === 'pie') {
    const values = chart.series[0]!.values;
    const total = values.reduce((n, v) => n + v, 0);
    const r = Math.max(20, Math.min((H - top - 8) / 2, W * 0.24));
    const cx = r + 4;
    const cy = top + (H - top) / 2;
    let turn = 0;
    values.forEach((v, i) => {
      const share = total > 0 ? v / total : 0;
      const label = chart.labels[i]!.trim() || `Value ${i + 1}`;
      const tip = `${label}: ${chartNumber(v, format)} (${Math.round(share * 100)}%)`;
      const color = i as ChartColor;
      const at = (t: number) =>
        [cx + r * Math.sin(t * 2 * Math.PI), cy - r * Math.cos(t * 2 * Math.PI)].map((n) =>
          Number(n.toFixed(2)),
        );
      if (share > 0.9999) {
        out.push({ k: 'dot', x: cx, y: cy, r, color, tip });
      } else if (share > 0) {
        const [x1, y1] = at(turn);
        const [x2, y2] = at(turn + share);
        const c = (n: number) => Number(n.toFixed(2));
        out.push({
          k: 'path',
          d: `M ${c(cx)} ${c(cy)} L ${x1} ${y1} A ${c(r)} ${c(r)} 0 ${share > 0.5 ? 1 : 0} 1 ${x2} ${y2} Z`,
          color,
          tip,
        });
      }
      turn += share;
      const y = cy - (values.length * 16) / 2 + i * 16 + 11;
      const x = cx + r + 18;
      out.push({ k: 'rect', x, y: y - 8, w: 9, h: 9, color, tip });
      out.push({
        k: 'text',
        x: x + 14,
        y,
        text: cut(tip, W - x - 14),
        size: SIZE,
        anchor: 'start',
      });
    });
    return out;
  }

  if (chart.series.length > 1) {
    let x = 0;
    chart.series.forEach((_, i) => {
      const text = cut(name(i), W / chart.series.length - 20);
      out.push({ k: 'rect', x, y: top, w: 9, h: 9, color: i as ChartColor, tip: name(i) });
      out.push({ k: 'text', x: x + 13, y: top + 8, text, size: SIZE, anchor: 'start' });
      x += 13 + wide(text) + 12;
    });
    top += 18;
  }
  const ticks = chartTicks(chart.series.flatMap((s) => s.values));
  const [low, high] = [ticks[0]!, ticks[ticks.length - 1]!];
  const left = Math.max(...ticks.map((t) => wide(chartNumber(t, format)))) + 9;
  const plotTop = top + 10;
  const plotBottom = H - 18;
  const yOf = (v: number) => plotBottom - ((v - low) / (high - low)) * (plotBottom - plotTop);
  for (const t of ticks) {
    out.push({
      k: 'line',
      x1: left,
      x2: W,
      y1: yOf(t),
      y2: yOf(t),
      w: t === 0 ? 0.9 : 0.5,
      color: t === 0 ? 'axis' : 'grid',
    });
    out.push({
      k: 'text',
      x: left - 5,
      y: yOf(t) + 3,
      text: chartNumber(t, format),
      size: SIZE,
      anchor: 'end',
    });
  }
  const slot = (W - left) / chart.labels.length;
  const tipOf = (s: number, l: number) =>
    `${chart.labels[l]!.trim() || `Value ${l + 1}`}${chart.series.length > 1 ? `, ${name(s)}` : ''}: ${chartNumber(chart.series[s]!.values[l]!, format)}`;
  chart.labels.forEach((label, l) => {
    const mid = left + slot * (l + 0.5);
    out.push({
      k: 'text',
      x: mid,
      y: H - 5,
      text: cut(label, slot - 4),
      size: SIZE,
      anchor: 'middle',
    });
  });
  if (chart.kind === 'bar') {
    const n = chart.series.length;
    const bar = Math.min(36, (slot * 0.7 - (n - 1) * 1.5) / n);
    chart.series.forEach((s, i) =>
      s.values.forEach((v, l) => {
        const x = left + slot * (l + 0.5) - (n * bar + (n - 1) * 1.5) / 2 + i * (bar + 1.5);
        const y = Math.min(yOf(v), yOf(0));
        const h = Math.abs(yOf(v) - yOf(0));
        out.push({ k: 'rect', x, y, w: bar, h, color: i as ChartColor, tip: tipOf(i, l) });
        const text = chartNumber(v, format);
        // A value stands on its bar only where it has the room.
        if (wide(text, 8) <= (n === 1 ? slot - 2 : bar + 1.5))
          out.push({
            k: 'text',
            x: x + bar / 2,
            y: v < 0 ? y + h + 8 : y - 3,
            text,
            size: 8,
            anchor: 'middle',
          });
      }),
    );
  } else {
    chart.series.forEach((s, i) => {
      const at = s.values.map((v, l) => ({ x: left + slot * (l + 0.5), y: yOf(v) }));
      at.slice(1).forEach((p, l) =>
        out.push({
          k: 'line',
          x1: at[l]!.x,
          y1: at[l]!.y,
          x2: p.x,
          y2: p.y,
          w: 1.75,
          color: i as ChartColor,
        }),
      );
      at.forEach((p, l) => {
        out.push({ k: 'dot', x: p.x, y: p.y, r: 3, color: i as ChartColor, tip: tipOf(i, l) });
        if (chart.series.length === 1 && wide(chartNumber(s.values[l]!, format), 8) < slot)
          out.push({
            k: 'text',
            x: p.x,
            y: p.y - 6,
            text: chartNumber(s.values[l]!, format),
            size: 8,
            anchor: 'middle',
          });
      });
    });
  }
  return out;
}

// ---------- The API ----------

/**
 * GET .../plans/{id}/document: the working copy, for whoever reaches the plan (404 else).
 * `revision` counts its saves; send the one read with a save.
 */
export const PlanDocView = z.object({
  document: PlanDoc,
  revision: z.number().int().min(0),
  /** The last save, and who made it; null while nobody has saved it. */
  savedAt: z.iso.datetime({ offset: true }).nullable(),
  savedByName: z.string().nullable(),
  /** The viewer may change it now: "Create/Edit plans", on a plan that is not locked or archived. */
  canEdit: z.boolean(),
  /** Why it cannot be changed now, in words; null when it can. */
  lockedReason: z.string().nullable(),
  /** BP-12: null on a plan that has none (Regular). */
  summary: z
    .object({
      title: z.string(),
      text: z.string().nullable(),
      /** The other written sections that still need words: the summary is best written after them. */
      unwritten: z.array(z.string()),
    })
    .nullable(),
  /** Ends every plan's PDF. */
  disclaimer: z.string(),
  plan: z.object({
    name: z.string(),
    clientName: z.string(),
    planType: z.string().nullable(),
    targetYear: z.number().int(),
  }),
});
export type PlanDocView = z.infer<typeof PlanDocView>;

/**
 * PUT .../plans/{id}/document: saves the whole working copy. 409 SAVE_CONFLICT when someone else
 * saved it since `revision` was read, PLAN_LOCKED or PLAN_ARCHIVED when it cannot change now; 413
 * DOCUMENT_TOO_LARGE; 400 for a picture that was not uploaded for this plan.
 */
export const SavePlanDocRequest = z.strictObject({
  revision: z.number().int().min(0),
  document: PlanDoc,
});
export type SavePlanDocRequest = z.input<typeof SavePlanDocRequest>;

const SummaryText = AdvisoryPlanSection.shape.text;
/**
 * PUT .../plans/{id}/document/summary (BP-12): writes the executive summary. 409 SAVE_CONFLICT when
 * it is no longer `before`, the words it was opened with; 400 on a Regular plan, which has none.
 */
export const SavePlanDocSummaryRequest = z.strictObject({ before: SummaryText, text: SummaryText });
export type SavePlanDocSummaryRequest = z.input<typeof SavePlanDocSummaryRequest>;

export const PLAN_DOC_PICTURE_TYPES = ['image/png', 'image/jpeg'] as const;
/** POST .../plans/{id}/document/pictures/upload: step 1 of adding a picture (a PUT ticket). */
export const CreatePlanDocPictureUploadRequest = z.strictObject({
  contentType: z.enum(PLAN_DOC_PICTURE_TYPES),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(PLAN_DOC_LIMITS.pictureMaxBytes, 'Use a picture of at most 5 MB'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'Not a SHA-256'),
});
export type CreatePlanDocPictureUploadRequest = z.input<typeof CreatePlanDocPictureUploadRequest>;
/** POST .../plans/{id}/document/pictures: step 3, the stored file checked and ready to place. */
export const ConfirmPlanDocPictureUploadRequest = z.strictObject({
  uploadToken: z.string().min(1).max(8_000),
});
export type ConfirmPlanDocPictureUploadRequest = z.input<typeof ConfirmPlanDocPictureUploadRequest>;
export const PlanDocPictureId = z.uuid();
export const PlanDocPictureFile = z.object({
  id: PlanDocPictureId,
  widthPx: z.number().int().positive(),
  heightPx: z.number().int().positive(),
});
export type PlanDocPictureFile = z.infer<typeof PlanDocPictureFile>;
