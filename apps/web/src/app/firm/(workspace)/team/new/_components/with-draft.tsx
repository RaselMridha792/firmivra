'use client';

import {
  STAFF_DRAFT_SECTION_LABELS,
  type StaffCompensationInput,
  type StaffDraftData,
  type StaffDraftSaved,
} from '@firmivra/types';
import { Button, Skeleton } from '@firmivra/ui';
import { ArrowLeft, ArrowRight } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { WizardHeader } from './wizard-header';
import { STAFF_ERRORS, type WizardStep, draftData } from './wizard-parts';

export interface DraftState {
  /** The draft to keep saving into, or null for a new one. */
  draftId: string | null;
  /** The form so far, from the draft. */
  base: StaffDraftData;
  /** R07: the pay kept with the draft (only its creator gets it), or null. */
  pay?: StaffCompensationInput | null;
  /** Why the draft could not be read, shown as a quiet note; the form starts empty. */
  notice?: string;
}

/** Reads `?draft=` for a step (steps 2 to 4); without one, the step starts a new draft. */
export function WithDraft({
  draftId,
  step,
  children,
}: {
  draftId?: string;
  step: WizardStep;
  children: (state: DraftState) => ReactNode;
}) {
  if (!draftId) return children({ draftId: null, base: {} });
  return (
    <LoadDraft draftId={draftId} step={step}>
      {children}
    </LoadDraft>
  );
}

function LoadDraft({
  draftId,
  step,
  children,
}: {
  draftId: string;
  step: WizardStep;
  children: (state: DraftState) => ReactNode;
}) {
  const draft = useApiQuery(['staff', 'drafts', draftId], () => api.staff.draft(draftId));
  if (draft.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <WizardHeader step={step} />
        <Skeleton className="h-96" />
      </div>
    );
  }
  return children({
    draftId: draft.data ? draftId : null,
    base: draft.data ? draftData(draft.data.data) : {},
    pay: draft.data?.compensation ?? null,
    notice: draft.isError ? errorMessage(draft.error, STAFF_ERRORS) : undefined,
  });
}

/** Save as Draft for one step: creates the draft the first time, then keeps saving into it. */
export function useDraftSaver(start: string | null, step: 1 | 2 | 3 | 4) {
  const [draftId, setDraftId] = useState(start);
  const [saved, setSaved] = useState(false);
  // R04: what the draft holds after the save, as the API answered it.
  const [holds, setHolds] = useState<StaffDraftSaved | null>(null);
  const mutation = useApiMutation(
    // R07: `pay` left out keeps the pay the draft already has (steps 1 to 3 never send it).
    ({ data, pay }: { data: StaffDraftData; pay?: StaffCompensationInput | null }) => {
      const body = { step, data, ...(pay !== undefined ? { compensation: pay } : {}) };
      return draftId ? api.staff.saveDraft(draftId, body) : api.staff.createDraft(body);
    },
    { invalidate: ['staff', 'drafts'] },
  );
  return {
    draftId,
    saved,
    pending: mutation.isPending,
    error: mutation.error,
    /** Call when the form changes: the "Draft saved" note goes away. */
    touched: () => setSaved(false),
    holds,
    save: (
      data: StaffDraftData,
      then?: (id: string) => void,
      pay?: StaffCompensationInput | null,
    ) =>
      mutation.mutate(
        { data, pay },
        {
          onSuccess: (d) => {
            setDraftId(d.id);
            setHolds(d.saved);
            setSaved(true);
            then?.(d.id);
          },
        },
      ),
  };
}

/**
 * Staff Review 3, R04: what a saved draft holds, in words: its sections and its files.
 * "Draft saved: Account Information, Compensation (only you can open it) · 2 files."
 */
export function savedSummary(saved: StaffDraftSaved | null | undefined): string {
  if (!saved) return 'Draft saved';
  const sections = saved.sections.map((s) =>
    s === 'compensation'
      ? `${STAFF_DRAFT_SECTION_LABELS[s]} (restricted)`
      : STAFF_DRAFT_SECTION_LABELS[s],
  );
  const files = `${saved.files} file${saved.files === 1 ? '' : 's'}`;
  return `Draft saved: ${sections.length ? sections.join(', ') : 'no sections yet'} · ${files}`;
}

/** The bottom bar of steps 2 to 4: Back, Save as Draft and Next, as the designs draw it. */
export function StepActions({
  nextLabel,
  pending,
  saved,
  holds,
  error,
  onBack,
  onSave,
  onNext,
}: {
  nextLabel: string;
  pending: boolean;
  saved: boolean;
  /** R04: the sections and files the draft holds, said next to "Draft saved". */
  holds?: StaffDraftSaved | null;
  error: unknown;
  onBack: () => void;
  onSave: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(error, STAFF_ERRORS)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={pending} onClick={onBack}>
          <ArrowLeft aria-hidden weight="bold" className="size-4" />
          Back
        </Button>
        {saved ? (
          <span role="status" className="text-sm text-success" data-testid="draft-saved">
            {savedSummary(holds)}
          </span>
        ) : (
          // SM16 (Staff Management Review 2): the autosave, said where it happens.
          <span className="text-xs text-muted" data-testid="autosave-note">
            Progress saved as a draft. Back and Next save this step too.
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-3">
          <Button variant="secondary" disabled={pending} onClick={onSave}>
            Save as Draft
          </Button>
          <Button disabled={pending} onClick={onNext}>
            {nextLabel}
            <ArrowRight aria-hidden weight="bold" className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
