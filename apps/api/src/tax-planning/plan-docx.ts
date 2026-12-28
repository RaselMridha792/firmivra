import { readImageHeader } from '../esign/engine/images.js';
import type { PdfLogo } from '../payments/invoices/invoice-logo.js';
import { zip } from '../reports/report-formats.js';
import {
  BOX_TEXT,
  DEFAULT_PDF_LAYOUT,
  type PlanPart,
  type PlanPdfBox,
  type PlanPdfContent,
  type PlanPdfLayout,
  type PlanPdfPicture,
  planPdfFileName,
  WORKING_COPY_LABEL,
} from './plan-pdf.js';

// Tax Planning Review 3 (R02): a plan as an editable Word document (.docx), from the same
// client-facing content as its PDF (R01): the firm with its logo, the client, the plan's name,
// tax year and version, the note written for the client, the strategies table with the projected
// savings, and the disclaimer. Nothing is typed again: it is all read from the plan, or from a
// kept version's own snapshot, so a reviewed version gives the same file after any revision.
// Staff notes, figures, assumptions, override reasons and files never go in it. The layout (where
// the logo sits and the page margins) is the staff member's choice for this file; the text is
// ordinary Word paragraphs and tables, so the firm can edit it further in Word.

export const PLAN_DOCX_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The saved layout, as the PDF draws it too (plan-pdf.ts). */
export type PlanDocxLayout = PlanPdfLayout;

/** Page margins in twentieths of a point: 0.5, 1 and 1.5 inches on every side. */
export const MARGIN_TWIPS: Record<PlanPdfLayout['margins'], number> = {
  narrow: 720,
  normal: 1440,
  wide: 2160,
};
/** US Letter, in twips. */
const PAGE = { width: 12240, height: 15840 };
/** The logo's box, as on the PDF (160 by 44 points), in EMUs (12,700 to the point). */
const LOGO_BOX = { width: 160 * 12700, height: 44 * 12700 };
const NAVY = '0F2154';
const INK = '1A1A1F';
const GREY = '666B78';
const RED = 'B81C1C';
const BAND = 'F4F6F8';
const RULE = 'D9DEE6';

/** The .docx file's name: the PDF's, with the Word extension. */
export const planDocxFileName = (...args: Parameters<typeof planPdfFileName>) =>
  planPdfFileName(...args).replace(/\.pdf$/, '.docx');

/** The firm's brand colour as Word reads it (`0A7F5A`), navy when it has none. */
export function docxAccent(brandColor: string | null | undefined): string {
  return /^#([0-9a-f]{6})$/i.exec(brandColor ?? '')?.[1]?.toUpperCase() ?? NAVY;
}

/** Text as XML: escaped, and without the control characters XML 1.0 cannot hold. */
export function xmlText(s: string): string {
  return (
    s
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  );
}

const money = (cents: number) =>
  `${cents < 0 ? '-' : ''}$${Math.round(Math.abs(cents) / 100).toLocaleString('en-US')}`;

const dayText = (day: string) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));

interface RunStyle {
  bold?: boolean;
  color?: string;
  /** Half-points. */
  size?: number;
}
const run = (text: string, style: RunStyle = {}) => {
  const props = [
    style.bold ? '<w:b/>' : '',
    style.color ? `<w:color w:val="${style.color}"/>` : '',
    style.size ? `<w:sz w:val="${style.size}"/><w:szCs w:val="${style.size}"/>` : '',
  ].join('');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
};

