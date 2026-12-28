// Tax Planning Review 3 (R02): the plan as an editable Word file. It holds the same client-facing
// content as the PDF and nothing staff-only, opens as a real .docx (read back with mammoth), keeps
// the saved layout (logo place, margins, changed text, text boxes and pictures placed on a page),
// marks a draft, and gives the same bytes for the same version every time. Synthetic data only.
import { crc32, deflateSync, inflateRawSync } from 'node:zlib';
import mammoth from 'mammoth';
import { describe, expect, it } from 'vitest';
import {
  boxHeight,
  docxAccent,
  logoExtent,
  planDocxBody,
  planDocxFileName,
  renderPlanDocx,
  xmlText,
} from '../../src/tax-planning/plan-docx.js';
import { withLayoutTexts } from '../../src/tax-planning/plan-layout.js';
import {
  DEFAULT_PDF_LAYOUT,
  type PlanPdfLayout,
  planPageStarts,
  planPdfContent,
  type PlanPdfSnapshot,
} from '../../src/tax-planning/plan-pdf.js';
import { DEFAULT_PLAN_LAYOUT } from '@firmivra/types';

const kept = {
  planName: 'Fake 2026 Tax Plan & Co <draft>',
  clientName: 'Jamie Sample (fake)',
  clientNotes: 'Fake note for the client.\nSecond line: bring your HSA statement.',
  strategies: [
    {
      name: 'Fake Solo 401(k)',
      category: 'RETIREMENT',
      estimate: { cents: 420_000, overrideReason: 'STAFF-OVERRIDE-REASON' },
      assumptions: 'STAFF-ASSUMPTION',
    },
    { name: 'Fake Home Office', category: 'DEDUCTIONS', estimate: { cents: null } },
  ],
  inputs: [{ key: 'agi', note: 'STAFF-FIGURE-NOTE', amountCents: 9_876_500 }],
  projectedSavingsCents: 420_000,
  disclaimer: 'Fake disclaimer: estimates are estimates, never a guarantee.',
} as unknown as PlanPdfSnapshot;
const about = {
  firmName: 'Fake Firm LLC',
  clientName: 'Jamie Now (fake)',
  taxYear: 2026,
  date: '2026-12-22',
};
const STAFF_ONLY = /STAFF-|98,765|9876500/;

/** A real PNG of `width` by `height` transparent pixels (synthetic). */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PNG = png(2, 1);

/** The files in a zip written by report-formats' zip (deflate, sizes in the local headers). */
function unzip(bytes: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const packed = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const extra = bytes.readUInt16LE(at + 28);
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + extra;
    files.set(name, inflateRawSync(bytes.subarray(start, start + packed)));
    at = start + packed;
  }
  return files;
}
/** A layout with the logo place and margins given, and nothing placed. */
const placed = (logo: PlanPdfLayout['logo'], margins: PlanPdfLayout['margins']): PlanPdfLayout => ({
  ...DEFAULT_PDF_LAYOUT,
  logo,
  margins,
});
const textOf = async (bytes: Buffer) => (await mammoth.extractRawText({ buffer: bytes })).value;

