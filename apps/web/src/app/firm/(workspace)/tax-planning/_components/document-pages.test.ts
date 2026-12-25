import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, type DocBlock, TABLE_HEAD, layoutOf, packPages } from './document-pages';

// Tax Planning Review 3 (R02): the document view's pages break like Word's.
const b = (id: string, height: number, extra: Partial<DocBlock> = {}): DocBlock => ({
  id,
  height,
  ...extra,
});

describe('packPages', () => {
  it('keeps everything on one page when it fits', () => {
    expect(packPages([b('a', 100), b('b', 200)], 500, 20)).toEqual([['a', 'b']]);
  });

  it('starts a new page for a block that does not fit', () => {
    expect(packPages([b('a', 300), b('b', 300), b('c', 100)], 500, 20)).toEqual([
      ['a'],
      ['b', 'c'],
    ]);
  });

  it('never leaves a heading at the bottom of a page without what follows', () => {
    expect(
      packPages([b('a', 400), b('h', 40, { keepWithNext: true }), b('p', 100)], 500, 20),
    ).toEqual([['a'], ['h', 'p']]);
  });

  it('keeps a heading with the table header and its first row', () => {
    const pages = packPages(
      [
        b('a', 380),
        b('h', 40, { keepWithNext: true }),
        b('head', 30, { keepWithNext: true }),
        b('row-0', 60, { row: true }),
      ],
      500,
      30,
    );
    expect(pages).toEqual([['a'], ['h', 'head', 'row-0']]);
  });

  it('repeats the table header before a row that starts a page', () => {
    const rows = Array.from({ length: 6 }, (_, i) => b(`row-${i}`, 100, { row: true }));
    const pages = packPages([b('head', 30, { keepWithNext: true }), ...rows], 350, 30);
    expect(pages).toEqual([
      ['head', 'row-0', 'row-1', 'row-2'],
      [TABLE_HEAD, 'row-3', 'row-4', 'row-5'],
    ]);
  });

  it('puts a block taller than a page on its own page', () => {
    expect(packPages([b('a', 100), b('huge', 900), b('c', 50)], 500, 20)).toEqual([
      ['a'],
      ['huge'],
      ['c'],
    ]);
  });

  it('gives no empty pages', () => {
    expect(packPages([], 500, 20)).toEqual([]);
  });
});

describe('layoutOf', () => {
  it('reads a stored layout and falls back to the default for anything else', () => {
    expect(layoutOf('{"logo":"center","margins":"wide"}')).toEqual({
      logo: 'center',
      margins: 'wide',
    });
    expect(layoutOf('{"logo":"top","margins":"wide"}')).toEqual({ logo: 'left', margins: 'wide' });
    expect(layoutOf('not json')).toEqual(DEFAULT_LAYOUT);
    expect(layoutOf(null)).toEqual(DEFAULT_LAYOUT);
  });
});
