import { PLAN_DOC_BODY, PlanDoc, type PlanDocBlock, type PlanDocTable } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  addColumn,
  addRow,
  addSection,
  insertBlock,
  isPlaced,
  moveBlock,
  moveSection,
  newBox,
  newBreak,
  newChart,
  newPicture,
  newSection,
  newTable,
  paragraph,
  placeBlock,
  type PlacedBlock,
  removeBlock,
  removeColumn,
  resizeColumn,
  resizeInShape,
  setCell,
  stepBlock,
} from './doc-ops';
import { docHistory, startHistory } from './history';

/** A section whose one text has a paragraph for each word. */
const withText = (title: string, ...words: string[]) => {
  const s = newSection(title);
  const text = s.blocks[0]!;
  if (text.type === 'text') text.paragraphs = words.map((w) => paragraph(w));
  return s;
};
/** The flow in words: "a|b" for a text's paragraphs, the type for the rest. */
const flow = (doc: PlanDoc) =>
  doc.sections.map((s) =>
    s.blocks.map((b: PlanDocBlock) =>
      b.type === 'text'
        ? b.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('|')
        : b.type,
    ),
  );
const valid = (doc: PlanDoc) => PlanDoc.safeParse(doc).success;

describe('BP-05: putting things in the document', () => {
  it('puts a new object after the caret’s paragraph, the text going on under it', () => {
    const s = withText('One', 'a', 'b', 'c');
    const text = s.blocks[0]!.id;
    const doc = insertBlock(
      { sections: [s] },
      { sectionId: s.id, blockId: text, paragraph: 1 },
      newTable(),
    );
    expect(flow(doc)).toEqual([['a', 'table', 'b|c']]);
    expect(valid(doc)).toBe(true);
  });

  it('always leaves a line to write on at the end of a section', () => {
    const s = newSection('One');
    const doc = insertBlock({ sections: [s] }, { sectionId: s.id, blockId: null }, newBox());
    expect(flow(doc)).toEqual([['', 'box', '']]);
    const only = insertBlock(
      { sections: [s] },
      { sectionId: s.id, blockId: s.blocks[0]!.id, paragraph: 1 },
      newBox(),
    );
    expect(flow(only)).toEqual([['box', '']]);
  });

  it('joins the texts around an object that is taken out', () => {
    const s = withText('One', 'a', 'b');
    const box = newBox();
    const doc = insertBlock(
      { sections: [s] },
      { sectionId: s.id, blockId: s.blocks[0]!.id, paragraph: 1 },
      box,
    );
    expect(flow(removeBlock(doc, box.id))).toEqual([['a|b']]);
  });

  it('makes only what the API takes', () => {
    const picture = newPicture({ id: crypto.randomUUID(), widthPx: 4000, heightPx: 3000 });
    expect(picture.width).toBeLessThanOrEqual(PLAN_DOC_BODY.width);
    const doc = [newBox(), newTable(), newChart(), picture, newBreak()].reduce(
      (d, b) => insertBlock(d, { sectionId: d.sections[0]!.id, blockId: null }, b),
      { sections: [newSection('All')] } as PlanDoc,
    );
    expect(valid(doc)).toBe(true);
  });
});

describe('BP-05: moving things', () => {
  const start = () => {
    const [one, two] = [withText('One', 'a', 'b'), withText('Two', 'c')];
    const box = newBox();
    const doc = insertBlock({ sections: [one, two] }, { sectionId: one.id, blockId: null }, box);
    return { doc, box, one, two };
  };

  it('steps an object up over each paragraph, and down into the next section', () => {
    const { doc, box } = start();
    expect(flow(doc)[0]).toEqual(['a|b', 'box', '']);
    const up = stepBlock(doc, box.id, -1);
    expect(flow(up)[0]).toEqual(['a', 'box', 'b']);
    expect(flow(stepBlock(up, box.id, -1))[0]).toEqual(['box', 'a|b']);
    expect(flow(stepBlock(doc, box.id, 1))).toEqual([['a|b'], ['box', 'c']]);
    // At the very top there is nowhere further.
    const top = stepBlock(stepBlock(up, box.id, -1), box.id, -1);
    expect(flow(top)[0]).toEqual(['box', 'a|b']);
  });

  it('drops an object between two paragraphs of another section', () => {
    const { doc, box, two } = start();
    const moved = moveBlock(doc, box.id, {
      sectionId: two.id,
      blockId: two.blocks[0]!.id,
      paragraph: 0,
    });
    expect(flow(moved)).toEqual([['a|b'], ['box', 'c']]);
    expect(moveBlock(doc, box.id, { sectionId: two.id, blockId: box.id })).toBe(doc);
  });

  it('reorders sections, with everything in them', () => {
    const { doc, one, two } = start();
    const moved = moveSection(doc, two.id, -1);
    expect(moved.sections.map((s) => s.title)).toEqual(['Two', 'One']);
    expect(moved.sections[1]).toBe(doc.sections[0]);
    expect(moveSection(doc, one.id, -1)).toBe(doc);
    expect(addSection(doc, newSection('Mid'), one.id).sections.map((s) => s.title)).toEqual([
      'One',
      'Mid',
      'Two',
    ]);
  });
});

