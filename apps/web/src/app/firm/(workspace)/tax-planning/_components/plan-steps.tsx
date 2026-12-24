'use client';

import { CheckCircle, WarningCircle } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import {
  type PlanFacts,
  type StepField,
  type StepNo,
  type StepProgress,
  type StepSave,
  nextFieldsOf,
  parseResume,
  planSteps,
  progressOf,
  resumeKey,
  resumeOf,
  saveKindOf,
  stepHref,
} from './plan-progress';
import { card, dateTimeText, subtle } from './tp-shared';

// Tax Planning Review 3 R03: the editor's named steps with their progress, the saved state and its
// time, where to resume, and the links from the next action to the exact fields still open.

const CHANGED = 'firmivra:tax-plan-resume';

/** Keeps where the user is working on this plan (this browser only: a step and a field id). */
export function rememberPosition(planId: string, step: StepNo, field: string | null = null) {
  try {
    window.localStorage.setItem(
      resumeKey(planId),
      JSON.stringify({ step, field, at: new Date().toISOString() }),
    );
    window.dispatchEvent(new Event(CHANGED));
  } catch {
    // Storage is off (a private window): the plan still opens at its first unfinished step.
  }
}

const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
};
const read = (planId: string | undefined) => {
  if (!planId) return null;
  try {
    return window.localStorage.getItem(resumeKey(planId));
  } catch {
    return null;
  }
};

/** Moves to a field on this page: scrolled into view and focused. False when it is not here. */
export function focusField(id: string): boolean {
  const el = document.getElementById(id);
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  el.focus({ preventScroll: true });
  return true;
}

/** A link to one field of a step: on its own step it moves there, else it opens the step at it. */
function FieldLink({ planId, target }: { planId: string; target: StepField }) {
  return (
    <Link
      href={stepHref(planId, target.step, target.field)}
      className="font-medium text-link underline"
      data-testid="field-link"
      onClick={(e) => {
        rememberPosition(planId, target.step, target.field);
        if (focusField(target.field)) e.preventDefault();
      }}
    >
      {target.label}
    </Link>
  );
}

/** The workflow panel's row under the next action: the exact fields of the first open step. */
export function NextFields({ planId, plan }: { planId: string; plan: PlanFacts }) {
  const next = nextFieldsOf(plan);
  if (!next) return null;
  return (
    <>
      <dt className="text-muted">Still to complete</dt>
      <dd className="flex flex-wrap gap-x-3 gap-y-1 text-heading" data-testid="workflow-fields">
        <span>
          Step {next.step.step}, {next.step.name}:
        </span>
        {next.fields.map((f) => (
          <FieldLink key={f.field} planId={planId} target={f} />
        ))}
      </dd>
    </>
  );
}

const STATE_TEXT: Record<StepProgress['state'], string> = {
  COMPLETE: 'Complete',
  INCOMPLETE: 'Incomplete',
  NOT_STARTED: 'Not started',
  RESTRICTED: 'Restricted',
};

