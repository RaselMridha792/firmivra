import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import {
  degrees,
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  type PDFFont,
  PDFName,
  PDFNumber,
  type PDFPage,
  PDFRef,
  rgb,
} from 'pdf-lib';
import {
  EsignEngineError,
  type FieldBox,
  type FinalizeInput,
  type SignaturePageSigner,
  type Stamp,
} from './engine.types.js';
import { ownRotation, visibleBox } from './pdf-compose.js';

// Stamp, flatten and signature pages (R18 step 6).

const FONT_URL = new URL('./fonts/NotoSans-Regular.ttf', import.meta.url);
let fontBytes: Promise<Buffer> | undefined;
/** Noto Sans (OFL), so names in Latin, Greek and Cyrillic scripts print. Read once. */
export function notoSans(): Promise<Buffer> {
  // A failed read is not cached: the next call tries again.
  fontBytes ??= readFile(FONT_URL).catch((error: unknown) => {
    fontBytes = undefined;
    throw error;
  });
  return fontBytes;
}

/** Embeds Noto Sans whole (about 250 KB): pdf-lib 1.17's subsetter drops Noto's glyphs. */
export async function embedNoto(doc: PDFDocument): Promise<PDFFont> {
  doc.registerFontkit(fontkit);
  return doc.embedFont(await notoSans(), { subset: false });
}

const INK = rgb(0.08, 0.1, 0.2);
/** Control characters never print (a value could hold a newline or a tab). */
export const printable = (text: string) => text.replace(/\p{Cc}+/gu, ' ').trim();

const charSets = new WeakMap<PDFFont, Set<number>>();
/** printable(), with '?' for each character the font has no glyph for (CJK, Arabic, Bengali). */
export function printableWith(font: PDFFont, text: string): string {
  let chars = charSets.get(font);
  if (!chars) charSets.set(font, (chars = new Set(font.getCharacterSet())));
  const known = chars;
  return [...printable(text).normalize('NFC')]
    .map((c) => (known.has(c.codePointAt(0)!) ? c : '?'))
    .join('');
}

/**
 * Where a box lands in the page's own (unrotated) space. Boxes are fractions of the page as
 * shown (after /Rotate, from the top-left); `at(dx, dy)` is the point dx right and dy up from
 * the box's shown bottom-left, and content drawn there turned by `rotate` reads upright.
 */
export function placeBox(page: PDFPage, box: FieldBox) {
  const r = ownRotation(page);
  const crop = visibleBox(page);
  const turned = r % 180 !== 0;
  const shownW = turned ? crop.height : crop.width;
  const shownH = turned ? crop.width : crop.height;
  const w = box.w * shownW;
  const h = box.h * shownH;
  // The shown point (sx, sy), top-left origin, in the page's own space.
  const toPage = (sx: number, sy: number) => {
    const { x, y, width, height } = crop;
    if (r === 90) return { x: x + sy, y: y + sx };
    if (r === 180) return { x: x + width - sx, y: y + sy };
    if (r === 270) return { x: x + width - sy, y: y + height - sx };
    return { x: x + sx, y: y + height - sy };
  };
  const left = box.x * shownW;
  const bottom = (box.y + box.h) * shownH;
  const at = (dx: number, dy: number) => toPage(left + dx, bottom - dy);
  return { w, h, at, rotate: degrees(r) };
}

/** An image in the middle of a box, as large as fits, its proportions kept. */
export function drawInBox(page: PDFPage, box: FieldBox, image: PDFImage) {
  const { w, h, at, rotate } = placeBox(page, box);
  const scale = Math.min(w / image.width, h / image.height);
  const iw = image.width * scale;
  const ih = image.height * scale;
  page.drawImage(image, { ...at((w - iw) / 2, (h - ih) / 2), width: iw, height: ih, rotate });
}

