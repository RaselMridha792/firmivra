'use client';

import {
  PLAN_DOC_BODY,
  PLAN_DOC_END,
  PLAN_DOC_HEAD,
  PLAN_DOC_LIMITS,
  PLAN_DOC_PAGE,
  PLAN_DOC_TITLE,
  type PlanDoc,
  type PlanDocLetterhead,
  planDocLogoSize,
  PLAN_DOC_SUMMARY_ID,
  planDocPageHead,
  type PlanDocParagraph,
  type PlanDocView,
  withPlanDocSummary,
} from '@firmivra/types';
import { X } from '@phosphor-icons/react';
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { PictureView, PlacedView } from './blocks';
import { isPlaced, type PlacedBlock, type Spot } from './doc-ops';
import { layOutPages, nearestSpot, type PageLayout, sheetsHeight, sheetTop } from './page-layout';
import { RICH_CSS } from './rich-dom';
import { type ActiveText, CellText, RichText } from './rich-text';

const pt = (n: number) => `${n}pt`;
const PAGE_PX = PLAN_DOC_PAGE.width / 0.75;

/** The page as wide as the room allows, at most its real size. */
function useScale(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(() =>
      setScale(Math.max(0.2, Math.min(1, el.clientWidth / PAGE_PX))),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, scale];
}

/** BP-08: a page's margins, as the PDF has them. */
function PageHead({
  planId,
  letterhead,
  page,
  pages,
  localPictures,
}: {
  planId: string;
  letterhead: PlanDocLetterhead | undefined;
  page: number;
  pages: number;
  localPictures: Readonly<Record<string, string>>;
}) {
  const shows = planDocPageHead(letterhead, page, pages);
  const logo = shows.logo ? letterhead?.logo : null;
  const size = planDocLogoSize(logo?.ratio ?? 1);
  const h = PLAN_DOC_HEAD;
  const margin = pt(PLAN_DOC_PAGE.margin);
  // Beside the logo where there is one, so the two never meet.
  const headerRight = logo?.side === 'left';
  const line = { fontSize: pt(h.size), lineHeight: pt(h.line) };
  return (
    <div className="text-muted" data-testid="page-head">
      {logo ? (
        <span
          data-testid="page-logo"
          className="absolute block"
          style={{
            top: pt(h.logo.top),
            [logo.side]: margin,
            width: pt(size.width),
            height: pt(size.height),
          }}
        >
          <PictureView
            planId={planId}
            pictureId={logo.pictureId}
            alt="Business logo"
            local={localPictures[logo.pictureId]}
          />
        </span>
      ) : null}
      <span
        data-testid="page-header"
        className={`absolute wrap-anywhere ${headerRight ? 'text-right' : ''}`}
        style={{
          ...line,
          top: pt(h.header),
          [headerRight ? 'right' : 'left']: margin,
          width: pt(PLAN_DOC_BODY.width - (logo ? size.width + 12 : 0)),
        }}
      >
        {shows.header}
      </span>
      <span
        data-testid="page-footer"
        className="absolute wrap-anywhere"
        style={{ ...line, top: pt(h.footer), left: margin, width: pt(PLAN_DOC_BODY.width - 90) }}
      >
        {shows.footer}
      </span>
      <span
        data-testid="page-number"
        className="absolute text-right"
        style={{ ...line, top: pt(h.footer), right: margin, width: '90pt' }}
      >
        {shows.number}
      </span>
    </div>
  );
}

