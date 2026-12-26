// Tax Planning Review 3 (R01): the plan's PDF. What reaches it (the client-facing fields only),
// its file name, the Draft mark, the table over several pages and the firm's branding. R02: the
// saved layout (margins, changed text, text boxes and pictures placed on a page).
// Synthetic data only.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAN_LAYOUT } from '@firmivra/types';
import { withLayoutTexts } from '../../src/tax-planning/plan-layout.js';
import {
  accentOf,
  DEFAULT_PDF_LAYOUT,
  planPageStarts,
  planPdfContent,
  planPdfFileName,
  type PlanPdfSnapshot,
  renderPlanPdf,
  wrapText,
} from '../../src/tax-planning/plan-pdf.js';
import { pdfPages } from '../plan-pdf-text.js';

const DISCLAIMER = 'Fake disclaimer: estimates are estimates, never a guarantee.';
/** A snapshot as a version keeps it, with the staff-only parts a PDF must leave out. */
const kept = {
  planName: 'Fake 2026 Tax Plan',
  clientName: 'Jamie Sample (fake)',
  clientNotes: 'Fake note for the client: bring your HSA statement.',
  strategies: [
    {
      name: 'Fake Solo 401(k)',
      category: 'RETIREMENT',
      priority: 'HIGH',
      estimate: {
        cents: 420_000,
        overridden: true,
        overrideReason: 'STAFF-OVERRIDE-REASON',
        basis: 'STAFF-BASIS',
      },
      assumptions: 'STAFF-ASSUMPTION',
    },
    {
      name: 'Fake Home Office',
      category: 'DEDUCTIONS',
      priority: 'LOW',
      estimate: { cents: null, unavailableReason: 'STAFF-UNAVAILABLE-REASON' },
      assumptions: null,
    },
  ],
  inputs: [
    {
      key: 'agi',
      label: 'STAFF-FIGURE-LABEL',
      kind: 'PROJECTED',
      taxYear: 2026,
      amountCents: 9_876_500,
      textValue: null,
      source: 'STAFF-FIGURE-SOURCE',
      asOf: null,
      note: 'STAFF-FIGURE-NOTE',
    },
  ],
  projectedSavingsCents: 420_000,
  disclaimer: DISCLAIMER,
} as unknown as PlanPdfSnapshot;
const about = {
  firmName: 'Fake Firm LLC',
  clientName: 'Jamie Renamed (fake)',
  taxYear: 2026,
  version: 2 as number | null,
  date: '2026-12-22',
};
const many = (count: number): PlanPdfSnapshot => ({
  ...kept,
  strategies: Array.from({ length: count }, (_, i) => ({
    name: `Fake strategy row-${String(i + 1).padStart(3, '0')}-end with a name long enough to wrap onto a second line of the table`,
    category: 'BUSINESS' as const,
    estimate: { cents: (i + 1) * 10_000 },
  })),
});