function stamp(page: PDFPage, item: Stamp, font: PDFFont, images: Map<Uint8Array, PDFImage>) {
  if (item.kind === 'IMAGE') return drawInBox(page, item, images.get(item.png)!);
  const { w, h, at, rotate } = placeBox(page, item);
  if (item.kind === 'CHECK') {
    if (!item.checked) return;
    const size = Math.max(4, Math.min(h * 0.7, 14, (w * 0.95) / font.widthOfTextAtSize('X', 1)));
    const dx = (w - font.widthOfTextAtSize('X', size)) / 2;
    page.drawText('X', { ...at(dx, (h - size * 0.72) / 2), size, font, color: INK, rotate });
    return;
  }
  const text = printableWith(font, item.text);
  if (!text) return;
  const { size, lines } = fitText(font, text, w, h);
  const lead = size * LINE_GAP;
  // The block of lines is centred in the box; one line sits where it always did.
  const top = (h + (lines.length - 1) * lead - size * 0.72) / 2;
  lines.forEach((line, i) => {
    page.drawText(line, { ...at(w * 0.025, top - i * lead), size, font, color: INK, rotate });
  });
}

/** The smallest text a value prints at, and the gap between its lines (times the size). */
const MIN_SIZE = 4;
const LINE_GAP = 1.15;

/** Splits text into lines no wider than `width`, breaking at spaces and inside long words. */
function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const fits = (s: string) => font.widthOfTextAtSize(s, size) <= width;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (fits(joined)) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    // A word wider than the box on its own is cut by character.
    line = '';
    for (const c of word) {
      if (line && !fits(line + c)) {
        lines.push(line);
        line = '';
      }
      line += c;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * FS-N07: the size and lines a value prints at so it stays inside its own box. The largest size
 * (up to 14 pt) on one line wins; a long value (a mailing address) wraps onto more lines and
 * shrinks to 4 pt. If it still doesn't fit, the lines that fit are kept and the last ends in '…'.
 * Text never runs over the box into a neighbouring field.
 */
export function fitText(
  font: PDFFont,
  text: string,
  w: number,
  h: number,
): { size: number; lines: string[] } {
  const width = w * 0.95;
  const height = (n: number, size: number) => (n - 1) * size * LINE_GAP + size;
  const largest = Math.max(MIN_SIZE, Math.min(h * 0.7, 14));
  for (let size = largest; size >= MIN_SIZE; size -= 0.25) {
    const lines = wrap(font, text, size, width);
    if (lines.length === 1 || height(lines.length, size) <= h * 0.95) return { size, lines };
  }
  const all = wrap(font, text, MIN_SIZE, width);
  let room = 1;
  while (room < all.length && height(room + 1, MIN_SIZE) <= h * 0.95) room += 1;
  if (room >= all.length) return { size: MIN_SIZE, lines: all };
  const kept = all.slice(0, room);
  let last = `${kept[room - 1]}…`;
  while (last.length > 1 && font.widthOfTextAtSize(last, MIN_SIZE) > width) {
    last = `${[...last.slice(0, -1)].slice(0, -1).join('')}…`;
  }
  kept[room - 1] = last;
  return { size: MIN_SIZE, lines: kept };
}
type PDFImage = Awaited<ReturnType<PDFDocument['embedPng']>>;

/** Read-only flags: Print | ReadOnly | Locked on a widget, ReadOnly on a field. */
const WIDGET_LOCKED = 4 | 64 | 128;
/** Hidden | NoView: a widget never shown, so never drawn into the signed page. */
const WIDGET_UNSEEN = 2 | 32;
/** How deep a field tree or an action chain may go. */
const MAX_DEPTH = 32;

const flags = (dict: PDFDict, key: string) =>
  dict.lookupMaybe(PDFName.of(key), PDFNumber)?.asNumber() ?? 0;

/** The top field of a widget; a looping or very deep /Parent chain is refused. */
function fieldRoot(doc: PDFDocument, ref: PDFRef, widget: PDFDict): PDFRef {
  const seen = new Set([ref]);
  let root = ref;
  for (let parent = widget.get(PDFName.of('Parent')); parent instanceof PDFRef;) {
    if (seen.has(parent) || seen.size > MAX_DEPTH) throw new EsignEngineError('PDF_UNREADABLE');
    seen.add(parent);
    root = parent;
    const field = doc.context.lookupMaybe(parent, PDFDict);
    if (!field) throw new EsignEngineError('PDF_UNREADABLE');
    parent = field.get(PDFName.of('Parent'));
  }
  return root;
}

/**
 * Flattens every form field into the page, with appearances drawn in `font` where a field has
 * none (or the form asks for new ones). Compose copies widgets without the source's AcroForm, so
 * the form is rebuilt from the pages' widgets first; hidden widgets are dropped. A form pdf-lib
 * can't flatten keeps its appearance, locked read-only, and loses the AcroForm.
 */
export function flatten(doc: PDFDocument, font: PDFFont): void {
  const acroForm = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const redraw = acroForm?.lookupMaybe(PDFName.of('NeedAppearances'), PDFBool)?.asBoolean();
  const roots = new Set<PDFRef>();
  const widgets: PDFDict[] = [];
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--) {
      const ref = annots!.get(i);
      const annot = doc.context.lookupMaybe(ref, PDFDict);
      if (!(ref instanceof PDFRef) || annot?.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) {
        continue;
      }
      if (flags(annot, 'F') & WIDGET_UNSEEN) {
        annots!.remove(i);
        const parent = doc.context.lookupMaybe(annot.get(PDFName.of('Parent')), PDFDict);
        const kids = parent?.lookupMaybe(PDFName.of('Kids'), PDFArray);
        const at = kids?.asArray().indexOf(ref) ?? -1;
        if (at >= 0) kids!.remove(at);
        continue;
      }
      widgets.push(annot);
      roots.add(fieldRoot(doc, ref, annot));
    }
  }
  if (roots.size === 0) {
    doc.catalog.delete(PDFName.of('AcroForm'));
    return;
  }
  // Collected last to first; fields are drawn in page order.
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [...roots].reverse() }));
  let flattened = true;
  try {
    const form = doc.getForm();
    if (redraw) for (const field of form.getFields()) form.markFieldAsDirty(field.ref);
    // Noto, not pdf-lib's Helvetica: a value in Cyrillic or Vietnamese can't be WinAnsi-encoded.
    form.updateFieldAppearances(font);
    form.flatten({ updateFieldAppearances: false });
  } catch {
    flattened = false;
    for (const widget of widgets) {
      const f = (flags(widget, 'F') & WIDGET_UNSEEN) | WIDGET_LOCKED;
      widget.set(PDFName.of('F'), PDFNumber.of(f));
    }
    // pdf-lib may have flattened (and deleted) some fields before it gave up.
    for (const root of roots) {
      const field = doc.context.lookupMaybe(root, PDFDict);
      field?.set(PDFName.of('Ff'), PDFNumber.of(flags(field, 'Ff') | 1));
    }
  }
  // pdf-lib draws and deletes widgets but can leave their references on the page.
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--) {
      const annot = doc.context.lookupMaybe(annots!.get(i), PDFDict);
      const widget = annot?.get(PDFName.of('Subtype')) === PDFName.of('Widget');
      if (!annot || (flattened && widget)) annots!.remove(i);
    }
  }
  doc.catalog.delete(PDFName.of('AcroForm'));
}

