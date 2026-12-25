'use client';

import type { PlanWordDocument } from '@firmivra/types';
import { Select, Toast } from '@firmivra/ui';
import { ArrowLeft, DownloadSimple, FileDoc } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { saveBytes } from '../../../../../lib/save-file';
import {
  type DocBlock,
  type DocLayout,
  LOGO_CHOICES,
  MARGIN_CHOICES,
  MARGIN_PX,
  PAGE_PX,
  TABLE_HEAD,
  layoutOf,
  packPages,
} from './document-pages';
import { PlanPdfButtons, usePlanPdf } from './plan-pdf';
import { stepHref } from './plan-progress';
import { TP_KEY, card, money, outlined, planError, primary, quiet, useWhen } from './tp-shared';

/**
 * Tax Planning Review 3 (R02): the plan's Word-style document view. The guided builder stays
 * where the plan is made; this view reads the plan's client-facing sections from it (the same
 * as the PDF, nothing typed again) and lays them out on Letter pages: the firm's logo where the
 * staff member places it, the margins, formatted text and the strategies table, with page breaks
 * as in Word. Download Word gives the same document as an editable .docx with that layout. A kept
 * version is shown as it was kept, so the reviewed version is preserved; the plan as it is now is
 * marked Draft. Nothing here is sent to the client, who gets the PDF.
 */
const LAYOUT_KEY = 'firmivra:tax-plan-document-layout';
const UNSAVED =
  'Layout choices apply to this view and the Word file you download, on this browser.';

const layoutListeners = new Set<() => void>();
function subscribeLayout(changed: () => void) {
  layoutListeners.add(changed);
  window.addEventListener('storage', changed);
  return () => {
    layoutListeners.delete(changed);
    window.removeEventListener('storage', changed);
  };
}

/** The layout this browser keeps for the document view (no client data in it). */
function useLayout(): [DocLayout, (next: DocLayout) => void] {
  const stored = useSyncExternalStore(
    subscribeLayout,
    () => window.localStorage.getItem(LAYOUT_KEY),
    () => null,
  );
  const layout = useMemo(() => layoutOf(stored), [stored]);
  return [
    layout,
    (next) => {
      window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
      layoutListeners.forEach((changed) => changed());
    },
  ];
}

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

/** The label every page carries. */
const labelOf = (d: PlanWordDocument) =>
  d.workingCopy
    ? 'Working copy (not the sent version)'
    : d.draft
      ? 'Draft'
      : `Version ${d.version}`;

/** The plan's sections as page blocks, in reading order. */
function blocksOf(
  d: PlanWordDocument,
  layout: DocLayout,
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
        <h2 className="text-3xl font-bold text-text" data-testid="doc-title">
          {d.planName}
        </h2>
        <p className="pt-1 text-base text-text">Prepared for {d.clientName}</p>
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
  if (d.clientNotes) {
    out.push(heading('notes-h', 'Notes for you'));
    d.clientNotes.split(/\r?\n/).forEach((line, i) =>
      out.push({
        block: { id: `note-${i}` },
        node: <p className="min-h-5 pt-2 text-sm text-text">{line}</p>,
      }),
    );
  }
  out.push(heading('strategies-h', 'Recommended strategies'));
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
  out.push(heading('important-h', 'Important'));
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

/** The plan on Letter pages, laid out like Word. */
function Pages({ doc, layout }: { doc: PlanWordDocument; layout: DocLayout }) {
  const [boxRef, scale] = useScale();
  const measureRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<string[][]>([]);
  const margin = MARGIN_PX[layout.margins];
  const room = PAGE_PX.height - margin * 2;
  const blocks = blocksOf(doc, layout);
  const byId = new Map(blocks.map((b) => [b.block.id, b]));
  const signature = `${JSON.stringify(doc)}|${layout.logo}|${layout.margins}`;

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
        <div
          key={ids.find((id) => id !== TABLE_HEAD) ?? TABLE_HEAD}
          className="overflow-hidden shadow-md"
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
          </article>
        </div>
      ))}
    </div>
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
  const doc = useApiQuery([...TP_KEY, 'document', planId, version ?? 'now', plan.data?.etag], () =>
    api.taxPlanning.planDocument(planId, version),
  );
  const [layout, setLayout] = useLayout();
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const pdf = usePlanPdf(planId, notice);
  const [saving, setSaving] = useState(false);
  const back = stepHref(planId, 5);

  const downloadWord = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const file = await api.taxPlanning.planDocx(planId, version, layout);
      saveBytes(file);
      notice(`Downloaded ${file.name}. Nothing was sent to the client.`, 'success');
    } catch (e) {
      notice(`The Word file could not be made. ${planError(e)}`, 'error');
    } finally {
      setSaving(false);
    }
  };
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
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      <section className={`${card} flex flex-col gap-3`} aria-label="Document layout">
        <p className="text-sm text-muted" data-testid="doc-source">
          The sections come from the plan builder: change the plan there, and it shows here. This is
          the client-facing content only (no staff notes, figures or files). Download Word gives an
          editable .docx you can change further in Word. Nothing is sent to the client.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select
            label="Version"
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
          <Select
            label="Logo"
            value={layout.logo}
            onChange={(e) => setLayout({ ...layout, logo: e.target.value as DocLayout['logo'] })}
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
            onChange={(e) =>
              setLayout({ ...layout, margins: e.target.value as DocLayout['margins'] })
            }
            options={MARGIN_CHOICES.map((c) => ({ value: c.id, label: c.label }))}
          />
        </div>
        <p className="text-xs text-muted">{UNSAVED}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primary}
            onClick={() => void downloadWord()}
            disabled={saving || !doc.data}
            data-testid="doc-download-word"
          >
            <DownloadSimple aria-hidden weight="bold" className="size-4" />
            {saving ? 'Preparing…' : 'Download Word (.docx)'}
          </button>
          <PlanPdfButtons pdf={pdf} version={version} />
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
      ) : doc.data ? (
        <Pages doc={doc.data} layout={layout} />
      ) : (
        <p className={quiet}>Loading…</p>
      )}
      {pdf.dialog}
    </div>
  );
}
