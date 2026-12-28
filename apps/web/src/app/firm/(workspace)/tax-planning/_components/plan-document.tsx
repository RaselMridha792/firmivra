'use client';

import {
  ApiRequestError,
  DEFAULT_PLAN_LAYOUT,
  PLAN_LAYOUT_LIMITS,
  PLAN_LAYOUT_PICTURE_TYPES,
  PlanLayout,
  type PlanLayoutBox,
  type PlanLayoutPicture,
  type PlanLayoutView,
  type PlanWordDocument,
  planDocumentTexts,
  planLayoutBytes,
  type PlanDocumentTexts,
} from '@firmivra/types';
import { Input, Select, Textarea, Toast } from '@firmivra/ui';
import {
  ArrowLeft,
  DownloadSimple,
  FileDoc,
  ImageSquare,
  PencilSimple,
  TextT,
  Trash,
} from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  type CSSProperties,
  Fragment,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { LeaveGuard } from '../../../../../components/leave-guard';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { saveBytes } from '../../../../../lib/save-file';
import { uploadImage } from '../../../../../lib/upload';
import {
  LOGO_CHOICES,
  MARGIN_CHOICES,
  MARGIN_PX,
  PAGE_PX,
  TABLE_HEAD,
  type DocBlock,
  packPages,
} from './document-pages';
import {
  TEXT_FIELDS,
  newBox,
  newPicture,
  placeBox,
  placePicture,
  resizePicture,
  sameLayout,
  shownPage,
  toPt,
  toPx,
  withText,
} from './document-layout';
import { noteOf } from './client-plan';
import { PlanPdfButtons, usePlanPdf } from './plan-pdf';
import { stepHref } from './plan-progress';
import {
  CLIENT_NOTE_MAX,
  TP_KEY,
  card,
  money,
  outlined,
  planError,
  primary,
  quiet,
  subtle,
  useWhen,
} from './tp-shared';

/**
 * Tax Planning Review 3 (R02): the plan's Word-style document view. The guided builder stays
 * where the plan is made; this view reads the plan's client-facing sections from it (the same
 * as the PDF, nothing typed again) and lays them out on Letter pages like Word. Staff edit the
 * document here (Edit document): its title and note (the plan's own name and note for the client,
 * changed in the plan by the same save), its headings and "Prepared for" line, text boxes and
 * pictures placed on a page, the logo's place and the margins. The layout is saved with the plan
 * for every staff member (the working copy) until the plan is finalized: from then on it changes
 * only through Revise, like the rest of the plan. A kept version keeps the layout it had. Download
 * Word and the PDF use the saved layout. Nothing here is sent to the client.
 */

/** The page's width on screen: the whole Letter page, or smaller to fit a phone. */
function useScale(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The observer reports the size once at the start, then on each change.
    const fit = () => setScale(Math.min(1, el.clientWidth / PAGE_PX.width));
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, scale];
}

const hex = (c: string | null) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined);
const dayOf = (d: string) =>
  new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
const inches = (points: number) => String(Math.round((points / 72) * 100) / 100);

/** The label every page carries. */
const labelOf = (d: PlanWordDocument) =>
  d.workingCopy
    ? 'Working copy (not the sent version)'
    : d.draft
      ? 'Draft'
      : `Version ${d.version}`;