interface ParagraphStyle {
  style?: string;
  align?: 'left' | 'center' | 'right';
  keepNext?: boolean;
  keepLines?: boolean;
  after?: number;
}
const paragraph = (runs: string, p: ParagraphStyle = {}) => {
  const props = [
    p.style ? `<w:pStyle w:val="${p.style}"/>` : '',
    p.keepNext ? '<w:keepNext/>' : '',
    p.keepLines ? '<w:keepLines/>' : '',
    p.after !== undefined ? `<w:spacing w:after="${p.after}"/>` : '',
    p.align && p.align !== 'left' ? `<w:jc w:val="${p.align}"/>` : '',
  ].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${runs}</w:p>`;
};

/** A paragraph per line of `text`, so line breaks the staff member typed are kept. */
const lines = (text: string, style: RunStyle = {}, p: ParagraphStyle = {}) =>
  text
    .split(/\r?\n/)
    .map((line) => paragraph(line ? run(line, style) : '', p))
    .join('');

/** A cell; its properties in the schema's order (width, span, borders, shade), as Word reads them. */
const cell = (
  content: string,
  o: {
    width: number;
    span?: number;
    shade?: string;
    align?: 'left' | 'right';
    header?: boolean;
  },
) =>
  `<w:tc><w:tcPr><w:tcW w:w="${o.width}" w:type="dxa"/>${
    o.span ? `<w:gridSpan w:val="${o.span}"/>` : ''
  }${
    o.header
      ? `<w:tcBorders><w:bottom w:val="single" w:sz="8" w:color="${NAVY}"/></w:tcBorders>`
      : ''
  }${
    o.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>` : ''
  }</w:tcPr>${paragraph(content, { align: o.align ?? 'left', after: 0 })}</w:tc>`;

const row = (cells: string, o: { header?: boolean } = {}) =>
  `<w:tr><w:trPr><w:cantSplit/>${o.header ? '<w:tblHeader/>' : ''}</w:trPr>${cells}</w:tr>`;

const table = (widths: number[], rows: string) =>
  `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths
    .map((w) => `<w:gridCol w:w="${w}"/>`)
    .join('')}</w:tblGrid>${rows}</w:tbl>`;

/** The logo's size in EMUs, fitted into the PDF's logo box; null for a file that can't be read. */
export function logoExtent(logo: PdfLogo): { cx: number; cy: number } | null {
  let header: { width: number; height: number };
  try {
    header = readImageHeader(logo.type, logo.bytes);
  } catch {
    return null; // a damaged file: the firm's name stands alone, as on the PDF
  }
  // Pixels at 96 per inch: 9,525 EMUs each.
  const cx = header.width * 9525;
  const cy = header.height * 9525;
  const scale = Math.min(LOGO_BOX.width / cx, LOGO_BOX.height / cy, 1);
  return { cx: Math.round(cx * scale), cy: Math.round(cy * scale) };
}

const drawing = (extent: { cx: number; cy: number }, name: string) =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${extent.cx}" cy="${extent.cy}"/><wp:docPr id="1" name="Logo" descr="${xmlText(
    name,
  )} logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Logo"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${extent.cx}" cy="${extent.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
].join(' ');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** The label every page carries: Draft, the closed plan's working copy, or the version. */
export const docxLabel = (content: PlanPdfContent) =>
  content.workingCopy ? WORKING_COPY_LABEL : content.draft ? 'Draft' : `Version ${content.version}`;

/** Points to EMUs (12,700 to the point). */
const emu = (points: number) => Math.round(points * 12700);

/** A drawing placed on the page (in front of the text), at a position from the page's corner. */
const anchored = (
  at: { x: number; y: number; width: number; height: number },
  id: number,
  name: string,
  graphic: string,
) =>
  `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(at.x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(at.y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(at.width)}" cy="${emu(at.height)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="${name} ${id}"/><wp:cNvGraphicFramePr>${
    name === 'Picture' ? '<a:graphicFrameLocks noChangeAspect="1"/>' : ''
  }</wp:cNvGraphicFramePr>${graphic}</wp:anchor></w:drawing></w:r>`;

/** A picture staff placed (its image is the relationship `rel`). */
const pictureAt = (p: PlanPdfPicture, id: number, rel: string) =>
  anchored(
    p,
    id,
    'Picture',
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(p.width)}" cy="${emu(p.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`,
  );

/** About how tall a text box's text is (Word fits the box to it when the file opens). */
export function boxHeight(box: PlanPdfBox): number {
  const perLine = Math.max(1, Math.floor((box.width - BOX_TEXT.pad * 2) / (BOX_TEXT.size * 0.5)));
  const lines = box.text
    .split(/\r?\n/)
    .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return lines * BOX_TEXT.line + BOX_TEXT.pad * 2;
}

/** A text box staff placed: Word's own text box, no border, its text in 10 points. */
const boxAt = (box: PlanPdfBox, id: number) => {
  const height = boxHeight(box);
  const inset = emu(BOX_TEXT.pad);
  const text = box.text
    .split(/\r?\n/)
    .map(
      (line) =>
        `<w:p><w:pPr><w:spacing w:after="0" w:line="${BOX_TEXT.line * 20}" w:lineRule="exact"/></w:pPr>${
          line ? run(line, { size: BOX_TEXT.size * 2 }) : ''
        }</w:p>`,
    )
    .join('');
  return anchored(
    { ...box, height },
    id,
    'Text Box',
    `<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(box.width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent>${text}</w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="t" anchorCtr="0"><a:spAutoFit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`,
  );
};

/** Each placed picture's relationship id and file in the package. */
export function pictureParts(layout: PlanDocxLayout) {
  return layout.pictures.map((p, i) => ({
    picture: p,
    rel: `rIdPic${i + 1}`,
    file: `media/picture${i + 1}.${p.file.type === 'image/png' ? 'png' : 'jpeg'}`,
  }));
}

/**
 * The document's body (word/document.xml). Review 3 (R02): the text staff changed, and their text
 * boxes and pictures, each anchored to the part that starts its page in the PDF's flow (`starts`,
 * see planPageStarts) and placed on that page where they put it. A page that starts inside the
 * strategies table starts a new table there (its header again), so the anchor is on that page.
 */
export function planDocxBody(
  content: PlanPdfContent,
  o: {
    accent: string;
    layout: PlanDocxLayout;
    logo: { cx: number; cy: number } | null;
    starts?: PlanPart[];
  },
): string {
  const { texts } = content;
  const margin = MARGIN_TWIPS[o.layout.margins];
  const usable = PAGE.width - margin * 2;
  const align = o.layout.logo === 'none' ? 'left' : o.layout.logo;
  const unkept = content.workingCopy ? 'Working copy' : 'Draft';
  const body: string[] = [];

  // Each page's boxes and pictures, by the part that starts the page.
  const starts = o.starts && o.starts.length > 0 ? o.starts : ['top'];
  const pageStart = (n: number) => starts[Math.min(n, starts.length) - 1]!;
  const rels = new Map(pictureParts(o.layout).map((p) => [p.picture, p.rel]));
  const anchors = new Map<PlanPart, string[]>();
  const anchor = (partName: PlanPart, xml: string) =>
    anchors.set(partName, [...(anchors.get(partName) ?? []), xml]);
  let id = 100;
  o.layout.pictures.forEach((p) => anchor(pageStart(p.page), pictureAt(p, ++id, rels.get(p)!)));
  o.layout.boxes.forEach((b) => anchor(pageStart(b.page), boxAt(b, ++id)));
  /** The anchors of a part, once: what was placed on the page it starts. */
  const take = (partName: PlanPart) => {
    const runs = anchors.get(partName)?.join('') ?? '';
    anchors.delete(partName);
    return runs;
  };

  // The firm: its logo where the staff member placed it, with its name; or its name alone.
  const top = take('top');
  if (o.logo && o.layout.logo !== 'none')
    body.push(paragraph(`${top}${drawing(o.logo, content.firmName)}`, { align, after: 40 }));
  body.push(
    paragraph(
      `${o.logo && o.layout.logo !== 'none' ? '' : top}${run(
        content.firmName,
        o.logo && o.layout.logo !== 'none'
          ? { color: GREY }
          : { bold: true, color: o.accent, size: 30 },
      )}`,
      { align, after: 240 },
    ),
  );
  body.push(paragraph(run('TAX PLAN', { bold: true, color: NAVY, size: 18 }), { after: 60 }));
  body.push(paragraph(run(texts.title), { style: 'Title' }));
  body.push(paragraph(run(texts.preparedFor, { size: 24 }), { after: 200 }));

  // Tax year, version and date, in one shaded band.
  const third = Math.floor(usable / 3);
  const factWidths = [third, third, usable - third * 2];
  const facts: [string, string, boolean][] = [
    ['Tax year', String(content.taxYear), false],
    ['Version', content.draft ? unkept : String(content.version), content.draft],
    [content.draft ? `${unkept} as of` : 'Date', dayText(content.date), false],
  ];
  body.push(
    table(
      factWidths,
      row(
        facts
          .map(([name, value, red], i) =>
            cell(
              `${run(name, { bold: true, color: GREY, size: 16 })}<w:r><w:br/></w:r>${run(value, {
                bold: true,
                size: 24,
                ...(red ? { color: RED } : {}),
              })}`,
              { width: factWidths[i]!, shade: BAND },
            ),
          )
          .join(''),
      ),
    ),
  );
  if (content.workingCopy)
    body.push(
      paragraph(
        run(
          `${WORKING_COPY_LABEL}: this plan is closed, and this copy shows it as it stands now. ${
            content.finalVersion === null
              ? 'No final version was kept.'
              : `The final PDF is Version ${content.finalVersion} in the plan's Version History.`
          }`,
          { bold: true, color: RED },
        ),
        { after: 200 },
      ),
    );
  else if (content.draft)
    body.push(
      paragraph(
        run('Draft: this plan has not been finalized. It may change before it is final.', {
          bold: true,
          color: RED,
        }),
        { after: 200 },
      ),
    );
  else body.push(paragraph('', { after: 120 }));

  if (texts.notes) {
    body.push(paragraph(`${take('notes-h')}${run(texts.notesHeading)}`, { style: 'Heading1' }));
    // A paragraph per line, so the lines staff typed are kept.
    texts.notes
      .split(/\r?\n/)
      .forEach((line, n) => body.push(paragraph(`${take(`note-${n}`)}${line ? run(line) : ''}`)));
  }

  // The strategies: name, category, estimate; a row never splits and the header repeats.
  body.push(
    paragraph(`${take('strategies-h')}${run(texts.strategiesHeading)}`, { style: 'Heading1' }),
  );
  if (content.strategies.length === 0) {
    body.push(
      paragraph(`${take('none')}${run('This plan lists no strategies.', { color: GREY })}`),
    );
  } else {
    const widths = [usable - 2 * 2000, 2000, 2000];
    const head = row(
      [
        cell(run('Strategy', { bold: true, color: NAVY, size: 18 }), {
          width: widths[0]!,
          header: true,
        }),
        cell(run('Category', { bold: true, color: NAVY, size: 18 }), {
          width: widths[1]!,
          header: true,
        }),
        cell(run('Estimated savings', { bold: true, color: NAVY, size: 18 }), {
          width: widths[2]!,
          header: true,
          align: 'right',
        }),
      ].join(''),
      { header: true },
    );
    const rows: { part: PlanPart; xml: string }[] = content.strategies.map((s, i) => {
      const shade = i % 2 === 1 ? BAND : undefined;
      return {
        part: `row-${i}`,
        xml: row(
          [
            cell(run(s.name), { width: widths[0]!, ...(shade ? { shade } : {}) }),
            cell(run(s.category, { color: GREY }), {
              width: widths[1]!,
              ...(shade ? { shade } : {}),
            }),
            cell(
              run(
                s.estimateCents === null ? 'Not estimated' : money(s.estimateCents),
                s.estimateCents === null ? { color: GREY } : {},
              ),
              { width: widths[2]!, align: 'right', ...(shade ? { shade } : {}) },
            ),
          ].join(''),
        ),
      };
    });
    if (content.projectedSavingsCents !== null)
      rows.push({
        part: 'total',
        xml: row(
          [
            cell(run('Projected savings (estimated)', { bold: true, size: 22 }), {
              width: widths[0]! + widths[1]!,
              span: 2,
            }),
            cell(run(money(content.projectedSavingsCents), { bold: true, size: 22 }), {
              width: widths[2]!,
              align: 'right',
            }),
          ].join(''),
        ),
      });
    // A row that starts a page with something placed on it starts a new table: the anchor
    // stands in a hairline paragraph just before it, kept with it.
    let segment: string[] = [];
    rows.forEach((r, i) => {
      const placed = take(r.part);
      if (placed && i > 0) {
        body.push(table(widths, [head, ...segment].join('')));
        body.push(
          `<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr>${placed}</w:p>`,
        );
        segment = [];
      } else if (placed) {
        // The first row: the anchor goes with the heading just before the table.
        body.push(
          `<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr>${placed}</w:p>`,
        );
      }
      segment.push(r.xml);
    });
    body.push(table(widths, [head, ...segment].join('')));
  }

  // The disclaimer, kept whole.
  body.push(
    paragraph(`${take('important-h')}${run(texts.importantHeading)}`, { style: 'Heading1' }),
  );
  body.push(lines(content.disclaimer, { color: GREY, size: 18 }, { keepLines: true }));
  // Anything placed on a page whose part the file has no paragraph for goes on the first page.
  const rest = [...anchors.values()].flat().join('');
  if (rest) body[0] = body[0]!.replace(/<\/w:p>$/, `${rest}</w:p>`);

  body.push(
    `<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/><w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="${Math.min(708, margin / 2)}" w:footer="${Math.min(708, margin / 2)}" w:gutter="0"/></w:sectPr>`,
  );
  return `${XML}<w:document ${NS}><w:body>${body.join('')}</w:body></w:document>`;
}

const styles = (accent: string) =>
  `${XML}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:color w:val="${INK}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:color w:val="${INK}"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="2" w:color="${accent}"/></w:pBdr><w:spacing w:before="280" w:after="160"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="${NAVY}"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:sz w:val="16"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="4" w:color="${RULE}"/></w:pBdr><w:spacing w:after="0"/></w:pPr><w:rPr><w:color w:val="${GREY}"/><w:sz w:val="16"/></w:rPr></w:style></w:styles>`;

const field = (code: string, shown: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${shown}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

/** The page header: an accent band with the label; a draft or working copy in red. */
const header = (content: PlanPdfContent, accent: string) =>
  `${XML}<w:hdr ${NS}><w:p><w:pPr><w:pStyle w:val="Header"/><w:pBdr><w:top w:val="single" w:sz="24" w:space="4" w:color="${accent}"/></w:pBdr><w:jc w:val="right"/></w:pPr>${run(
    docxLabel(content).toUpperCase(),
    content.draft ? { bold: true, color: RED } : { color: GREY },
  )}</w:p></w:hdr>`;

/** The page footer: the firm, the plan, its tax year and label, and "Page 1 of 2". */
const footer = (content: PlanPdfContent, usable: number) =>
  `${XML}<w:ftr ${NS}><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="${usable}"/></w:tabs></w:pPr>${run(
    `${content.firmName} - ${content.planName} - Tax year ${content.taxYear} - ${docxLabel(content)}`,
  )}<w:r><w:tab/></w:r>${run('Page ')}${field('PAGE', '1')}${run(' of ')}${field('NUMPAGES', '1')}</w:p></w:ftr>`;

/**
 * The .docx file's bytes. The same content and layout give the same bytes every time: the zip
 * carries no times and the document's own dates are the day the version was kept. `starts` is
 * the part that starts each page in the PDF's flow (planPageStarts), where a page's text boxes
 * and pictures are anchored.
 */
export function renderPlanDocx(
  content: PlanPdfContent,
  branding: { brandColor?: string | null; logo?: PdfLogo | null } = {},
  layout: PlanDocxLayout = DEFAULT_PDF_LAYOUT,
  starts: PlanPart[] = ['top'],
): Buffer {
  const pictures = pictureParts(layout);
  const accent = docxAccent(branding.brandColor);
  const extent = branding.logo ? logoExtent(branding.logo) : null;
  const logo = extent && branding.logo && layout.logo !== 'none' ? branding.logo : null;
  const ext = logo?.type === 'image/png' ? 'png' : 'jpeg';
  const margin = MARGIN_TWIPS[layout.margins];
  const stamp = `${content.date.slice(0, 10)}T00:00:00Z`;
  const title = `${content.planName} - ${content.taxYear} - ${docxLabel(content)}`;

  const files: [string, string | Uint8Array][] = [
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    ],
    [
      'docProps/core.xml',
      `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlText(title)}</dc:title><dc:creator>${xmlText(content.firmName)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`,
    ],
    [
      'docProps/app.xml',
      `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Firmivra</Application></Properties>`,
    ],
    [
      'word/_rels/document.xml.rels',
      `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${
        logo
          ? `<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.${ext}"/>`
          : ''
      }${pictures
        .map(
          (p) =>
            `<Relationship Id="${p.rel}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${p.file}"/>`,
        )
        .join('')}</Relationships>`,
    ],
    [
      'word/document.xml',
      planDocxBody(content, { accent, layout, logo: logo ? extent : null, starts }),
    ],
    ['word/styles.xml', styles(accent)],
    [
      'word/settings.xml',
      `${XML}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    ],
    ['word/header1.xml', header(content, accent)],
    ['word/footer1.xml', footer(content, PAGE.width - margin * 2)],
    ...(logo ? [[`word/media/logo.${ext}`, logo.bytes] as [string, Uint8Array]] : []),
    ...pictures.map((p) => [`word/${p.file}`, p.picture.file.bytes] as [string, Uint8Array]),
  ];
  return zip(
    files.map(([name, data]) => [
      name,
      typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data),
    ]),
  );
}
