import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  blocksOf,
  breakBeforeStyles,
  docxToPdf,
  markPageBreaks,
} from '../../src/esign/engine/docx-pdf.js';
import { inspect } from '../../src/esign/engine/pdf-compose.js';
import { DOCX, zip } from '../office-files.js';

// FS-C04: a Word file keeps its page order: every Word page break starts a new PDF page, and
// headings, bold and lists stay readable. Synthetic text only.

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text: string, props = '') =>
  `<w:p>${props && `<w:pPr>${props}</w:pPr>`}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function docx(body: string, styles?: string): Buffer {
  return zip([
    {
      name: '[Content_Types].xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        `<Override PartName="/word/document.xml" ContentType="${DOCX}.main+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    },
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
    },
    ...(styles
      ? [
          {
            name: 'word/styles.xml',
            data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}>${styles}</w:styles>`,
          },
        ]
      : []),
  ]);
}
const pages = async (bytes: Uint8Array) =>
  (await PDFDocument.load(await docxToPdf(bytes))).getPageCount();

describe('docxToPdf keeps Word pages (FS-C04)', () => {
  it('3 pages with explicit page breaks in, 3 PDF pages out', async () => {
    const body = [
      para('Fake page one'),
      pageBreak,
      para('Fake page two'),
      pageBreak,
      para('Fake page three'),
    ].join('');
    expect(await pages(docx(body))).toBe(3);
    // The packet reads the same page count from the upload.
    expect((await inspect({ contentType: DOCX, bytes: docx(body) })).pageCount).toBe(3);
  });

  it('a page break in the middle of a paragraph splits it', async () => {
    const body =
      '<w:p><w:r><w:t>Fake before</w:t></w:r><w:r><w:br w:type="page"/><w:t>Fake after</w:t></w:r></w:p>';
    expect(await pages(docx(body))).toBe(2);
  });

  it('"page break before" on a paragraph or on its style starts a new page; off does not', async () => {
    expect(await pages(docx(para('Fake one') + para('Fake two', '<w:pageBreakBefore/>')))).toBe(2);
    expect(
      await pages(docx(para('Fake one') + para('Fake two', '<w:pageBreakBefore w:val="0"/>'))),
    ).toBe(1);
    const styles =
      '<w:style w:type="paragraph" w:styleId="FakeChapter"><w:name w:val="Fake Chapter"/>' +
      '<w:pPr><w:pageBreakBefore/></w:pPr></w:style>';
    expect(
      await pages(
        docx(para('Fake one') + para('Fake chapter', '<w:pStyle w:val="FakeChapter"/>'), styles),
      ),
    ).toBe(2);
  });

  it('a next-page section break starts a new page; a continuous one does not', async () => {
    const sect = (type: string) => `<w:sectPr><w:type w:val="${type}"/></w:sectPr>`;
    const endOfFirst = `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>`;
    expect(
      await pages(
        docx(para('Fake section one', endOfFirst) + para('Fake section two') + sect('nextPage')),
      ),
    ).toBe(2);
    expect(
      await pages(
        docx(para('Fake section one', endOfFirst) + para('Fake section two') + sect('continuous')),
      ),
    ).toBe(1);
  });

  it('long text flows onto more pages; a break at the very start adds no blank page', async () => {
    const long = Array.from({ length: 80 }, (_, i) => para(`Fake paragraph ${i + 1}`)).join('');
    expect(await pages(docx(long))).toBeGreaterThan(1);
    expect(await pages(docx(pageBreak + para('Fake only page')))).toBe(1);
  });

  it('a file that is not a Word document becomes one blank page, not an error', async () => {
    expect(await pages(Buffer.from('not a zip'))).toBe(1);
  });
});

describe('Word page breaks and structure (FS-C04)', () => {
  it('marks "page break before" and section ends as explicit page breaks', () => {
    const xml =
      '<w:body><w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>A</w:t></w:r></w:p>' +
      '<w:p><w:pPr><w:sectPr></w:sectPr></w:pPr><w:r><w:t>B</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>C</w:t></w:r></w:p><w:sectPr/></w:body>';
    const out = markPageBreaks(xml);
    expect(out).toContain('</w:pPr><w:r><w:br w:type="page"/></w:r><w:r><w:t>A');
    expect(out).toContain('<w:t>B</w:t></w:r></w:p><w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    expect(out.match(/w:type="page"/g)).toHaveLength(2);
    // Unchanged without breaks.
    expect(markPageBreaks('<w:p><w:pPr/><w:r><w:t>x</w:t></w:r></w:p>')).toBe(
      '<w:p><w:pPr/><w:r><w:t>x</w:t></w:r></w:p>',
    );
  });

  it('finds the styles that break before', () => {
    const styles =
      '<w:style w:styleId="A"><w:pPr><w:pageBreakBefore/></w:pPr></w:style>' +
      '<w:style w:styleId="B"><w:pPr><w:pageBreakBefore w:val="false"/></w:pPr></w:style>' +
      '<w:style w:styleId="C"><w:pPr/></w:style>';
    expect([...breakBeforeStyles(styles)]).toEqual(['A']);
  });

  it('reads headings, bold, lists, alignment and tables in order', () => {
    const blocks = blocksOf({
      type: 'document',
      children: [
        {
          type: 'paragraph',
          styleName: 'Heading 1',
          children: [{ type: 'run', children: [{ type: 'text', value: 'Fake Title' }] }],
        },
        {
          type: 'paragraph',
          alignment: 'center',
          numbering: { level: 0 },
          children: [
            { type: 'run', isBold: true, children: [{ type: 'text', value: 'Bold' }] },
            { type: 'run', children: [{ type: 'break', breakType: 'page' }] },
            { type: 'run', children: [{ type: 'text', value: 'Next' }] },
          ],
        },
        {
          type: 'table',
          children: [
            {
              type: 'tableRow',
              children: [
                {
                  type: 'tableCell',
                  children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Fake A' }] }],
                },
                {
                  type: 'tableCell',
                  children: [{ type: 'paragraph', children: [{ type: 'text', value: 'Fake B' }] }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(blocks.map((b) => b.type)).toEqual([
      'paragraph',
      'paragraph',
      'page',
      'paragraph',
      'table',
    ]);
    expect(blocks[0]).toMatchObject({ kind: 'h1' });
    expect(blocks[1]).toMatchObject({
      align: 'center',
      bullet: true,
      inlines: [{ text: 'Bold', bold: true }],
    });
    expect(blocks[3]).toMatchObject({ inlines: [{ text: 'Next', bold: false }] });
    expect(blocks[4]).toEqual({ type: 'table', rows: [['Fake A', 'Fake B']] });
  });
});