describe('planPdfContent', () => {
  it('keeps the client-facing fields and nothing else', () => {
    const content = planPdfContent(kept, about);
    expect(content).toEqual({
      firmName: 'Fake Firm LLC',
      clientName: 'Jamie Sample (fake)',
      planName: 'Fake 2026 Tax Plan',
      taxYear: 2026,
      version: 2,
      draft: false,
      workingCopy: false,
      finalVersion: null,
      date: '2026-12-22',
      clientNotes: 'Fake note for the client: bring your HSA statement.',
      strategies: [
        { name: 'Fake Solo 401(k)', category: 'Retirement', estimateCents: 420_000 },
        { name: 'Fake Home Office', category: 'Deductions', estimateCents: null },
      ],
      projectedSavingsCents: 420_000,
      disclaimer: DISCLAIMER,
      // R02: the document's own text until staff change it in Document View.
      texts: {
        title: 'Fake 2026 Tax Plan',
        preparedFor: 'Prepared for Jamie Sample (fake)',
        notesHeading: 'Notes for you',
        notes: 'Fake note for the client: bring your HSA statement.',
        strategiesHeading: 'Recommended strategies',
        importantHeading: 'Important',
      },
    });
    expect(JSON.stringify(content)).not.toMatch(/STAFF-|9876500|priority/i);
  });

  it('is a draft without a kept version, and an older version uses the name it is given', () => {
    const old = { ...kept, clientName: undefined, clientNotes: undefined };
    const content = planPdfContent(old, { ...about, version: null });
    expect(content).toMatchObject({
      draft: true,
      version: null,
      clientName: 'Jamie Renamed (fake)',
      clientNotes: null,
    });
    expect(planPdfContent({ ...kept, clientNotes: '   ' }, about).clientNotes).toBeNull();
  });

  it('a closed plan as it stands is a working copy that names its final version', () => {
    const now = { ...about, version: null };
    expect(planPdfContent(kept, { ...now, closed: true, finalVersion: 3 })).toMatchObject({
      draft: true,
      workingCopy: true,
      finalVersion: 3,
      version: null,
    });
    expect(planPdfContent(kept, { ...now, closed: true })).toMatchObject({
      workingCopy: true,
      finalVersion: null,
    });
    // A plan still being worked on is a draft, and a kept version is never a working copy.
    expect(planPdfContent(kept, { ...now, finalVersion: 3 })).toMatchObject({
      draft: true,
      workingCopy: false,
      finalVersion: null,
    });
    expect(planPdfContent(kept, { ...about, closed: true, finalVersion: 3 })).toMatchObject({
      draft: false,
      workingCopy: false,
      finalVersion: null,
      version: 2,
    });
  });
});

describe('planPdfFileName', () => {
  it('is the plan name, the tax year and the version, safe as a file name', () => {
    expect(planPdfFileName('Fake 2026 Tax Plan', 2026, 2)).toBe('Fake-2026-Tax-Plan-2026-v2.pdf');
    expect(planPdfFileName('Fake 2026 Tax Plan', 2026, null)).toBe(
      'Fake-2026-Tax-Plan-2026-draft.pdf',
    );
    expect(planPdfFileName('Fake 2026 Tax Plan', 2026, null, true)).toBe(
      'Fake-2026-Tax-Plan-2026-working-copy.pdf',
    );
    // A kept version keeps its own name, closed or not.
    expect(planPdfFileName('Fake 2026 Tax Plan', 2026, 2, true)).toBe(
      'Fake-2026-Tax-Plan-2026-v2.pdf',
    );
    expect(planPdfFileName('../"Plan"\\ <a> é/ü', 2025, 11)).toBe('Plan-a-e-u-2025-v11.pdf');
    expect(planPdfFileName('""', 2026, 1)).toBe('Tax-Plan-2026-v1.pdf');
    expect(planPdfFileName('x'.repeat(300), 2026, 1).length).toBeLessThanOrEqual(72);
  });
});

describe('wrapText', () => {
  it('keeps every word and paragraph, on lines that fit', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    const text = 'Fake note that is long enough to need more than one line of text.';
    const lines = wrapText(text, font, 10, 120);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(font.widthOfTextAtSize(l, 10)).toBeLessThanOrEqual(120);
    expect(lines.join(' ')).toBe(text);
    expect(wrapText('x'.repeat(200), font, 10, 60).join('')).toBe('x'.repeat(200));
    expect(wrapText('One\nTwo', font, 10, 200)).toEqual(['One', 'Two']);
  });
});