/** Annotations that carry files, media or 3D content: never kept in a signed PDF. */
const ACTIVE_ANNOTS = ['FileAttachment', 'Sound', 'Movie', 'Screen', 'RichMedia', '3D'];
/** The only link actions a signed PDF keeps: a web address or a place in the document. */
const SAFE_ACTIONS = ['URI', 'GoTo'];

/** True when the action and every action in its /Next chain is safe; a loop is not. */
function safeAction(doc: PDFDocument, action: PDFDict): boolean {
  const seen = new Set<PDFDict>();
  const queue = [action];
  for (let a = queue.pop(); a; a = queue.pop()) {
    if (seen.has(a) || seen.size >= MAX_DEPTH) return false;
    seen.add(a);
    if (!SAFE_ACTIONS.includes(a.lookupMaybe(PDFName.of('S'), PDFName)?.decodeText() ?? '')) {
      return false;
    }
    const next = doc.context.lookup(a.get(PDFName.of('Next')));
    const items =
      next instanceof PDFArray ? next.asArray().map((o) => doc.context.lookup(o)) : [next];
    for (const item of items) {
      if (item instanceof PDFDict) queue.push(item);
      else if (item !== undefined) return false;
    }
  }
  return true;
}

/**
 * Removes what can run or hide content: document and page actions, JavaScript, embedded files,
 * file and media annotations, and links whose action is not a web address or a page.
 */
