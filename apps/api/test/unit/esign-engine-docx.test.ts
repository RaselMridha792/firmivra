import { decodePDFRawStream, PDFDocument, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { markNumbers, numberText } from '../../src/esign/engine/docx-numbering.js';
import {
  blocksOf,
  breakBeforeStyles,
  docxLeavesOut,
  docxToPdf,
  markPageBreaks,
} from '../../src/esign/engine/docx-pdf.js';
import { MAX_XML_MEMORY, plainXml, xmlMemory } from '../../src/esign/engine/docx-limits.js';
import { compose, inspect } from '../../src/esign/engine/pdf-compose.js';
import { DOCX, zip, type ZipEntry } from '../office-files.js';

// FS-C04: a Word file keeps its page order: every Word page break starts a new PDF page, and
// headings, bold and lists stay readable. Synthetic text only.

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const para = (text: string, props = '') =>
  `<w:p>${props && `<w:pPr>${props}</w:pPr>`}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const pageBreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function docx(body: string, styles?: string, more: ZipEntry[] = []): Buffer {
  return zip([
    ...more,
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
/** What each page draws, as PDF operators. */
async function drawing(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(await docxToPdf(bytes));
  return doc.getPages().map((page) => {
    const contents = page.node.normalizedEntries().Contents!;
    let code = '';
    for (let i = 0; i < contents.size(); i += 1) {
      const stream = doc.context.lookup(contents.get(i));
      if (stream instanceof PDFRawStream)
        code += Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
    }
    return code;
  });
}
const plain = (hex: string) => Buffer.from(hex, 'hex').toString('latin1');
/** The words drawn on each page, in drawing order. */
const drawn = async (bytes: Uint8Array): Promise<string[]> =>
  (await drawing(bytes)).map((code) =>
    [...code.matchAll(/<([0-9A-Fa-f]+)> Tj/g)]
      .map((m) => plain(m[1]!))
      .join(' ')
      .trim(),
  );
/** How many lines and box outlines the first page has. */
async function strokes(bytes: Uint8Array): Promise<{ lines: number; boxes: number }> {
  const code = (await drawing(bytes))[0]!;
  // pdf-lib closes a rectangle's outline (h) and leaves a line open.
  const boxes = code.match(/^h$/gm)?.length ?? 0;
  return { lines: (code.match(/^S$/gm)?.length ?? 0) - boxes, boxes };
}
/** Where the first page's lines and words are. */
const strokesAt = async (bytes: Uint8Array): Promise<string[]> =>
  (await drawing(bytes))[0]!.match(/^.*(?: [ml]| Tm)$|^<.*Tj$/gm) ?? [];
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

  it('a file that cannot be read, or has no text, is refused, never a blank page', async () => {
    const refused = { code: 'WORD_UNREADABLE' };
    await expect(docxToPdf(Buffer.from('not a zip'))).rejects.toMatchObject(refused);
    await expect(docxToPdf(docx('<w:p/><w:p/>'))).rejects.toMatchObject(refused);
    await expect(inspect({ contentType: DOCX, bytes: docx('') })).rejects.toMatchObject(refused);
  });

  it('a draft whose Word file now has another page count is refused with its own code', async () => {
    const bytes = docx(para('Fake one') + pageBreak + para('Fake two'));
    const file = { documentId: 'd', contentType: DOCX, bytes } as const;
    const plan = [{ documentId: 'd', page: 0, rotation: 0 as const }];
    await expect(compose([{ ...file, pageCount: 1 }], plan)).rejects.toMatchObject({
      code: 'WORD_PAGES_CHANGED',
    });
    // The sender may leave a page out: only the file's own count matters.
    await expect(compose([{ ...file, pageCount: 2 }], plan)).resolves.toBeTruthy();
  });
});

describe('Word tables, lists and what is left out (FS-C04)', () => {
  const cell = (...texts: string[]) => `<w:tc>${texts.map((t) => para(t)).join('')}</w:tc>`;
  const table = (...rows: string[]) =>
    `<w:tbl>${rows.map((r) => `<w:tr>${r}</w:tr>`).join('')}</w:tbl>`;
  const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word}${i + 1}`);

  it('keeps every line of a 60-line cell, over two pages', async () => {
    const all = await drawn(
      docx(para('Fake intro') + table(cell(...lines(60, 'Line')) + cell('Beside'), cell('After'))),
    );
    expect(all.length).toBe(2);
    const words = all.join(' ').split(' ');
    expect(words.filter((w) => w.startsWith('Line'))).toEqual(lines(60, 'Line'));
    expect(words).toContain('Beside');
    expect(words.at(-1)).toBe('After');
  });

  it('keeps a row that fits a page whole, and a very narrow column ends', async () => {
    const all = await drawn(docx(table(cell(...lines(40, 'A')), cell(...lines(30, 'B')))));
    expect(all).toHaveLength(2);
    expect(all[1]!.split(' ')).toEqual(lines(30, 'B'));
    const narrow = table(Array.from({ length: 60 }, () => cell('xy')).join(''));
    expect((await drawn(docx(narrow))).join(' ').match(/x/g)).toHaveLength(60);
  });

  /** Where each word of a one-page table is drawn: its x. */
  const columnsOf = async (body: string) => {
    const code = (await drawing(docx(body)))[0]!;
    const at: Record<string, number> = {};
    for (const m of code.matchAll(/1 0 0 1 ([\d.]+) [\d.]+ Tm\s*<([0-9A-Fa-f]+)> Tj/g))
      at[plain(m[2]!)] = Math.round(Number(m[1]));
    return at;
  };
  const merged = (text: string, props: string) =>
    `<w:tc><w:tcPr>${props}</w:tcPr>${para(text)}</w:tc>`;

  it('keeps the cells after a merged one in their own columns', async () => {
    const restart = '<w:vMerge w:val="restart"/>';
    const at = await columnsOf(
      table(
        cell('A1') + cell('B1') + cell('C1') + cell('D1'),
        // Over two columns, then down two rows.
        merged('Wide', '<w:gridSpan w:val="2"/>') + cell('C2') + cell('D2'),
        merged('Down', restart) + cell('B3') + merged('Late', restart) + cell('D3'),
        merged('', '<w:vMerge/>') + cell('B4') + merged('', '<w:vMerge/>') + cell('D4'),
        cell('A5') + cell('B5') + cell('C5') + cell('D5'),
      ),
    );
    expect([at['B3'], at['B4'], at['B5']]).toEqual([at['B1'], at['B1'], at['B1']]);
    expect([at['C2'], at['Late'], at['C5']]).toEqual([at['C1'], at['C1'], at['C1']]);
    expect([at['D2'], at['D3'], at['D4']]).toEqual([at['D1'], at['D1'], at['D1']]);
    expect([at['Wide'], at['Down']]).toEqual([at['A1'], at['A1']]);
  });

  it('a row that starts after empty columns stays there', async () => {
    const late = `<w:tr><w:trPr><w:gridBefore w:val="2"/></w:trPr>${cell('C2')}</w:tr>`;
    const at = await columnsOf(
      `<w:tbl><w:tr>${cell('A1')}${cell('B1')}${cell('C1')}</w:tr>${late}</w:tbl>`,
    );
    expect(at['C2']).toBe(at['C1']);
  });

  it('draws check boxes: typed ones, Word’s own control, a symbol font and a list', async () => {
    const typed = docx(para('☒ Joint ☐ Single ☑Yes'));
    expect(await drawn(typed)).toEqual(['Joint Single Yes']);
    // A cross and a tick are two lines each.
    expect(await strokes(typed)).toEqual({ lines: 4, boxes: 3 });

    const control = (on: 0 | 1) =>
      '<w:sdt xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w:sdtPr>' +
      `<w14:checkbox><w14:checked w14:val="${on}"/></w14:checkbox></w:sdtPr><w:sdtContent>` +
      `<w:r><w:t>${on ? '☒' : '☐'}</w:t></w:r></w:sdtContent></w:sdt>`;
    const words = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const form = `<w:p>${control(1)}${words(' Joint ')}${control(0)}${words(' Single')}</w:p>`;
    expect(await drawn(docx(form))).toEqual(['Joint Single']);
    expect(await strokes(docx(form))).toEqual({ lines: 2, boxes: 2 });

    const symbol = `<w:p><w:r><w:sym w:font="Wingdings" w:char="F0FE"/></w:r>${words(' Filed')}</w:p>`;
    expect(await strokes(docx(symbol))).toEqual({ lines: 2, boxes: 1 });
    const inCell = docx(table(cell('☐ In a cell')));
    expect(await drawn(inCell)).toEqual(['In a cell']);
    expect(await strokes(inCell)).toEqual({ lines: 4, boxes: 1 });

    const list = {
      name: 'word/numbering.xml',
      data: `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="\uF0A8"/><w:rPr><w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings"/></w:rPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    };
    const item = para('To bring', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
    expect(await drawn(docx(item, undefined, [list]))).toEqual(['To bring']);
    expect(await strokes(docx(item, undefined, [list]))).toEqual({ lines: 0, boxes: 1 });
  });

  it('refuses a file over 50 MB unzipped, also one that states a smaller size', async () => {
    const data = Buffer.alloc(51 * 1024 * 1024);
    for (const claimedSize of [undefined, 10]) {
      const big = docx(para('Fake'), undefined, [
        { name: 'word/media/big.bin', data, claimedSize },
      ]);
      expect(big.length).toBeLessThan(1024 * 1024);
      await expect(docxToPdf(big)).rejects.toMatchObject({ code: 'WORD_UNREADABLE' });
      expect(await docxLeavesOut(big)).toBe(false);
    }
  });

  it('refuses a small file whose XML would take more memory than the API has', async () => {
    const many = docx(para('Fake') + '<w:p/>'.repeat(400_000));
    expect(many.length).toBeLessThan(1024 * 1024);
    await expect(docxToPdf(many)).rejects.toMatchObject({ code: 'WORD_UNREADABLE' });
    // Also in a part the document is not in, and as attributes of one tag.
    const part = {
      name: 'word/footnotes.xml',
      data: `<w:footnotes ${W}>${'<w:p/>'.repeat(400_000)}</w:footnotes>`,
    };
    await expect(docxToPdf(docx(para('Fake'), undefined, [part]))).rejects.toMatchObject({
      code: 'WORD_UNREADABLE',
    });
    const counted = xmlMemory();
    counted.add(Buffer.from('<w:p '));
    counted.add(Buffer.from('a="1" '.repeat(2_000_000)));
    expect(counted.bytes).toBeGreaterThan(MAX_XML_MEMORY);
    // A long agreement is read: 150 pages of paragraphs with their own settings.
    const long = xmlMemory();
    long.add(
      Buffer.from(
        `<w:p w:rsidR="00A1"><w:pPr><w:jc w:val="both"/></w:pPr>${'<w:r><w:rPr><w:b/></w:rPr><w:t>Fake clause words that go on for a line.</w:t></w:r>'.repeat(3)}</w:p>`.repeat(
          4_500,
        ),
      ),
    );
    expect(long.bytes).toBeLessThan(MAX_XML_MEMORY);
  });

  it('refuses tags that do not close in order, at once', async () => {
    const started = Date.now();
    await expect(docxToPdf(docx('<w:trPr>'.repeat(60_000)))).rejects.toMatchObject({
      code: 'WORD_UNREADABLE',
    });
    expect(Date.now() - started).toBeLessThan(5_000);
    // The same pattern, started by tags that close themselves, by look-alike names, in a comment
    // or by a ">" in a value: read at once.
    const inText = (xml: string) => docx(para('Fake words') + xml);
    for (const xml of [
      '<w:trPr/>'.repeat(60_000),
      '<w:trPr a="x>"/>'.repeat(50_000),
      '<w:trPr-x></w:trPr-x>'.repeat(50_000),
      `<!--${'<w:trPr>'.repeat(100_000)}-->`,
      `<w:p><w:r><w:t><![CDATA[${'<w:trPr>'.repeat(200)}]]></w:t></w:r></w:p>`,
      '<w:pPr><w:sectPr/></w:pPr>'.repeat(30_000),
    ])
      expect((await drawn(inText(xml))).join(' '), xml.slice(0, 40)).toContain('Fake words');
    expect(breakBeforeStyles('<w:style/>'.repeat(60_000)).size).toBe(0);
    expect(Date.now() - started).toBeLessThan(25_000);
  }, 60_000);

  it('reads only well-formed XML, with what hides a tag taken out', () => {
    expect(
      plainXml(
        '<?xml version="1.0"?><!-- <b> --><a b="x>y"/><a c=\'"\' ><b/></a ><![CDATA[<c>&]]>',
      ),
    ).toBe('<a b="x&gt;y"/><a c=\'"\'><b/></a>&lt;c>&amp;');
    for (const bad of [
      ...['<a>', '</a>', '<a><b></a></b>', '<a b="', '<!-- ', '<a', '<a b="<"/>', '</a/>', '< a/>'],
      // An attribute the reader would keep without its being counted.
      ...['<a b/>', '<a b=1/>', '<a b="1"c="2"/>', '<!DOCTYPE a><a/>'],
    ])
      expect(plainXml(bad), bad).toBeNull();
  });

  it('refuses attributes with no value, which the reader would keep uncounted', async () => {
    const names = Array.from({ length: 50_000 }, (_, i) => `a${i}`).join(' ');
    for (const part of ['word/document.xml', 'word/footnotes.xml']) {
      const file = docx(
        part === 'word/document.xml' ? `<w:p ${names}/>${para('Fake')}` : para('Fake'),
        undefined,
        [
          ...(part === 'word/document.xml'
            ? []
            : [{ name: part, data: `<w:footnotes ${W} ${names}/>` }]),
        ],
      );
      await expect(docxToPdf(file), part).rejects.toMatchObject({ code: 'WORD_UNREADABLE' });
    }
    // A part about the file that the reader never opens does not stop it.
    const odd = { name: 'customXml/item1.xml', data: '<a b=1>' };
    expect(await drawn(docx(para('Fake'), undefined, [odd]))).toEqual(['Fake']);
  });

  it('keeps a row’s columns when a bookmark or a tracked row setting is in it', async () => {
    const cell = (text: string) => `<w:tc>${para(text)}</w:tc>`;
    const mark =
      '<w:bookmarkStart w:id="1" w:name="OLE_LINK1" w:colFirst="0" w:colLast="0"/><w:bookmarkEnd w:id="1"/>';
    const head = `<w:tr>${cell('Service')}${cell('Fee')}${cell('Due')}</w:tr>`;
    const tableOf = async (row: string) =>
      strokesAt(docx(`<w:tbl>${head}<w:tr>${row}</w:tr></w:tbl>`));
    const plainRow = await tableOf(cell('Tax return') + cell('$500') + cell('Apr 15'));
    expect(await tableOf(mark + cell('Tax return') + cell('$500') + cell('Apr 15'))).toEqual(
      plainRow,
    );
    const before = '<w:gridBefore w:val="1"/>';
    const after = cell('$500') + cell('Apr 15');
    expect(
      await tableOf(
        `<w:trPr>${before}<w:trPrChange w:id="2" w:author="Fake"><w:trPr>${before}</w:trPr></w:trPrChange></w:trPr>${after}`,
      ),
    ).toEqual(await tableOf(`<w:trPr>${before}</w:trPr>${after}`));
  });

  it('draws a box typed in a symbol font as a box, and leaves its other letters', async () => {
    const typed = (font: string, text: string) =>
      `<w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr><w:t>${text}</w:t></w:r>`;
    const line = (font: string, ...marks: string[]) =>
      docx(
        `<w:p>${typed(font, marks[0]!)}<w:r><w:t xml:space="preserve"> Joint </w:t></w:r>${typed(font, marks[1]!)}<w:r><w:t xml:space="preserve"> Single</w:t></w:r></w:p>`,
      );
    for (const marks of [
      ['\u00FE', 'o'],
      ['\uF0FE', '\uF06F'],
    ]) {
      expect(await drawn(line('Wingdings', ...marks))).toEqual(['Joint Single']);
      // Two boxes, one with a tick of two lines.
      expect(await strokes(line('Wingdings', ...marks))).toEqual({ lines: 2, boxes: 2 });
    }
    expect(await drawn(line('Arial', 'o', 'p'))).toEqual(['o Joint p Single']);
  });

  const level = (i: number, fmt: string, text: string, more = '') =>
    `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
  const numbering = {
    name: 'word/numbering.xml',
    data:
      `<w:numbering ${W}>` +
      `<w:abstractNum w:abstractNumId="0">${level(0, 'decimal', '%1.')}${level(1, 'lowerLetter', '(%2)')}${level(2, 'lowerRoman', '%1.%2.%3', '<w:isLgl/>')}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="1">${level(0, 'bullet', '-')}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="2">${level(0, 'upperRoman', 'Article %1', '<w:pStyle w:val="Clause"/>')}</w:abstractNum>` +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
      '<w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>' +
      '<w:num w:numId="4"><w:abstractNumId w:val="2"/></w:num></w:numbering>',
  };
  const li = (text: string, num: number, lvl = 0) =>
    para(text, `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="${num}"/></w:numPr>`);

  it('draws the numbers Word shows: levels, restarts, a new start, a style, a table and bullets', async () => {
    const styles =
      '<w:style w:type="paragraph" w:styleId="Clause"><w:name w:val="Clause"/><w:pPr><w:numPr><w:numId w:val="4"/></w:numPr></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Sub"><w:name w:val="Sub"/><w:basedOn w:val="Clause"/></w:style>';
    const body = [
      li('one', 1),
      li('a', 1, 1),
      li('b', 1, 1),
      li('deep', 1, 2),
      para('plain'),
      li('two', 1),
      li('again', 1, 1),
      li('dot', 2),
      li('five', 3),
      li('six', 3),
      para('first', '<w:pStyle w:val="Clause"/>'),
      para('second', '<w:pStyle w:val="Sub"/>'),
      para('none', '<w:pStyle w:val="Clause"/><w:numPr><w:numId w:val="0"/></w:numPr>'),
      `<w:tbl><w:tr><w:tc>${li('cell', 1)}</w:tc></w:tr></w:tbl>`,
    ].join('');
    const [page] = await drawn(docx(body, styles, [numbering]));
    expect(page).toBe(
      '1. one (a) a (b) b 1.2.1 deep plain 2. two (a) again \x95 dot 5. five 6. six ' +
        'Article I first Article II second none 7. cell',
    );
  });

  it('writes nothing without a numbering part, and reads each format', () => {
    expect(markNumbers(li('x', 1), '', '')).toBe(li('x', 1));
    expect(
      [
        numberText(28, 'lowerLetter'),
        numberText(14, 'upperRoman'),
        numberText(3, 'decimalZero'),
        numberText(12, 'ordinal'),
        numberText(22, 'ordinal'),
        numberText(4, 'chicago'),
      ].join(' '),
    ).toBe('bb XIV 03 12th 22nd 4');
  });

  it('says when an image, header, footer or note is not drawn', async () => {
    const part = (name: string, text: string) => ({
      name: `word/${name}.xml`,
      data: `<w:x ${W}>${text}</w:x>`,
    });
    const with_ = (...more: { name: string; data: string }[]) =>
      docxLeavesOut(docx(para('Fake'), undefined, more));
    expect(await with_()).toBe(false);
    expect(await with_(part('header1', para('Fake firm')))).toBe(true);
    expect(await with_(part('footer2', para(' ')))).toBe(false);
    expect(await with_(part('footnotes', para('Fake note')))).toBe(true);
    expect(await docxLeavesOut(docx(`${para('Fake')}<w:p><w:r><w:drawing/></w:r></w:p>`))).toBe(
      true,
    );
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
      label: '•',
      inlines: [{ text: 'Bold', bold: true }],
    });
    expect(blocks[3]).toMatchObject({ inlines: [{ text: 'Next', bold: false }] });
    const whole = { span: 1, first: true, last: true };
    expect(blocks[4]).toEqual({
      type: 'table',
      rows: [
        [
          { text: 'Fake A', column: 0, ...whole },
          { text: 'Fake B', column: 1, ...whole },
        ],
      ],
    });
  });
});
