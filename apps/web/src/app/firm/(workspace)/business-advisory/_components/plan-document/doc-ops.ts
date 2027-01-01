import {
  PLAN_DOC_BODY,
  PLAN_DOC_LIMITS,
  type PlanDoc,
  type PlanDocBlock,
  type PlanDocChart,
  type PlanDocParagraph,
  type PlanDocSection,
  type PlanDocTable,
  type PlanDocTextBlock,
} from '@firmivra/types';

// Business Advisory Review 3 BP-05: every change the editor makes to the plan's document, as plain
// functions of the document. A section is a flow of blocks; two texts never stand side by side
// (they are one), and a section always ends in text, so there is always somewhere to write.

export type PlacedBlock = Exclude<PlanDocBlock, { type: 'text' | 'break' }>;
export const isPlaced = (b: PlanDocBlock): b is PlacedBlock =>
  b.type !== 'text' && b.type !== 'break';

const newId = () => crypto.randomUUID();
export const paragraph = (text = '', style: PlanDocParagraph['style'] = 'p'): PlanDocParagraph => ({
  style,
  align: 'left',
  runs: text ? [{ text }] : [],
});
const textBlock = (paragraphs: PlanDocParagraph[]): PlanDocTextBlock => ({
  id: newId(),
  type: 'text',
  paragraphs,
});
const blank = (ps: PlanDocParagraph[]) =>
  ps.length === 0 || (ps.length === 1 && !ps[0]!.runs.length);

export function newSection(title = ''): PlanDocSection {
  return { id: newId(), title, newPage: false, blocks: [textBlock([paragraph()])] };
}
export const newBox = (): PlacedBlock => ({
  id: newId(),
  type: 'box',
  x: 0,
  width: 234,
  height: 72,
  look: 'outline',
  paragraphs: [paragraph()],
});
export const newTable = (rows = 3, columns = 3): PlacedBlock => ({
  id: newId(),
  type: 'table',
  x: 0,
  width: PLAN_DOC_BODY.width,
  header: true,
  columns: Array.from({ length: columns }, () => 1 / columns),
  rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => '')),
});
/** Its names are blank and its values zero: the staff's own figures go in, never sample ones. */
export const newChart = (): PlanDocChart => ({
  id: newId(),
  type: 'chart',
  x: 0,
  width: PLAN_DOC_BODY.width,
  height: 220,
  kind: 'bar',
  title: '',
  format: 'currency',
  labels: ['', '', ''],
  series: [{ name: '', values: [0, 0, 0] }],
});
export const newBreak = (): PlanDocBlock => ({ id: newId(), type: 'break' });
/** A picture at its own size (96 pixels to the inch), made smaller to fit the page. */
export function newPicture(file: { id: string; widthPx: number; heightPx: number }): PlacedBlock {
  const width = file.widthPx * 0.75;
  const height = file.heightPx * 0.75;
  const fit = Math.min(1, PLAN_DOC_BODY.width / width, (PLAN_DOC_BODY.height * 0.6) / height);
  return {
    id: newId(),
    type: 'picture',
    pictureId: file.id,
    alt: '',
    x: 0,
    width: Math.max(PLAN_DOC_LIMITS.minPicture, width * fit),
    height: Math.max(PLAN_DOC_LIMITS.minPicture, height * fit),
  };
}

function tidy(section: PlanDocSection): PlanDocSection {
  const blocks: PlanDocBlock[] = [];
  for (const b of section.blocks) {
    const last = blocks[blocks.length - 1];
    if (b.type === 'text' && last?.type === 'text') {
      const paragraphs = blank(last.paragraphs)
        ? b.paragraphs
        : blank(b.paragraphs)
          ? last.paragraphs
          : [...last.paragraphs, ...b.paragraphs];
      blocks[blocks.length - 1] = { ...last, paragraphs };
    } else blocks.push(b);
  }
  if (blocks[blocks.length - 1]?.type !== 'text') blocks.push(textBlock([paragraph()]));
  return { ...section, blocks };
}

const mapSection = (doc: PlanDoc, id: string, fn: (s: PlanDocSection) => PlanDocSection) => ({
  ...doc,
  sections: doc.sections.map((s) => (s.id === id ? fn(s) : s)),
});
export const changeSection = (
  doc: PlanDoc,
  id: string,
  change: Partial<Pick<PlanDocSection, 'title' | 'newPage'>>,
): PlanDoc => mapSection(doc, id, (s) => ({ ...s, ...change }));