export function stripActiveContent(doc: PDFDocument): void {
  const name = (n: string) => PDFName.of(n);
  doc.catalog.delete(name('OpenAction'));
  doc.catalog.delete(name('AA'));
  const names = doc.catalog.lookupMaybe(name('Names'), PDFDict);
  names?.delete(name('JavaScript'));
  names?.delete(name('EmbeddedFiles'));
  for (const page of doc.getPages()) {
    page.node.delete(name('AA'));
    const annots = page.node.lookupMaybe(name('Annots'), PDFArray);
    for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--) {
      const annot = doc.context.lookupMaybe(annots!.get(i), PDFDict);
      if (!annot) continue;
      const subtype = annot.lookupMaybe(name('Subtype'), PDFName)?.decodeText() ?? '';
      if (ACTIVE_ANNOTS.includes(subtype)) {
        annots!.remove(i);
        continue;
      }
      annot.delete(name('AA'));
      const action = annot.lookupMaybe(name('A'), PDFDict);
      if (action && !safeAction(doc, action)) annots!.remove(i);
    }
  }
}

const SIGNATURE_PAGE = { width: 612, height: 792 } as const;

function signaturePage(
  doc: PDFDocument,
  signer: SignaturePageSigner,
  image: PDFImage | undefined,
  font: PDFFont,
  timeZone: string,
) {
  const page = doc.addPage([SIGNATURE_PAGE.width, SIGNATURE_PAGE.height]);
  const text = (value: string, x: number, y: number, size: number) =>
    page.drawText(printableWith(font, value), { x, y, size, font, color: INK });
  const date = new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'long' }).format(
    signer.signedAt,
  );
  text('Signature page', 72, 700, 20);
  text('Signed electronically with Firm Sign.', 72, 676, 10);
  if (image) {
    const scale = Math.min(300 / image.width, 90 / image.height);
    page.drawImage(image, {
      x: 72,
      y: 560,
      width: image.width * scale,
      height: image.height * scale,
    });
  } else {
    // A typed signature: the signer's text on the line, shrunk to fit its 328 points.
    const typed = printableWith(font, signer.typed ?? '');
    const size = Math.max(10, Math.min(28, 320 / Math.max(font.widthOfTextAtSize(typed, 1), 1)));
    page.drawText(typed, { x: 72, y: 562, size, font, color: INK });
  }
  page.drawLine({ start: { x: 72, y: 552 }, end: { x: 400, y: 552 }, color: INK, thickness: 0.75 });
  text('Signature', 72, 538, 9);
  text(signer.name, 72, 490, 13);
  text('Printed name', 72, 474, 9);
  text(date, 72, 426, 13);
  text('Date', 72, 410, 9);
}

/**
 * The signed PDF: form fields flattened, then every stamp on its page, then one signature page
 * per signer when no fields were placed. Images were checked by SignatureImageCheck already.
 */
export async function finalize(packet: Uint8Array, input: FinalizeInput): Promise<Uint8Array> {
  const doc = await PDFDocument.load(packet, { updateMetadata: false });
  const font = await embedNoto(doc);
  flatten(doc, font);
  stripActiveContent(doc);
  const images = new Map<Uint8Array, PDFImage>();
  const pngs = [...input.stamps.flatMap((s) => (s.kind === 'IMAGE' ? [s.png] : []))];
  const signaturePngs = input.signaturePages.flatMap((s) =>
    s.signaturePng ? [s.signaturePng] : [],
  );
  for (const png of [...pngs, ...signaturePngs]) {
    if (!images.has(png)) images.set(png, await doc.embedPng(png));
  }
  const pages = doc.getPages();
  for (const item of input.stamps) {
    const page = pages[item.pageIndex];
    if (!page) throw new Error(`No packet page ${item.pageIndex}`);
    stamp(page, item, font, images);
  }
  for (const signer of input.signaturePages) {
    const image = signer.signaturePng && images.get(signer.signaturePng);
    signaturePage(doc, signer, image || undefined, font, input.timeZone);
  }
  // Appearances were drawn in flatten; pdf-lib's own pass would use Helvetica again.
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
