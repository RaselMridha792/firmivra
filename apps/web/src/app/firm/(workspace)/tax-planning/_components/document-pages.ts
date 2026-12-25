import type { PlanDocumentLogo, PlanDocumentMargins } from '@firmivra/types';

// Tax Planning Review 3 (R02): the Word-style document view lays the plan's sections out on
// Letter pages the way Word does: a block that does not fit starts the next page, a heading stays
// with what follows it, and a strategies row that starts a page has the table's header again.

/** A US Letter page at 96 pixels to the inch. */
export const PAGE_PX = { width: 816, height: 1056 } as const;
/** The margins the Word file uses (0.5, 1 and 1.5 inches), in pixels. */
export const MARGIN_PX: Record<PlanDocumentMargins, number> = { narrow: 48, normal: 96, wide: 144 };

export interface DocLayout {
  logo: PlanDocumentLogo;
  margins: PlanDocumentMargins;
}
export const DEFAULT_LAYOUT: DocLayout = { logo: 'left', margins: 'normal' };

export const LOGO_CHOICES: { id: PlanDocumentLogo; label: string }[] = [
  { id: 'left', label: 'Left' },
  { id: 'center', label: 'Center' },
  { id: 'right', label: 'Right' },
  { id: 'none', label: 'Hide logo' },
];
export const MARGIN_CHOICES: { id: PlanDocumentMargins; label: string }[] = [
  { id: 'narrow', label: 'Narrow (0.5 in)' },
  { id: 'normal', label: 'Normal (1 in)' },
  { id: 'wide', label: 'Wide (1.5 in)' },
];

/** The layout kept in this browser, if it is a valid one; else the default. */
export function layoutOf(stored: string | null): DocLayout {
  try {
    const v = JSON.parse(stored ?? '') as Partial<DocLayout>;
    return {
      logo: LOGO_CHOICES.some((c) => c.id === v.logo) ? v.logo! : DEFAULT_LAYOUT.logo,
      margins: MARGIN_CHOICES.some((c) => c.id === v.margins) ? v.margins! : DEFAULT_LAYOUT.margins,
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export interface DocBlock {
  id: string;
  height: number;
  /** A heading: it never ends a page without what comes after it. */
  keepWithNext?: boolean;
  /** A strategies row: on a new page it is led by the table's header again. */
  row?: boolean;
}

/** The id of the repeated table header in a page's list. */
export const TABLE_HEAD = 'table-head';

/**
 * The blocks of each page, in order. `room` is the page's height inside its margins; `headHeight`
 * is the table header's, repeated before a row that starts a page. A block taller than a page
 * stands alone on its own page.
 */
export function packPages(blocks: DocBlock[], room: number, headHeight: number): string[][] {
  const pages: string[][] = [[]];
  let used = 0;
  const newPage = () => {
    pages.push([]);
    used = 0;
  };
  blocks.forEach((b, i) => {
    let page = pages[pages.length - 1]!;
    // What must go with this block on its page: the next block for a heading (and, for a
    // heading or header before a row, that row too).
    let need = b.height;
    if (b.keepWithNext) {
      const next = blocks[i + 1];
      if (next) {
        need += next.height;
        const after = blocks[i + 2];
        if (next.keepWithNext && after) need += after.height;
      }
    }
    if (page.length > 0 && used + need > room) {
      newPage();
      page = pages[pages.length - 1]!;
    }
    if (b.row && page.length === 0) {
      page.push(TABLE_HEAD);
      used += headHeight;
    }
    page.push(b.id);
    used += b.height;
  });
  return pages.filter((p) => p.length > 0);
}
