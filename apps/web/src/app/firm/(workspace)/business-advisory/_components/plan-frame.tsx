'use client';

import type { AdvisoryPlanDetail } from '@firmivra/types';
import { Button, Modal, Stepper } from '@firmivra/ui';
import { ArrowLeft, ArrowRight, FilePlus } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { LeaveGuard } from '../../../../../components/leave-guard';
import { api } from '../../../../../lib/api';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { ErrorLine } from './ba-dialogs';
import { BASE, BA_KEY, errorText, outlined, primary } from './ba-shared';

export type WizardStep = 1 | 2 | 3 | 4 | 5;
export const STEPS: readonly { label: string; path: string }[] = [
  { label: 'Business Profile', path: '' },
  {
    label: 'Financial & Business Assessment',
    path: '/assessment',
  },
  { label: 'Goals & Strategy', path: '/goals' },
  { label: 'Action Plan', path: '/action-plan' },
  { label: 'Review & Save', path: '/review' },
];
export const stepHref = (planId: string, n: number) =>
  `${BASE}/plans/${planId}/edit${STEPS[n - 1]!.path}`;

// ---------- The frame every step shares ----------

export interface FrameProps {
  step: WizardStep;
  /** Missing while a new plan has not been saved. */
  planId?: string;
  /** When the plan was last saved. */
  savedAt?: string | undefined;
  saving: boolean;
  dirty: boolean;
  error?: string | undefined;
  /** Shown with a SAVE_CONFLICT: reload the plan and lose this step's edits. */
  onReload?: (() => void) | undefined;
  /** Saves the step; resolves false when it could not. */
  onSaveDraft: () => Promise<boolean>;
  onNext: () => void;
  nextLabel?: string;
  nextDisabled?: boolean;
  /** BP-09: Review & Save has its own next step in place of this button. */
  hideNext?: boolean;
  children: ReactNode;
}

export function WizardFrame({
  step,
  planId,
  savedAt,
  saving,
  dirty,
  error,
  onReload,
  onSaveDraft,
  onNext,
  nextLabel,
  nextDisabled,
  hideNext = false,
  children,
}: FrameProps) {
  const router = useRouter();
  const [leaving, setLeaving] = useState<string>();
  // BP-13: every other way out (a link of the step, the side menu, closing the tab) asks too.
  useUnsavedChanges(dirty);
  const zone = useFirmZone();
  const go = (href: string) => (dirty ? setLeaving(href) : router.push(href));
  const next = STEPS[step];
  const back = step > 1 && planId ? stepHref(planId, step - 1) : `${BASE}/plans`;
  const finalLabel = nextLabel ?? `Next: ${next?.label ?? ''}`;

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="plan-wizard">
      <button
        type="button"
        onClick={() => go(BASE)}
        className="flex items-center gap-2 self-start text-sm font-medium text-link hover:underline"
      >
        <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Business Advisory &amp;
        Development
      </button>
      <header className="flex flex-wrap items-center justify-between gap-4 xl:flex-nowrap">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <FilePlus weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
              {planId ? 'Edit Business Plan' : 'Create Business Plan'}
            </h1>
            <p className="text-sm text-text sm:text-base">
              Five steps, saved as a draft whenever you want.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className={`${outlined} min-w-36`}
            disabled={saving}
            onClick={() => void onSaveDraft()}
          >
            Save as Draft
          </button>
          {hideNext ? null : (
            <button
              type="button"
              className={`${primary} min-w-32`}
              disabled={saving || nextDisabled}
              onClick={onNext}
            >
              Next <ArrowRight aria-hidden weight="bold" className="size-4" />
            </button>
          )}
        </div>
      </header>

      <p className="-mt-3 text-sm text-muted" role="status" data-testid="plan-saved-state">
        {saving
          ? 'Saving…'
          : dirty
            ? `Not saved yet.${savedAt ? ` Last saved ${zonedWhen(savedAt, zone)}.` : ''}`
            : savedAt
              ? `Last saved ${zonedWhen(savedAt, zone)}.`
              : null}
      </p>
      <LeaveGuard />

      <Stepper
        variant="wizard"
        label="Business plan steps"
        current={String(step)}
        steps={STEPS.map((s, i) => ({ id: String(i + 1), label: s.label }))}
        // The guide is the way between the steps, once the plan is saved.
        {...(planId ? { onStepClick: (n: string) => go(stepHref(planId, Number(n))) } : {})}
      />

      {error ? (
        <div className="flex flex-wrap items-center gap-3">
          <ErrorLine text={error} />
          {onReload ? (
            <Button variant="secondary" onClick={onReload}>
              Reload the plan
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* BP-04: one step guide (above) and the full width for the fields. */}
      <div className="flex min-w-0 flex-col gap-4">{children}</div>

      <details className="rounded-xl bg-success-soft p-4 text-sm" data-testid="quick-tips">
        <summary className="cursor-pointer font-semibold text-heading">Quick tips</summary>
        <ul className="mt-2 list-disc pl-5 text-text">
          <li>Be as detailed as possible: the plan is built from what you enter.</li>
          <li>Save as Draft at any point and continue later.</li>
        </ul>
      </details>

      <footer className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className={`${outlined} min-w-28`} onClick={() => go(back)}>
          {step === 1 ? (
            'Cancel'
          ) : (
            <>
              <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back:{' '}
              {STEPS[step - 2]!.label}
            </>
          )}
        </button>
        {hideNext ? null : (
          <button
            type="button"
            className={`${primary} px-8`}
            disabled={saving || nextDisabled}
            onClick={onNext}
            data-testid="wizard-next"
          >
            {finalLabel} <ArrowRight aria-hidden weight="bold" className="size-4" />
          </button>
        )}
      </footer>

      {leaving ? (
        <Modal
          open
          title="Unsaved changes"
          subtitle="This step has changes that are not saved yet."
          onClose={() => setLeaving(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setLeaving(undefined)}>
                Keep Editing
              </Button>
              <Button variant="secondary" onClick={() => router.push(leaving)}>
                Discard
              </Button>
              <Button
                onClick={async () => {
                  if (await onSaveDraft()) router.push(leaving);
                  else setLeaving(undefined);
                }}
              >
                Save Draft
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">
            Save them as a draft before you leave, or discard them.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}

/** A step's save: the update with the plan's etag, and the error to show (with Reload on a conflict). */
export function useStepSave(plan: AdvisoryPlanDetail | undefined) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const save = async (body: Omit<Parameters<typeof api.advisory.updatePlan>[1], 'etag'>) => {
    if (!plan) return false;
    setSaving(true);
    setError(undefined);
    try {
      await api.advisory.updatePlan(plan.id, { etag: plan.etag, ...body });
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      return true;
    } catch (e) {
      setError(errorText(e));
      setConflict(
        e instanceof Error && 'code' in e && (e as { code: string }).code === 'SAVE_CONFLICT',
      );
      return false;
    } finally {
      setSaving(false);
    }
  };
  const reload = conflict
    ? () => {
        setError(undefined);
        setConflict(false);
        void qc.invalidateQueries({ queryKey: [...BA_KEY, 'plan', plan?.id] });
      }
    : undefined;
  return { save, saving, setSaving, error, setError, reload };
}
