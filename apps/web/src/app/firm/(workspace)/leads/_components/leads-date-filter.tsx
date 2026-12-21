'use client';

import { Button, DateRangePicker, type DateRange } from '@firmivra/ui';
import { CalendarBlank, CaretDown } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { panelPlacement } from './date-panel';

/** Leads R2 13, in Octavia's words. */
export const REVERSED_RANGE = 'End date must be on or after the start date';

function formatDate(value: string) {
  if (!value) return '';
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return value;
  return new Intl.DateTimeFormat('en-US').format(new Date(year, month - 1, day));
}

function rangeLabel(value: DateRange) {
  if (!value.from && !value.to) return 'Date Range';
  if (value.from && value.to) return `${formatDate(value.from)} – ${formatDate(value.to)}`;
  return value.from ? `From ${formatDate(value.from)}` : `To ${formatDate(value.to)}`;
}

export function LeadsDateFilter({
  value,
  onChange,
}: {
  value: DateRange;
  onChange: (range: DateRange) => void;
}) {
  // R2 13: a reversed range is never applied; it stays in the panel with the reason until fixed,
  // so it is never mistaken for a search with no matches. Leads Review 3: the panel also stays
  // open while it is reversed (its control, Escape and a click outside leave it open), and the
  // last range that was applied stays in force.
  const [reversed, setReversed] = useState(false);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ width: number; offset: number }>();
  const boxRef = useRef<HTMLDetailsElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const close = () => {
    if (boxRef.current) boxRef.current.open = false;
  };
  /** Held open: back to the end date, where the message is. */
  const hold = () =>
    boxRef.current?.querySelector<HTMLInputElement>('input[aria-invalid]')?.focus();

  useEffect(() => {
    if (!open) return;
    let refocus: ReturnType<typeof setTimeout> | undefined;
    const outside = (event: PointerEvent) => {
      const d = boxRef.current;
      if (!d || d.contains(event.target as Node)) return;
      if (!reversed) {
        d.open = false;
        return;
      }
      // After the press has moved the focus where it landed: back to the end date.
      clearTimeout(refocus);
      refocus = setTimeout(
        () => d.querySelector<HTMLInputElement>('input[aria-invalid]')?.focus(),
        0,
      );
    };
    document.addEventListener('pointerdown', outside);
    return () => {
      clearTimeout(refocus);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open, reversed]);

  useEffect(() => {
    if (open) panelRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, place]);

  return (
    <div className="relative w-full min-w-44 flex-1 sm:w-auto sm:flex-none">
      <details
        ref={boxRef}
        className="group"
        data-testid="leads-date-filter"
        onToggle={(event) => {
          const d = event.currentTarget;
          setOpen(d.open);
          if (d.open) setPlace(panelPlacement(d.getBoundingClientRect(), window.innerWidth));
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !open) return;
          event.preventDefault();
          event.stopPropagation();
          if (reversed) return hold();
          close();
          boxRef.current?.querySelector('summary')?.focus();
        }}
      >
        <summary
          aria-label={`Date range: ${rangeLabel(value)}`}
          className="flex h-10 cursor-pointer list-none items-center gap-2 rounded-lg border border-divider bg-surface px-3 text-sm text-text hover:bg-canvas focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden"
          onClick={(event) => {
            if (open && reversed) {
              event.preventDefault();
              hold();
            }
          }}
        >
          <CalendarBlank aria-hidden weight="fill" className="size-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate">{rangeLabel(value)}</span>
          <CaretDown
            aria-hidden
            weight="bold"
            className="size-3.5 shrink-0 text-muted transition-transform group-open:rotate-180"
          />
        </summary>
        <div
          ref={panelRef}
          data-testid="leads-date-panel"
          className="absolute top-full left-0 z-30 mt-2 w-[min(28rem,calc(100vw-2rem))] scroll-my-4 rounded-xl border border-divider bg-surface p-4 shadow-lg max-sm:[&_fieldset>div]:flex-col sm:[&_[role=alert]]:ml-[calc(50%+0.25rem)]"
          style={place ? { width: place.width, left: place.offset } : undefined}
        >
          <DateRangePicker
            label="Date Range"
            value={value}
            onChange={onChange}
            strict
            reversedMessage={REVERSED_RANGE}
            onReversedChange={setReversed}
          />
          <div className="mt-3 flex justify-end">
            <Button
              variant="secondary"
              className="min-h-9 px-3 py-1"
              disabled={reversed}
              onClick={close}
            >
              Done
            </Button>
          </div>
        </div>
      </details>
    </div>
  );
}
