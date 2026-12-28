'use client';

import { X } from '@phosphor-icons/react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import puzzle from './art/puzzle.webp';

/** One benefit per piece, word for word from the design, with the piece's place on the art. */
const PIECES = [
  {
    label: 'Client relationships',
    title: 'Keep client relationships connected',
    copy: 'Bring client details and relationship context together, so the next conversation starts with a clearer picture.',
    box: 'left-[12%] top-[26%] h-[26%] w-[26%]',
  },
  {
    label: 'Documents',
    title: 'Put documents in context',
    copy: 'Organize documents alongside the client work they support, instead of treating every file as a separate thread.',
    box: 'left-[38%] top-[25%] h-[26%] w-[26%]',
  },
  {
    label: 'Tasks',
    title: 'Turn plans into clear next steps',
    copy: 'Keep tasks and responsibilities in view, helping your firm follow the work from start to finish.',
    box: 'left-[66%] top-[24%] h-[26%] w-[24%]',
  },
  {
    label: 'Appointments',
    title: 'Connect appointments to the work',
    copy: 'Bring scheduling into the client journey, with a clearer view of what comes next.',
    box: 'left-[10%] top-[53%] h-[29%] w-[27%]',
  },
  {
    label: 'Invoicing and payments',
    title: 'Connect service to invoicing',
    copy: 'Bring invoicing and payment tracking into the service workflow, with less context scattered between steps.',
    box: 'left-[38%] top-[55%] h-[29%] w-[28%]',
  },
  {
    label: 'Connected overview',
    title: 'See the connected picture',
    copy: 'Connect your client work, documents, tasks and appointments in a firm-centered overview.',
    box: 'left-[71%] top-[57%] h-[29%] w-[24%]',
  },
] as const;

/** The six-piece puzzle in the About hero: each piece opens one benefit. */
export function AboutPuzzle() {
  const [active, setActive] = useState<number | null>(null);
  const pieceButtonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const piece = active === null ? null : PIECES[active];

  function close() {
    if (active !== null) pieceButtonsRef.current[active]?.focus();
    setActive(null);
  }

  useEffect(() => {
    if (active === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        pieceButtonsRef.current[active]?.focus();
        setActive(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);

  return (
    <figure className="relative mx-auto w-full max-w-lg">
      <div role="group" aria-labelledby="about-puzzle-title" className="relative">
        <span id="about-puzzle-title" className="sr-only">
          Explore connected work
        </span>
        <Image
          src={puzzle}
          alt="Six interlocking puzzle pieces in the colors of SoloFirm, SoloFirm Pro, DuoFirm, TeamFirm, GrowFirm and ScaleFirm fit into one connected whole."
          priority
          sizes="(min-width: 1024px) 32rem, 100vw"
          className="h-auto w-full"
        />
        {PIECES.map((p, i) => (
          <button
            key={p.label}
            ref={(el) => {
              pieceButtonsRef.current[i] = el;
            }}
            type="button"
            aria-expanded={active === i}
            aria-controls="puzzle-benefit"
            onClick={() => setActive(active === i ? null : i)}
            className={`absolute ${p.box} rounded-xl transition hover:bg-white/10 focus-visible:outline-white ${active === i ? 'bg-white/15 ring-2 ring-white' : ''}`}
          >
            <span className="sr-only">{p.label}</span>
          </button>
        ))}
      </div>
      <figcaption className="-mt-6 text-center text-sm text-white/85">
        Tap a piece. See how your work connects.
      </figcaption>
      <div
        id="puzzle-benefit"
        role="region"
        aria-label="Connected work benefit"
        aria-live="polite"
        hidden={piece === null}
        className="relative mx-auto mt-4 max-w-md rounded-xl bg-surface p-6 pr-12 text-left shadow-lg"
      >
        {piece && (
          <>
            <button
              type="button"
              onClick={close}
              aria-label="Close benefit"
              className="absolute top-3 right-3 inline-flex size-9 items-center justify-center rounded-lg text-heading hover:bg-subtle"
            >
              <X size={18} weight="bold" aria-hidden />
            </button>
            <h2 className="text-2xl font-extrabold text-heading sm:text-3xl">{piece.title}</h2>
            <p className="mt-3 text-sm leading-relaxed text-text">{piece.copy}</p>
          </>
        )}
      </div>
    </figure>
  );
}