export function DocPages({
  planId,
  doc,
  summary,
  closing,
  editable: canEdit,
  selected,
  localPictures,
  onSelect,
  onBlock,
  onText,
  onTitle,
  onActive,
  onCell,
  onMove,
  onRemoveBreak,
  onLayout,
}: {
  planId: string;
  doc: PlanDoc;
  /** BP-12: stands first; its words are written in its own panel. */
  summary: PlanDocView['summary'];
  /** The lines that end the document. */
  closing: string[];
  editable: boolean;
  selected: string | null;
  /** Pictures just uploaded, by id. */
  localPictures: Readonly<Record<string, string>>;
  onSelect: (id: string | null) => void;
  onBlock: (next: PlacedBlock, key?: string) => void;
  onText: (blockId: string, paragraphs: PlanDocParagraph[]) => void;
  onTitle: (sectionId: string, title: string) => void;
  onActive: (active: ActiveText) => void;
  onCell: (row: number, column: number) => void;
  onMove: (id: string, spot: Spot) => void;
  onRemoveBreak: (id: string) => void;
  onLayout: (layout: PageLayout) => void;
}) {
  const shown = useMemo(() => withPlanDocSummary(doc, summary), [doc, summary]);
  const [fitRef, scale] = useScale();
  const flowRef = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(1);
  /** Where what is being carried would land, in points from the first page's text. */
  const [drop, setDrop] = useState<number | null>(null);
  const laidOutRef = useRef('');

  const layOut = useCallback(() => {
    if (!flowRef.current) return;
    const layout = layOutPages(flowRef.current, scale);
    const laidOut = JSON.stringify(layout);
    if (laidOut === laidOutRef.current) return;
    laidOutRef.current = laidOut;
    setPages(layout.pages);
    onLayout(layout);
  }, [scale, onLayout]);
  useLayoutEffect(layOut, [layOut, shown]);
  // A width change, a font or a picture that arrives late.
  useEffect(() => {
    const flow = flowRef.current;
    if (!flow) return;
    const watch = new ResizeObserver(layOut);
    watch.observe(flow);
    void document.fonts.ready.then(layOut);
    return () => watch.disconnect();
  }, [layOut]);

  const spotAt = (id: string, clientY: number) => {
    const found = flowRef.current && nearestSpot(flowRef.current, clientY);
    return found && found.spot.blockId !== id ? found : null;
  };

  return (
    <div ref={fitRef} className="min-w-0 overflow-x-clip" data-testid="doc-pages">
      <style>{RICH_CSS}</style>
      <div style={{ height: pt(sheetsHeight(pages) * scale) }}>
        <div
          className="plan-doc relative origin-top-left"
          style={{
            width: pt(PLAN_DOC_PAGE.width),
            height: pt(sheetsHeight(pages)),
            transform: `scale(${scale})`,
          }}
          onPointerDown={(e) => {
            if (!(e.target as Element).closest('[data-block]')) onSelect(null);
          }}
        >
          {Array.from({ length: pages }, (_, i) => (
            <div
              key={i}
              data-testid="doc-sheet"
              className="absolute left-0 bg-surface shadow-md"
              style={{
                top: pt(sheetTop(i)),
                width: pt(PLAN_DOC_PAGE.width),
                height: pt(PLAN_DOC_PAGE.height),
              }}
            >
              <span className="sr-only">
                Page {i + 1} of {pages}
              </span>
              <PageHead
                planId={planId}
                letterhead={doc.letterhead}
                page={i + 1}
                pages={pages}
                localPictures={localPictures}
              />
            </div>
          ))}
          <div
            ref={flowRef}
            className="absolute flow-root"
            style={{
              left: pt(PLAN_DOC_PAGE.margin),
              top: pt(PLAN_DOC_PAGE.margin),
              width: pt(PLAN_DOC_BODY.width),
            }}
          >
            {shown.sections.map((s, at) => {
              const isSummary = s.id === PLAN_DOC_SUMMARY_ID;
              const editable = canEdit && !isSummary;
              // The place among the sections written here.
              const i = at - (shown.sections.length - doc.sections.length);
              return (
                <div
                  key={s.id}
                  // Nothing is dropped into the summary, so it is no `data-section`.
                  {...(isSummary ? { 'data-testid': 'doc-summary' } : { 'data-section': s.id })}
                  className="relative flow-root"
                >
                  {s.newPage ? <div data-break-next="" /> : null}
                  {editable || s.title.trim() ? (
                    <div
                      // An empty title takes no room on the page, as in the PDF: its hint stands above.
                      {...(s.title.trim()
                        ? { 'data-unit': '', 'data-keep': '', 'data-gap': PLAN_DOC_TITLE.gap }
                        : {})}
                      className={
                        s.title.trim() ? '' : 'absolute inset-x-0 z-10 -translate-y-full opacity-60'
                      }
                      style={{
                        fontSize: pt(PLAN_DOC_TITLE.size),
                        lineHeight: pt(PLAN_DOC_TITLE.line),
                      }}
                    >
                      <CellText
                        text={s.title}
                        editable={editable}
                        label={isSummary ? `Title of ${s.title}` : `Title of section ${i + 1}`}
                        placeholder="Section title"
                        maxLength={PLAN_DOC_LIMITS.titleChars}
                        className="font-bold text-heading"
                        onChange={(t) => onTitle(s.id, t)}
                      />
                    </div>
                  ) : null}
                  {s.blocks.map((b) =>
                    b.type === 'text' ? (
                      <RichText
                        key={b.id}
                        blockId={b.id}
                        paragraphs={b.paragraphs}
                        editable={editable}
                        label={`Text of ${s.title.trim() || `section ${i + 1}`}`}
                        onChange={onText}
                        onActive={onActive}
                      />
                    ) : isPlaced(b) ? (
                      <PlacedView
                        key={b.id}
                        block={b}
                        planId={planId}
                        local={b.type === 'picture' ? localPictures[b.pictureId] : undefined}
                        editable={editable}
                        selected={selected === b.id}
                        scale={scale}
                        onSelect={() => onSelect(b.id)}
                        onChange={onBlock}
                        onText={onText}
                        onActive={onActive}
                        onCell={onCell}
                        onCarry={(y) => {
                          const found = spotAt(b.id, y);
                          const top = flowRef.current?.getBoundingClientRect().top ?? 0;
                          setDrop(found ? ((found.y - top) / scale) * 0.75 : null);
                        }}
                        onDropAt={(dx, y) => {
                          setDrop(null);
                          const found = Number.isNaN(dx) ? null : spotAt(b.id, y);
                          if (found) onMove(b.id, found.spot);
                        }}
                      />
                    ) : (
                      <div
                        key={b.id}
                        data-block={b.id}
                        data-break-next=""
                        data-testid="doc-break"
                        className="relative h-0"
                      >
                        {editable ? (
                          <span className="absolute inset-x-0 top-1 flex items-center gap-2 text-xs text-muted">
                            <span aria-hidden className="h-px flex-1 border-t border-dashed" />
                            Page break
                            <button
                              type="button"
                              aria-label="Remove the page break"
                              onClick={() => onRemoveBreak(b.id)}
                              className="rounded-pill p-1 hover:bg-canvas"
                            >
                              <X aria-hidden weight="bold" className="size-3" />
                            </button>
                            <span aria-hidden className="h-px flex-1 border-t border-dashed" />
                          </span>
                        ) : null}
                      </div>
                    ),
                  )}
                </div>
              );
            })}
            <div
              data-unit=""
              data-end=""
              data-gap={PLAN_DOC_END.gap}
              data-testid="doc-closing"
              className="text-muted"
              style={{ fontSize: pt(PLAN_DOC_END.size), lineHeight: pt(PLAN_DOC_END.line) }}
            >
              {closing.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
            {drop !== null ? (
              <div
                aria-hidden
                data-testid="doc-drop-line"
                className="absolute inset-x-0 z-20 h-0.5 bg-action"
                style={{ top: pt(drop) }}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