describe('plan .docx', () => {
  it('holds the client-facing content only, as a real Word file', async () => {
    const content = planPdfContent(kept, { ...about, version: 2 });
    const bytes = renderPlanDocx(content, { brandColor: '#0a7f5a' });
    expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
    const files = unzip(bytes);
    expect([...files.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/app.xml',
      'docProps/core.xml',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/footer1.xml',
      'word/header1.xml',
      'word/settings.xml',
      'word/styles.xml',
    ]);
    const text = await textOf(bytes);
    for (const part of [
      'Fake Firm LLC',
      'TAX PLAN',
      'Fake 2026 Tax Plan & Co <draft>',
      'Prepared for Jamie Sample (fake)',
      'Tax year',
      '2026',
      'Version',
      'Dec 22, 2026',
      'Notes for you',
      'Fake note for the client.',
      'Second line: bring your HSA statement.',
      'Recommended strategies',
      'Fake Solo 401(k)',
      'Retirement',
      '$4,200',
      'Fake Home Office',
      'Not estimated',
      'Projected savings (estimated)',
      'Important',
      'Fake disclaimer',
    ])
      expect(text).toContain(part);
    expect(text).not.toMatch(STAFF_ONLY);
    expect(text).not.toMatch(/Draft:/);
    const xml = files.get('word/document.xml')!.toString('utf8');
    expect(xml).toContain('Fake 2026 Tax Plan &amp; Co &lt;draft&gt;');
    // The table's header repeats on each page and no row splits across pages.
    expect(xml).toContain('<w:tblHeader/>');
    expect(xml).toContain('<w:cantSplit/>');
    // The firm's colour heads each section, and the footer counts the pages.
    expect(files.get('word/styles.xml')!.toString('utf8')).toContain('w:color="0A7F5A"');
    const footer = files.get('word/footer1.xml')!.toString('utf8');
    expect(footer).toContain(
      'Fake Firm LLC - Fake 2026 Tax Plan &amp; Co &lt;draft&gt; - Tax year 2026 - Version 2',
    );
    expect(footer).toContain(' NUMPAGES ');
    expect(files.get('word/header1.xml')!.toString('utf8')).toContain('VERSION 2');
    expect(files.get('docProps/core.xml')!.toString('utf8')).toContain('2026-12-22T00:00:00Z');
  });

  it('marks a draft and a closed plan’s working copy on every page', async () => {
    const draft = renderPlanDocx(planPdfContent(kept, { ...about, version: null }));
    expect(await textOf(draft)).toContain(
      'Draft: this plan has not been finalized. It may change before it is final.',
    );
    expect(await textOf(draft)).toContain('Draft as of');
    expect(unzip(draft).get('word/header1.xml')!.toString('utf8')).toContain('DRAFT');

    const closed = renderPlanDocx(
      planPdfContent(kept, { ...about, version: null, closed: true, finalVersion: 3 }),
    );
    const text = await textOf(closed);
    expect(text).toContain('Working copy (not the sent version): this plan is closed');
    expect(text).toContain("The final PDF is Version 3 in the plan's Version History.");
    expect(unzip(closed).get('word/header1.xml')!.toString('utf8')).toContain(
      'WORKING COPY (NOT THE SENT VERSION)',
    );
  });

  it('places the logo and sets the margins as chosen', () => {
    const content = planPdfContent(kept, { ...about, version: 1 });
    const logo = { type: 'image/png' as const, bytes: new Uint8Array(PNG) };
    const centred = unzip(renderPlanDocx(content, { logo }, placed('center', 'narrow')));
    expect(centred.get('word/media/logo.png')!.equals(PNG)).toBe(true);
    const xml = centred.get('word/document.xml')!.toString('utf8');
    expect(xml).toMatch(/<w:jc w:val="center"\/><\/w:pPr><w:r><w:drawing>/);
    expect(xml).toContain('r:embed="rIdLogo"');
    expect(xml).toContain('w:top="720" w:right="720" w:bottom="720" w:left="720"');
    expect(centred.get('word/_rels/document.xml.rels')!.toString('utf8')).toContain(
      'Target="media/logo.png"',
    );
    expect(centred.get('[Content_Types].xml')!.toString('utf8')).toContain('Extension="png"');

    const right = unzip(renderPlanDocx(content, { logo }, placed('right', 'wide')));
    const rightXml = right.get('word/document.xml')!.toString('utf8');
    expect(rightXml).toMatch(/<w:jc w:val="right"\/><\/w:pPr><w:r><w:drawing>/);
    expect(rightXml).toContain('w:left="2160"');

    // Hidden: no image at all, and the firm's name stands alone.
    const hidden = unzip(renderPlanDocx(content, { logo }, placed('none', 'normal')));
    expect(hidden.has('word/media/logo.png')).toBe(false);
    expect(hidden.get('word/document.xml')!.toString('utf8')).not.toContain('<w:drawing>');
    expect(hidden.get('word/document.xml')!.toString('utf8')).toContain('w:left="1440"');
    // A damaged logo is left out rather than failing the file.
    const broken = { type: 'image/png' as const, bytes: new Uint8Array([1, 2, 3]) };
    expect(logoExtent(broken)).toBeNull();
    expect(unzip(renderPlanDocx(content, { logo: broken })).has('word/media/logo.png')).toBe(false);
  });

  it('fits the logo into the PDF’s logo box, keeping its shape', () => {
    // 2 by 1 pixels at 96 per inch: 19,050 by 9,525 EMUs, well inside the box.
    expect(logoExtent({ type: 'image/png', bytes: new Uint8Array(PNG) })).toEqual({
      cx: 19050,
      cy: 9525,
    });
  });

  it('gives the same bytes for the same version, and names the file like the PDF', () => {
    const content = planPdfContent(kept, { ...about, version: 4 });
    expect(renderPlanDocx(content).equals(renderPlanDocx(content))).toBe(true);
    expect(planDocxFileName('Fake 2026 Tax Plan', 2026, 4)).toBe('Fake-2026-Tax-Plan-2026-v4.docx');
    expect(planDocxFileName('Fake 2026 Tax Plan', 2026, null)).toBe(
      'Fake-2026-Tax-Plan-2026-draft.docx',
    );
    expect(planDocxFileName('Fake', 2026, null, true)).toBe('Fake-2026-working-copy.docx');
  });

  it('uses the document text staff changed, and the plan’s own for the rest', async () => {
    const layout = {
      ...DEFAULT_PLAN_LAYOUT,
      texts: { preparedFor: 'For the Samples (fake)', notesHeading: 'Before we meet' },
    };
    const content = planPdfContent(kept, { ...about, version: 1 });
    const text = await textOf(renderPlanDocx(withLayoutTexts(content, layout)));
    expect(text).toContain('For the Samples (fake)');
    expect(text).not.toContain('Prepared for Jamie Sample (fake)');
    expect(text).toContain('Before we meet');
    expect(text).toContain('Recommended strategies');
    // The title and the note are always the plan's own.
    expect(text).toContain('Fake 2026 Tax Plan & Co <draft>');
    expect(text).toContain('Fake note for the client.');
    // A plan with no note has no notes section.
    const noNote = withLayoutTexts({ ...content, clientNotes: null }, layout);
    expect(await textOf(renderPlanDocx(noNote))).not.toContain('Before we meet');
  });

  it('writes each cell’s properties in the order Word’s schema asks for', () => {
    const xml = planDocxBody(planPdfContent(kept, { ...about, version: 1 }), {
      accent: '0A5C8F',
      layout: DEFAULT_PDF_LAYOUT,
      logo: null,
    });
    const order = ['w:tcW', 'w:gridSpan', 'w:tcBorders', 'w:shd'];
    const cells = [...xml.matchAll(/<w:tcPr>(.*?)<\/w:tcPr>/g)].map((m) => m[1]!);
    expect(cells.some((c) => c.includes('w:gridSpan'))).toBe(true);
    for (const c of cells) {
      const at = order.map((tag) => c.indexOf(`<${tag}`)).filter((i) => i >= 0);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(c.startsWith('<w:tcW')).toBe(true);
    }
  });

  it('places text boxes and pictures on the page where staff put them', async () => {
    const content = planPdfContent(kept, { ...about, version: 1 });
    const layout: PlanPdfLayout = {
      ...DEFAULT_PDF_LAYOUT,
      boxes: [{ page: 1, x: 72, y: 216, width: 216, text: 'Fake box: call us & ask <first>' }],
      pictures: [
        {
          page: 1,
          x: 300,
          y: 400,
          width: 120,
          height: 60,
          file: { type: 'image/png', bytes: new Uint8Array(PNG) },
        },
      ],
    };
    const starts = await planPageStarts(content, {}, layout);
    expect(starts[0]).toBe('top');
    const files = unzip(renderPlanDocx(content, {}, layout, starts));
    const xml = files.get('word/document.xml')!.toString('utf8');
    // The box: a Word text box at 1 inch by 3 inches from the page's corner, 3 inches wide.
    expect(xml).toContain('<wps:wsp>');
    expect(xml).toContain('<wp:positionH relativeFrom="page"><wp:posOffset>914400</wp:posOffset>');
    expect(xml).toContain('<wp:positionV relativeFrom="page"><wp:posOffset>2743200</wp:posOffset>');
    expect(xml).toContain('Fake box: call us &amp; ask &lt;first&gt;');
    expect(xml).toContain(`cx="2743200" cy="${Math.round(boxHeight(layout.boxes[0]!) * 12700)}"`);
    // The picture: its own file, at its place and size.
    expect(files.get('word/media/picture1.png')!.equals(PNG)).toBe(true);
    expect(files.get('word/_rels/document.xml.rels')!.toString('utf8')).toContain('Id="rIdPic1"');
    expect(xml).toContain('r:embed="rIdPic1"');
    expect(xml).toContain('<wp:extent cx="1524000" cy="762000"/>');
    // Still a real Word file (mammoth reads the body text; Word draws the text box itself).
    expect(await textOf(renderPlanDocx(content, {}, layout, starts))).toContain(
      'Recommended strategies',
    );
  });

  it('anchors what is placed on a later page to the part that starts that page', async () => {
    const many = {
      ...kept,
      strategies: Array.from({ length: 70 }, (_, i) => ({
        name: `Fake strategy ${i + 1}`,
        category: 'RETIREMENT',
        estimate: { cents: 1000 * (i + 1) },
      })),
    } as unknown as PlanPdfSnapshot;
    const content = planPdfContent(many, { ...about, version: 1 });
    const starts = await planPageStarts(content, {}, DEFAULT_PDF_LAYOUT);
    expect(starts.length).toBeGreaterThan(1);
    expect(starts[1]).toMatch(/^row-\d+$/);
    const layout: PlanPdfLayout = {
      ...DEFAULT_PDF_LAYOUT,
      boxes: [{ page: 2, x: 72, y: 72, width: 144, text: 'Fake page two box' }],
    };
    const xmlOf = (l: PlanPdfLayout) =>
      unzip(renderPlanDocx(content, {}, l, starts))
        .get('word/document.xml')!
        .toString('utf8');
    const xml = xmlOf(layout);
    const tables = (x: string) => x.split('<w:tbl>').length;
    // The table is split where page 2 starts, so the box sits on that page.
    expect(tables(xml)).toBe(tables(xmlOf(DEFAULT_PDF_LAYOUT)) + 1);
    const box = xml.indexOf('Fake page two box');
    const row = xml.indexOf(`Fake strategy ${Number(starts[1]!.slice(4)) + 1}<`);
    expect(box).toBeGreaterThan(0);
    expect(box).toBeLessThan(row);
    // A box past the last page is drawn on the last page.
    const at = (page: number) =>
      xmlOf({
        ...DEFAULT_PDF_LAYOUT,
        boxes: [{ page, x: 72, y: 72, width: 144, text: 'Fake late' }],
      });
    expect(at(40)).toContain('Fake late');
    expect(at(40)).toBe(at(starts.length));
  });

  it('keeps text safe for XML and reads the brand colour', () => {
    expect(xmlText('a & b < c > "d"\u0001')).toBe('a &amp; b &lt; c &gt; &quot;d&quot;');
    expect(docxAccent('#0a7f5a')).toBe('0A7F5A');
    expect(docxAccent('red')).toBe('0F2154');
    expect(docxAccent(null)).toBe('0F2154');
  });
});