/** `after` null: at the end. */
export function addSection(doc: PlanDoc, section: PlanDocSection, after: string | null): PlanDoc {
  const at = after ? doc.sections.findIndex((s) => s.id === after) + 1 : doc.sections.length;
  return { ...doc, sections: doc.sections.toSpliced(at, 0, section) };
}
export const removeSection = (doc: PlanDoc, id: string): PlanDoc => ({
  ...doc,
  sections: doc.sections.filter((s) => s.id !== id),
});
export function moveSection(doc: PlanDoc, id: string, by: -1 | 1): PlanDoc {
  const from = doc.sections.findIndex((s) => s.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= doc.sections.length) return doc;
  return {
    ...doc,
    sections: doc.sections.toSpliced(from, 1).toSpliced(to, 0, doc.sections[from]!),
  };
}

export const findBlock = (doc: PlanDoc, id: string | null) => {
  for (const section of doc.sections) {
    const index = section.blocks.findIndex((b) => b.id === id);
    if (index >= 0) return { section, index, block: section.blocks[index]! };
  }
  return null;
};
export const changeBlock = (
  doc: PlanDoc,
  id: string,
  fn: (b: PlanDocBlock) => PlanDocBlock,
): PlanDoc => {
  const at = findBlock(doc, id);
  if (!at) return doc;
  return mapSection(doc, at.section.id, (s) => ({
    ...s,
    blocks: s.blocks.with(at.index, fn(at.block)),
  }));
};
export const removeBlock = (doc: PlanDoc, id: string): PlanDoc => ({
  ...doc,
  sections: doc.sections.map((s) =>
    s.blocks.some((b) => b.id === id)
      ? tidy({ ...s, blocks: s.blocks.filter((b) => b.id !== id) })
      : s,
  ),
});

/**
 * A place in the flow: before a block or, in a text, before one of its paragraphs (`paragraph` may
 * be one past the last: after it). `blockId` null: the section's end.
 */
export interface Spot {
  sectionId: string;
  blockId: string | null;
  paragraph?: number;
}
const put = (section: PlanDocSection, spot: Spot, block: PlanDocBlock): PlanDocBlock[] => {
  const at = section.blocks.findIndex((b) => b.id === spot.blockId);
  const target = section.blocks[at];
  if (!target) return [...section.blocks, block];
  if (target.type !== 'text' || !spot.paragraph) return section.blocks.toSpliced(at, 0, block);
  const before = target.paragraphs.slice(0, spot.paragraph);
  const after = target.paragraphs.slice(spot.paragraph);
  return section.blocks.toSpliced(
    at,
    1,
    // A line nobody wrote on yet gives its place to what is put there.
    ...(blank(before) ? [] : [{ ...target, paragraphs: before }]),
    block,
    ...(after.length ? [textBlock(after)] : []),
  );
};
export const insertBlock = (doc: PlanDoc, spot: Spot, block: PlanDocBlock): PlanDoc =>
  mapSection(doc, spot.sectionId, (s) => tidy({ ...s, blocks: put(s, spot, block) }));

export function moveBlock(doc: PlanDoc, id: string, spot: Spot): PlanDoc {
  const from = findBlock(doc, id);
  if (!from || spot.blockId === id) return doc;
  // Taken out untidied first, so the texts around it still have the paragraphs `spot` counts.
  const without = mapSection(doc, from.section.id, (s) => ({
    ...s,
    blocks: s.blocks.toSpliced(from.index, 1),
  }));
  const moved = insertBlock(without, spot, from.block);
  return mapSection(moved, from.section.id, tidy);
}

/** One place up or down: over a paragraph or an object, and on into the next section. */
export function stepBlock(doc: PlanDoc, id: string, by: -1 | 1): PlanDoc {
  const at = findBlock(doc, id);
  if (!at) return doc;
  const { section, index } = at;
  const s = doc.sections.indexOf(section);
  const next = section.blocks[index + by];
  // The empty line every section ends with is not a place of its own.
  const passable =
    next &&
    !(
      by === 1 &&
      index + 1 === section.blocks.length - 1 &&
      next.type === 'text' &&
      blank(next.paragraphs)
    );
  if (!passable) {
    const other = doc.sections[s + by];
    if (!other) return doc;
    return moveBlock(doc, id, {
      sectionId: other.id,
      blockId: by === 1 ? (other.blocks[0]?.id ?? null) : null,
    });
  }
  if (next.type === 'text') {
    return moveBlock(doc, id, {
      sectionId: section.id,
      blockId: next.id,
      paragraph: by === 1 ? 1 : next.paragraphs.length - 1,
    });
  }
  return moveBlock(doc, id, {
    sectionId: section.id,
    blockId: by === 1 ? (section.blocks[index + 2]?.id ?? null) : next.id,
  });
}