export function PlanSteps({
  planId,
  plan,
  step,
  save,
}: {
  planId: string | undefined;
  plan: (PlanFacts & { updatedAt: string }) | undefined;
  step: StepNo;
  save: StepSave;
}) {
  const steps = planSteps(plan);
  const progress = progressOf(steps);
  const kind = saveKindOf({ ...save, saved: !!plan });
  const stored = useSyncExternalStore(
    subscribe,
    () => read(planId),
    () => null,
  );
  const resume = plan ? resumeOf(parseResume(stored), steps, step, plan.canEdit) : null;
  const here = steps[step - 1]!;

  // A link to a field of this step (from the next action, Review & Save, or Resume) lands on it.
  // Some fields come with data that loads after the page, so it looks for a short while.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id.startsWith('plan-')) return;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (focusField(id) || tries >= 30) window.clearInterval(timer);
    }, 100);
    return () => window.clearInterval(timer);
  }, [planId, step]);

  // A save that failed is brought into view: it is never left under the fold.
  const failedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (save.failure) failedRef.current?.scrollIntoView({ block: 'center' });
  }, [save.failure]);

  const saved = plan ? dateTimeText(plan.updatedAt) : null;
  const saveText = {
    SAVING: 'Saving…',
    FAILED: saved ? `Not saved · last saved ${saved}` : 'Not saved',
    UNSAVED: saved ? `Unsaved changes · last saved ${saved}` : 'Unsaved changes · not saved yet',
    NEW: 'Not saved yet',
    SAVED: `Saved ${saved}`,
  }[kind];
  const saveTone = {
    SAVING: 'text-muted',
    FAILED: 'font-semibold text-danger',
    UNSAVED: 'font-semibold text-warning',
    NEW: 'text-muted',
    SAVED: 'text-success',
  }[kind];

  return (
    <section
      className={`${card} flex flex-col gap-3`}
      aria-label="Plan progress"
      data-testid="plan-progress"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-sm font-semibold text-heading" data-testid="progress-count">
            {progress.done} of {progress.total} steps complete
          </p>
          <span
            role="progressbar"
            aria-label="Plan steps complete"
            aria-valuenow={progress.pct}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2.5 min-w-32 flex-1 overflow-hidden rounded-pill bg-disabled"
          >
            <span
              className="block h-full rounded-pill bg-action"
              style={{ width: `${progress.pct}%` }}
            />
          </span>
        </div>
        <p
          role="status"
          data-testid="save-state"
          data-state={kind}
          className={`text-sm ${saveTone}`}
        >
          {saveText}
        </p>
      </div>
      <nav aria-label="Plan steps" data-testid="stepper" className="flex flex-wrap gap-2">
        {steps.map((s) => {
          const current = step === s.step;
          const cls = `flex min-h-10 items-center gap-2 rounded-pill px-3 py-1 text-sm ${current ? 'bg-action font-semibold text-on-action' : 'bg-canvas text-heading hover:bg-accent-soft'}`;
          const tone = current
            ? ''
            : s.state === 'COMPLETE'
              ? 'text-success'
              : s.state === 'INCOMPLETE'
                ? 'text-warning'
                : 'text-muted';
          const body = (
            <>
              <span aria-hidden className="font-bold">
                {s.step}
              </span>
              <span>{s.name}</span>
              <span
                className={`flex items-center gap-1 text-xs font-medium ${tone}`}
                data-testid="step-state"
              >
                {s.state === 'COMPLETE' ? (
                  <CheckCircle aria-hidden weight="fill" className="size-4" />
                ) : s.state === 'INCOMPLETE' ? (
                  <WarningCircle aria-hidden weight="fill" className="size-4" />
                ) : null}
                {STATE_TEXT[s.state]}
              </span>
            </>
          );
          return planId ? (
            <Link
              key={s.step}
              href={stepHref(planId, s.step)}
              aria-current={current ? 'step' : undefined}
              className={cls}
              data-state={s.state}
              onClick={() => rememberPosition(planId, s.step)}
            >
              {body}
            </Link>
          ) : (
            <span
              key={s.step}
              aria-current={current ? 'step' : undefined}
              className={`${cls} ${current ? '' : 'opacity-60'}`}
              data-state={s.state}
            >
              {body}
            </span>
          );
        })}
      </nav>
      <p className="text-sm text-muted" data-testid="step-position">
        Step {step} of {steps.length}: {here.name}
        {here.state === 'INCOMPLETE'
          ? ` · ${here.missing.length} ${here.missing.length === 1 ? 'item' : 'items'} left`
          : ''}
        {plan ? '' : ' · Next: fill in the client and plan details, then Save as Draft or Next.'}
      </p>
      {planId && resume ? (
        <p
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-info-soft p-3 text-sm text-info"
          data-testid="resume"
        >
          <span>
            {resume.at
              ? `You left off at step ${resume.step}, ${resume.name} (${dateTimeText(resume.at)}).`
              : `The first unfinished step is step ${resume.step}, ${resume.name}.`}
          </span>
          <Link
            href={stepHref(planId, resume.step, resume.field)}
            className="font-semibold underline"
            data-testid="resume-link"
            onClick={() => rememberPosition(planId, resume.step, resume.field)}
          >
            {resume.at ? 'Resume there' : 'Go there'}
          </Link>
        </p>
      ) : null}
      {save.failure ? (
        <div
          ref={failedRef}
          role="alert"
          data-testid="save-failed"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-danger-soft p-3 text-sm text-danger"
        >
          <p>
            <span className="font-semibold">Not saved.</span> {save.failure}{' '}
            <span>Your changes are still on this page.</span>
          </p>
          {save.retry ? (
            <button type="button" className={subtle} data-testid="save-retry" onClick={save.retry}>
              Try Again
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
