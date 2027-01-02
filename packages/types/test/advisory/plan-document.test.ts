import { describe, expect, it } from 'vitest';
import {
  chartNumber,
  chartShapes,
  chartTicks,
  paginatePlanDoc,
  PLAN_DOC_LIMITS,
  PlanDoc,
  type PlanDocBlock,
  type PlanDocChart,
  planDocIsEmpty,
  type PlanDocLetterhead,
  planDocLogoSize,
  planDocPageHead,
  planDocPictures,
  withPlanDocSummary,
} from '../../src/index.js';

const uuid = (n: number) => `0199d000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const text = (id: number, words: string): PlanDocBlock => ({
  id: uuid(id),
  type: 'text',
  paragraphs: [{ style: 'p', align: 'left', runs: words ? [{ text: words }] : [] }],
});
const doc = (...blocks: PlanDocBlock[]) => ({
  sections: [{ id: uuid(1), title: 'Section (fake)', newPage: false, blocks }],
});
const chart = (over: Partial<PlanDocChart> = {}): PlanDocChart => ({
  id: uuid(9),
  type: 'chart',
  x: 0,
  width: 300,
  height: 200,
  kind: 'bar',
  title: 'Revenue (fake)',
  format: 'currency',
  labels: ['Q1', 'Q2'],
  series: [{ name: 'Plan', values: [1000, 2500] }],
  ...over,
});
const refused = (value: unknown) => {
  const r = PlanDoc.safeParse(value);
  return r.success ? null : r.error.issues[0]!.message;
};

describe('BP-05: where pages break', () => {
  const u = (height: number, over = {}) => ({ height, gap: 10, ...over });

  it('puts units one under another, and one that does not fit on the next page', () => {
    expect(paginatePlanDoc([u(40), u(40), u(40)], 100)).toEqual({
      spots: [
        { page: 0, y: 0 },
        { page: 0, y: 50 },
        { page: 1, y: 0 },
      ],
      pages: 2,
    });
  });

  it('moves a heading along with what follows it', () => {
    const { spots } = paginatePlanDoc([u(60), u(20, { keepWithNext: true }), u(30)], 100);
    expect(spots.map((s) => s.page)).toEqual([0, 1, 1]);
  });

  it('starts a page at a break, and never leaves a blank one', () => {
    const { spots, pages } = paginatePlanDoc(
      [u(10, { breakBefore: true }), u(10, { breakBefore: true })],
      100,
    );
    expect(spots.map((s) => s.page)).toEqual([0, 1]);
    expect(pages).toBe(2);
  });

  it('lets a unit taller than a page run on, and goes on after it', () => {
    const { spots, pages } = paginatePlanDoc([u(10), u(250), u(20)], 100);
    expect(spots).toEqual([
      { page: 0, y: 0 },
      { page: 1, y: 0 },
      { page: 3, y: 60 },
    ]);
    expect(pages).toBe(4);
  });
});

describe('BP-05: what a document may hold', () => {
  it('takes text, a text box, a table, a chart, a picture and a page break', () => {
    const full = doc(
      text(2, 'Hello (fake)'),
      {
        id: uuid(3),
        type: 'box',
        x: 100,
        width: 200,
        height: 60,
        look: 'shaded',
        paragraphs: [{ style: 'p', align: 'left', runs: [{ text: 'Note', b: true }] }],
      },
      {
        id: uuid(4),
        type: 'table',
        x: 0,
        width: 468,
        header: true,
        columns: [0.5, 0.5],
        rows: [
          ['Item', 'Cost'],
          ['Oven', '$1'],
        ],
      },
      chart(),
      {
        id: uuid(5),
        type: 'picture',
        pictureId: uuid(50),
        alt: 'Shop',
        x: 0,
        width: 100,
        height: 80,
      },
      { id: uuid(6), type: 'break' },
    );
    expect(PlanDoc.parse(full)).toEqual(full);
    expect(planDocPictures(full)).toEqual([uuid(50)]);
    expect(planDocIsEmpty(full)).toBe(false);
    expect(planDocIsEmpty(doc(text(2, ' '), { id: uuid(6), type: 'break' }))).toBe(true);
  });

  it('refuses what would leave the page, a table with missing cells and an id used twice', () => {
    const box = {
      id: uuid(3),
      type: 'box',
      x: 300,
      width: 200,
      height: 60,
      look: 'plain',
      paragraphs: [{ style: 'p', align: 'left', runs: [] }],
    };
    expect(refused({ sections: [{ ...doc().sections[0], blocks: [box] }] })).toBe(
      'Keep it inside the page margins',
    );
    expect(
      refused(
        doc({
          id: uuid(4),
          type: 'table',
          x: 0,
          width: 400,
          header: false,
          columns: [0.5, 0.5],
          rows: [['only one']],
        }),
      ),
    ).toBe('Every row needs a cell for every column');
    expect(refused(doc(text(2, 'a'), text(2, 'b')))).toBe('Used twice');
  });

  it('refuses unknown fields, a pie of two series and too many pictures', () => {
    expect(refused({ ...doc(), html: '<b>' })).toContain('html');
    expect(
      refused(
        doc(
          chart({
            kind: 'pie',
            series: [
              { name: '', values: [1, 2] },
              { name: '', values: [1, 2] },
            ],
          }),
        ),
      ),
    ).toContain('A pie chart takes one series');
    const pictures = Array.from({ length: PLAN_DOC_LIMITS.pictures + 1 }, (_, i): PlanDocBlock => ({
      id: uuid(100 + i),
      type: 'picture',
      pictureId: uuid(200 + i),
      alt: '',
      x: 0,
      width: 50,
      height: 50,
    }));
    expect(refused(doc(...pictures))).toContain('at most 30 pictures');
  });
});

describe('BP-08: the logo, the header and the footer', () => {
  const head: PlanDocLetterhead = {
    logo: { pictureId: uuid(70), ratio: 2, side: 'left', on: 'all', pages: [] },
    header: 'Fake Bakery',
    footer: 'Confidential (fake)',
    pageNumbers: 'of',
    skipFirst: false,
  };
  const on = (h: PlanDocLetterhead | undefined) =>
    [1, 2, 3].map((page) => planDocPageHead(h, page, 3));

  it('shows the logo on the cover, on every page or on the pages chosen', () => {
    const logo = head.logo!;
    const pages = (change: Partial<typeof logo>) =>
      on({ ...head, logo: { ...logo, ...change } }).map((p) => p.logo);
    expect(pages({ on: 'cover' })).toEqual([true, false, false]);
    expect(pages({ on: 'all' })).toEqual([true, true, true]);
    expect(pages({ on: 'selected', pages: [2, 9] })).toEqual([false, true, false]);
  });

  it('leaves the lines off the first page when asked, and numbers every page by its place', () => {
    expect(on({ ...head, skipFirst: true }).map((p) => [p.header, p.footer, p.number])).toEqual([
      ['', '', ''],
      ['Fake Bakery', 'Confidential (fake)', 'Page 2 of 3'],
      ['Fake Bakery', 'Confidential (fake)', 'Page 3 of 3'],
    ]);
    expect(on({ ...head, pageNumbers: 'number' }).map((p) => p.number)).toEqual(['1', '2', '3']);
    expect(on(undefined)[0]).toEqual({ logo: false, header: '', footer: '', number: '' });
  });

  it('keeps the logo in its own shape inside the margin, and counts it among the pictures', () => {
    for (const ratio of [0.2, 1, 3, 12]) {
      const size = planDocLogoSize(ratio);
      expect(size.width / size.height).toBeCloseTo(ratio);
      expect(size.width).toBeLessThanOrEqual(160);
      expect(size.height).toBeLessThanOrEqual(40.001);
    }
    expect(planDocPictures({ ...doc(), letterhead: head })).toEqual([uuid(70)]);
    expect(PlanDoc.safeParse(doc()).success).toBe(true);
    expect(PlanDoc.safeParse({ ...doc(), letterhead: head }).success).toBe(true);
  });
});

describe('BP-12: the executive summary', () => {
  const doc = { sections: [{ id: uuid(1), title: 'Market', newPage: false, blocks: [] }] };
  it('stands first, a paragraph a line, in a document that stays valid', () => {
    const shown = withPlanDocSummary(doc, { title: 'Summary', text: 'One.\n\nTwo.' });
    expect(shown.sections.map((s) => s.title)).toEqual(['Summary', 'Market']);
    expect(shown.sections[0]!.blocks[0]).toMatchObject({
      paragraphs: [{ runs: [{ text: 'One.' }] }, { runs: [{ text: 'Two.' }] }],
    });
    expect(PlanDoc.safeParse(shown).success).toBe(true);
    expect(doc.sections).toHaveLength(1);
  });
  it('is left out while it has no words, or on a plan without one', () => {
    expect(withPlanDocSummary(doc, { title: 'Summary', text: ' \n' })).toBe(doc);
    expect(withPlanDocSummary(doc, null)).toBe(doc);
  });
});

describe('BP-05: charts', () => {
  it('uses round axis steps that hold every value and zero', () => {
    expect(chartTicks([1000, 2500])).toEqual([0, 1000, 2000, 3000]);
    expect(chartTicks([-40, 60])).toEqual([-50, -25, 0, 25, 50, 75]);
    expect(chartTicks([0, 0])).toEqual([0, 1]);
  });

  it('writes values short, in the chart’s own kind', () => {
    expect(chartNumber(2500, 'currency')).toBe('$2,500');
    expect(chartNumber(-1_250_000, 'currency')).toBe('-$1.3M');
    expect(chartNumber(12.5, 'percent')).toBe('12.5%');
  });

  it('draws bars in proportion from one baseline, each saying its value', () => {
    const bars = chartShapes(chart()).filter((s) => s.k === 'rect');
    expect(bars.map((b) => b.tip)).toEqual(['Q1: $1,000', 'Q2: $2,500']);
    expect(bars[1]!.h / bars[0]!.h).toBeCloseTo(2.5);
    expect(bars[0]!.y + bars[0]!.h).toBeCloseTo(bars[1]!.y + bars[1]!.h);
  });

  it('draws nothing outside its frame, for every kind and size', () => {
    for (const kind of ['bar', 'line', 'pie'] as const)
      for (const width of [200, 468]) {
        const c = chart({ kind, width, height: 140, labels: ['A long label (fake)', 'B'] });
        for (const s of chartShapes(c)) {
          const xs = s.k === 'line' ? [s.x1, s.x2] : s.k === 'path' ? [] : [s.x];
          for (const x of xs) {
            expect(x).toBeGreaterThanOrEqual(-0.01);
            expect(x).toBeLessThanOrEqual(width + 0.01);
          }
        }
      }
  });

  it('draws a pie whose slices name their share', () => {
    const slices = chartShapes(
      chart({ kind: 'pie', series: [{ name: '', values: [1, 3] }] }),
    ).filter((s) => s.k === 'path');
    expect(slices.map((s) => s.tip)).toEqual(['Q1: $1 (25%)', 'Q2: $3 (75%)']);
  });
});
