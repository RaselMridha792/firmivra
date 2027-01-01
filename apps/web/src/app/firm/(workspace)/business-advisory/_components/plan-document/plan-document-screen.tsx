'use client';

import {
  PLAN_DOC_LIMITS,
  PLAN_DOC_PICTURE_TYPES,
  type PlanDoc,
  type PlanDocBlock,
  type PlanDocChart,
  type PlanDocParagraph,
  type PlanDocView,
  SavePlanDocRequest,
} from '@firmivra/types';
import { Badge, Button, EmptyState, PageHeader, Skeleton, Toast } from '@firmivra/ui';
import { ArrowLeft, FilePdf, FileText, FloppyDisk } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { LeaveGuard } from '../../../../../../components/leave-guard';
import { api } from '../../../../../../lib/api';
import { errorCode } from '../../../../../../lib/errors';
import { useFirmZone, zonedWhen } from '../../../../../../lib/firm-zone';
import { openLinkInNewTab } from '../../../../../../lib/open-link';
import { useUnsavedChanges } from '../../../../../../lib/unsaved';
import { uploadImage } from '../../../../../../lib/upload';
import { ErrorLine } from '../ba-dialogs';
import { BA_KEY, BASE, card, errorText } from '../ba-shared';
import { ChartDialog } from './chart-dialog';
import {
  addSection,
  changeBlock,
  changeSection,
  findBlock,
  insertBlock,
  isPlaced,
  moveBlock,
  moveSection,
  newBox,
  newBreak,
  newChart,
  newPicture,
  newSection,
  newTable,
  type PlacedBlock,
  removeBlock,
  removeSection,
  type Spot,
  stepBlock,
} from './doc-ops';
import { docHistory, startHistory } from './history';
import type { PageLayout } from './page-layout';
import { DocPages } from './pages';
import { selectedParagraphs, setParagraphs } from './rich-dom';
import { type ActiveText, paragraphOf } from './rich-text';
import { ObjectPanel, SectionsPanel } from './side-panels';
import { DocToolbar, type InsertKind, type TextFormat } from './toolbar';

// Business Advisory Review 3 BP-05: the plan's document on its pages. The staff write straight on
// them; what they place moves and resizes on the page, by mouse or from the panel beside it.

const documentKey = (planId: string) => [...BA_KEY, 'plan-document', planId] as const;

