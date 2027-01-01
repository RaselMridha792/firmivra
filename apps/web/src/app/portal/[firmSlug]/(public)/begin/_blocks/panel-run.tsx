'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { panelColumns, panelRows, ROW, type Column } from './panel-columns';

/** Rows a better split must save before cards move while the form is open (about 120px). */
const SLACK = 30;

/**
 * Cards in two columns, each as tall as its own fields (PM, Dec 16): a short card no longer
 * stretches to its neighbour's height, and the cards are split between the columns so both end
 * close together (panelColumns). Each column keeps its cards in order, and the page keeps them in
 * order for reading and the keyboard; on a narrow screen they stay one column. Cards grow and
 * shrink as answers show or hide fields, so their rows are measured again whenever a card or the
 * page changes size; the card being typed in keeps its column, and the others move only when that
 * saves real space.
 */
export function PanelRun({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const cards = () =>
      [...grid.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    const set = (el: HTMLElement, name: string, value: string) => {
      if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
    };
    let previous: Column[] | undefined;
    const clear = () => {
      previous = undefined;
      for (const name of ['grid-auto-rows', 'grid-auto-flow', 'row-gap']) {
        grid.style.removeProperty(name);
      }
      for (const card of cards()) {
        card.style.removeProperty('grid-column');
        card.style.removeProperty('grid-row-end');
      }
    };
    const place = () => {
      const style = getComputedStyle(grid);
      // The class's own breakpoint says two columns; the grid's tracks can't, since a card placed
      // in column 2 makes a second track even on a phone.
      if (style.getPropertyValue('--panel-columns').trim() !== '2') {
        clear();
        return;
      }
      const gap = parseFloat(style.columnGap) || 0;
      set(grid, 'grid-auto-rows', `${String(ROW)}px`);
      set(grid, 'grid-auto-flow', 'row dense');
      set(grid, 'row-gap', '0px');
      const all = cards();
      const rows = all.map((card) => panelRows(card.getBoundingClientRect().height, gap));
      const pinned = all.findIndex((card) => card.contains(document.activeElement));
      const columns = panelColumns(rows, {
        previous,
        pinned: pinned < 0 ? undefined : pinned,
        slack: SLACK,
      });
      previous = columns;
      all.forEach((card, i) => {
        set(card, 'grid-column', String(columns[i]));
        set(card, 'grid-row-end', `span ${String(rows[i])}`);
      });
    };
    const sizes = new ResizeObserver(place);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(grid);
      for (const card of cards()) sizes.observe(card);
    };
    const added = new MutationObserver(() => {
      watch();
      place();
    });
    watch();
    place();
    added.observe(grid, { childList: true });
    return () => {
      sizes.disconnect();
      added.disconnect();
      clear();
    };
  }, []);
  return (
    <div
      ref={ref}
      data-intake-run
      className="grid min-w-0 gap-3 [--panel-columns:1] lg:col-span-2 lg:grid-cols-2 lg:items-start lg:[--panel-columns:2]"
    >
      {children}
    </div>
  );
}