/** The least width and height a block takes. */
export function leastSize(b: PlacedBlock): { width: number; height: number } {
  if (b.type === 'box') return { width: PLAN_DOC_LIMITS.minBox, height: 24 };
  if (b.type === 'chart') return PLAN_DOC_LIMITS.minChart;
  if (b.type === 'table')
    return { width: PLAN_DOC_LIMITS.minColumn / Math.min(...b.columns), height: 0 };
  return { width: PLAN_DOC_LIMITS.minPicture, height: PLAN_DOC_LIMITS.minPicture };
}
const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
const round = (n: number) => Math.round(n * 10) / 10;

/** The block at this distance from the left margin and this size, kept inside the margins. */
export function placeBlock<B extends PlacedBlock>(
  b: B,
  to: { x?: number; width?: number; height?: number },
): B {
  const least = leastSize(b);
  const max = PLAN_DOC_BODY;
  // Moving keeps the size; resizing keeps the left edge.
  const x = round(
    clamp(to.x ?? b.x, 0, to.x === undefined ? max.width - least.width : max.width - b.width),
  );
  const width = round(clamp(to.width ?? b.width, least.width, max.width - x));
  if (b.type === 'table') return { ...b, x, width };
  return { ...b, x, width, height: round(clamp(to.height ?? b.height, least.height, max.height)) };
}
/** A picture resized by its corner keeps its shape. */
export function resizeInShape<B extends PlacedBlock & { type: 'picture' }>(b: B, width: number): B {
  const ratio = b.height / b.width;
  const w = Math.min(width, PLAN_DOC_BODY.width - b.x, PLAN_DOC_BODY.height / ratio);
  const least = Math.max(PLAN_DOC_LIMITS.minPicture, PLAN_DOC_LIMITS.minPicture / ratio);
  const fit = Math.max(w, least);
  return placeBlock(b, { width: fit, height: fit * ratio });
}

// ---------- Tables ----------

const shares = (widths: number[]) => {
  const total = widths.reduce((n, w) => n + w, 0);
  return widths.map((w) => w / total);
};
export const addRow = (t: PlanDocTable, after: number): PlanDocTable =>
  t.rows.length >= PLAN_DOC_LIMITS.rows
    ? t
    : {
        ...t,
        rows: t.rows.toSpliced(
          after + 1,
          0,
          t.columns.map(() => ''),
        ),
      };
export const removeRow = (t: PlanDocTable, at: number): PlanDocTable =>
  t.rows.length <= 1 ? t : { ...t, rows: t.rows.toSpliced(at, 1) };
export function addColumn(t: PlanDocTable, after: number): PlanDocTable {
  const n = t.columns.length;
  if (n >= PLAN_DOC_LIMITS.columns || t.width / (n + 1) < PLAN_DOC_LIMITS.minColumn) return t;
  return {
    ...t,
    // The new column is as wide as the others are on average; all of them give room for it. Even
    // widths when one of them would become too narrow.
    ...withColumns(t, shares(t.columns.toSpliced(after + 1, 0, 1 / n))),
    rows: t.rows.map((r) => r.toSpliced(after + 1, 0, '')),
  };
}
const withColumns = (t: PlanDocTable, columns: number[]) => ({
  columns: columns.some((c) => c * t.width < PLAN_DOC_LIMITS.minColumn - 0.01)
    ? columns.map(() => 1 / columns.length)
    : columns,
});
export const removeColumn = (t: PlanDocTable, at: number): PlanDocTable =>
  t.columns.length <= 1
    ? t
    : {
        ...t,
        columns: shares(t.columns.toSpliced(at, 1)),
        rows: t.rows.map((r) => r.toSpliced(at, 1)),
      };
/** Moves the line between column `at` and the next by `dx` points. */
export function resizeColumn(t: PlanDocTable, at: number, dx: number): PlanDocTable {
  const [a, b] = [t.columns[at], t.columns[at + 1]];
  if (a === undefined || b === undefined) return t;
  const least = PLAN_DOC_LIMITS.minColumn / t.width;
  const next = clamp(a + dx / t.width, least, a + b - least);
  return { ...t, columns: t.columns.with(at, next).with(at + 1, a + b - next) };
}
export const setCell = (
  t: PlanDocTable,
  row: number,
  column: number,
  text: string,
): PlanDocTable => ({
  ...t,
  rows: t.rows.with(row, t.rows[row]!.with(column, text)),
});