export function PlanDocumentScreen({ planId }: { planId: string }) {
  const q = useQuery({
    queryKey: documentKey(planId),
    queryFn: () => api.advisory.planDocument(planId),
    // Read anew each time it is opened, and never under the writer's hands.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  if (q.isError)
    return (
      <EmptyState
        title={
          errorCode(q.error) === 'NOT_FOUND'
            ? 'This plan is not available'
            : 'The document could not be loaded'
        }
        description={errorText(q.error)}
        action={<Button onClick={() => void q.refetch()}>Try again</Button>}
      />
    );
  if (!q.data) return <Skeleton className="h-96" />;
  return <Editor key={planId} planId={planId} initial={q.data} />;
}

function Editor({ planId, initial }: { planId: string; initial: PlanDocView }) {
  const client = useQueryClient();
  const zone = useFirmZone();
  const [saved, setSaved] = useState(initial);
  const [history, dispatch] = useReducer(docHistory, initial.document, startHistory);
  const { doc } = history;
  const editable = saved.canEdit;
  const dirty = doc !== saved.document;
  useUnsavedChanges(dirty);

  const [selected, setSelected] = useState<string | null>(null);
  const [cell, setCell] = useState({ row: 0, column: 0 });
  const [layout, setLayout] = useState<PageLayout>({ pages: 1, sections: {} });
  const [format, setFormat] = useState<TextFormat | null>(null);
  const [chart, setChart] = useState<{ chart: PlanDocChart; isNew: boolean } | null>(null);
  const [localPictures, setLocalPictures] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);
  const activeRef = useRef<ActiveText | null>(null);
  /** The paragraph the caret was last in: new things go in after it. */
  const caretRef = useRef<{ blockId: string; paragraph: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const change = useCallback(
    (fn: (d: PlanDoc) => PlanDoc, key?: string) =>
      dispatch({ type: 'change', change: fn, key, at: Date.now() }),
    [],
  );

  // ---------- Text ----------

  const readFormat = useCallback(() => {
    const active = activeRef.current;
    const s = window.getSelection();
    if (!active?.root.isConnected || !s?.anchorNode || !active.root.contains(s.anchorNode)) return;
    const p = selectedParagraphs(active.root)[0] ?? paragraphOf(active.root, s.anchorNode);
    if (!p) return;
    caretRef.current = {
      blockId: active.blockId,
      paragraph: [...active.root.children].indexOf(p),
    };
    const next: TextFormat = {
      style: (p.dataset['s'] as TextFormat['style'] | undefined) ?? 'p',
      align: (p.dataset['a'] as TextFormat['align'] | undefined) ?? 'left',
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
    };
    setFormat((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  }, []);
  useEffect(() => {
    document.addEventListener('selectionchange', readFormat);
    return () => document.removeEventListener('selectionchange', readFormat);
  }, [readFormat]);

  const docRef = useRef(doc);
  useEffect(() => {
    docRef.current = doc;
  }, [doc]);
  const onActive = useCallback(
    (active: ActiveText) => {
      activeRef.current = active;
      const at = findBlock(docRef.current, active.blockId);
      setSelected(at?.block.type === 'box' ? active.blockId : null);
      readFormat();
    },
    [readFormat],
  );
  const onText = useCallback(
    (blockId: string, paragraphs: PlanDocParagraph[]) =>
      change(
        (d) =>
          changeBlock(d, blockId, (b) =>
            b.type === 'text' || b.type === 'box' ? { ...b, paragraphs } : b,
          ),
        `text-${blockId}`,
      ),
    [change],
  );
  /** Runs a toolbar command on the text the caret was last in. */
  const onSelection = (command: (active: ActiveText) => void) => {
    const active = activeRef.current;
    if (!active?.root.isConnected) return;
    if (!active.root.contains(document.activeElement)) active.root.focus();
    command(active);
    active.emit();
    readFormat();
  };

  // ---------- Objects ----------

  const spotForNew = (): Spot | null => {
    const at = findBlock(doc, selected ?? caretRef.current?.blockId ?? null);
    if (at?.block.type === 'text')
      return {
        sectionId: at.section.id,
        blockId: at.block.id,
        paragraph: Math.min((caretRef.current?.paragraph ?? 0) + 1, at.block.paragraphs.length),
      };
    if (at)
      return {
        sectionId: at.section.id,
        blockId: at.section.blocks[at.index + 1]?.id ?? null,
      };
    const last = doc.sections.at(-1);
    return last ? { sectionId: last.id, blockId: null } : null;
  };
  const insert = (block: PlanDocBlock) => {
    const spot = spotForNew();
    const section = spot ? null : newSection();
    change((d) =>
      section
        ? insertBlock(addSection(d, section, null), { sectionId: section.id, blockId: null }, block)
        : insertBlock(d, spot!, block),
    );
    setCell({ row: 0, column: 0 });
    if (isPlaced(block)) setSelected(block.id);
  };
  const insertRef = useRef(insert);
  useEffect(() => {
    insertRef.current = insert;
  });
  const picture = useMutation({
    mutationFn: async (file: File) => {
      const placed = await uploadImage(file, {
        contentTypes: PLAN_DOC_PICTURE_TYPES,
        maxBytes: PLAN_DOC_LIMITS.pictureMaxBytes,
        start: (body) => api.advisory.createPlanDocPictureUpload(planId, body),
        finish: (uploadToken) => api.advisory.confirmPlanDocPictureUpload(planId, { uploadToken }),
      });
      return { placed, url: URL.createObjectURL(file) };
    },
    onSuccess: ({ placed, url }) => {
      setLocalPictures((all) => ({ ...all, [placed.id]: url }));
      insertRef.current(newPicture(placed));
    },
    onError: (e) => setToast({ message: errorText(e), tone: 'error' }),
  });
  const onInsert = (kind: InsertKind) => {
    if (kind === 'picture') fileRef.current?.click();
    else if (kind === 'chart') setChart({ chart: newChart(), isNew: true });
    else insert(kind === 'box' ? newBox() : kind === 'table' ? newTable() : newBreak());
  };
  const onBlock = useCallback(
    (next: PlacedBlock, key?: string) => change((d) => changeBlock(d, next.id, () => next), key),
    [change],
  );
  const remove = (id: string) => {
    change((d) => removeBlock(d, id));
    setSelected(null);
  };
  const chosen = findBlock(doc, selected)?.block;

  // ---------- Save and PDF ----------

  const save = useMutation({
    mutationFn: async () => {
      const body = { revision: saved.revision, document: doc };
      // The limits in words, before anything is sent.
      const checked = SavePlanDocRequest.safeParse(body);
      if (!checked.success)
        throw new Error(checked.error.issues[0]?.message ?? 'Check the document.');
      return { view: await api.advisory.savePlanDocument(planId, body), document: doc };
    },
    onSuccess: ({ view, document: sent }) => {
      // What was written since it was sent stays unsaved.
      setSaved({ ...view, document: sent });
      void client.invalidateQueries({ queryKey: [...BA_KEY, 'plan'] });
    },
  });
  const pdf = useMutation({
    mutationFn: () =>
      openLinkInNewTab(async () => {
        if (dirty) await save.mutateAsync();
        return api.advisory.planDocumentPdf(planId);
      }),
    onError: (e) => {
      if (!save.isError) setToast({ message: errorText(e), tone: 'error' });
    },
  });
  const saveError = save.error
    ? save.error.constructor === Error
      ? save.error.message
      : errorText(save.error)
    : undefined;

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('dialog') || !editable) return;
    const key = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        dispatch({ type: key === 'y' || e.shiftKey ? 'redo' : 'undo' });
      } else if (key === 's') {
        e.preventDefault();
        if (dirty && !save.isPending) save.mutate();
      }
      return;
    }
    if (e.key === 'Escape') setSelected(null);
    // On a chart or a picture itself (never while typing).
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected && target.closest('[data-block]'))
      if (target instanceof HTMLButtonElement) {
        e.preventDefault();
        remove(selected);
      }
  };

  const closing = useMemo(() => ['Working copy.', initial.disclaimer], [initial.disclaimer]);
  const { plan } = saved;
  return (
    <div className="flex min-w-0 flex-col gap-4" onKeyDown={onKeyDown} data-testid="plan-document">
      <LeaveGuard />
      <PageHeader
        icon={FileText}
        title={plan.name}
        subtitle={[plan.clientName, plan.planType, String(plan.targetYear)]
          .filter(Boolean)
          .join(' • ')}
        above={
          <Link
            href={`${BASE}/plans`}
            className="flex items-center gap-2 self-start text-sm font-medium text-link hover:underline"
          >
            <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to business plans
          </Link>
        }
        actions={
          <>
            <span role="status" className="text-sm text-muted" data-testid="save-state">
              {save.isPending
                ? 'Saving…'
                : dirty
                  ? 'Unsaved changes'
                  : saved.savedAt
                    ? `Saved ${zonedWhen(saved.savedAt, zone)}`
                    : 'Nothing saved yet'}
            </span>
            <Button variant="secondary" disabled={pdf.isPending} onClick={() => pdf.mutate()}>
              <FilePdf aria-hidden weight="fill" className="size-5" />
              {pdf.isPending ? 'Preparing…' : 'PDF'}
            </Button>
            {editable ? (
              <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
                <FloppyDisk aria-hidden weight="fill" className="size-5" /> Save
              </Button>
            ) : null}
          </>
        }
      />
      {saved.lockedReason || !editable ? (
        <p className={`${card} text-sm text-text`} data-testid="doc-locked">
          <Badge tone="warning">Read only</Badge>{' '}
          {saved.lockedReason ?? 'Your role can read this document but not change it.'}
        </p>
      ) : null}
      <ErrorLine text={saveError} />
      {toast ? (
        <Toast message={toast.message} tone={toast.tone} onDismiss={() => setToast(null)} />
      ) : null}
      {editable ? (
        <DocToolbar
          format={format}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          busy={picture.isPending}
          onUndo={() => dispatch({ type: 'undo' })}
          onRedo={() => dispatch({ type: 'redo' })}
          onMark={(mark) => onSelection(() => document.execCommand(mark))}
          onStyle={(style) =>
            // The same style again takes it off.
            onSelection(({ root }) =>
              setParagraphs(root, { style: format?.style === style ? 'p' : style }),
            )
          }
          onAlign={(align) => onSelection(({ root }) => setParagraphs(root, { align }))}
          onInsert={onInsert}
        />
      ) : null}
      <input
        ref={fileRef}
        type="file"
        accept={PLAN_DOC_PICTURE_TYPES.join(',')}
        className="hidden"
        data-testid="picture-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) picture.mutate(file);
        }}
      />
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <aside
          aria-label="Document"
          className="flex min-w-0 flex-col gap-4 xl:sticky xl:top-20 xl:order-2 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto"
        >
          {editable && chosen && isPlaced(chosen) ? (
            <ObjectPanel
              key={chosen.id}
              block={chosen}
              cell={cell}
              onChange={onBlock}
              onStep={(by) => change((d) => stepBlock(d, chosen.id, by))}
              onRemove={() => remove(chosen.id)}
              onEditChart={() =>
                chosen.type === 'chart' && setChart({ chart: chosen, isNew: false })
              }
            />
          ) : null}
          <SectionsPanel
            doc={doc}
            pageOf={layout.sections}
            canEdit={editable}
            onGo={(id) =>
              document
                .querySelector(`[data-section="${id}"]`)
                ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
            }
            onMove={(id, by) => change((d) => moveSection(d, id, by))}
            onNewPage={(id, newPage) => change((d) => changeSection(d, id, { newPage }))}
            onRemove={(id) => {
              change((d) => removeSection(d, id));
              setSelected(null);
              setToast({ message: 'Section deleted. Undo brings it back.', tone: 'success' });
            }}
            onAdd={() => {
              const section = newSection('New section');
              change((d) => addSection(d, section, null));
            }}
          />
          <p className="text-sm text-muted" data-testid="page-count">
            {layout.pages === 1 ? '1 page' : `${layout.pages} pages`}, US Letter
          </p>
        </aside>
        <DocPages
          planId={planId}
          doc={doc}
          closing={closing}
          editable={editable}
          selected={selected}
          localPictures={localPictures}
          onSelect={setSelected}
          onBlock={onBlock}
          onText={onText}
          onTitle={(id, title) => change((d) => changeSection(d, id, { title }), `title-${id}`)}
          onActive={onActive}
          onCell={(row, column) => setCell({ row, column })}
          onMove={(id, spot) => change((d) => moveBlock(d, id, spot))}
          onRemoveBreak={remove}
          onLayout={setLayout}
        />
      </div>
      {chart ? (
        <ChartDialog
          chart={chart.chart}
          isNew={chart.isNew}
          onClose={() => setChart(null)}
          onSave={(next) => {
            if (chart.isNew) insert(next);
            else onBlock(next);
            setChart(null);
          }}
        />
      ) : null}
    </div>
  );
}
