'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { panelColumns, panelRows, ROW } from './panel-columns';

/**
 * Cards in two columns, each as tall as its own fields (PM, Dec 16): a short card no longer
 * stretches to its neighbour's height, and the next card starts right under the shorter column.
 * The page keeps the cards in their order (1, 2, 3, 4) for reading and the keyboard; on a narrow
 * screen they stay one column. Cards grow and shrink as answers show or hide fields, so their
 * rows are measured again whenever a card or the page changes size.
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
    const clear = () => {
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
      const columns = panelColumns(rows);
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