describe('renderPlanPdf', () => {
  it('draws a kept version: firm, client, tax year, version, the table and the total', async () => {
    const bytes = await renderPlanPdf(planPdfContent(kept, about));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getTitle()).toBe('Fake 2026 Tax Plan - 2026 - Version 2');
    expect(doc.getAuthor()).toBe('Fake Firm LLC');
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    const [text] = await pdfPages(bytes);
    for (const part of [
      'Fake Firm LLC',
      'TAX PLAN',
      'Fake 2026 Tax Plan',
      'Prepared for Jamie Sample (fake)',
      'Tax year',
      '2026',
      'Version',
      'Dec 22, 2026',
      'Notes for you',
      'bring your HSA statement',
      'Recommended strategies',
      'Fake Solo 401(k)',
      'Retirement',
      '$4,200',
      'Fake Home Office',
      'Not estimated',
      'Projected savings (estimated)',
      DISCLAIMER,
      'Tax year 2026 - Version 2',
      'Page 1 of 1',
    ])
      expect(text).toContain(part);
    expect(text).not.toMatch(/draft/i);
    expect(text).not.toMatch(/STAFF-|98,765|High|Low/);
  });

  it('gives the same file for the same version every time', async () => {
    const first = await renderPlanPdf(planPdfContent(kept, about));
    const second = await renderPlanPdf(planPdfContent(kept, about));
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });

  it('marks every page of a draft', async () => {
    const bytes = await renderPlanPdf(planPdfContent(many(70), { ...about, version: null }));
    const pages = await pdfPages(bytes);
    expect(pages.length).toBeGreaterThan(1);
    for (const text of pages) {
      expect(text).toContain('DRAFT');
      expect(text).toContain('Tax year 2026 - Draft');
    }
    expect(pages[0]).toContain('this plan has not been finalized');
    expect(pages[0]).toContain('Draft as of');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe('Fake 2026 Tax Plan - 2026 - Draft');
  });

  it('marks every page of a closed plan as a working copy, never as a draft', async () => {
    const bytes = await renderPlanPdf(
      planPdfContent(many(70), { ...about, version: null, closed: true, finalVersion: 3 }),
    );
    const pages = await pdfPages(bytes);
    expect(pages.length).toBeGreaterThan(1);
    for (const text of pages) {
      expect(text).toContain('WORKING COPY');
      expect(text).toContain('Tax year 2026 - Working copy (not the sent version)');
      expect(text).not.toMatch(/draft/i);
    }
    expect(pages[0]).toContain('Working copy (not the sent version): this plan is closed');
    expect(pages[0]).toContain("The final PDF is Version 3 in the plan's Version History.");
    expect(pages[0]).toContain('Working copy as of');
    expect((await PDFDocument.load(bytes)).getTitle()).toBe(
      'Fake 2026 Tax Plan - 2026 - Working copy (not the sent version)',
    );

    const none = await pdfPages(
      await renderPlanPdf(planPdfContent(kept, { ...about, version: null, closed: true })),
    );
    expect(none[0]).toContain('No final version was kept.');
  });

  it('breaks the table between rows, with its header and the page count on every page', async () => {
    const bytes = await renderPlanPdf(planPdfContent(many(70), about));
    const pages = await pdfPages(bytes);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    pages.forEach((text, i) => {
      expect(text).toContain(`Page ${i + 1} of ${pages.length}`);
      expect(text).toContain('Fake Firm LLC - Fake 2026 Tax Plan - Tax year 2026 - Version 2');
    });
    // Each row is whole on one page (its first and its last word together), once.
    const all = pages.join(' ');
    for (let i = 1; i <= 70; i += 1) {
      const row = `row-${String(i).padStart(3, '0')}-end`;
      expect(all.split(row)).toHaveLength(2);
      const page = pages.find((p) => p.includes(row))!;
      expect(page.slice(page.indexOf(row))).toContain('second line of the table');
    }
    // A page that carries rows carries the table's header.
    for (const text of pages)
      if (/row-\d{3}-end/.test(text)) expect(text).toContain('Estimated savings');
    // The total and the disclaimer are whole, after the last row.
    const last = pages.at(-1)!;
    expect(last).toContain('Projected savings (estimated)');
    expect(last).toContain(DISCLAIMER);
  });

  it('says so when the plan lists no strategies, and leaves out an empty note', async () => {
    const empty = { ...kept, strategies: [], projectedSavingsCents: null, clientNotes: null };
    const [text] = await pdfPages(await renderPlanPdf(planPdfContent(empty, about)));
    expect(text).toContain('This plan lists no strategies.');
    expect(text).not.toContain('Notes for you');
    expect(text).not.toContain('Projected savings');
  });

  it('carries the firm’s logo and colour, and falls back without them', async () => {
    // A 1 x 1 PNG.
    const png = Uint8Array.from(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    const content = planPdfContent(kept, about);
    const plain = await renderPlanPdf(content);
    const branded = await renderPlanPdf(content, {
      brandColor: '#0a7f5a',
      logo: { type: 'image/png', bytes: png },
    });
    expect(branded.byteLength).toBeGreaterThan(plain.byteLength);
    expect((await pdfPages(branded))[0]).toContain('Fake Firm LLC');
    // A damaged logo never fails the PDF.
    const damaged = await renderPlanPdf(content, {
      logo: { type: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
    });
    expect((await pdfPages(damaged))[0]).toContain('Fake Firm LLC');
    expect(accentOf('#0a7f5a')).toEqual(accentOf('#0A7F5A'));
    expect(accentOf('green')).toEqual(accentOf(null));
    expect(accentOf('#0a7f5a')).not.toEqual(accentOf(null));
  });
});

describe('renderPlanPdf with a saved layout (R02)', () => {
  const png = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    ),
  );

  it('uses the text staff changed and leaves out a note they emptied', async () => {
    const content = withLayoutTexts(planPdfContent(kept, about), {
      ...DEFAULT_PLAN_LAYOUT,
      texts: { title: 'Fake year-end plan', strategiesHeading: 'What we suggest', notes: '' },
    });
    const [text] = await pdfPages(await renderPlanPdf(content));
    expect(text).toContain('Fake year-end plan');
    expect(text).toContain('What we suggest');
    expect(text).not.toContain('Recommended strategies');
    expect(text).toContain('Prepared for Jamie Sample (fake)');
  });

  it('draws text boxes on their page, and one past the end on the last page', async () => {
    const content = planPdfContent(many(70), about);
    const bytes = await renderPlanPdf(
      content,
      {},
      {
        ...DEFAULT_PDF_LAYOUT,
        boxes: [
          { page: 1, x: 72, y: 300, width: 200, text: 'Fake first box' },
          { page: 40, x: 72, y: 300, width: 200, text: 'Fake last box' },
        ],
      },
    );
    const pages = await pdfPages(bytes);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toContain('Fake first box');
    expect(pages[pages.length - 1]).toContain('Fake last box');
    expect(pages.slice(1, -1).join(' ')).not.toContain('Fake' + ' first box');
  });

  it('draws a picture, sets the margins, and never moves the text for a box', async () => {
    const content = planPdfContent(many(70), about);
    const plain = await renderPlanPdf(content);
    const pictured = await renderPlanPdf(
      content,
      {},
      {
        ...DEFAULT_PDF_LAYOUT,
        pictures: [
          {
            page: 1,
            x: 300,
            y: 400,
            width: 60,
            height: 60,
            file: { type: 'image/png', bytes: png },
          },
        ],
      },
    );
    expect(pictured.byteLength).toBeGreaterThan(plain.byteLength);
    const doc = await PDFDocument.load(pictured);
    expect(doc.getPageCount()).toBe((await PDFDocument.load(plain)).getPageCount());
    // Wide margins give less room on a page: more pages.
    const wide = await planPageStarts(content, {}, { logo: 'left', margins: 'wide' });
    const narrow = await planPageStarts(content, {}, { logo: 'left', margins: 'narrow' });
    expect(wide.length).toBeGreaterThan(narrow.length);
    expect(wide[0]).toBe('top');
    // Boxes are drawn over the page: the pages start at the same parts with or without them.
    const boxed = await renderPlanPdf(
      content,
      {},
      {
        ...DEFAULT_PDF_LAYOUT,
        boxes: [{ page: 1, x: 72, y: 72, width: 300, text: 'Fake box' }],
      },
    );
    expect((await PDFDocument.load(boxed)).getPageCount()).toBe(doc.getPageCount());
  });
});
