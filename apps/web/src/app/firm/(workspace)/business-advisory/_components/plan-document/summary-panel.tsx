'use client';

import type { PlanDocView } from '@firmivra/types';
import { Button, Modal, Textarea } from '@firmivra/ui';
import { PencilSimple } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode } from '../../../../../../lib/errors';
import { useUnsavedChanges } from '../../../../../../lib/unsaved';
import { BA_KEY, card, errorText } from '../ba-shared';

// Business Advisory Review 3 BP-12: a Comprehensive plan's executive summary, written last and first
// on the pages. Its words are the builder's own Executive Summary section, so both show one text.

type Summary = NonNullable<PlanDocView['summary']>;
const clean = (text: string) => text.trim() || null;

export function SummaryPanel({
  planId,
  summary,
  canEdit,
  onSaved,
}: {
  planId: string;
  summary: Summary;
  canEdit: boolean;
  onSaved: (next: Summary) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section className={card} aria-label={summary.title} data-testid="summary-panel">
      <h2 className="font-display text-lg font-bold text-heading">{summary.title}</h2>
      <p className="mt-1 text-sm text-muted">
        {summary.text
          ? 'It comes first on the pages and in the PDF.'
          : 'Not written yet. Write it last; it comes first on the pages and in the PDF.'}
      </p>
      {canEdit ? (
        <Button variant="secondary" className="mt-3 w-full" onClick={() => setOpen(true)}>
          <PencilSimple aria-hidden className="size-4" />
          {summary.text ? 'Revise the summary' : 'Write the summary'}
        </Button>
      ) : null}
      {open ? (
        <SummaryDialog
          planId={planId}
          summary={summary}
          onClose={() => setOpen(false)}
          onSaved={(next) => {
            setOpen(false);
            onSaved(next);
          }}
        />
      ) : null}
    </section>
  );
}

function SummaryDialog({
  planId,
  summary,
  onClose,
  onSaved,
}: {
  planId: string;
  summary: Summary;
  onClose: () => void;
  onSaved: (next: Summary) => void;
}) {
  const qc = useQueryClient();
  const [text, setText] = useState(summary.text ?? '');
  /** What is saved now, as far as this window knows. */
  const [before, setBefore] = useState(summary.text);
  /** Someone else's words, saved meanwhile. */
  const [theirs, setTheirs] = useState<{ text: string | null } | null>(null);
  const [asking, setAsking] = useState(false);
  const dirty = clean(text) !== before;
  useUnsavedChanges(dirty);
  const save = useMutation({
    mutationFn: async () => {
      try {
        return await api.advisory.savePlanDocSummary(planId, { before, text: clean(text) });
      } catch (e) {
        if (errorCode(e) !== 'SAVE_CONFLICT') throw e;
        const now = (await api.advisory.planDocument(planId)).summary?.text ?? null;
        setBefore(now);
        setTheirs({ text: now });
        return null;
      }
    },
    onSuccess: (view) => {
      if (!view?.summary) return;
      // The builder reads the plan anew; the pages open here stay as they are.
      void qc.invalidateQueries({
        queryKey: [...BA_KEY],
        predicate: (q) => !q.queryKey.includes('plan-document'),
      });
      onSaved(view.summary);
    },
  });
  const close = () => (dirty && !asking ? setAsking(true) : onClose());
  return (
    <Modal
      open
      title={summary.title}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {asking ? 'Discard changes' : 'Cancel'}
          </Button>
          <Button disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : theirs ? 'Replace with mine' : 'Save summary'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="summary-dialog">
        {summary.unwritten.length > 0 ? (
          <p className="text-sm text-text" data-testid="summary-unwritten">
            Best written last. Not written yet: {summary.unwritten.join(', ')}.
          </p>
        ) : null}
        {theirs ? (
          <div role="alert" className="text-sm text-text" data-testid="summary-theirs">
            <p className="font-medium">
              Someone else saved the summary while you were writing. It now says:
            </p>
            <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{theirs.text ?? '(nothing)'}</p>
          </div>
        ) : null}
        <Textarea
          label={summary.title}
          hint="The whole plan in a page. Each line is a paragraph."
          rows={14}
          maxLength={10_000}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAsking(false);
          }}
        />
        {asking ? (
          <p role="alert" className="text-sm text-danger">
            Your changes are not saved.
          </p>
        ) : null}
        {save.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorText(save.error)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
