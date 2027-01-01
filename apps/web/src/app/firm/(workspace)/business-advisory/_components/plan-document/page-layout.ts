import {
  paginatePlanDoc,
  PLAN_DOC_BODY,
  PLAN_DOC_PAGE,
  PLAN_DOC_TEXT,
  PlanDocParagraphStyle,
  type PlanDocUnit,
} from '@firmivra/types';
import type { Spot } from './doc-ops';

// The document is one column of real elements over white sheets. After each change every unit (a
// paragraph, a table row, an object) is measured, `paginatePlanDoc` says where each goes, and the
// space above it is set so it lands there: the same rule breaks the PDF's pages.

/** The space between two sheets on the screen, in points. */
export const SHEET_GAP = 18;
const PAGE_STEP = PLAN_DOC_PAGE.height + SHEET_GAP;
const px = (points: number) => points / 0.75;

export interface PageLayout {
  pages: number;
  /** The page (from 1) each section starts on. */
  sections: Record<string, number>;
}

export function layOutPages(flow: HTMLElement, scale: number): PageLayout {
  const els: HTMLElement[] = [];
  const units: PlanDocUnit[] = [];
  let breakNext = false;
  for (const el of flow.querySelectorAll<HTMLElement>(
    '[data-unit], [data-flow] > *, [data-break-next]',
  )) {
    if ('breakNext' in el.dataset) {
      breakNext = true;
      continue;
    }
    const inText = 'flow' in (el.parentElement?.dataset ?? {});
    const style = PlanDocParagraphStyle.catch('p').parse(el.dataset['s']);
    els.push(el);
    units.push({
      height: (el.getBoundingClientRect().height / scale) * 0.75,
      gap: inText ? PLAN_DOC_TEXT[style].gap : Number(el.dataset['gap'] ?? 0),
      // The closing lines never start a page of their own because of a break before them.
      breakBefore: breakNext && !('end' in el.dataset),
      keepWithNext: inText ? style === 'h1' || style === 'h2' : 'keep' in el.dataset,
    });
    breakNext = false;
  }
  const { spots, pages } = paginatePlanDoc(units, PLAN_DOC_BODY.height);
  const sections: Record<string, number> = {};
  let bottom = 0;
  els.forEach((el, i) => {
    const spot = spots[i]!;
    const top = spot.page * PAGE_STEP + spot.y;
    // A table's first row moves the whole table, so its frame starts at the row.
    const moved = 'first' in el.dataset ? (el.closest<HTMLElement>('[data-block]') ?? el) : el;
    const margin = `${px(top - bottom).toFixed(2)}px`;
    if (moved.style.marginTop !== margin) moved.style.marginTop = margin;
    bottom = top + units[i]!.height;
    const section = el.closest<HTMLElement>('[data-section]')?.dataset['section'];
    if (section && !(section in sections)) sections[section] = spot.page + 1;
  });
  return { pages, sections };
}
/** The height of all sheets, in points. */
export const sheetsHeight = (pages: number) => pages * PAGE_STEP - SHEET_GAP;
export const sheetTop = (page: number) => page * PAGE_STEP;

/** Where something carried over the pages would land: the nearest place in the flow. */
export function nearestSpot(flow: HTMLElement, clientY: number): { spot: Spot; y: number } | null {
  let best: { spot: Spot; y: number } | null = null;
  const consider = (spot: Spot, y: number) => {
    if (!best || Math.abs(y - clientY) < Math.abs(best.y - clientY)) best = { spot, y };
  };
  for (const section of flow.querySelectorAll<HTMLElement>('[data-section]')) {
    const sectionId = section.dataset['section']!;
    for (const el of section.querySelectorAll<HTMLElement>('[data-block], [data-flow]')) {
      const blockId = el.dataset['block'] ?? el.dataset['blockText'] ?? null;
      if ('flow' in el.dataset)
        [...el.children].forEach((p, paragraph) =>
          consider({ sectionId, blockId, paragraph }, p.getBoundingClientRect().top),
        );
      else consider({ sectionId, blockId }, el.getBoundingClientRect().top);
    }
    consider({ sectionId, blockId: null }, section.getBoundingClientRect().bottom);
  }
  return best;
}
