'use client';

import { DotsThree, DotsThreeVertical } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';

export interface RowMenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

/**
 * The design's square "⋯" button and its menu. The kit's ActionMenu adds a caret and a label to
 * its button, which the design's rows don't have. Arrow keys move, Escape closes. `vertical` draws
 * "⋮", as in users-and-role.jpg.
 */
export function RowMenu({
  label,
  items,
  vertical,
  fixed = false,
}: {
  label: string;
  items: RowMenuItem[];
  vertical?: boolean;
  /**
   * Place the menu over the page (position fixed) so a scrolling list does not clip it; it closes
   * when anything scrolls.
   */
  fixed?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ top?: number; bottom?: number; right: number }>();
  const rootRef = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (event: MouseEvent) =>
      rootRef.current && !rootRef.current.contains(event.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    // Placed over the page, it closes once its button moves away. A scroll that leaves the
    // button where it was (the browser settling the page as the menu opens) keeps it open, so it
    // never closes on the click that opened it (Dashboard A3).
    const button = rootRef.current?.querySelector<HTMLElement>('button');
    const openedAt = button?.getBoundingClientRect().top;
    const scrolled = () => {
      const top = button?.getBoundingClientRect().top;
      if (openedAt === undefined || top === undefined || Math.abs(top - openedAt) > 1) {
        setOpen(false);
      }
    };
    if (fixed) window.addEventListener('scroll', scrolled, true);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', scrolled, true);
    };
  }, [open, fixed]);
  function key(event: React.KeyboardEvent) {
    const all = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (event.key === 'Escape') {
      setOpen(false);
      rootRef.current?.querySelector<HTMLElement>('button')?.focus();
    } else if (move !== undefined) {
      event.preventDefault();
      all[(move + all.length) % all.length]?.focus();
    }
  }
  return (
    <div ref={rootRef} className="relative inline-block" onKeyDown={key}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        title={label}
        onClick={(event) => {
          if (fixed) {
            const r = event.currentTarget.getBoundingClientRect();
            const right = window.innerWidth - r.right;
            // Upward when the menu (36 px a line) would run past the bottom of the window.
            const fits = r.bottom + 4 + items.length * 36 + 8 <= window.innerHeight;
            setAt(
              fits
                ? { top: r.bottom + 4, right }
                : { bottom: window.innerHeight - r.top + 4, right },
            );
          }
          setOpen(!open);
        }}
        className="inline-flex size-8 items-center justify-center rounded-lg border border-divider bg-surface text-heading hover:bg-canvas"
      >
        {vertical ? (
          <DotsThreeVertical aria-hidden weight="bold" className="size-5" />
        ) : (
          <DotsThree aria-hidden weight="bold" className="size-5" />
        )}
      </button>
      {open ? (
        <div
          id={id}
          role="menu"
          aria-label={label}
          style={fixed && at ? at : undefined}
          className={`${fixed ? 'fixed z-30' : 'absolute right-0 z-20 mt-1'} flex w-48 flex-col rounded-lg border border-divider bg-surface py-1 shadow-md`}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                // Staff Review 3 R11: the item leaves the page with the menu, so focus goes back to
                // the menu's button first. A dialog the item opens then returns focus there when
                // it closes (Escape, Cancel or Save), not to the top of the page.
                rootRef.current
                  ?.querySelector<HTMLElement>('button')
                  ?.focus({ preventScroll: true });
                setOpen(false);
                item.onSelect();
              }}
              className={`min-h-9 px-3 text-left text-sm hover:bg-canvas focus:bg-canvas ${item.danger ? 'text-danger' : 'text-text'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
