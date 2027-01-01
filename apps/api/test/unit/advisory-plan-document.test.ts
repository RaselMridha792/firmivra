import { randomUUID } from 'node:crypto';
import { PDFDict, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { EMPTY_PLAN_DOC, type PlanDoc, type PlanDocBlock } from '@firmivra/types';
import {
  breakLines,
  type PlanDocFonts,
  type PlanDocPdfPicture,
  renderPlanDocPdf,
} from '../../src/advisory/plan-document-pdf.js';
import {
  assertPlanDocSize,
  keptPlanDoc,
  planDocOf,
  storedPlanDoc,
  toStore,
} from '../../src/advisory/plan-document.js';
import { pdfPages } from '../plan-pdf-text.js';

const id = randomUUID;
const words = (text: string): PlanDocBlock => ({
  id: id(),
  type: 'text',
  paragraphs: [{ style: 'p', align: 'left', runs: [{ text }] }],
});
const section = (title: string, ...blocks: PlanDocBlock[]) => ({
  id: id(),
  title,
  newPage: false,
  blocks,
});
const render = (document: PlanDoc, pictures = new Map<string, PlanDocPdfPicture>()) =>
  renderPlanDocPdf({
    title: 'Fake plan',
    document,
    pictures,
    status: 'Working copy.',
    disclaimer: 'Advisory tools, not guarantees (fake).',
  });

describe('BP-05: the plan document as stored', () => {
  const document: PlanDoc = { sections: [section('Market (fake)', words('Hello (fake)'))] };

  it('reads back what it stored, with the save’s own facts', () => {
    const stored = {
      document,
      revision: 3,
      savedAt: '2027-01-02T10:00:00.000Z',
      savedByUserId: id(),
    };
    expect(storedPlanDoc(JSON.parse(JSON.stringify(toStore({}, stored))))).toEqual(stored);
  });

  it('leaves the plan builder’s own keys in the shared column as they are', () => {
    const builder = { sections: [{ key: 'OPERATIONS_STAFFING', included: true, text: 'Theirs' }] };
    const facts = { revision: 1, savedAt: null, savedByUserId: null };
    const stored = toStore(builder, { document, ...facts });
    expect(stored).toMatchObject(builder);
    expect(planDocOf(stored)).toEqual(document);
    // With only theirs in it, the editor's pages are empty and a version keeps the sections alone.
    expect(planDocOf(builder)).toEqual(EMPTY_PLAN_DOC);
    expect(keptPlanDoc(builder)).toEqual(builder);
    expect(keptPlanDoc(stored)).toEqual({ ...builder, layout: { format: 1, document } });
  });

  it('reads an empty column, or a format it does not know, as an empty document', () => {
    expect(storedPlanDoc({})).toMatchObject({ document: EMPTY_PLAN_DOC, revision: 0 });
    expect(planDocOf({ layout: { format: 9, document: { sections: [] } } })).toEqual(
      EMPTY_PLAN_DOC,
    );
  });

  it('keeps the document alone in a version, and nothing while nothing is written', () => {
    const kept = keptPlanDoc(
      toStore({}, { document, revision: 3, savedAt: 'x', savedByUserId: id() }),
    );
    expect(kept).toEqual({ layout: { format: 1, document } });
    // A kept value reads back as itself, so a version compares with its plan.
    expect(keptPlanDoc(kept)).toEqual(kept);
    expect(keptPlanDoc({})).toEqual({});
    expect(keptPlanDoc(undefined)).toEqual({});
  });

  it('refuses a document over the limit', () => {
    const long = Array.from({ length: 120 }, () => words('x'.repeat(2_900)));
    expect(() => assertPlanDocSize({ sections: [section('Long (fake)', ...long)] })).toThrow();
    expect(() => assertPlanDocSize(document)).not.toThrow();
  });
});

describe('BP-05: the plan document as a PDF', () => {
  it('writes every kind of block, the sections in their order, and the closing lines', async () => {
    const pages = await pdfPages(
      await render({
        sections: [
          section('Second thing first', words('Opening words.'), {
            id: id(),
            type: 'table',
            x: 0,
            width: 468,
            header: true,
            columns: [0.5, 0.5],
            rows: [
              ['Item', 'Cost'],
              ['Oven', '$12,000'],
            ],
          }),
          section(
            'Then this',
            {
              id: id(),
              type: 'box',
              x: 100,
              width: 200,
              height: 60,
              look: 'shaded',
              paragraphs: [{ style: 'bullet', align: 'left', runs: [{ text: 'Boxed words' }] }],
            },
            {
              id: id(),
              type: 'chart',
              x: 0,
              width: 300,
              height: 180,
              kind: 'bar',
              title: 'Sales by year',
              format: 'currency',
              labels: ['Y1', 'Y2'],
              series: [{ name: '', values: [100, 200] }],
            },
          ),
        ],
      }),
    );
    expect(pages).toHaveLength(1);
    const text = pages[0]!;
    const at = [
      'Second thing first',
      'Opening words.',
      'Oven',
      '$12,000',
      'Then this',
      'Boxed words',
      'Sales by year',
      'Y2',
      'Working copy.',
      'Advisory tools',
    ].map((w) => text.indexOf(w));
    expect(
      at.every((n) => n >= 0),
      text,
    ).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('starts a page at a page break and at a section that asks for one', async () => {
    const pages = await pdfPages(
      await render({
        sections: [
          section('One', words('First page.'), { id: id(), type: 'break' }, words('Second page.')),
          { ...section('Two', words('Third page.')), newPage: true },
        ],
      }),
    );
    expect(pages.map((p) => p.match(/(First|Second|Third) page/)?.[1])).toEqual([
      'First',
      'Second',
      'Third',
    ]);
  });

  it('places a picture at its size and its distance from the margin', async () => {
    const pictureId = id();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const picture: PlanDocBlock = {
      id: id(),
      type: 'picture',
      pictureId,
      alt: '',
      x: 30,
      width: 120,
      height: 90,
    };
    const document = { sections: [section('Shop (fake)', picture)] };
    const withPicture = await render(
      document,
      new Map([[pictureId, { bytes: png, type: 'image/png' as const }]]),
    );
    // A picture whose file is gone or damaged does not stop the PDF.
    const without = await render(
      document,
      new Map([[pictureId, { bytes: Buffer.from('no'), type: 'image/png' as const }]]),
    );
    expect(withPicture.length).toBeGreaterThan(without.length);
    expect((await pdfPages(without))[0]).toContain('Shop (fake)');
  });

  it('BP-08: writes the header, the footer and the page number on each page', async () => {
    const document: PlanDoc = {
      sections: [
        section('One', words('First.')),
        { ...section('Two', words('Second.')), newPage: true },
      ],
      letterhead: {
        logo: null,
        header: 'Fake Bakery',
        footer: 'Confidential (fake)',
        pageNumbers: 'of',
        skipFirst: true,
      },
    };
    const [first, second] = await pdfPages(await render(document));
    expect(first).not.toContain('Fake Bakery');
    expect(first).not.toContain('Page 1');
    // The header above the text, the footer and the number under it.
    const at = ['Fake Bakery', 'Two', 'Second.', 'Confidential (fake)', 'Page 2 of 2'].map((w) =>
      second!.indexOf(w),
    );
    expect(
      at.every((n) => n >= 0),
      second,
    ).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('BP-08: draws the logo once per page it is on, from one file', async () => {
    const pictureId = id();
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const withLogo = async (on: 'cover' | 'all') => {
      const made = await render(
        {
          sections: [section('One'), { ...section('Two'), newPage: true }],
          letterhead: {
            logo: { pictureId, ratio: 1, side: 'right', on, pages: [] },
            header: '',
            footer: '',
            pageNumbers: 'none',
            skipFirst: false,
          },
        },
        new Map([[pictureId, { bytes, type: 'image/png' as const }]]),
      );
      const pdf = await PDFDocument.load(made);
      return pdf.getPages().map((p) => {
        const objects = p.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
        return objects?.keys().length ?? 0;
      });
    };
    expect(await withLogo('cover')).toEqual([1, 0]);
    expect(await withLogo('all')).toEqual([1, 1]);
  });

  it('breaks lines at spaces, at a line break, and inside a word too wide for the line', async () => {
    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const fonts: PlanDocFonts = { regular: font, bold: font, italic: font, boldItalic: font };
    const lines = (text: string, width: number) =>
      breakLines([{ text }], fonts, 10, width).map((l) => l.pieces.map((p) => p.text).join(''));
    expect(lines('one two\nthree', 200)).toEqual(['one two', 'three']);
    expect(lines('one two three', 40)).toEqual(['one two', 'three']);
    const long = lines('w'.repeat(30), 60);
    expect(long.length).toBeGreaterThan(1);
    expect(long.join('')).toBe('w'.repeat(30));
  });

  it('writes letters the font does not have as question marks, and still makes the file', async () => {
    const pages = await pdfPages(
      await render({ sections: [section('Caf\u00e9 \u2013 \u4f60', words('Tab\there'))] }),
    );
    expect(pages[0]).toContain('Caf\u00e9 \u2013 ?');
  });
});