describe('BP-05: sizes', () => {
  it('keeps an object inside the margins, whatever is asked', () => {
    const box = newBox();
    expect(placeBlock(box, { x: 9_999 }).x).toBe(PLAN_DOC_BODY.width - box.width);
    expect(placeBlock(box, { x: -5 }).x).toBe(0);
    expect(placeBlock(box, { width: 9_999 }).width).toBe(PLAN_DOC_BODY.width);
    expect(placeBlock(box, { width: 1 }).width).toBe(144);
  });

  it('keeps a picture’s shape', () => {
    const p = newPicture({
      id: crypto.randomUUID(),
      widthPx: 400,
      heightPx: 200,
    }) as PlacedBlock & {
      type: 'picture';
    };
    const wide = resizeInShape(p, 200);
    expect([wide.width, wide.height]).toEqual([200, 100]);
    const full = resizeInShape(p, 9_999);
    expect(full.width / full.height).toBeCloseTo(2);
  });
});

describe('BP-05: tables', () => {
  const table = newTable(2, 2) as PlanDocTable;

  it('adds and removes rows and columns, the widths always filling the table', () => {
    const t = setCell(addColumn(addRow(table, 0), 0), 1, 1, 'mid');
    expect([t.rows.length, t.columns.length]).toEqual([3, 3]);
    expect(t.rows[1]).toEqual(['', 'mid', '']);
    expect(t.columns.reduce((n, c) => n + c, 0)).toBeCloseTo(1);
    const less = removeColumn(t, 0);
    expect(less.rows[1]).toEqual(['mid', '']);
    expect(less.columns.reduce((n, c) => n + c, 0)).toBeCloseTo(1);
  });

  it('moves the line between two columns, never closing one', () => {
    const t = resizeColumn(table, 0, 9_999);
    expect(t.columns[1]! * t.width).toBeCloseTo(40);
    expect(isPlaced(t)).toBe(true);
  });

  it('never makes more columns than fit', () => {
    let t = table;
    for (let i = 0; i < 20; i += 1) t = addColumn(t, 0);
    expect(t.columns.length).toBe(8);
    expect(valid({ sections: [{ ...newSection('T'), blocks: [t] }] })).toBe(true);
  });
});

describe('BP-05: undo and redo', () => {
  const add = (title: string) => (d: PlanDoc) => addSection(d, newSection(title), null);
  const titles = (h: { doc: PlanDoc }) => h.doc.sections.map((s) => s.title);

  it('goes back and forward one change at a time; a new change ends redo', () => {
    let h = startHistory({ sections: [] });
    h = docHistory(h, { type: 'change', change: add('A'), at: 0 });
    h = docHistory(h, { type: 'change', change: add('B'), at: 1 });
    h = docHistory(h, { type: 'undo' });
    expect(titles(h)).toEqual(['A']);
    expect(titles(docHistory(h, { type: 'redo' }))).toEqual(['A', 'B']);
    h = docHistory(h, { type: 'change', change: add('C'), at: 2 });
    expect(titles(docHistory(h, { type: 'redo' }))).toEqual(['A', 'C']);
  });

  it('takes typing without a pause as one step', () => {
    let h = startHistory({ sections: [] });
    for (const at of [0, 300, 600])
      h = docHistory(h, { type: 'change', change: add('x'), key: 'text', at });
    expect(h.past).toHaveLength(1);
    h = docHistory(h, { type: 'change', change: add('y'), key: 'text', at: 5_000 });
    expect(h.past).toHaveLength(2);
    // A change that changes nothing is no step.
    expect(docHistory(h, { type: 'change', change: (d) => d, at: 6_000 })).toBe(h);
  });
});
