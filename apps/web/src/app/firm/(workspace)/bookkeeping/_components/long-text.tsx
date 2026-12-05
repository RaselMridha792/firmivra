'use client';

import { useId, useState } from 'react';
import { cutPoint } from './long-text-cut';

/**
 * Bookkeeping Review 3 (long notes): a note longer than about one paragraph (4–5 sentences) shows
 * its start with "Read more"; "Show less" folds it again. The button says whether the rest is
 * shown (aria-expanded) and which text it opens (aria-controls).
 */
export function LongText({ text, className }: { text: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const cut = cutPoint(text);
  if (cut === null) return <p className={className}>{text}</p>;
  return (
    <div>
      <p id={id} className={className}>
        {open ? text : `${text.slice(0, cut).trimEnd()}…`}
      </p>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="mt-1 rounded text-sm font-semibold text-link hover:underline focus-visible:outline-2 focus-visible:outline-focus"
      >
        {open ? 'Show less' : 'Read more'}
      </button>
    </div>
  );
}