/** The plan's sections as page blocks, in reading order, with the document's text. */
function blocksOf(
  d: PlanWordDocument,
  layout: PlanLayout,
  texts: PlanDocumentTexts,
): { block: Omit<DocBlock, 'height'>; node: ReactNode }[] {
  const accent = hex(d.brandColor);
  const align =
    layout.logo === 'center' ? 'text-center' : layout.logo === 'right' ? 'text-right' : 'text-left';
  const heading = (id: string, text: string) => ({
    block: { id, keepWithNext: true },
    node: (
      <h3
        className="border-b-2 border-heading pb-1 pt-5 text-base font-bold text-heading"
        style={accent ? { borderColor: accent } : undefined}
        data-testid={`doc-${id}`}
      >
        {text}
      </h3>
    ),
  });
  const unkept = d.workingCopy ? 'Working copy' : 'Draft';
  const out: { block: Omit<DocBlock, 'height'>; node: ReactNode }[] = [];
  const showLogo = d.logo !== null && layout.logo !== 'none';
  if (showLogo)
    out.push({
      block: { id: 'logo' },
      node: (
        <div className={align} data-testid="doc-logo" data-place={layout.logo}>
          {/* A data URL from the API: the firm's own logo file. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={d.logo!}
            alt={`${d.firmName} logo`}
            className="inline-block max-h-14 max-w-52 object-contain"
          />
        </div>
      ),
    });
  out.push({
    block: { id: 'firm' },
    node: (
      <p
        className={`${align} pb-4 ${showLogo ? 'text-sm text-muted' : 'text-xl font-bold text-heading'}`}
        style={!showLogo && accent ? { color: accent } : undefined}
        data-testid="doc-firm"
      >
        {d.firmName}
      </p>
    ),
  });
  out.push({
    block: { id: 'title' },
    node: (
      <div className="pb-3">
        <p className="text-xs font-bold tracking-wide text-heading">TAX PLAN</p>
        <h2 className="break-words text-3xl font-bold text-text" data-testid="doc-title">
          {texts.title}
        </h2>
        <p className="break-words pt-1 text-base text-text" data-testid="doc-prepared">
          {texts.preparedFor}
        </p>
      </div>
    ),
  });
  out.push({
    block: { id: 'facts' },
    node: (
      <dl className="grid grid-cols-3 gap-2 bg-subtle p-3" data-testid="doc-facts">
        {(
          [
            ['Tax year', String(d.taxYear), false],
            ['Version', d.draft ? unkept : String(d.version), d.draft],
            [d.draft ? `${unkept} as of` : 'Date', dayOf(d.date), false],
          ] as const
        ).map(([name, value, red]) => (
          <div key={name}>
            <dt className="text-xs font-bold text-muted">{name}</dt>
            <dd className={`text-base font-bold ${red ? 'text-danger' : 'text-text'}`}>{value}</dd>
          </div>
        ))}
      </dl>
    ),
  });
  if (d.draft)
    out.push({
      block: { id: 'draft' },
      node: (
        <p className="pt-3 text-sm font-bold text-danger" data-testid="doc-draft">
          {d.workingCopy
            ? `Working copy (not the sent version): this plan is closed, and this copy shows it as it stands now. ${
                d.finalVersion === null
                  ? 'No final version was kept.'
                  : `The final PDF is Version ${d.finalVersion} in the plan's Version History.`
              }`
            : 'Draft: this plan has not been finalized. It may change before it is final.'}
        </p>
      ),
    });
  if (texts.notes) {
    out.push(heading('notes-h', texts.notesHeading));
    texts.notes.split(/\r?\n/).forEach((line, i) =>
      out.push({
        block: { id: `note-${i}` },
        node: (
          <p className="min-h-5 break-words pt-2 text-sm text-text" data-testid="doc-note">
            {line}
          </p>
        ),
      }),
    );
  }
  out.push(heading('strategies-h', texts.strategiesHeading));
  if (d.strategies.length === 0) {
    out.push({
      block: { id: 'no-strategies' },
      node: <p className="pt-2 text-sm text-muted">This plan lists no strategies.</p>,
    });
  } else {
    out.push({ block: { id: 'head', keepWithNext: true }, node: <TableHead /> });
    d.strategies.forEach((s, i) =>
      out.push({
        block: { id: `row-${i}`, row: true },
        node: (
          <div
            className={`grid grid-cols-[1fr_8rem_9rem] gap-2 px-2 py-2 text-sm ${i % 2 ? 'bg-subtle' : ''}`}
            data-testid="doc-row"
          >
            <span className="min-w-0 break-words text-text">{s.name}</span>
            <span className="text-muted">{s.category}</span>
            <span className={`text-right ${s.estimateCents === null ? 'text-muted' : 'text-text'}`}>
              {s.estimateCents === null ? 'Not estimated' : money(s.estimateCents)}
            </span>
          </div>
        ),
      }),
    );
    if (d.projectedSavingsCents !== null)
      out.push({
        block: { id: 'total', row: true },
        node: (
          <div
            className="grid grid-cols-[1fr_9rem] gap-2 border-t border-heading px-2 py-2 text-base font-bold text-text"
            data-testid="doc-total"
          >
            <span>Projected savings (estimated)</span>
            <span className="text-right">{money(d.projectedSavingsCents)}</span>
          </div>
        ),
      });
  }
  out.push(heading('important-h', texts.importantHeading));
  out.push({
    block: { id: 'disclaimer' },
    node: <p className="whitespace-pre-wrap pt-2 text-xs text-muted">{d.disclaimer}</p>,
  });
  return out;
}

function TableHead() {
  return (
    <div className="grid grid-cols-[1fr_8rem_9rem] gap-2 border-b border-heading px-2 pb-1 pt-3 text-xs font-bold text-heading">
      <span>Strategy</span>
      <span>Category</span>
      <span className="text-right">Estimated savings</span>
    </div>
  );
}

/** The plan on Letter pages, laid out like Word, with what is placed on each page over it. */
function Pages({
  doc,
  layout,
  texts,
  onPageCount,
  overlay,
}: {
  doc: PlanWordDocument;
  layout: PlanLayout;
  texts: PlanDocumentTexts;
  onPageCount: (pages: number) => void;
  /** What is placed on page `page` of `pages`, drawn at `scale` (smaller on a phone). */
  overlay: (page: number, pages: number, scale: number) => ReactNode;
}) {
  const measureRef = useRef<HTMLDivElement>(null);
  const [boxRef, scale] = useScale();
  const [pages, setPages] = useState<string[][]>([]);
  const margin = MARGIN_PX[layout.margins];
  const room = PAGE_PX.height - margin * 2;
  const blocks = blocksOf(doc, layout, texts);
  const byId = new Map(blocks.map((b) => [b.block.id, b]));
  // What moves the text: the plan, the changed text, the logo and the margins (never a box).
  const signature = `${JSON.stringify(doc)}|${JSON.stringify(texts)}|${layout.logo}|${layout.margins}`;

  useLayoutEffect(() => {
    const root = measureRef.current;
    if (!root) return;
    const lay = () => {
      const heights = new Map<string, number>();
      root.querySelectorAll<HTMLElement>('[data-block]').forEach((el) => {
        heights.set(el.dataset['block']!, el.offsetHeight);
      });
      setPages(
        packPages(
          blocks.map((b) => ({ ...b.block, height: heights.get(b.block.id) ?? 0 })),
          room,
          heights.get(TABLE_HEAD) ?? 0,
        ),
      );
    };
    lay();
    // Again once the fonts are in, when the lines settle.
    void document.fonts?.ready.then(lay);
    // eslint-disable-next-line react-hooks/exhaustive-deps, @eslint-react/exhaustive-deps -- the blocks are made from doc and layout, which the signature holds
  }, [signature, room]);
  useEffect(() => onPageCount(Math.max(pages.length, 1)), [pages.length, onPageCount]);

  const label = labelOf(doc);
  const page: CSSProperties = {
    width: PAGE_PX.width,
    height: PAGE_PX.height,
    padding: margin,
    transform: `scale(${scale})`,
    transformOrigin: 'top left',
  };
  return (
    <div ref={boxRef} className="flex min-w-0 flex-col items-center gap-4" data-testid="doc-pages">
      {/* Each block once at the page's width, out of sight, to measure it. */}
      <div aria-hidden className="pointer-events-none relative h-0 w-full overflow-hidden">
        <div
          ref={measureRef}
          className="invisible absolute left-0 top-0"
          style={{ width: PAGE_PX.width - margin * 2 }}
        >
          <div data-block={TABLE_HEAD}>
            <TableHead />
          </div>
          {blocks.map((b) => (
            <div key={b.block.id} data-block={b.block.id}>
              {b.node}
            </div>
          ))}
        </div>
      </div>
      {pages.map((ids, n) => (
        // Clipped, not a scroll box: focusing a text box on a page drawn smaller (a phone) must
        // never scroll the page inside its frame.
        <div
          key={ids.find((id) => id !== TABLE_HEAD) ?? TABLE_HEAD}
          className="overflow-clip shadow-md"
          style={{ width: PAGE_PX.width * scale, height: PAGE_PX.height * scale }}
        >
          <article
            className="relative bg-surface text-text"
            style={page}
            aria-label={`Page ${n + 1} of ${pages.length}`}
            data-testid="doc-page"
            data-margins={layout.margins}
          >
            <p
              className={`absolute right-0 top-0 border-t-4 border-heading pt-2 text-right text-xs ${doc.draft ? 'font-bold text-danger' : 'text-muted'}`}
              style={{
                left: 0,
                paddingLeft: margin,
                paddingRight: margin,
                ...(hex(doc.brandColor) ? { borderColor: hex(doc.brandColor) } : {}),
              }}
              data-testid="doc-page-label"
            >
              {label.toUpperCase()}
            </p>
            <div>
              {ids.map((id) =>
                id === TABLE_HEAD ? (
                  <TableHead key={id} />
                ) : (
                  <div key={id}>{byId.get(id)?.node}</div>
                ),
              )}
            </div>
            <footer
              className="absolute bottom-0 left-0 right-0 flex justify-between gap-4 pb-6 text-xs text-muted"
              style={{ paddingLeft: margin, paddingRight: margin }}
            >
              <span className="min-w-0 truncate border-t border-border pt-1">
                {doc.firmName} - {doc.planName} - Tax year {doc.taxYear} - {label}
              </span>
              <span className="shrink-0 border-t border-border pt-1" data-testid="doc-page-count">
                Page {n + 1} of {pages.length}
              </span>
            </footer>
            {overlay(n + 1, pages.length, scale)}
          </article>
        </div>
      ))}
    </div>
  );
}

/**
 * A handle that moves or sizes a box or a picture by dragging: it reports how far, in points,
 * from where the drag began (the page may be drawn smaller on a phone: `scale`).
 */
function DragHandle({
  scale,
  label,
  onStart,
  onDrag,
  className,
  children,
}: {
  scale: number;
  label: string;
  onStart: () => void;
  onDrag: (dx: number, dy: number) => void;
  className: string;
  children?: ReactNode;
}) {
  const originRef = useRef<{ x: number; y: number } | null>(null);
  const end = () => {
    originRef.current = null;
  };
  return (
    <div
      aria-label={label}
      title={label}
      className={`touch-none select-none ${className}`}
      onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        originRef.current = { x: e.clientX, y: e.clientY };
        onStart();
      }}
      onPointerMove={(e) => {
        const o = originRef.current;
        if (o) onDrag(toPt((e.clientX - o.x) / scale), toPt((e.clientY - o.y) / scale));
      }}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {children}
    </div>
  );
}

/** A picture's file as a URL to show: the one just chosen, or the saved one from the API. */
function usePictureUrl(planId: string, pictureId: string, local: string | undefined) {
  const file = useQuery({
    queryKey: [...TP_KEY, 'picture', planId, pictureId],
    queryFn: () => api.taxPlanning.planPicture(planId, pictureId),
    enabled: local === undefined,
    staleTime: Infinity,
  });
  // A data URL, not an object URL: nothing to revoke, so a remount (React StrictMode in dev)
  // can never leave the picture pointing at a URL that was already released.
  const url = useMemo(
    () => (file.data ? dataUrl(file.data.type, file.data.bytes) : undefined),
    [file.data],
  );
  return { url: local ?? url, failed: local === undefined && file.isError };
}

function dataUrl(type: string, view: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < view.length; i += CHUNK) {
    binary += String.fromCharCode(...view.subarray(i, i + CHUNK));
  }
  return `data:${type};base64,${btoa(binary)}`;
}

function PictureView({
  planId,
  picture,
  local,
  editing,
  selected,
  scale,
  onSelect,
  onChange,
}: {
  planId: string;
  picture: PlanLayoutPicture;
  local: string | undefined;
  editing: boolean;
  selected: boolean;
  scale: number;
  onSelect: () => void;
  onChange: (next: PlanLayoutPicture) => void;
}) {
  const { url, failed } = usePictureUrl(planId, picture.id, local);
  const startRef = useRef(picture);
  const style: CSSProperties = {
    left: toPx(picture.x),
    top: toPx(picture.y),
    width: toPx(picture.width),
    height: toPx(picture.height),
  };
  const frame = editing
    ? `outline outline-2 ${selected ? 'outline-focus' : 'outline-dashed outline-border'}`
    : '';
  return (
    <div
      className={`absolute ${frame}`}
      style={style}
      data-testid="doc-picture"
      data-page={picture.page}
      onPointerDown={editing ? onSelect : undefined}
    >
      {url ? (
        // A blob URL of the firm's own picture file (no next/image for a local file).
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Picture in the document" className="size-full object-fill" />
      ) : (
        <span className="flex size-full items-center justify-center bg-subtle text-xs text-muted">
          {failed ? 'The picture could not be loaded.' : 'Loading…'}
        </span>
      )}
      {editing ? (
        <>
          {/* For the keyboard: selecting it opens its place and size, set there exactly. */}
          <button
            type="button"
            aria-label="Select the picture"
            aria-pressed={selected}
            className="absolute inset-0"
            onFocus={onSelect}
            onClick={onSelect}
          />
          <DragHandle
            scale={scale}
            label="Move the picture"
            className="absolute inset-0 cursor-move"
            onStart={() => {
              startRef.current = picture;
              onSelect();
            }}
            onDrag={(dx, dy) =>
              onChange(
                placePicture({
                  ...startRef.current,
                  x: startRef.current.x + dx,
                  y: startRef.current.y + dy,
                }),
              )
            }
          />
          <DragHandle
            scale={scale}
            label="Resize the picture"
            className="absolute -bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm bg-action"
            onStart={() => {
              startRef.current = picture;
              onSelect();
            }}
            onDrag={(dx) => onChange(resizePicture(startRef.current, startRef.current.width + dx))}
          />
        </>
      ) : null}
    </div>
  );
}

function BoxView({
  box,
  editing,
  selected,
  scale,
  onSelect,
  onChange,
}: {
  box: PlanLayoutBox;
  editing: boolean;
  selected: boolean;
  scale: number;
  onSelect: () => void;
  onChange: (next: PlanLayoutBox) => void;
}) {
  const startRef = useRef(box);
  const style: CSSProperties = { left: toPx(box.x), top: toPx(box.y), width: toPx(box.width) };
  if (!editing)
    return (
      <p
        className="absolute whitespace-pre-wrap break-words p-1 text-sm text-text"
        style={style}
        data-testid="doc-box"
        data-page={box.page}
      >
        {box.text}
      </p>
    );
  return (
    <div
      className={`absolute bg-surface outline outline-2 ${selected ? 'outline-focus' : 'outline-dashed outline-border'}`}
      style={style}
      data-testid="doc-box"
      data-page={box.page}
      onPointerDown={onSelect}
    >
      <DragHandle
        scale={scale}
        label="Move the text box"
        className="flex h-3 cursor-move items-center justify-center bg-accent-soft"
        onStart={() => {
          startRef.current = box;
          onSelect();
        }}
        onDrag={(dx, dy) =>
          onChange(
            placeBox({
              ...startRef.current,
              x: startRef.current.x + dx,
              y: startRef.current.y + dy,
            }),
          )
        }
      />
      <textarea
        aria-label="Text box text"
        value={box.text}
        maxLength={PLAN_LAYOUT_LIMITS.boxChars}
        rows={Math.max(2, box.text.split('\n').length)}
        onFocus={onSelect}
        onChange={(e) => onChange({ ...box, text: e.target.value })}
        className="block w-full resize-none bg-transparent p-1 text-sm text-text focus:outline-none"
        data-testid="doc-box-text"
      />
      <DragHandle
        scale={scale}
        label="Change the text box's width"
        className="absolute -right-1.5 top-1/2 h-6 w-3 -translate-y-1/2 cursor-ew-resize rounded-sm bg-action"
        onStart={() => {
          startRef.current = box;
          onSelect();
        }}
        onDrag={(dx) =>
          onChange(placeBox({ ...startRef.current, width: startRef.current.width + dx }))
        }
      />
    </div>
  );
}

/** Where the selected box or picture sits, in inches, for the keyboard and exact placing. */
function PlacePanel({
  kind,
  item,
  pages,
  onChange,
  onRemove,
  onDone,
}: {
  kind: 'box' | 'picture';
  item: PlanLayoutBox | PlanLayoutPicture;
  pages: number;
  onChange: (next: { page?: number; x?: number; y?: number; width?: number }) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const name = kind === 'box' ? 'text box' : 'picture';
  const count = Math.min(PLAN_LAYOUT_LIMITS.pages, Math.max(pages, item.page));
  const number = (label: string, value: number, set: (points: number) => void) => (
    <Input
      label={label}
      type="number"
      step="0.05"
      min="0"
      value={inches(value)}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (e.target.value !== '' && Number.isFinite(n)) set(n * 72);
      }}
    />
  );
  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-divider p-3"
      data-testid="doc-place"
      aria-label={`Selected ${name}`}
      role="group"
    >
      <p className="text-sm font-semibold text-heading">Selected {name}</p>
      <div className="grid gap-3 sm:grid-cols-4">
        <Select
          label="Page"
          value={String(item.page)}
          onChange={(e) => onChange({ page: Number(e.target.value) })}
          options={Array.from({ length: count }, (_, i) => ({
            value: String(i + 1),
            label: `Page ${i + 1}`,
          }))}
        />
        {number('From left (in)', item.x, (x) => onChange({ x }))}
        {number('From top (in)', item.y, (y) => onChange({ y }))}
        {number('Width (in)', item.width, (width) => onChange({ width }))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={subtle} onClick={onDone}>
          Done
        </button>
        <button type="button" className={subtle} onClick={onRemove} data-testid="doc-remove">
          <Trash aria-hidden weight="bold" className="size-4" /> Remove {name}
        </button>
      </div>
    </div>
  );
}

const PICTURE_ERRORS: Record<string, string> = {
  FILE_TYPE_NOT_ALLOWED: 'Choose a PNG or JPEG picture.',
  FILE_TOO_LARGE: 'Choose a picture of at most 5 MB.',
  FILE_EMPTY: 'That file is empty. Choose another picture.',
};

/** What staff are changing, and what it was when they began (its etags go back with the save). */
type Draft = { layout: PlanLayout; name: string; clientNotes: string; base: PlanLayoutView };

/** The plan's own fields staff changed in the document. */
const planChanges = (d: Draft) => {
  const was = d.base.plan;
  return {
    ...(was && d.name.trim() !== was.name ? { name: d.name.trim() } : {}),
    ...(was && noteOf(d.clientNotes) !== noteOf(was.clientNotes)
      ? { clientNotes: noteOf(d.clientNotes) }
      : {}),
  };
};

/** The document of one plan version (or the plan as it is now), with its saved layout. */
function DocumentWorkspace({
  planId,
  version,
  versionSelect,
}: {
  planId: string;
  version: number | undefined;
  /** The choice of version; it waits while the document is being edited. */
  versionSelect: (editing: boolean) => ReactNode;
}) {
  const qc = useQueryClient();
  const when = useWhen();
  const plan = useApiQuery([...TP_KEY, 'plan', planId], () => api.taxPlanning.plan(planId));
  const doc = useApiQuery([...TP_KEY, 'document', planId, version ?? 'now', plan.data?.etag], () =>
    api.taxPlanning.planDocument(planId, version),
  );
  const layoutKey = [...TP_KEY, 'layout', planId, version ?? 'now'];
  const view = useApiQuery(layoutKey, () => api.taxPlanning.planLayout(planId, version));
  const [draft, setDraft] = useState<Draft | null>(null);
  // Someone else saved since the editing began: staff choose whose document stays.
  const [conflict, setConflict] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [pageCount, setPageCount] = useState(1);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [busy, setBusy] = useState<'save' | 'word' | 'picture' | null>(null);
  const pictureInputRef = useRef<HTMLInputElement>(null);
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const pdf = usePlanPdf(planId, notice);
  const back = stepHref(planId, 5);

  const layout = draft?.layout ?? view.data?.layout ?? DEFAULT_PLAN_LAYOUT;
  const editing = draft !== null;
  const dirty =
    draft !== null &&
    (!sameLayout(draft.layout, draft.base.layout) || Object.keys(planChanges(draft)).length > 0);
  // The document as it will read: the title and the note being written, over the plan's.
  const shown =
    doc.data && draft
      ? { ...doc.data, planName: draft.name, clientNotes: noteOf(draft.clientNotes) }
      : doc.data;
  const texts = shown ? planDocumentTexts(shown, layout.texts) : null;
  const plainTexts = shown ? planDocumentTexts(shown) : null;

  // The object URLs of pictures chosen here go when the view does.
  const localRef = useRef(local);
  useEffect(() => {
    localRef.current = local;
  }, [local]);
  useEffect(() => () => Object.values(localRef.current).forEach((u) => URL.revokeObjectURL(u)), []);
  // Leaving with unsaved changes asks first (LeaveGuard).
  useUnsavedChanges(dirty);

  const change = (next: (l: PlanLayout) => PlanLayout) =>
    setDraft((d) => d && { ...d, layout: next(d.layout) });
  const changeBox = (box: PlanLayoutBox) =>
    change((l) => ({ ...l, boxes: l.boxes.map((b) => (b.id === box.id ? box : b)) }));
  const changePicture = (picture: PlanLayoutPicture) =>
    change((l) => ({
      ...l,
      pictures: l.pictures.map((p) => (p.id === picture.id ? picture : p)),
    }));
  /** A new box or picture starts on the first page; staff move it from there. */
  const FIRST_PAGE = 1;

  const addBox = () => {
    if (layout.boxes.length >= PLAN_LAYOUT_LIMITS.boxes)
      return notice(`A document takes at most ${PLAN_LAYOUT_LIMITS.boxes} text boxes.`, 'error');
    const box = newBox(crypto.randomUUID(), FIRST_PAGE);
    change((l) => ({ ...l, boxes: [...l.boxes, box] }));
    setSelected(box.id);
  };
  const addPicture = async (file: File) => {
    if (layout.pictures.length >= PLAN_LAYOUT_LIMITS.pictures)
      return notice(`A document takes at most ${PLAN_LAYOUT_LIMITS.pictures} pictures.`, 'error');
    setBusy('picture');
    try {
      const stored = await uploadImage(file, {
        contentTypes: PLAN_LAYOUT_PICTURE_TYPES,
        maxBytes: PLAN_LAYOUT_LIMITS.pictureMaxBytes,
        start: (body) => api.taxPlanning.createPlanPictureUpload(planId, body),
        finish: (uploadToken) => api.taxPlanning.confirmPlanPictureUpload(planId, { uploadToken }),
      });
      const url = URL.createObjectURL(file);
      setLocal((m) => ({ ...m, [stored.id]: url }));
      const picture = newPicture(stored, FIRST_PAGE);
      change((l) => ({ ...l, pictures: [...l.pictures, picture] }));
      setSelected(picture.id);
    } catch (e) {
      notice(`The picture could not be added. ${errorMessage(e, PICTURE_ERRORS)}`, 'error');
    } finally {
      setBusy(null);
    }
  };
  const remove = (id: string) => {
    change((l) => ({
      ...l,
      boxes: l.boxes.filter((b) => b.id !== id),
      pictures: l.pictures.filter((p) => p.id !== id),
    }));
    setSelected(null);
  };
  const edit = (from: PlanLayoutView) => {
    if (!from.plan) return;
    setDraft({
      layout: from.layout,
      name: from.plan.name,
      clientNotes: from.plan.clientNotes ?? '',
      base: from,
    });
  };
  /** Ends the editing and shows what the plan keeps (Cancel, or the other person's version). */
  const cancel = () => {
    setDraft(null);
    setSelected(null);
    setConflict(false);
    void qc.invalidateQueries({ queryKey: [...TP_KEY] });
  };
  /** Saves over `over`: what the editing began from, or knowingly what someone saved since. */
  const save = async (over?: PlanLayoutView) => {
    if (!draft || busy) return;
    if (!draft.name.trim())
      return notice('The document could not be saved. Title: Write the title.', 'error');
    const base = over ?? draft.base;
    const checked = PlanLayout.safeParse(draft.layout);
    if (!checked.success) {
      const issue = checked.error.issues[0]!;
      const field = TEXT_FIELDS.find((f) => issue.path[0] === 'texts' && issue.path[1] === f.key);
      return notice(
        `The document could not be saved. ${field ? `${field.label}: ` : ''}${issue.message}.`,
        'error',
      );
    }
    if (planLayoutBytes(checked.data) > PLAN_LAYOUT_LIMITS.maxBytes)
      return notice(
        `The document is too large to save (at most ${PLAN_LAYOUT_LIMITS.maxBytes / 1024} KB). Shorten the text or remove some text boxes.`,
        'error',
      );
    setBusy('save');
    try {
      const next = await api.taxPlanning.savePlanLayout(planId, {
        etag: base.etag,
        layout: checked.data,
        ...(base.plan && Object.keys(planChanges(draft)).length > 0
          ? { plan: { etag: base.plan.etag, ...planChanges(draft) } }
          : {}),
      });
      qc.setQueryData<PlanLayoutView>(layoutKey, next);
      setDraft(null);
      setSelected(null);
      setConflict(false);
      // The plan changed with it: its name, its note and what every other view shows of it. Saved is
      // said once that is read again: the plan builder, opened before, would act on the old plan and
      // be refused ("Someone saved this after you opened it").
      await qc.invalidateQueries({ queryKey: [...TP_KEY] });
      notice(
        'Saved. Every staff member sees this layout, and Download Word and the PDF use it. Nothing was sent to the client.',
        'success',
      );
    } catch (e) {
      // Nothing is lost: the changes stay here, and staff choose.
      if (e instanceof ApiRequestError && e.code === 'SAVE_CONFLICT') setConflict(true);
      else notice(`The document could not be saved. ${planError(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };
  const overwrite = async () => {
    try {
      await save(await api.taxPlanning.planLayout(planId));
    } catch (e) {
      notice(`The document could not be saved. ${planError(e)}`, 'error');
    }
  };
  const downloadWord = async () => {
    if (busy) return;
    setBusy('word');
    try {
      const file = await api.taxPlanning.planDocx(planId, version);
      saveBytes(file);
      notice(`Downloaded ${file.name}. Nothing was sent to the client.`, 'success');
    } catch (e) {
      notice(`The Word file could not be made. ${planError(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const selectedBox = layout.boxes.find((b) => b.id === selected);
  const selectedPicture = layout.pictures.find((p) => p.id === selected);
  const v = view.data;
  const savedLine = !v
    ? null
    : v.version !== null
      ? v.saved
        ? `This is the layout kept with version ${v.version}${v.updatedAt ? ` (${when(v.updatedAt)})` : ''}. It does not change.`
        : `Version ${v.version} was kept with the default layout. It does not change.`
      : v.saved
        ? `Layout saved${v.updatedByName ? ` by ${v.updatedByName}` : ''}${v.updatedAt ? ` ${when(v.updatedAt)}` : ''}. Every staff member sees it.`
        : 'Not laid out yet: the default layout. Edit the document to change it for every staff member.';

  return (
    <>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      <section className={`${card} flex flex-col gap-3`} aria-label="Document layout">
        <p className="text-sm text-muted" data-testid="doc-source">
          The sections come from the plan builder: change the plan there, and it shows here. This is
          the client-facing content only (no staff notes, figures or files). Edit the document to
          change its text, place text boxes and pictures, and choose the logo and margins for every
          staff member. Download Word gives an editable .docx you can change further in Word.
          Nothing is sent to the client.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {versionSelect(editing)}
          <Select
            label="Logo"
            value={layout.logo}
            disabled={!editing}
            onChange={(e) => change((l) => ({ ...l, logo: e.target.value as PlanLayout['logo'] }))}
            options={LOGO_CHOICES.map((c) => ({ value: c.id, label: c.label }))}
            hint={
              doc.data && doc.data.logo === null
                ? 'The firm has no logo for a white page.'
                : undefined
            }
          />
          <Select
            label="Margins"
            value={layout.margins}
            disabled={!editing}
            onChange={(e) =>
              change((l) => ({ ...l, margins: e.target.value as PlanLayout['margins'] }))
            }
            options={MARGIN_CHOICES.map((c) => ({ value: c.id, label: c.label }))}
          />
        </div>
        {savedLine ? (
          <p className="text-xs text-muted" data-testid="doc-saved">
            {savedLine}
          </p>
        ) : null}
        {v?.lockedReason ? (
          <p className="rounded-lg bg-info-soft p-3 text-sm text-info" data-testid="doc-locked">
            This document is read-only. {v.lockedReason}.
          </p>
        ) : null}
        {editing ? (
          <div className="flex flex-col gap-3" data-testid="doc-editor">
            <p className="text-sm text-muted">
              Change the text below, and drag text boxes and pictures where you want them on the
              page (or set their place exactly). Save to keep it for every staff member.
            </p>
            <div className="grid gap-3 lg:grid-cols-2">
              <Input
                label="Title"
                value={draft.name}
                maxLength={200}
                hint="The plan's name. It changes in the plan, and the client sees it too."
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              {TEXT_FIELDS.map((f) => {
                const changed = layout.texts[f.key] !== undefined;
                return (
                  <Fragment key={f.key}>
                    <div className="flex flex-col gap-1">
                      <Input
                        label={f.label}
                        value={layout.texts[f.key] ?? plainTexts?.[f.key] ?? ''}
                        maxLength={f.max}
                        hint={changed ? 'Changed for this document only.' : "The plan's own text."}
                        onChange={(e) => change((l) => withText(l, f.key, e.target.value))}
                      />
                      {changed ? (
                        <button
                          type="button"
                          className="self-start text-sm font-medium text-link"
                          aria-label={`Use the plan's text for ${f.label}`}
                          onClick={() => change((l) => withText(l, f.key, undefined))}
                        >
                          Use the plan&apos;s text
                        </button>
                      ) : null}
                    </div>
                    {f.key === 'notesHeading' ? (
                      <div className="lg:col-span-2">
                        <Textarea
                          label="Notes for the client"
                          rows={4}
                          value={draft.clientNotes}
                          maxLength={CLIENT_NOTE_MAX}
                          hint="The plan's note for the client: the same one Client Plan and the client's portal show."
                          onChange={(e) => setDraft({ ...draft, clientNotes: e.target.value })}
                        />
                      </div>
                    ) : null}
                  </Fragment>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={subtle} onClick={addBox} data-testid="doc-add-box">
                <TextT aria-hidden weight="bold" className="size-4" /> Add text box
              </button>
              <button
                type="button"
                className={subtle}
                disabled={busy === 'picture'}
                onClick={() => pictureInputRef.current?.click()}
                data-testid="doc-add-picture"
              >
                <ImageSquare aria-hidden weight="bold" className="size-4" />
                {busy === 'picture' ? 'Adding…' : 'Add picture'}
              </button>
              <input
                ref={pictureInputRef}
                type="file"
                accept={PLAN_LAYOUT_PICTURE_TYPES.join(',')}
                className="hidden"
                aria-label="Picture file (PNG or JPEG, at most 5 MB)"
                data-testid="doc-picture-file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void addPicture(file);
                }}
              />
            </div>
            {selectedBox ? (
              <PlacePanel
                kind="box"
                item={selectedBox}
                pages={pageCount}
                onChange={(n) => changeBox(placeBox({ ...selectedBox, ...n }))}
                onRemove={() => remove(selectedBox.id)}
                onDone={() => setSelected(null)}
              />
            ) : selectedPicture ? (
              <PlacePanel
                kind="picture"
                item={selectedPicture}
                pages={pageCount}
                onChange={({ width, ...n }) =>
                  changePicture(
                    width === undefined
                      ? placePicture({ ...selectedPicture, ...n })
                      : resizePicture({ ...selectedPicture, ...n }, width),
                  )
                }
                onRemove={() => remove(selectedPicture.id)}
                onDone={() => setSelected(null)}
              />
            ) : null}
            {conflict ? (
              <div
                role="alert"
                className="flex flex-col gap-3 rounded-lg bg-warning-soft p-3 text-sm text-warning"
                data-testid="doc-conflict"
              >
                <p>
                  Not saved: someone else changed this plan while you were editing. Your changes are
                  still here. Load their version (your changes are dropped), or save yours over it.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={subtle}
                    onClick={cancel}
                    disabled={busy !== null}
                  >
                    Load their version
                  </button>
                  <button
                    type="button"
                    className={subtle}
                    onClick={() => void overwrite()}
                    disabled={busy !== null}
                  >
                    Save mine over it
                  </button>
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={primary}
                onClick={() => void save()}
                disabled={busy !== null || !dirty}
                data-testid="doc-save"
              >
                {busy === 'save' ? 'Saving…' : 'Save document'}
              </button>
              <button
                type="button"
                className={outlined}
                onClick={cancel}
                disabled={busy === 'save'}
                data-testid="doc-cancel"
              >
                Cancel
              </button>
              {dirty ? (
                <span className="text-sm text-muted" data-testid="doc-unsaved">
                  Unsaved changes. Save to use them in the Word file and the PDF.
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {!editing && v?.canEdit ? (
            <button
              type="button"
              className={primary}
              onClick={() => edit(v)}
              disabled={!doc.data}
              data-testid="doc-edit"
            >
              <PencilSimple aria-hidden weight="bold" className="size-4" /> Edit document
            </button>
          ) : null}
          {/* The files use the saved layout: they wait while there are unsaved changes. */}
          <fieldset disabled={dirty} className="contents">
            <button
              type="button"
              className={editing ? subtle : outlined}
              onClick={() => void downloadWord()}
              disabled={busy !== null || !doc.data}
              data-testid="doc-download-word"
            >
              <DownloadSimple aria-hidden weight="bold" className="size-4" />
              {busy === 'word' ? 'Preparing…' : 'Download Word (.docx)'}
            </button>
            <PlanPdfButtons pdf={pdf} version={version} />
          </fieldset>
          <Link href={back} className={outlined}>
            Edit in the plan builder
          </Link>
        </div>
      </section>
      {doc.isError ? (
        <p role="alert" className={quiet} data-testid="doc-error">
          This document is not available. The version may not exist, you may not have access to the
          plan, or we could not load it.
        </p>
      ) : shown && texts ? (
        <Pages
          doc={shown}
          layout={layout}
          texts={texts}
          onPageCount={setPageCount}
          overlay={(page, pages, scale) => (
            <>
              {layout.pictures
                .filter((p) => shownPage(p.page, pages) === page)
                .map((p) => (
                  <PictureView
                    key={p.id}
                    planId={planId}
                    picture={p}
                    local={local[p.id]}
                    editing={editing}
                    selected={selected === p.id}
                    scale={scale}
                    onSelect={() => setSelected(p.id)}
                    onChange={changePicture}
                  />
                ))}
              {layout.boxes
                .filter((b) => shownPage(b.page, pages) === page)
                .map((b) => (
                  <BoxView
                    key={b.id}
                    box={b}
                    editing={editing}
                    selected={selected === b.id}
                    scale={scale}
                    onSelect={() => setSelected(b.id)}
                    onChange={changeBox}
                  />
                ))}
            </>
          )}
        />
      ) : (
        <p className={quiet}>Loading…</p>
      )}
      {pdf.dialog}
    </>
  );
}

export function PlanDocumentView({ planId }: { planId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const raw = params.get('version');
  const version = raw && /^\d+$/.test(raw) ? Number(raw) : undefined;
  const when = useWhen();
  const plan = useApiQuery([...TP_KEY, 'plan', planId], () => api.taxPlanning.plan(planId));
  const versions = useApiQuery([...TP_KEY, 'versions', planId, plan.data?.etag], () =>
    api.taxPlanning.versions(planId),
  );
  const back = stepHref(planId, 5);
  const choose = (v: string) =>
    router.replace(
      `/tax-planning/plans/${encodeURIComponent(planId)}/document${v ? `?version=${v}` : ''}`,
    );

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="plan-document">
      <Link href={back} className="flex items-center gap-2 text-sm font-medium text-link">
        <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to the plan builder
      </Link>
      <header className="flex flex-wrap items-center gap-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action"
        >
          <FileDoc weight="fill" className="size-9" />
        </span>
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-bold text-heading">Document View</h1>
          <p className="text-base text-muted">
            {plan.data ? `${plan.data.name} · ${plan.data.client.name}` : 'The plan as a document.'}
          </p>
        </div>
      </header>
      {/* Each version has its own layout (and unsaved changes): a new choice starts afresh. */}
      <DocumentWorkspace
        key={version ?? 'now'}
        planId={planId}
        version={version}
        versionSelect={(editing) => (
          <Select
            label="Version"
            disabled={editing}
            hint={editing ? 'Save or cancel your changes to see another version.' : undefined}
            value={version === undefined ? '' : String(version)}
            onChange={(e) => choose(e.target.value)}
            options={[
              { value: '', label: 'The plan as it is now' },
              ...(versions.data ?? []).map((v) => ({
                value: String(v.version),
                label: `Version ${v.version} · ${v.event.toLowerCase()} ${when(v.createdAt)}`,
              })),
              ...(version !== undefined && !(versions.data ?? []).some((v) => v.version === version)
                ? [{ value: String(version), label: `Version ${version}` }]
                : []),
            ]}
          />
        )}
      />
      <LeaveGuard />
    </div>
  );
}
