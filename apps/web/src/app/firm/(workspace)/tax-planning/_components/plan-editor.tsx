'use client';

import {
  type PlanStrategy,
  type PlanningClientRow,
  TAX_PLAN_APPROVAL_METHOD_LABELS,
  TAX_PLAN_EVENT_LABELS,
  type TaxPlanDetail,
} from '@firmivra/types';
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  Input,
  Modal,
  Select,
  Tabs,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowRight,
  ArrowDown,
  ArrowUp,
  FileDoc,
  FileText,
  Plus,
  Trash,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import { LeaveGuard } from '../../../../../components/leave-guard';
import { api } from '../../../../../lib/api';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';
import { useApiQuery } from '../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { ClientPlan, ClientPreview, type NoteDraft, noteOf } from './client-plan';
import { CustomGoals, customGoalsValid, goalDraftProblem } from './custom-goals';
import { PlanPdfButtons, usePlanPdf } from './plan-pdf';
import { FIELD, IDLE, type StepNo, type StepSave, stepHref } from './plan-progress';
import { saveInTurn, savesWaiting } from './plan-saves';
import { PlanSteps, rememberPosition } from './plan-steps';
import { PlanWorkflow } from './plan-workflow';
import { Disclaimer } from './tp-shell';
import {
  CATEGORY_LABEL,
  ENTITY_PRESETS,
  FIGURE_SOURCES,
  FILING,
  GOALS,
  PLAN_STATUS,
  PRIORITY_LABEL,
  PlanPill,
  PriorityPill,
  TP_KEY,
  card,
  useWhen,
  dollars,
  linkBtn,
  money,
  outlined,
  primary,
  planError,
  quiet,
  subtle,
  taskError,
  toDollars,
  customKey,
  dayText,
  scheduleHref,
} from './tp-shared';

type Step = StepNo;

/** Create / Edit Planning Plan: five steps on one plan. `id` is missing while the plan has not been saved. */
export function PlanEditor({ id, step }: { id?: string; step: Step }) {
  const router = useRouter();
  const qc = useQueryClient();
  const params = useSearchParams();
  const plan = useApiQuery([...TP_KEY, 'plan', id ?? 'new'], () =>
    id ? api.taxPlanning.plan(id) : Promise.resolve(null),
  );
  const p = plan.data ?? undefined;
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [previewOpen, setPreviewOpen] = useState(false);
  // Review 3 R04: which side of Review & Save is open. Kept here: the step is made again after
  // each save, and saving the note for the client must not close the Client Plan.
  const [reviewSide, setReviewSide] = useState<ReviewSide>('INTERNAL');
  // The note for the client while it is being written (null: the plan's own), kept here for the
  // same reason: another tab or another save must not lose it.
  const [clientNote, setClientNote] = useState<NoteDraft | null>(null);
  const notice = (text: string, tone: 'success' | 'error') => setMessage({ text, tone });
  const refresh = () => qc.invalidateQueries({ queryKey: [...TP_KEY] });
  // Review 3 R03: what the step on screen reports of its saving, and where the user is working.
  const [save, setSave] = useState<StepSave>(IDLE);
  const go = (n: Step, pid = id) => {
    if (!pid) return;
    rememberPosition(pid, n);
    router.push(stepHref(pid, n));
  };

  if (plan.isError)
    return (
      <div className="flex flex-col gap-3" data-testid="plan-error">
        <Link href="/tax-planning" className="text-sm font-medium text-link">
          ← Back to Tax Planning &amp; Strategy
        </Link>
        <p role="alert" className={quiet}>
          This plan is not available. It may have been removed, you may not have access to it, or we
          could not load it.
        </p>
      </div>
    );
  if (id && !p) return <p className={quiet}>Loading…</p>;

  return (
    <div
      className="flex min-w-0 flex-col gap-5"
      data-testid="plan-editor"
      // R03: the field being worked on is where the plan resumes.
      onFocusCapture={(e) => {
        const field = (e.target as HTMLElement).id;
        if (id && field.startsWith('plan-')) rememberPosition(id, step, field);
      }}
    >
      <Link href="/tax-planning" className="flex items-center gap-2 text-sm font-medium text-link">
        <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Tax Planning &amp;
        Strategy
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <FileText weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
              {id ? 'Edit Planning Plan' : 'Create Planning Plan'}
            </h1>
            <p className="text-base text-muted">
              Build a customized tax strategy plan for your client. Identify opportunities, estimate
              tax savings, and create an action plan.
            </p>
          </div>
        </div>
        {p ? <PlanPill status={p.status} conflict={p.statusConflict} /> : null}
        {p ? (
          <span className="flex flex-wrap gap-2">
            <button
              type="button"
              className={outlined}
              data-testid="preview-as-client"
              onClick={() => setPreviewOpen(true)}
            >
              Preview as Client
            </button>
            {/* Review 3 (R02): the same plan as a Word-style document, from the builder's data. */}
            <Link
              href={`/tax-planning/plans/${encodeURIComponent(p.id)}/document`}
              className={outlined}
              data-testid="open-document-view"
            >
              Document View
            </Link>
          </span>
        ) : null}
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {p?.archived ? (
        <p role="status" className="rounded-lg bg-warning-soft p-3 text-sm text-warning">
          This plan is archived. Restore it to change it.
        </p>
      ) : null}
      {p && p.status === 'CLOSED' && !p.archived ? (
        <p
          role="status"
          data-testid="plan-closed"
          className="rounded-lg bg-warning-soft p-3 text-sm text-warning"
        >
          This plan is closed and read-only. Use Reopen Plan, with the reason, to change it.
        </p>
      ) : null}
      {/* C27 (Review 2): from Finalized on, the content changes only through a new version. */}
      {p && !p.canEdit && p.canTrack && !p.archived ? (
        <p
          role="status"
          data-testid="plan-frozen"
          className="rounded-lg bg-info-soft p-3 text-sm text-info"
        >
          {p.status === 'READY_FOR_REVIEW'
            ? 'The client asked for a change. Use Start Revision to change the plan.'
            : 'This plan is finalized: its figures, strategies and goals change only through Revise, as a new version. Its implementation (each strategy’s status, documents, discussions and tasks) goes on.'}
        </p>
      ) : null}
      {p ? (
        <PlanWorkflow plan={p} expanded={step === 5} onNotice={notice} onSaved={refresh} />
      ) : null}
      <PlanSteps key={`${id}:${step}`} planId={id} plan={p} step={step} save={save} />
      {step === 1 ? (
        <StepOne
          key={p?.etag ?? 'new'}
          plan={p}
          presetClient={params.get('clientId') ?? ''}
          onNotice={notice}
          onSave={setSave}
          onSaved={async (pid, next) => {
            await refresh();
            if (next) go(2, pid);
            else if (!id) router.replace(`/tax-planning/plans/${pid}/edit`);
          }}
        />
      ) : null}
      {p && step === 2 ? (
        <StepFinancial
          key={p.etag}
          plan={p}
          onNotice={notice}
          onSave={setSave}
          onSaved={refresh}
          onNext={() => go(3)}
          onBack={() => go(1)}
        />
      ) : null}
      {p && step === 3 ? (
        <StepStrategies
          plan={p}
          onNotice={notice}
          onSave={setSave}
          onSaved={refresh}
          onNext={() => go(4)}
          onBack={() => go(2)}
        />
      ) : null}
      {p && step === 4 ? (
        <StepImplementation
          plan={p}
          onNotice={notice}
          onSave={setSave}
          onSaved={refresh}
          onNext={() => go(5)}
          onBack={() => go(3)}
        />
      ) : null}
      {p && step === 5 ? (
        <StepReview
          key={p.etag}
          plan={p}
          side={reviewSide}
          onSide={setReviewSide}
          clientNote={clientNote}
          onClientNote={setClientNote}
          onNotice={notice}
          onSave={setSave}
          onSaved={refresh}
          onBack={() => go(4)}
          onDone={() => router.push('/tax-planning')}
        />
      ) : null}
      {p ? <Disclaimer text={p.disclaimer} /> : null}
      {p && previewOpen ? (
        <Modal
          open
          title="Preview as Client"
          subtitle={p.name}
          onClose={() => setPreviewOpen(false)}
        >
          <ClientPreview plan={p} />
        </Modal>
      ) : null}
      <LeaveGuard />
    </div>
  );
}

type StepProps = {
  plan: TaxPlanDetail;
  onNotice: (t: string, tone: 'success' | 'error') => void;
  /** Review 3 R03: the step's saving, for the saved state and the failed-save notice. */
  onSave: (s: StepSave) => void;
  onSaved: () => Promise<unknown>;
  onNext?: () => void;
  onBack: () => void;
};

function StepOne({
  plan,
  presetClient,
  onNotice,
  onSave,
  onSaved,
}: {
  plan: TaxPlanDetail | undefined;
  presetClient: string;
  onNotice: (t: string, tone: 'success' | 'error') => void;
  onSave: (s: StepSave) => void;
  onSaved: (id: string, next: boolean) => Promise<void>;
}) {
  const clients = useApiQuery([...TP_KEY, 'pick-clients'], () =>
    api.taxPlanning.clients({ pageSize: 100 }),
  );
  const library = useApiQuery([...TP_KEY, 'library-pick'], () =>
    api.taxPlanning.strategies({ pageSize: 100 }),
  );
  const team = useApiQuery([...TP_KEY, 'team'], () => api.team.list());
  const year = new Date().getFullYear();
  const [clientId, setClientId] = useState(plan?.client.id ?? presetClient);
  const [planYear, setPlanYear] = useState(String(plan?.planYear ?? year));
  const [filing, setFiling] = useState(plan?.filingStatus ?? '');
  // Review 3 R13: a new plan's entity type starts from the client's own entity type in Clients
  // when that maps to exactly one preset (`entityPreset`); otherwise it is empty and the staff
  // member picks it. `entityOwn` is what the staff member chose (null: nothing yet).
  const [entityOwn, setEntityOwn] = useState<string | null>(plan ? (plan.entityType ?? '') : null);
  const entityPrefill = plan
    ? ''
    : (clients.data?.items.find((x) => x.client.id === clientId)?.entityPreset ?? '');
  const entity = entityOwn ?? entityPrefill;
  const [name, setName] = useState(plan?.name ?? '');
  const [type, setType] = useState(plan?.planType ?? 'COMPREHENSIVE');
  // Review 3 R13: the listed goals are ticked; the client's own goals are the custom goals below
  // (the old single "Other" goal is the first of them). OTHER itself follows the custom goals on
  // the server, so it is not a box here.
  const [goals, setGoals] = useState<string[]>((plan?.goals ?? []).filter((g) => g !== 'OTHER'));
  const [custom, setCustom] = useState<string[]>(plan?.customGoals ?? []);
  // A goal typed but not yet added with Add Goal: a save adds it, or says why it cannot.
  const [goalDraft, setGoalDraft] = useState('');
  const [goalTried, setGoalTried] = useState(false);
  const goalPending = goalDraft.trim() !== '';
  const [notes, setNotes] = useState(plan?.notes ?? '');
  const [assigned, setAssigned] = useState(plan?.assignedTo?.userId ?? '');
  const [target, setTarget] = useState(plan?.targetCompletionOn ?? '');
  const [discuss, setDiscuss] = useState(plan?.nextDiscussionOn ?? '');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // C05 (Review 2): the required fields, named, once Next is tried.
  const [tried, setTried] = useState(false);
  // R03: a link to an unfinished field brought the user here, so the fields say what they need.
  // The address is read after the navigation has settled.
  const saved = !!plan;
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => {
      if (window.location.hash.startsWith('#plan-')) setTried(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const [failure, setFailure] = useState<string | null>(null);
  const [initial] = useState(() =>
    JSON.stringify([
      plan?.client.id ?? presetClient,
      String(plan?.planYear ?? year),
      plan?.filingStatus ?? '',
      plan?.entityType ?? '',
      plan?.name ?? '',
      plan?.planType ?? 'COMPREHENSIVE',
      (plan?.goals ?? []).filter((g) => g !== 'OTHER'),
      plan?.customGoals ?? [],
      plan?.notes ?? '',
      plan?.assignedTo?.userId ?? '',
      plan?.targetCompletionOn ?? '',
      plan?.nextDiscussionOn ?? '',
      [],
    ]),
  );
  const dirty =
    JSON.stringify([
      clientId,
      planYear,
      filing,
      // A prefill alone is not the staff member's change.
      entityOwn ?? '',
      name,
      type,
      goals,
      custom,
      notes,
      assigned,
      target,
      discuss,
      picked,
    ]) !== initial || goalPending;
  const problems: Record<string, string> = {
    ...(clientId ? {} : { client: 'Choose the client' }),
    ...(planYear ? {} : { year: 'Choose the planning year' }),
    ...(filing ? {} : { filing: 'Choose the filing status' }),
    ...(entity.trim() ? {} : { entity: 'Choose or type the entity type' }),
    ...(name.trim() ? {} : { name: 'Enter the plan name' }),
    ...(goals.length + custom.length || goalPending
      ? {}
      : { goals: 'Choose at least one planning goal or add a custom goal' }),
    ...(customGoalsValid(custom) ? {} : { custom: 'Fix the custom goals marked below' }),
    ...(assigned ? {} : { assigned: 'Assign a team member' }),
    ...(target ? {} : { target: 'Choose the target completion date' }),
  };
  const shown = (k: string) => (tried ? problems[k] : undefined);
  const client: PlanningClientRow['client'] | undefined =
    clients.data?.items.find((c) => c.client.id === clientId)?.client ?? plan?.client;
  const editable = !plan || plan.canEdit;
  const lib = library.data?.items.filter((s) => s.active && !s.archived) ?? [];

  const save = async (next: boolean): Promise<boolean> => {
    if (next && Object.keys(problems).length > 0) {
      setTried(true);
      onNotice(`Complete the required fields: ${Object.values(problems).join('; ')}.`, 'error');
      return false;
    }
    // R13: a custom goal that cannot be saved (empty, too long, twice) stops a draft's save too.
    if (problems.custom) {
      onNotice(`${problems.custom}.`, 'error');
      return false;
    }
    const goalProblem = goalPending ? goalDraftProblem(custom, goalDraft) : undefined;
    if (goalProblem) {
      setGoalTried(true);
      onNotice(`The custom goal you typed is not added yet. ${goalProblem}.`, 'error');
      return false;
    }
    const customGoals = [...custom, ...(goalPending ? [goalDraft] : [])].map((g) => g.trim());
    setBusy(true);
    setFailure(null);
    try {
      if (plan) {
        await api.taxPlanning.updatePlan(plan.id, {
          name: name.trim(),
          planYear: Number(planYear),
          planType: type,
          filingStatus: (filing || null) as never,
          entityType: entity || null,
          goals: goals as never,
          customGoals,
          notes: notes.trim() || null,
          assignedUserId: assigned || null,
          targetCompletionOn: target || null,
          nextDiscussionOn: discuss || null,
          etag: plan.etag,
        });
        // Said once the plan is read again: from then on nothing here counts as unsaved.
        await onSaved(plan.id, next);
        onNotice('Plan saved.', 'success');
      } else {
        const created = await api.taxPlanning.createPlan({
          clientId,
          planYear: Number(planYear),
          name: name.trim(),
          planType: type,
          filingStatus: (filing || null) as never,
          entityType: entity || null,
          goals: goals as never,
          customGoals,
          notes: notes.trim() || null,
          assignedUserId: assigned || null,
          targetCompletionOn: target || null,
          nextDiscussionOn: discuss || null,
        });
        for (const sid of picked)
          await api.taxPlanning.addStrategy(created.id, { kind: 'LIBRARY', strategyId: sid });
        onNotice('Plan saved as a draft.', 'success');
        await onSaved(created.id, next);
      }
      setBusy(false);
      return true;
    } catch (e) {
      // R03: a save that failed is not an unfinished field: it has its own notice, with Try Again.
      setFailure(planError(e));
      setBusy(false);
      return false;
    }
  };
  // A draft keeps unfinished work: only the client, year and name are needed to save one.
  const ready = !!clientId && !!name.trim() && !!planYear;
  const leave = useLeave(dirty && editable, () => save(false), failure);
  useStepSave(onSave, dirty && editable, busy, failure, () => save(false));
  const actions = (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className={outlined}
        disabled={busy || !ready || !editable}
        onClick={() => void save(false)}
      >
        Save as Draft
      </button>
      <button
        type="button"
        className={primary}
        disabled={busy || !clientId || !editable}
        onClick={() => void save(true)}
      >
        Next <ArrowRight aria-hidden weight="bold" className="size-4" />
      </button>
    </div>
  );
  return (
    <>
      <div className="flex justify-end">{actions}</div>
      {/* Review 3 R09: every field is disabled together while the plan cannot be changed (closed,
          archived, or frozen from Finalized on), so nothing reads as editable that a save refuses. */}
      <fieldset disabled={!editable} className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <section
            className={`${card} flex flex-col gap-3`}
            aria-label="Client and plan details"
            data-testid="step-client"
          >
            <h2 className="font-display text-xl font-bold text-heading">
              Client &amp; Plan Details
            </h2>
            <p className="-mt-2 text-sm text-muted">
              Select the client and basic information for this planning plan.
            </p>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <Select
                label="Client *"
                id={FIELD.client}
                value={clientId}
                error={shown('client')}
                disabled={!!plan}
                onChange={(e) => {
                  setClientId(e.target.value);
                  const c = clients.data?.items.find((x) => x.client.id === e.target.value);
                  if (c && !name) setName(`${year} Tax Strategy Plan - ${c.client.name}`);
                  // R13: the new client's own preset replaces what was there; a client whose
                  // entity type maps to no preset leaves the staff member's own choice alone.
                  if (c?.entityPreset) setEntityOwn(null);
                }}
                options={[
                  {
                    value: '',
                    label: clients.isError ? 'Clients are not available' : 'Choose a client…',
                  },
                  ...(clients.data?.items ?? []).map((c) => ({
                    value: c.client.id,
                    label: c.client.name,
                  })),
                ]}
              />
              {client ? (
                <div
                  className="flex items-center gap-3 rounded-lg border border-divider p-2 text-sm"
                  data-testid="client-card"
                >
                  <Avatar name={client.name} size="lg" />
                  <span>
                    <span className="block font-semibold text-heading">{client.name}</span>
                    <span className="block text-xs text-muted">
                      {client.accountType === 'BUSINESS' ? 'Business' : 'Individual'} ·{' '}
                      {client.email}
                    </span>
                    <span className="block text-xs text-muted">{client.phone}</span>
                  </span>
                </div>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Select
                label="Planning Year *"
                id={FIELD.year}
                value={planYear}
                error={shown('year')}
                onChange={(e) => setPlanYear(e.target.value)}
                options={[year - 1, year, year + 1].map((y) => ({
                  value: String(y),
                  label: String(y),
                }))}
              />
              <Select
                label="Filing Status *"
                id={FIELD.filing}
                value={filing}
                error={shown('filing')}
                onChange={(e) => setFiling(e.target.value as never)}
                options={[
                  { value: '', label: 'Choose a filing status…' },
                  ...Object.entries(FILING).map(([value, label]) => ({ value, label })),
                ]}
              />
              <div className="flex flex-col gap-1">
                <EntityField
                  // Another client (or its prefill arriving) starts the field again, so a
                  // half-typed custom type of the last client does not hold the new preset.
                  key={`${clientId}:${entityPrefill}`}
                  value={entity}
                  onChange={setEntityOwn}
                  error={shown('entity')}
                />
                {entityOwn === null && entityPrefill ? (
                  <p className="text-xs text-muted" data-testid="entity-prefill-note">
                    From the client&rsquo;s entity type in Clients. Change it if this plan needs
                    another.
                  </p>
                ) : null}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <Input
                label="Plan Name *"
                id={FIELD.name}
                value={name}
                error={shown('name')}
                onChange={(e) => setName(e.target.value)}
              />
              <fieldset className="flex flex-col">
                <legend className="mb-1 text-sm font-medium text-heading">Plan Type</legend>
                {[
                  ['COMPREHENSIVE', 'Comprehensive Plan'],
                  ['FOCUSED', 'Focused Plan'],
                ].map(([v, l]) => (
                  <label key={v} className="flex min-h-8 items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="plan-type"
                      checked={type === v}
                      onChange={() => setType(v as never)}
                    />{' '}
                    {l}
                  </label>
                ))}
              </fieldset>
            </div>
          </section>
          <section
            className={`${card} flex flex-col gap-2`}
            aria-label="Planning goals"
            data-testid="step-goals-box"
            id={FIELD.goals}
            tabIndex={-1}
          >
            <h2 className="font-display text-xl font-bold text-heading">
              Planning Goals <span className="text-danger">*</span>
            </h2>
            <p className="-mt-1 text-sm text-muted">
              Select the client&apos;s goals for this planning plan, or add their own below: at
              least one.
            </p>
            {shown('goals') ? (
              <p role="alert" className="text-sm text-danger">
                {shown('goals')}
              </p>
            ) : null}
            <div className="grid gap-x-4 sm:grid-cols-2">
              {Object.entries(GOALS)
                .filter(([g]) => g !== 'OTHER')
                .map(([g, label]) => (
                  <Checkbox
                    key={g}
                    label={label}
                    checked={goals.includes(g)}
                    disabled={!editable}
                    onChange={(e) =>
                      setGoals(e.target.checked ? [...goals, g] : goals.filter((x) => x !== g))
                    }
                  />
                ))}
            </div>
            <div className="border-t border-divider pt-3">
              <CustomGoals
                value={custom}
                onChange={setCustom}
                draft={goalDraft}
                onDraft={setGoalDraft}
                tried={goalTried}
                onTried={setGoalTried}
                disabled={!editable}
                addId={FIELD.otherGoal}
              />
            </div>
          </section>
          <section className={card} aria-label="Plan notes">
            <h2 className="mb-2 font-display text-xl font-bold text-heading">Plan Notes</h2>
            <Textarea
              label="Internal notes (staff only)"
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Enter notes here..."
            />
          </section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <section
            className={`${card} flex flex-col gap-2`}
            aria-label="Planning strategies"
            data-testid="step-strategies-box"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-xl font-bold text-heading">Planning Strategies</h2>
                <p className="text-sm text-muted">Select the strategies to include in this plan.</p>
              </div>
              <Link href="/tax-planning/strategies" className={linkBtn}>
                View All Strategies <ArrowRight aria-hidden weight="bold" className="size-3" />
              </Link>
            </div>
            {plan ? (
              <ul>
                {plan.strategies.map((s) => (
                  <li
                    key={s.id}
                    className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-t border-divider py-1.5 text-sm first:border-t-0"
                  >
                    <span className="font-medium text-heading">{s.name}</span>
                    <span className="text-muted">
                      {s.estimate.cents === null ? 'N/A' : money(s.estimate.cents)}
                    </span>
                    <PriorityPill priority={s.priority} />
                  </li>
                ))}
                {plan.strategies.length === 0 ? (
                  <li className={quiet}>No strategies yet. Add them in Goals &amp; Strategies.</li>
                ) : null}
              </ul>
            ) : (
              <ul className="max-h-72 overflow-auto">
                {lib.map((s) => (
                  <li
                    key={s.id}
                    className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 border-t border-divider py-1.5 text-sm first:border-t-0"
                  >
                    <input
                      type="checkbox"
                      aria-label={s.name}
                      className="size-4"
                      checked={picked.includes(s.id)}
                      onChange={(e) =>
                        setPicked(
                          e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id),
                        )
                      }
                    />
                    <span className="font-medium text-heading">{s.name}</span>
                    <span className="text-muted">{CATEGORY_LABEL[s.category]}</span>
                    <PriorityPill priority={s.defaultPriority} />
                  </li>
                ))}
                {library.isPending ? <li className={quiet}>Loading…</li> : null}
              </ul>
            )}
            <p className="text-xs text-muted">
              {plan
                ? 'Estimates come from the client’s figures.'
                : 'Estimates appear once the plan is saved and its figures are entered.'}
            </p>
          </section>
          <section
            className={`${card} flex flex-col gap-3`}
            aria-label="Assign and schedule"
            data-testid="step-assign"
          >
            <h2 className="font-display text-xl font-bold text-heading">Assign &amp; Schedule</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <Select
                label="Assigned To *"
                id={FIELD.assigned}
                value={assigned}
                error={shown('assigned')}
                onChange={(e) => setAssigned(e.target.value)}
                options={[
                  { value: '', label: 'Select team member' },
                  ...(team.data ?? []).map((m) => ({ value: m.user.id, label: m.user.name })),
                ]}
              />
              <Input
                label="Target Completion Date *"
                id={FIELD.target}
                type="date"
                value={target}
                error={shown('target')}
                onChange={(e) => setTarget(e.target.value)}
              />
              <Input
                label="Next Client Discussion Date"
                type="date"
                value={discuss}
                onChange={(e) => setDiscuss(e.target.value)}
              />
            </div>
          </section>
        </div>
      </fieldset>
      <p className="text-xs text-muted">
        <span className="text-danger">*</span> Required. Notes and planning strategies are optional.
      </p>
      <footer className="flex flex-wrap items-center justify-between gap-3">
        <CancelButton leave={leave} />
        {actions}
      </footer>
      {leave.prompt}
    </>
  );
}

/**
 * C24 (Review 2): the entity presets, and Other to type a custom one (kept as typed). A value
 * that is not a preset (a custom one saved earlier) opens on Other with its text.
 */
function EntityField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  error: string | undefined;
}) {
  const preset = (ENTITY_PRESETS as readonly string[]).includes(value);
  // Typing a custom one, or a value from elsewhere (the client's record) that is no preset.
  const [typing, setTyping] = useState(false);
  const custom = typing || (!!value && !preset);
  return (
    <div className="flex flex-col gap-2">
      <Select
        label="Entity Type *"
        id={custom ? undefined : FIELD.entity}
        value={custom ? 'OTHER' : value}
        error={custom ? undefined : error}
        onChange={(e) => {
          if (e.target.value === 'OTHER') {
            setTyping(true);
            onChange('');
          } else {
            setTyping(false);
            onChange(e.target.value);
          }
        }}
        options={[
          { value: '', label: 'Choose an entity type…' },
          ...ENTITY_PRESETS.map((v) => ({ value: v, label: v })),
          { value: 'OTHER', label: 'Other (type it)' },
        ]}
      />
      {custom ? (
        <Input
          label="Custom entity type *"
          id={FIELD.entity}
          value={value}
          error={error}
          maxLength={60}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : null}
    </div>
  );
}

type Leave = { go: (to: () => void) => void; prompt: ReactNode };

/**
 * C07 (Review 2): leaving a step with unsaved changes asks first: Save Draft, Discard or Keep
 * Editing. `save` answers whether it saved. A Back out of the page (the origin bar) asks too.
 */
function useLeave(
  dirty: boolean,
  save: () => Promise<boolean>,
  failure: string | null = null,
): Leave {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [saving, setSaving] = useState(false);
  useUnsavedChanges(dirty);
  const go = (to: () => void) => (dirty ? setPending(() => to) : to());
  const prompt = pending ? (
    <Modal
      open
      title="Leave without saving?"
      onClose={() => setPending(null)}
      footer={
        <>
          <Button variant="secondary" onClick={() => setPending(null)}>
            Keep Editing
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              const to = pending;
              setPending(null);
              to();
            }}
          >
            Discard
          </Button>
          <Button
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              const saved = await save();
              setSaving(false);
              if (!saved) return;
              const to = pending;
              setPending(null);
              to();
            }}
          >
            Save Draft
          </Button>
        </>
      }
    >
      <p className="text-sm text-text" data-testid="leave-prompt">
        This step has changes that are not saved. Save them as a draft, discard them, or keep
        editing.
      </p>
      {/* R03: Save Draft did not go through: said here too, since the prompt covers the page. */}
      {failure ? (
        <p
          role="alert"
          data-testid="leave-save-failed"
          className="mt-3 rounded-lg bg-danger-soft p-3 text-sm text-danger"
        >
          <span className="font-semibold">Not saved.</span> {failure} Your changes are still here:
          try Save Draft again, or keep editing.
        </p>
      ) : null}
    </Modal>
  ) : null;
  return { go, prompt };
}

/**
 * Review 3 R03: tells the editor how the step's saving stands (unsaved changes, saving, or a save
 * that failed, with the way to try it again).
 */
function useStepSave(
  onSave: (s: StepSave) => void,
  dirty: boolean,
  saving: boolean,
  failure: string | null,
  retry: () => Promise<boolean>,
) {
  const retryRef = useRef(retry);
  useEffect(() => {
    retryRef.current = retry;
  });
  useEffect(() => {
    onSave({ dirty, saving, failure, retry: () => void retryRef.current() });
  }, [onSave, dirty, saving, failure]);
}

/** C07 (Review 2): Cancel on every step, back to Tax Planning, asking first when work is unsaved. */
function CancelButton({ leave }: { leave: Leave }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={outlined}
      data-testid="plan-cancel"
      onClick={() => leave.go(() => router.push('/tax-planning'))}
    >
      Cancel
    </button>
  );
}

type Meta = { source: string; asOf: string };

/**
 * Financial Overview. C06 (Review 2): each figure keeps where it came from and its as-of date,
 * and Add takes the firm's own additional items (an amount each), shown and kept with the rest.
 */
function StepFinancial({ plan, onNotice, onSave, onSaved, onNext, onBack }: StepProps) {
  const router = useRouter();
  const catalog = useApiQuery([...TP_KEY, 'input-catalog'], () => api.taxPlanning.inputCatalog());
  const year = plan.planYear;
  const saved = plan.inputs ?? [];
  const startVals = () =>
    Object.fromEntries(
      saved.map((i) => [
        `${i.key}|${i.kind}`,
        i.amountCents !== null ? toDollars(i.amountCents) : (i.textValue ?? ''),
      ]),
    );
  const startMeta = () => {
    const out: Record<string, Meta> = {};
    for (const i of saved) {
      if (out[i.key] && i.kind !== 'PROJECTED') continue;
      out[i.key] = { source: i.source, asOf: i.asOf ? i.asOf.slice(0, 10) : '' };
    }
    return out;
  };
  const startCustom = () => [
    ...new Map(
      saved.filter((i) => i.key.startsWith('custom_')).map((i) => [i.key, i.label]),
    ).entries(),
  ];
  const [vals, setVals] = useState<Record<string, string>>(startVals);
  const [meta, setMeta] = useState<Record<string, Meta>>(startMeta);
  const [custom, setCustom] = useState<[string, string][]>(startCustom);
  const [initial] = useState(() => JSON.stringify([startVals(), startMeta(), startCustom()]));
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const dirty = JSON.stringify([vals, meta, custom]) !== initial;
  const rows = [
    ...(catalog.data ?? []).map((c) => ({
      key: c.key,
      label: c.label,
      type: c.type,
      group: c.group,
    })),
    ...custom.map(([key, label]) => ({
      key,
      label,
      type: 'MONEY' as const,
      group: 'Additional items',
    })),
  ];
  const save = async (go: boolean): Promise<boolean> => {
    setBusy(true);
    setFailure(null);
    try {
      const inputs = rows.flatMap((c) =>
        (['HISTORICAL', 'PROJECTED'] as const).flatMap((kind) => {
          const v = (vals[`${c.key}|${kind}`] ?? '').trim();
          if (!v) return [];
          const m = meta[c.key];
          const base = {
            key: c.key,
            kind,
            taxYear: kind === 'HISTORICAL' ? year - 1 : year,
            source: m?.source || 'Manual entry',
            asOf: m?.asOf ? `${m.asOf}T12:00:00.000Z` : null,
          };
          return [
            c.type === 'MONEY'
              ? {
                  ...base,
                  amountCents: dollars(v),
                  // C06: an additional item keeps its name exactly as typed.
                  ...(c.key.startsWith('custom_') ? { textValue: c.label } : {}),
                }
              : { ...base, textValue: v },
          ];
        }),
      );
      if (inputs.length === 0) {
        onNotice('Enter at least one figure.', 'error');
        setBusy(false);
        return false;
      }
      await api.taxPlanning.saveInputs(plan.id, { inputs: inputs as never, etag: plan.etag });
      await onSaved();
      onNotice('Figures saved.', 'success');
      setBusy(false);
      if (go) onNext?.();
      return true;
    } catch (e) {
      setFailure(planError(e));
      setBusy(false);
      return false;
    }
  };
  const leave = useLeave(dirty && plan.canEdit, () => save(false), failure);
  useStepSave(onSave, dirty && plan.canEdit, busy, failure, () => save(false));
  if (plan.inputs === null)
    return (
      <section className={card}>
        <p className={quiet}>The financial figures are restricted for your role.</p>
        <div className="mt-3 flex gap-2">
          <button type="button" className={outlined} onClick={onBack}>
            Back
          </button>
          <button type="button" className={outlined} onClick={() => router.push('/tax-planning')}>
            Cancel
          </button>
        </div>
      </section>
    );
  const groups = [...new Set(rows.map((r) => r.group))];
  const addItem = () => {
    const key = customKey(newName);
    if (!key) return onNotice('Name the item first.', 'error');
    if (rows.some((r) => r.key === key)) return onNotice('That item is already listed.', 'error');
    setCustom([...custom, [key, newName.trim()]]);
    setNewName('');
  };
  return (
    <>
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Financial overview"
        data-testid="step-financial"
        id={FIELD.figures}
        tabIndex={-1}
      >
        <h2 className="font-display text-xl font-bold text-heading">Financial Overview</h2>
        <p className="-mt-2 text-sm text-muted">
          Enter what you know for {year - 1} (prior year) and {year} (projected), with where each
          figure came from and its as-of date. A missing figure stays empty: nothing is estimated
          for you.
        </p>
        {plan.staleData ? (
          <p role="status" className="rounded-lg bg-warning-soft p-2 text-sm text-warning">
            Some of the client&apos;s figures are more than a year old. Update them.
          </p>
        ) : null}
        {!plan.canEdit ? (
          <p className="text-sm text-muted" data-testid="figures-locked">
            {plan.status === 'CLOSED'
              ? 'These figures are read-only while the plan is closed.'
              : 'These figures are read-only.'}
          </p>
        ) : null}
        {/* Tax Planning 390 px: `relative`, so the grid's hidden labels stay inside its scroll.
            Review 3 R09: a fieldset, so every figure (a custom item too) is disabled with the plan. */}
        {groups.map((g) => (
          <fieldset key={g} disabled={!plan.canEdit} className="relative min-w-0 overflow-x-auto">
            <h3 className="mb-1 text-sm font-semibold text-action">{g}</h3>
            <div className="grid min-w-[44rem] grid-cols-[1.4fr_1fr_1fr_1.2fr_1fr] gap-x-3 gap-y-2">
              <span className="text-xs font-semibold text-muted">Figure</span>
              {/* R13 (Review 3): the amount headings are blue, with their year and currency. */}
              <span className="text-xs font-semibold text-action">{year - 1} (prior year, $)</span>
              <span className="text-xs font-semibold text-action">{year} (projected, $)</span>
              <span className="text-xs font-semibold text-muted">Source</span>
              <span className="text-xs font-semibold text-muted">As of</span>
              {rows
                .filter((r) => r.group === g)
                .map((r) => (
                  <div key={r.key} className="contents" data-testid={`figure-${r.key}`}>
                    <span className="self-center text-sm text-heading">{r.label}</span>
                    <Input
                      label={`${r.label} ${year - 1}`}
                      hideLabel
                      value={vals[`${r.key}|HISTORICAL`] ?? ''}
                      onChange={(e) =>
                        setVals({ ...vals, [`${r.key}|HISTORICAL`]: e.target.value })
                      }
                    />
                    <Input
                      label={`${r.label} ${year}`}
                      hideLabel
                      value={vals[`${r.key}|PROJECTED`] ?? ''}
                      onChange={(e) => setVals({ ...vals, [`${r.key}|PROJECTED`]: e.target.value })}
                    />
                    <Select
                      label={`${r.label} source`}
                      hideLabel
                      value={meta[r.key]?.source ?? ''}
                      onChange={(e) =>
                        setMeta({
                          ...meta,
                          [r.key]: { source: e.target.value, asOf: meta[r.key]?.asOf ?? '' },
                        })
                      }
                      options={[
                        { value: '', label: 'Choose a source…' },
                        ...[
                          ...FIGURE_SOURCES,
                          ...(meta[r.key]?.source &&
                          !(FIGURE_SOURCES as readonly string[]).includes(meta[r.key]!.source)
                            ? [meta[r.key]!.source]
                            : []),
                        ].map((v) => ({ value: v, label: v })),
                      ]}
                    />
                    <Input
                      label={`${r.label} as of`}
                      hideLabel
                      type="date"
                      value={meta[r.key]?.asOf ?? ''}
                      onChange={(e) =>
                        setMeta({
                          ...meta,
                          [r.key]: { source: meta[r.key]?.source ?? '', asOf: e.target.value },
                        })
                      }
                    />
                  </div>
                ))}
            </div>
          </fieldset>
        ))}
        {plan.canEdit ? (
          <div className="flex flex-wrap items-end gap-2" data-testid="add-figure">
            <div className="w-72 max-w-full">
              <Input
                label="Additional item"
                value={newName}
                maxLength={60}
                placeholder="Home office costs"
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
            <button type="button" className={subtle} onClick={addItem}>
              <Plus aria-hidden weight="bold" className="size-4" /> Add Item
            </button>
          </div>
        ) : null}
      </section>
      <footer className="flex flex-wrap justify-between gap-3">
        <span className="flex gap-2">
          <button type="button" className={outlined} onClick={() => leave.go(onBack)}>
            <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back
          </button>
          <CancelButton leave={leave} />
        </span>
        <span className="flex gap-2">
          <button
            type="button"
            className={outlined}
            disabled={busy || !plan.canEdit}
            onClick={() => void save(false)}
          >
            Save as Draft
          </button>
          <button
            type="button"
            className={primary}
            disabled={busy || !plan.canEdit}
            onClick={() => void save(true)}
          >
            Next <ArrowRight aria-hidden weight="bold" className="size-4" />
          </button>
        </span>
      </footer>
      {leave.prompt}
    </>
  );
}

/**
 * Steps 3 and 4 save each change as it is made. `run` takes the changes in turn (plan-saves), and
 * the plan is read again after the last one. `runAlone` is for a call that sends no etag: nothing
 * else can be changed (`alone`) until the plan is read again.
 */
function usePlanSaves({
  plan,
  onNotice,
  onSave,
  onSaved,
}: Pick<StepProps, 'plan' | 'onNotice' | 'onSave' | 'onSaved'>) {
  const qc = useQueryClient();
  const [alone, setAlone] = useState(false);
  const failed = useRef(false);
  const run = async (
    work: (now: TaxPlanDetail) => Promise<TaxPlanDetail | void>,
    done?: string,
  ): Promise<boolean> => {
    if (!savesWaiting(plan.id)) failed.current = false;
    try {
      const saved = await saveInTurn(plan, work);
      if (saved) qc.setQueryData([...TP_KEY, 'plan', plan.id], saved);
      if (!failed.current) onSave(IDLE);
      if (done) onNotice(done, 'success');
      if (!savesWaiting(plan.id)) await onSaved();
      return true;
    } catch (e) {
      // R03: one that did not save says so, and the changes saved after it do not hide it.
      failed.current = true;
      onSave({ ...IDLE, failure: planError(e) });
      return false;
    }
  };
  const runAlone = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    setAlone(true);
    const ok = await run(async () => void (await work()), done);
    setAlone(false);
    return ok;
  };
  return { run, runAlone, alone };
}

function StepStrategies({ plan, onNotice, onSave, onSaved, onNext, onBack }: StepProps) {
  const library = useApiQuery([...TP_KEY, 'library-pick'], () =>
    api.taxPlanning.strategies({ pageSize: 100 }),
  );
  const [adding, setAdding] = useState(false);
  const [override, setOverride] = useState<PlanStrategy>();
  const { run, runAlone, alone } = usePlanSaves({ plan, onNotice, onSave, onSaved });
  const locked = !plan.canEdit || alone;
  const move = (sid: string, by: number) =>
    void run(async (now) => {
      const ids = now.strategies.map((s) => s.id);
      const i = ids.indexOf(sid);
      const j = i + by;
      if (i < 0 || j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
      return api.taxPlanning.reorderStrategies(plan.id, { ids, etag: now.etag });
    });
  const free = (library.data?.items ?? []).filter(
    (l) => l.active && !l.archived && !plan.strategies.some((s) => s.strategyId === l.id),
  );
  return (
    <>
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Goals and strategies"
        data-testid="step-strategies"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-xl font-bold text-heading">Goals &amp; Strategies</h2>
          <button
            type="button"
            className={outlined}
            id={FIELD.strategies}
            disabled={locked}
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Add Strategy
          </button>
        </div>
        {plan.goals.length ? (
          <p className="text-sm text-muted" data-testid="plan-goals-line">
            Goals:{' '}
            {[
              // R13: the client's own goals by name, in place of "Other".
              ...plan.goals.filter((g) => g !== 'OTHER').map((g) => GOALS[g]),
              ...plan.customGoals,
            ].join(', ') || GOALS.OTHER}
          </p>
        ) : null}
        {plan.strategies.length === 0 ? (
          <p className={quiet}>No strategies yet. Add one from the library or write your own.</p>
        ) : null}
        <ul className="flex flex-col">
          {plan.strategies.map((s, i) => (
            <li
              key={s.id}
              className="grid grid-cols-[auto_1fr] items-center gap-3 border-t border-divider py-2 text-sm first:border-t-0 lg:grid-cols-[auto_1fr_8rem_8rem_9rem_auto]"
              data-testid="plan-strategy"
            >
              <input
                type="checkbox"
                aria-label={`Include ${s.name}`}
                className="size-4"
                checked={s.selected}
                disabled={locked}
                onChange={(e) => {
                  const selected = e.target.checked;
                  void run((now) =>
                    api.taxPlanning.updateStrategy(plan.id, s.id, { selected, etag: now.etag }),
                  );
                }}
              />
              <span className="min-w-0">
                <span className="block font-semibold text-heading">
                  {s.name}
                  {s.custom ? ' (custom)' : ''}
                </span>
                <span className="block text-xs text-muted">
                  {CATEGORY_LABEL[s.category]}
                  {s.estimate.cents === null
                    ? ` · ${s.estimate.unavailableReason ?? 'No estimate'}`
                    : s.estimate.basis
                      ? ` · ${s.estimate.basis}`
                      : ''}
                </span>
              </span>
              <span className="font-medium text-heading">
                {s.estimate.cents === null ? 'N/A' : money(s.estimate.cents)}
                {s.estimate.overridden ? (
                  <span className="block text-xs font-normal text-warning">overridden</span>
                ) : null}
              </span>
              <Select
                label={`Priority of ${s.name}`}
                hideLabel
                value={s.priority}
                disabled={locked}
                onChange={(e) => {
                  const priority = e.target.value as never;
                  void run((now) =>
                    api.taxPlanning.updateStrategy(plan.id, s.id, { priority, etag: now.etag }),
                  );
                }}
                options={Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label }))}
              />
              <button
                type="button"
                className={`${subtle} min-h-9`}
                disabled={!plan.canOverride || locked}
                onClick={() => setOverride(s)}
              >
                Override estimate
              </button>
              <span className="flex gap-1">
                <button
                  type="button"
                  aria-label={`Move ${s.name} up`}
                  disabled={i === 0 || locked}
                  onClick={() => move(s.id, -1)}
                  className="flex size-8 items-center justify-center rounded text-muted hover:bg-canvas disabled:opacity-40"
                >
                  <ArrowUp aria-hidden weight="bold" className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${s.name} down`}
                  disabled={i === plan.strategies.length - 1 || locked}
                  onClick={() => move(s.id, 1)}
                  className="flex size-8 items-center justify-center rounded text-muted hover:bg-canvas disabled:opacity-40"
                >
                  <ArrowDown aria-hidden weight="bold" className="size-4" />
                </button>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm font-semibold text-heading" data-testid="projected">
          Projected savings:{' '}
          {plan.projectedSavingsCents === null
            ? 'N/A'
            : `${money(plan.projectedSavingsCents)} (estimated)`}
        </p>
        {plan.overlapNotes.map((n) => (
          <p key={n} className="text-xs text-muted">
            {n}
          </p>
        ))}
      </section>
      <PlanScenarios plan={plan} onNotice={onNotice} onSaved={onSaved} />
      <footer className="flex flex-wrap justify-between gap-3">
        <span className="flex gap-2">
          <button type="button" className={outlined} onClick={onBack}>
            <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back
          </button>
          {/* C07 (Review 2): Cancel on every step; this step saves each change as it is made. */}
          <Link href="/tax-planning" className={outlined} data-testid="plan-cancel">
            Cancel
          </Link>
        </span>
        <button type="button" className={primary} onClick={onNext}>
          Next <ArrowRight aria-hidden weight="bold" className="size-4" />
        </button>
      </footer>
      {adding ? (
        <AddStrategy
          free={free.map((l) => ({ id: l.id, name: l.name }))}
          onClose={() => setAdding(false)}
          onAdd={async (body) => {
            setAdding(false);
            await runAlone(
              () => api.taxPlanning.addStrategy(plan.id, body as never),
              'Strategy added.',
            );
          }}
        />
      ) : null}
      {override ? (
        <OverrideDialog
          strategy={override}
          onClose={() => setOverride(undefined)}
          onSave={async (cents, reason) => {
            const s = override;
            setOverride(undefined);
            await run(
              (now) =>
                api.taxPlanning.updateStrategy(
                  plan.id,
                  s.id,
                  cents === null
                    ? { overrideSavingsCents: null, etag: now.etag }
                    : { overrideSavingsCents: cents, overrideReason: reason, etag: now.etag },
                ),
              'Estimate updated.',
            );
          }}
        />
      ) : null}
    </>
  );
}

/**
 * C20 (Review 2): the client's Tax Savings Calculator scenarios, where the plan is worked on: each
 * opens in the calculator, and one not yet in this plan is added to it as a snapshot that never
 * changes (the kept inputs, worked out again now and saved with the plan).
 */
function PlanScenarios({
  plan,
  onNotice,
  onSaved,
}: {
  plan: TaxPlanDetail;
  onNotice: (t: string, tone: 'success' | 'error') => void;
  onSaved: () => Promise<unknown>;
}) {
  const scenarios = useApiQuery([...TP_KEY, 'scenarios', 'client', plan.client.id], () =>
    api.taxPlanning.scenarios({ clientId: plan.client.id, pageSize: 25 }),
  );
  if (plan.inputs === null) return null;
  const rows = scenarios.data?.items ?? [];
  return (
    <section
      className={`${card} flex flex-col gap-2`}
      aria-label="Scenarios"
      data-testid="plan-scenarios"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-heading">Scenarios</h2>
        <Link href="/tax-planning/calculator" className={linkBtn}>
          New Scenario <ArrowRight aria-hidden weight="bold" className="size-3" />
        </Link>
      </div>
      {scenarios.isError ? <p className={quiet}>The scenarios could not be loaded.</p> : null}
      {scenarios.data && rows.length === 0 ? (
        <p className={quiet}>No saved scenarios for {plan.client.name} yet.</p>
      ) : null}
      <ul>
        {rows.map((sc) => (
          <li
            key={sc.id}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
          >
            <Link
              href={`/tax-planning/calculator?scenario=${sc.id}`}
              className="font-medium text-link"
              data-testid="scenario-link"
            >
              {sc.name ?? 'Scenario'} · {sc.taxYear}
            </Link>
            <span className="flex items-center gap-3 text-muted">
              {sc.result.differenceCents === null
                ? 'N/A'
                : `${money(sc.result.differenceCents)} (est.)`}
              {sc.plan?.id === plan.id ? (
                <span className="text-success">In this plan</span>
              ) : (
                <button
                  type="button"
                  className="font-medium text-link"
                  disabled={!plan.canEdit}
                  onClick={async () => {
                    try {
                      await api.taxPlanning.saveScenario({
                        ...(sc.name ? { name: sc.name } : {}),
                        planId: plan.id,
                        calculation: {
                          clientId: plan.client.id,
                          taxYear: sc.taxYear,
                          ...(sc.filingStatus ? { filingStatus: sc.filingStatus } : {}),
                          baseline: sc.baseline,
                          strategy: sc.strategy,
                        },
                      });
                      onNotice('Scenario added to the plan.', 'success');
                      await onSaved();
                    } catch (e) {
                      onNotice(planError(e), 'error');
                    }
                  }}
                >
                  Add to this plan
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddStrategy({
  free,
  onClose,
  onAdd,
}: {
  free: { id: string; name: string }[];
  onClose: () => void;
  onAdd: (b: unknown) => Promise<void>;
}) {
  const [mode, setMode] = useState<'LIBRARY' | 'CUSTOM'>('LIBRARY');
  const [sid, setSid] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('DEDUCTIONS');
  const [assumptions, setAssumptions] = useState('');
  return (
    <Modal
      open
      title="Add Strategy"
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={mode === 'LIBRARY' ? !sid : !name.trim()}
            onClick={() =>
              void onAdd(
                mode === 'LIBRARY'
                  ? { kind: 'LIBRARY', strategyId: sid }
                  : {
                      kind: 'CUSTOM',
                      name: name.trim(),
                      category,
                      assumptions: assumptions.trim() || null,
                    },
              )
            }
          >
            Add Strategy
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="add-strategy">
        <Select
          label="From"
          value={mode}
          onChange={(e) => setMode(e.target.value as never)}
          options={[
            { value: 'LIBRARY', label: 'The strategy library' },
            { value: 'CUSTOM', label: 'A custom strategy for this client' },
          ]}
        />
        {mode === 'LIBRARY' ? (
          <Select
            label="Strategy"
            value={sid}
            onChange={(e) => setSid(e.target.value)}
            options={[
              {
                value: '',
                label: free.length ? 'Choose a strategy…' : 'Every strategy is already in the plan',
              },
              ...free.map((f) => ({ value: f.id, label: f.name })),
            ]}
          />
        ) : (
          <>
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Select
              label="Category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              options={Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }))}
            />
            <Textarea
              label="Assumptions"
              rows={3}
              value={assumptions}
              onChange={(e) => setAssumptions(e.target.value)}
            />
          </>
        )}
      </div>
    </Modal>
  );
}

function OverrideDialog({
  strategy,
  onClose,
  onSave,
}: {
  strategy: PlanStrategy;
  onClose: () => void;
  onSave: (cents: number | null, reason: string) => Promise<void>;
}) {
  const [v, setV] = useState(
    strategy.estimate.cents === null ? '' : toDollars(strategy.estimate.cents),
  );
  const [reason, setReason] = useState(strategy.overrideReason ?? '');
  return (
    <Modal
      open
      title="Override estimate"
      subtitle={strategy.name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {strategy.estimate.overridden ? (
            <Button variant="secondary" onClick={() => void onSave(null, '')}>
              Use the model&apos;s figure
            </Button>
          ) : null}
          <Button
            disabled={!v.trim() || !reason.trim()}
            onClick={() => void onSave(dollars(v), reason.trim())}
          >
            Save Override
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="override-dialog">
        <p className="text-sm text-muted">
          The model says{' '}
          {strategy.estimate.modelCents === null
            ? 'nothing yet'
            : money(strategy.estimate.modelCents)}
          . An override needs a reason and is recorded.
        </p>
        <Input label="Estimated savings ($)" value={v} onChange={(e) => setV(e.target.value)} />
        <Textarea
          label="Reason"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Modal>
  );
}

/**
 * A field of step 4, saved when it is left. What is being typed stays through the person's own
 * saves; a value that came from elsewhere replaces it.
 */
function LeaveField({
  saved,
  onSave,
  children,
}: {
  saved: string;
  onSave: (value: string | null) => void;
  children: (field: {
    defaultValue: string;
    onBlur: (e: { target: { value: string } }) => void;
  }) => ReactNode;
}) {
  const [shown, setShown] = useState({ saved, turn: 0, own: [] as string[] });
  if (saved !== shown.saved)
    setShown({ ...shown, saved, turn: shown.turn + (shown.own.includes(saved) ? 0 : 1) });
  return (
    <Fragment key={shown.turn}>
      {children({
        defaultValue: saved,
        onBlur: (e) => {
          const value = e.target.value.trim();
          // Back to the saved text while an own change is on its way: that is a change too.
          if (value === saved && (shown.own.at(-1) ?? saved) === saved) return;
          setShown((s) => ({ ...s, own: [...s.own, value] }));
          onSave(value || null);
        },
      })}
    </Fragment>
  );
}

function StepImplementation({ plan, onNotice, onSave, onSaved, onNext, onBack }: StepProps) {
  const docs = useApiQuery([...TP_KEY, 'client-docs', plan.client.id], () =>
    api.documents.list(plan.client.id, { limit: 50 }),
  );
  const [docId, setDocId] = useState('');
  const [docStrategyId, setDocStrategyId] = useState('');
  const { run, runAlone, alone } = usePlanSaves({ plan, onNotice, onSave, onSaved });
  const locked = !plan.canTrack || alone;
  const chosen = plan.strategies.filter((s) => s.selected);
  // A file that a newer version replaced is not offered again.
  const files = (docs.data?.items ?? []).filter((d) => !d.superseded);
  const from = `/tax-planning/plans/${plan.id}/edit/implementation`;
  return (
    <>
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Implementation plan"
        data-testid="step-implementation"
      >
        <h2 className="font-display text-xl font-bold text-heading">Implementation Plan</h2>
        {chosen.length === 0 ? (
          <p className={quiet}>Select a strategy in Goals &amp; Strategies first.</p>
        ) : null}
        <ul>
          {chosen.map((s) => (
            <li
              key={s.id}
              className="grid gap-3 border-t border-divider py-3 first:border-t-0 sm:grid-cols-[1fr_10rem_10rem]"
              data-testid="impl-row"
            >
              <span>
                <span className="block font-semibold text-heading">{s.name}</span>
                <LeaveField
                  saved={s.assumptions ?? ''}
                  onSave={(assumptions) =>
                    void run(
                      (now) =>
                        api.taxPlanning.updateStrategy(plan.id, s.id, {
                          assumptions,
                          etag: now.etag,
                        }),
                      'Saved.',
                    )
                  }
                >
                  {(field) => (
                    <Textarea
                      label="Assumptions"
                      rows={2}
                      placeholder="Assumptions"
                      disabled={!plan.canEdit || alone}
                      {...field}
                    />
                  )}
                </LeaveField>
              </span>
              <Select
                label={`Status of ${s.name}`}
                value={s.status}
                // C27: the implementation is tracked after approval; declining is a change of
                // the plan's content (Revise first).
                disabled={locked || (!plan.canEdit && s.status === 'DECLINED')}
                onChange={(e) => {
                  const status = e.target.value as never;
                  void run(
                    (now) =>
                      api.taxPlanning.updateStrategy(plan.id, s.id, { status, etag: now.etag }),
                    'Status saved.',
                  );
                }}
                options={[
                  ['PROPOSED', 'Proposed'],
                  ['ACCEPTED', 'Accepted'],
                  ['IN_PROGRESS', 'In progress'],
                  ['IMPLEMENTED', 'Implemented'],
                  ['DECLINED', 'Declined'],
                ]
                  .filter(([value]) => plan.canEdit || value !== 'DECLINED' || s.status === value)
                  .map(([value, label]) => ({ value: value!, label: label! }))}
              />
              <LeaveField
                saved={s.implementedOn ?? ''}
                onSave={(implementedOn) =>
                  void run(
                    (now) =>
                      api.taxPlanning.updateStrategy(plan.id, s.id, {
                        implementedOn,
                        etag: now.etag,
                      }),
                    'Saved.',
                  )
                }
              >
                {(field) => (
                  <Input label="Implemented on" type="date" disabled={locked} {...field} />
                )}
              </LeaveField>
            </li>
          ))}
        </ul>
      </section>
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Documents"
        data-testid="step-docs"
      >
        <h2 className="font-display text-xl font-bold text-heading">Documents</h2>
        <p className="-mt-2 text-sm text-muted">
          Attach documents of this client. Upload new ones in Documents first.
        </p>
        {/* Review 3 R04: staff decide, file by file, what the client sees. */}
        <p className="text-sm text-muted" data-testid="docs-sharing-note">
          A file stays internal until you share it. The client gets the shared files with the next
          version you send, and a file you stop sharing is taken away from them at once.
        </p>
        {plan.documents.length === 0 ? <p className={quiet}>No documents attached.</p> : null}
        <ul>
          {plan.documents.map((d) => (
            <li
              key={d.documentId}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-divider py-1.5 text-sm first:border-t-0"
              data-testid="plan-doc-row"
            >
              <span className="min-w-0 flex-1 basis-48 break-words">
                <Link
                  href={`/documents/${d.documentId}?from=${encodeURIComponent(from)}`}
                  className="font-medium text-link"
                >
                  {d.fileName}
                </Link>
                {d.planStrategyId ? (
                  <span className="block text-xs text-muted" data-testid="plan-doc-strategy">
                    For {plan.strategies.find((s) => s.id === d.planStrategyId)?.name}
                  </span>
                ) : null}
              </span>
              {d.newerVersion ? (
                <Badge tone="warning">Replaced by version {d.newerVersion.versionNo}</Badge>
              ) : (
                <Badge tone={d.sharedWithClient ? 'success' : 'neutral'}>
                  {d.sharedWithClient ? 'Shared with client' : 'Internal only'}
                </Badge>
              )}
              {d.newerVersion ? (
                <button
                  type="button"
                  className={subtle}
                  disabled={locked}
                  onClick={() => {
                    const { documentId } = d.newerVersion!;
                    void runAlone(
                      () =>
                        api.taxPlanning.attachDocument(plan.id, {
                          documentId,
                          replacesDocumentId: d.documentId,
                        }),
                      'The new version is now on the plan.',
                    );
                  }}
                >
                  Use Version {d.newerVersion.versionNo}
                </button>
              ) : d.shareable ? (
                <Checkbox
                  label="Share with client"
                  aria-label={`Share ${d.fileName} with the client`}
                  checked={d.sharedWithClient}
                  disabled={locked}
                  onChange={(e) => {
                    const sharedWithClient = e.target.checked;
                    void run(
                      async () =>
                        void (await api.taxPlanning.shareDocument(plan.id, d.documentId, {
                          sharedWithClient,
                        })),
                      sharedWithClient
                        ? 'Shared with the client.'
                        : 'No longer shared with the client.',
                    );
                  }}
                />
              ) : (
                <span className="text-muted" data-testid="plan-doc-firm-only">
                  Firm-only document: it cannot be shared
                </span>
              )}
              <button
                type="button"
                aria-label={`Remove ${d.fileName}`}
                disabled={locked}
                onClick={() =>
                  void runAlone(
                    () => api.taxPlanning.detachDocument(plan.id, d.documentId),
                    'Removed.',
                  )
                }
                className="flex size-8 items-center justify-center rounded text-danger hover:bg-danger-soft disabled:opacity-40"
              >
                <Trash aria-hidden weight="bold" className="size-4" />
              </button>
              {d.newerVersion && d.shareable ? (
                <p className="basis-full text-xs text-muted" data-testid="plan-doc-replaced">
                  The client is not shown a replaced file. They get version{' '}
                  {d.newerVersion.versionNo} with the plan only when you share it.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Select
              label="Client document"
              value={docId}
              onChange={(e) => setDocId(e.target.value)}
              // C14: "no documents" only once the list has loaded.
              disabled={docs.isPending || locked}
              options={[
                {
                  value: '',
                  label: docs.isPending
                    ? 'Loading documents…'
                    : docs.isError
                      ? 'Documents could not be loaded'
                      : files.length
                        ? 'Choose a document…'
                        : 'This client has no documents',
                },
                ...files.map((d) => ({ value: d.id, label: d.fileName })),
              ]}
            />
          </div>
          <div className="min-w-56 flex-1">
            <Select
              label="For strategy (optional)"
              value={docStrategyId}
              onChange={(e) => setDocStrategyId(e.target.value)}
              disabled={locked}
              options={[
                { value: '', label: 'The whole plan' },
                ...chosen.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          </div>
          <button
            type="button"
            className={outlined}
            disabled={!docId || locked}
            onClick={async () => {
              const ok = await runAlone(
                () =>
                  api.taxPlanning.attachDocument(plan.id, {
                    documentId: docId,
                    planStrategyId: docStrategyId || null,
                  }),
                'Document attached.',
              );
              if (!ok) return;
              setDocId('');
              setDocStrategyId('');
            }}
          >
            Attach
          </button>
        </div>
      </section>
      <PlanDiscussions plan={plan} />
      <PlanTasks plan={plan} onNotice={onNotice} onSaved={onSaved} />
      <footer className="flex flex-wrap justify-between gap-3">
        <span className="flex gap-2">
          <button type="button" className={outlined} onClick={onBack}>
            <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back
          </button>
          {/* C07 (Review 2): Cancel on every step; this step saves each change as it is made. */}
          <Link href="/tax-planning" className={outlined} data-testid="plan-cancel">
            Cancel
          </Link>
        </span>
        <button type="button" className={primary} onClick={onNext}>
          Next <ArrowRight aria-hidden weight="bold" className="size-4" />
        </button>
      </footer>
    </>
  );
}

/** Review & Save, Review 3 R04: the staff's own work, or the plan as the client is given it. */
type ReviewSide = 'INTERNAL' | 'CLIENT';

function StepReview({
  plan,
  side,
  onSide,
  clientNote,
  onClientNote,
  onNotice,
  onSave,
  onSaved,
  onBack,
  onDone,
}: StepProps & {
  onDone: () => void;
  side: ReviewSide;
  onSide: (side: ReviewSide) => void;
  /** The note for the client being written; null: the plan's own. */
  clientNote: NoteDraft | null;
  onClientNote: (note: NoteDraft | null) => void;
}) {
  const when = useWhen();
  const versions = useApiQuery([...TP_KEY, 'versions', plan.id, plan.version, plan.etag], () =>
    api.taxPlanning.versions(plan.id),
  );
  const run = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      onSave(IDLE);
      await onSaved();
      onNotice(done, 'success');
      return true;
    } catch (e) {
      onSave({ ...IDLE, failure: planError(e) });
      return false;
    }
  };
  const noteChanged = clientNote !== null && noteOf(clientNote.text) !== noteOf(plan.clientNotes);
  // Someone else wrote the note since: staff choose which one stays before this one is saved.
  const noteClash = noteChanged && noteOf(clientNote.from) !== noteOf(plan.clientNotes);
  const saveNote = async () => {
    if (noteClash) {
      onNotice('Someone else changed the note: choose which one stays in Client Plan.', 'error');
      return false;
    }
    const saved = await run(
      () =>
        api.taxPlanning.updatePlan(plan.id, {
          clientNotes: noteOf(clientNote?.text),
          etag: plan.etag,
        }),
      'Note for the client saved.',
    );
    if (saved) onClientNote(null);
    // The plan may have changed meanwhile: read it again. The note being written stays here.
    else await onSaved();
    return saved;
  };
  // Leaving with the note unsaved asks first, like the other steps (a locked one cannot be saved).
  useUnsavedChanges(noteChanged);
  const leave = useLeave(noteChanged && plan.canEdit, saveNote);
  const chosen = plan.strategies.filter((s) => s.selected);
  const replacedCount = plan.documents.filter((d) => d.newerVersion).length;
  const sharedCount = plan.documents.filter((d) => d.sharedWithClient && !d.newerVersion).length;
  const [viewing, setViewing] = useState<number>();
  // Review 3 (R01): the plan's PDF, as it is now and of each kept version.
  const pdf = usePlanPdf(plan.id, onNotice);
  // While the content is frozen the plan is its newest kept version; else it is a draft.
  const keptNow = FROZEN_STATUSES.includes(plan.status) && (versions.data?.length ?? 0) > 0;
  // Review 3 (R01, the owner's answer): a closed plan as it stands is a working copy, not what the
  // client was sent; its final PDF is the newest version sent (or else the newest kept).
  const workingCopy = plan.status === 'CLOSED';
  const finalVersion = workingCopy
    ? ((versions.data ?? []).find((v) => v.event === 'SENT')?.version ??
      versions.data?.[0]?.version)
    : undefined;
  const history = useApiQuery([...TP_KEY, 'plan-events', plan.id, plan.etag], () =>
    api.taxPlanning.planEvents(plan.id),
  );
  // C08 (Review 2): what the plan still needs, each with where to fix it. Finalizing checks the
  // strategies and the figures' age again on the server.
  const checks: { done: boolean; text: string; fix: string; step: Step }[] = [
    {
      done: !!plan.filingStatus && !!plan.entityType && plan.goals.length > 0,
      text: 'Filing status, entity type and at least one planning goal',
      fix: 'Client & Plan Details',
      step: 1,
    },
    {
      done: !!plan.assignedTo && !!plan.targetCompletionOn,
      text: 'An assigned team member and a target completion date',
      fix: 'Client & Plan Details',
      step: 1,
    },
    {
      done: !plan.staleData,
      text: 'Figures less than a year old',
      fix: 'Financial Overview',
      step: 2,
    },
    {
      done: chosen.some((s) => s.status !== 'DECLINED'),
      text: 'At least one selected strategy that is not declined',
      fix: 'Goals & Strategies',
      step: 3,
    },
  ];
  return (
    <>
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Review and save"
        data-testid="step-review"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-bold text-heading">Review &amp; Save</h2>
          <Tabs
            label="Plan view"
            variant="segmented"
            value={side}
            onChange={(v) => onSide(v as ReviewSide)}
            items={[
              { id: 'INTERNAL', label: 'Internal Work' },
              { id: 'CLIENT', label: 'Client Plan' },
            ]}
          />
        </div>
        {side === 'CLIENT' ? (
          <ClientPlan
            plan={plan}
            note={clientNote?.text ?? plan.clientNotes ?? ''}
            noteChanged={noteChanged}
            noteClash={noteClash}
            onNote={(text) =>
              onClientNote({ text, from: clientNote ? clientNote.from : plan.clientNotes })
            }
            onKeepNote={() => onClientNote(clientNote && { ...clientNote, from: plan.clientNotes })}
            onDropNote={() => onClientNote(null)}
            saveNote={saveNote}
          />
        ) : (
          <>
            <p className="text-sm text-muted" data-testid="internal-work-note">
              The firm&apos;s own work on this plan. The client never sees this view: open Client
              Plan to see exactly what they are given.
            </p>
            <div data-testid="readiness">
              <h3 className="mb-1 text-sm font-semibold text-heading">Ready to finalize?</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {checks.map((c) => (
                  <li key={c.text} className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-pill px-2 py-0.5 text-xs font-medium ${c.done ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}
                    >
                      {c.done ? 'Complete' : 'Missing'}
                    </span>
                    <span className="text-heading">{c.text}</span>
                    {c.done ? null : (
                      <Link
                        href={stepHref(plan.id, c.step)}
                        className="font-medium text-link"
                        onClick={() => rememberPosition(plan.id, c.step)}
                      >
                        Fix in {c.fix}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="text-muted">Client</dt>
              <dd className="text-heading">{plan.client.name}</dd>
              <dt className="text-muted">Plan</dt>
              <dd className="text-heading">
                {plan.name} ({plan.planYear})
              </dd>
              <dt className="text-muted">Status</dt>
              <dd className="flex flex-wrap items-center gap-2" data-testid="review-status">
                <PlanPill status={plan.status} />
                {/* Review 2 workflow: the status changes by the plan's actions above, the same rule in
                every view. */}
                <span className="text-muted">Change it with the plan&apos;s actions above.</span>
              </dd>
              <dt className="text-muted">Strategies</dt>
              <dd className="text-heading">
                {chosen.length
                  ? chosen
                      .map(
                        (s) =>
                          `${s.name} (${s.estimate.cents === null ? 'N/A' : money(s.estimate.cents)})`,
                      )
                      .join(', ')
                  : 'None selected'}
              </dd>
              <dt className="text-muted">Projected savings</dt>
              <dd className="font-semibold text-heading" data-testid="review-total">
                {plan.projectedSavingsCents === null
                  ? 'N/A'
                  : `${money(plan.projectedSavingsCents)} (estimated)`}
              </dd>
              <dt className="text-muted">Version</dt>
              <dd className="text-heading">{plan.version}</dd>
              <dt className="text-muted">Internal notes</dt>
              <dd className="text-heading" data-testid="review-internal-notes">
                {plan.notes ? (
                  <span className="whitespace-pre-wrap">{plan.notes}</span>
                ) : (
                  <span className="text-muted">None</span>
                )}{' '}
                <Badge tone="neutral">Staff only</Badge>
              </dd>
              <dt className="text-muted">Files</dt>
              <dd className="text-heading" data-testid="review-files">
                {plan.documents.length === 0
                  ? 'None attached'
                  : `${plan.documents.length} attached · ${sharedCount} shared with the client${replacedCount ? ` · ${replacedCount} replaced by a newer version` : ''}`}
              </dd>
            </dl>
            {/*
          Review 3 (R01): the plan as a PDF, as the client would read it (no staff notes, figures
          or files). Making one never sends it.
        */}
            <div data-testid="plan-pdf">
              <h3 className="mb-1 text-sm font-semibold text-heading">Plan PDF</h3>
              <p className="mb-2 text-sm text-muted" data-testid="plan-pdf-note">
                {keptNow ? (
                  `Version ${plan.version}, as it was kept.`
                ) : workingCopy ? (
                  <>
                    <span
                      className="font-semibold text-heading"
                      data-testid="plan-pdf-working-copy"
                    >
                      Working copy (not the sent version).
                    </span>{' '}
                    The plan as it stands now, since it was closed.
                  </>
                ) : (
                  'The plan as it is now, marked Draft until it is finalized.'
                )}{' '}
                Client-facing content only. Nothing is sent to the client.
              </p>
              {workingCopy && versions.data ? (
                <p className="mb-2 text-sm text-muted" data-testid="plan-pdf-final">
                  {finalVersion === undefined ? (
                    'No final version was kept for this plan.'
                  ) : (
                    <>
                      The final PDF is Version {finalVersion} in{' '}
                      <a
                        href="#plan-version-history"
                        className="font-medium text-link hover:underline"
                      >
                        Version History
                      </a>
                      :{' '}
                      <button
                        type="button"
                        className={linkBtn}
                        disabled={pdf.busy !== undefined}
                        onClick={() => pdf.preview(finalVersion)}
                        data-testid="plan-pdf-final-open"
                      >
                        Open the final PDF (Version {finalVersion})
                      </button>
                    </>
                  )}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <PlanPdfButtons pdf={pdf} />
              </div>
            </div>
            {/*
          Review 3 (R02): the plan as a Word-style document, read from what the builder holds, with
          its layout and an editable .docx. Nothing is sent.
        */}
            <div data-testid="plan-word">
              <h3 className="mb-1 text-sm font-semibold text-heading">Word Document</h3>
              <p className="mb-2 text-sm text-muted">
                See the plan laid out as pages, choose where the logo goes and the margins, and
                download it as an editable Word file (.docx). It uses what is entered here; nothing
                is typed again and nothing is sent to the client.
              </p>
              <Link
                href={`/tax-planning/plans/${encodeURIComponent(plan.id)}/document`}
                className={subtle}
                data-testid="plan-word-open"
              >
                <FileDoc aria-hidden weight="bold" className="size-4" /> Open Document View
              </Link>
            </div>
            <div data-testid="plan-versions" id="plan-version-history" className="scroll-mt-24">
              <h3 className="mb-1 text-sm font-semibold text-heading">Version History</h3>
              {versions.data?.length === 0 ? (
                <p className={quiet}>No version has been kept yet. Finalizing keeps one.</p>
              ) : null}
              <ul>
                {(versions.data ?? []).map((v) => (
                  <li
                    key={`${v.version}${v.event}${v.createdAt}`}
                    className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-t border-divider py-1 text-sm first:border-t-0"
                    data-testid="version-row"
                  >
                    <span className="text-heading">
                      Version {v.version} · {v.event.toLowerCase()}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
                      {v.createdBy?.name} · {when(v.createdAt)}
                      <button
                        type="button"
                        className="font-medium text-link"
                        data-testid="view-version"
                        onClick={() => setViewing(v.version)}
                      >
                        View
                      </button>
                      <PlanPdfButtons pdf={pdf} version={v.version} compact />
                      <Link
                        href={`/tax-planning/plans/${encodeURIComponent(plan.id)}/document?version=${v.version}`}
                        className={linkBtn}
                        aria-label={`Document View of version ${v.version}`}
                        data-testid="version-document"
                      >
                        Document View
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div data-testid="plan-history">
              <h3 className="mb-1 text-sm font-semibold text-heading">History</h3>
              {history.data?.length === 0 ? (
                <p className={quiet}>No status change has been recorded yet.</p>
              ) : null}
              <ul>
                {(history.data ?? []).map((e) => (
                  <li
                    key={e.id}
                    className="flex flex-wrap justify-between gap-2 border-t border-divider py-1 text-sm first:border-t-0"
                  >
                    <span className="text-heading">
                      {TAX_PLAN_EVENT_LABELS[e.kind]}
                      {e.toStatus ? ` · ${PLAN_STATUS[e.toStatus] ?? e.toStatus}` : ''}
                      {e.version ? ` · version ${e.version}` : ''}
                      {e.reason ? (
                        <span className="block text-xs text-muted">Reason: {e.reason}</span>
                      ) : null}
                    </span>
                    <span className="text-muted">
                      {e.actor?.name ?? 'Former staff'} · {when(e.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>
      <footer className="flex flex-wrap justify-between gap-3">
        <span className="flex gap-2">
          <button type="button" className={outlined} onClick={() => leave.go(onBack)}>
            <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back
          </button>
          <CancelButton leave={leave} />
        </span>
        <span className="flex flex-wrap gap-2">
          <button
            type="button"
            className={subtle}
            disabled={!plan.canChangeStatus}
            onClick={() =>
              void run(
                () =>
                  plan.archived
                    ? api.taxPlanning.restorePlan(plan.id)
                    : api.taxPlanning.archivePlan(plan.id),
                plan.archived ? 'Restored.' : 'Archived.',
              )
            }
          >
            {plan.archived ? 'Restore Plan' : 'Archive Plan'}
          </button>
          <button type="button" className={primary} onClick={() => leave.go(onDone)}>
            Save &amp; Close
          </button>
        </span>
      </footer>
      {viewing ? (
        <VersionView
          planId={plan.id}
          version={viewing}
          history={versions.data ?? []}
          approvals={plan.workflow.approvals}
          onClose={() => setViewing(undefined)}
          onPreviewPdf={() => {
            // One dialog at a time: the preview takes the version view's place.
            setViewing(undefined);
            pdf.preview(viewing);
          }}
          onDownloadPdf={() => pdf.download(viewing)}
          pdfBusy={pdf.busy !== undefined}
        />
      ) : null}
      {pdf.dialog}
      {leave.prompt}
    </>
  );
}

/** C27: the statuses in which the plan's content is frozen, so the plan is its newest version. */
const FROZEN_STATUSES: readonly string[] = [
  'FINALIZED',
  'AWAITING_CLIENT',
  'READY_FOR_REVIEW',
  'CLIENT_APPROVED',
  'IMPLEMENTED',
];

/**
 * C12 (Review 2): the plan's client discussions: appointments made for this plan, with their
 * date, time and time zone, each opening in Appointments; Schedule Client Discussion opens New
 * Appointment on the client and Tax Planning, linked to this plan, with Back to the plan.
 */
function PlanDiscussions({ plan }: { plan: TaxPlanDetail }) {
  const overview = useApiQuery([...TP_KEY, 'overview'], () => api.taxPlanning.overview());
  const from = `/tax-planning/plans/${plan.id}/edit/implementation`;
  // R03: a discussion is shown in its own time zone, else the firm's; never the device's.
  const firmZone = useFirmZone();
  const when = (d: TaxPlanDetail['discussions'][number]) =>
    zonedWhen(d.startsAt, d.timeZone ?? firmZone);
  return (
    <section
      className={`${card} flex flex-col gap-2`}
      aria-label="Client discussions"
      data-testid="plan-discussions"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-heading">Client Discussions</h2>
        {plan.canTrack ? (
          <Link
            href={scheduleHref(overview.data?.planningServiceId, from, plan.client.id, plan.id)}
            className={subtle}
            id={FIELD.discussion}
            data-testid="schedule-discussion"
          >
            <Plus aria-hidden weight="bold" className="size-4" /> Schedule Client Discussion
          </Link>
        ) : null}
      </div>
      {plan.discussions.length === 0 ? (
        <p className={quiet}>No discussion is scheduled for this plan yet.</p>
      ) : (
        <ul>
          {plan.discussions.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
            >
              <Link
                href={`/calendar/${d.id}?from=${encodeURIComponent(from)}`}
                className="font-medium text-link"
              >
                {when(d)}
              </Link>
              <span className="text-muted">
                {d.staff?.name ?? 'Unassigned'} · {d.status.toLowerCase().replace(/_/g, ' ')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * C15 (Review 2): the plan's implementation tasks, each with its owner, due date and status and
 * opening in Tasks; Add Task makes one in Tasks, linked to this plan and its client.
 */
function PlanTasks({
  plan,
  onNotice,
  onSaved,
}: {
  plan: TaxPlanDetail;
  onNotice: (t: string, tone: 'success' | 'error') => void;
  onSaved: () => Promise<unknown>;
}) {
  // C15 (Review 3 R08): the same owner list Central Tasks offers (active members who may be
  // assigned a task), never the whole team directory with former and invited members.
  const team = useApiQuery([...TP_KEY, 'task-assignees'], () => api.taskWork.assignees());
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [owner, setOwner] = useState('');
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const from = `/tax-planning/plans/${plan.id}/edit/implementation`;
  return (
    <section
      className={`${card} flex flex-col gap-2`}
      aria-label="Implementation tasks"
      data-testid="plan-tasks"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-heading">Implementation Tasks</h2>
        <span className="flex gap-3">
          <Link href="/tasks" className={linkBtn}>
            Open Tasks <ArrowRight aria-hidden weight="bold" className="size-3" />
          </Link>
          {plan.canTrack ? (
            <button
              type="button"
              className={subtle}
              data-testid="add-plan-task"
              onClick={() => setAdding(true)}
            >
              <Plus aria-hidden weight="bold" className="size-4" /> Add Task
            </button>
          ) : null}
        </span>
      </div>
      {plan.tasks.length === 0 ? (
        <p className={quiet}>
          No implementation task yet. Add the steps that put the plan into action.
        </p>
      ) : (
        <ul>
          {plan.tasks.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
            >
              <Link
                href={`/tasks/${t.id}?from=${encodeURIComponent(from)}`}
                className="font-medium text-link"
              >
                {t.title}
              </Link>
              <span className="text-muted">
                {t.assignedTo?.name ?? 'Unassigned'} ·{' '}
                {t.dueOn ? `due ${dayText(t.dueOn)}` : 'no due date'} ·{' '}
                {t.status.toLowerCase().replace(/_/g, ' ')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <Modal
          open
          title="Add Implementation Task"
          subtitle={`${plan.name} · ${plan.client.name}`}
          onClose={() => {
            setAdding(false);
            setProblem(undefined);
          }}
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setAdding(false);
                  setProblem(undefined);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={busy || !title.trim()}
                onClick={async () => {
                  setBusy(true);
                  setProblem(undefined);
                  try {
                    await api.taskWork.create({
                      clientId: plan.client.id,
                      taxPlanId: plan.id,
                      title: title.trim(),
                      ...(owner ? { assignedUserId: owner } : {}),
                      ...(due ? { dueOn: due } : {}),
                    });
                    onNotice('Task added.', 'success');
                    setAdding(false);
                    setTitle('');
                    setOwner('');
                    setDue('');
                    await onSaved();
                  } catch (e) {
                    // R08 (C15): the dialog says what went wrong and what to do; a toast behind
                    // the dialog read as a silent failure.
                    setProblem(taskError(e));
                  }
                  setBusy(false);
                }}
              >
                Add Task
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3" data-testid="plan-task-form">
            <Input
              label="Task *"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
            />
            <Select
              label="Owner"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
              options={[
                { value: '', label: 'Unassigned' },
                ...(team.data?.items ?? []).map((m) => ({ value: m.userId, label: m.name })),
              ]}
            />
            <Input
              label="Due date"
              type="date"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
            {problem ? (
              <p role="alert" data-testid="plan-task-error" className="text-sm text-danger">
                {problem} The task was not added.
              </p>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

/**
 * C25 (Review 2): a kept version, read-only, as it was: who kept it and when, its tax year and how
 * fresh its figures were, the strategies and figures, and what happened to the plan's versions
 * after it (finalized, generated, sent).
 */
const VERSION_EVENT: Record<string, string> = {
  FINALIZED: 'Finalized',
  SENT: 'Sent for the client’s review',
  DELIVERED: 'Delivered to the client',
};

function VersionView({
  planId,
  version,
  history,
  approvals,
  onClose,
  onPreviewPdf,
  onDownloadPdf,
  pdfBusy,
}: {
  planId: string;
  version: number;
  history: {
    version: number;
    event: string;
    createdAt: string;
    createdBy: { name: string } | null;
  }[];
  /** C25 (Review 2): the client's approvals, each of one exact version. */
  approvals: TaxPlanDetail['workflow']['approvals'];
  onClose: () => void;
  /** Review 3 (R01): this version's PDF, drawn as the version was kept. */
  onPreviewPdf: () => void;
  onDownloadPdf: () => void;
  pdfBusy: boolean;
}) {
  const when = useWhen();
  const v = useApiQuery([...TP_KEY, 'version', planId, version], () =>
    api.taxPlanning.version(planId, version),
  );
  const d = v.data;
  return (
    <Modal
      open
      title={`Version ${version}`}
      subtitle={d ? `${d.planName}: ${d.event.toLowerCase()}, read-only` : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="secondary"
            disabled={pdfBusy}
            onClick={onPreviewPdf}
            data-testid="version-view-pdf-preview"
          >
            Preview PDF
          </Button>
          <Button
            disabled={pdfBusy}
            onClick={onDownloadPdf}
            data-testid="version-view-pdf-download"
          >
            Download PDF
          </Button>
        </>
      }
    >
      {v.isError ? <p className={quiet}>This version could not be loaded.</p> : null}
      {d ? (
        <div className="flex flex-col gap-3 text-sm" data-testid="version-view">
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">Kept by</dt>
            <dd className="text-heading">
              {d.createdBy?.name ?? 'Former staff'} · {when(d.createdAt)}
            </dd>
            <dt className="text-muted">Tax year</dt>
            <dd className="text-heading">{d.taxYear}</dd>
            <dt className="text-muted">Figures as of</dt>
            <dd className="text-heading">
              {d.sourceDataAsOf ? when(d.sourceDataAsOf) : 'No dated figures'}
            </dd>
            <dt className="text-muted">Projected savings</dt>
            <dd className="text-heading">
              {d.projectedSavingsCents === null
                ? 'N/A'
                : `${money(d.projectedSavingsCents)} (estimated)`}
            </dd>
          </dl>
          <div>
            <h3 className="mb-1 font-semibold text-heading">Strategies</h3>
            <ul>
              {d.strategies.map((s) => (
                <li key={s.name} className="border-t border-divider py-1 first:border-t-0">
                  <span className="text-heading">{s.name}</span>{' '}
                  <span className="text-muted">
                    · {PRIORITY_LABEL[s.priority] ?? s.priority} ·{' '}
                    {s.estimate.cents === null ? 'N/A' : money(s.estimate.cents)}
                  </span>
                  {s.assumptions ? (
                    <span className="block text-xs text-muted">{s.assumptions}</span>
                  ) : null}
                </li>
              ))}
              {d.strategies.length === 0 ? <li className="text-muted">None</li> : null}
            </ul>
          </div>
          {d.inputs ? (
            <div>
              <h3 className="mb-1 font-semibold text-heading">Figures</h3>
              <ul>
                {d.inputs.map((i) => (
                  <li
                    key={`${i.key}${i.kind}${i.taxYear}`}
                    className="border-t border-divider py-1 first:border-t-0"
                  >
                    <span className="text-heading">
                      {i.label} ({i.taxYear})
                    </span>{' '}
                    <span className="text-muted">
                      · {i.amountCents !== null ? money(i.amountCents) : (i.textValue ?? '—')} ·{' '}
                      {i.source}
                      {i.asOf ? `, as of ${when(i.asOf)}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {/*
            C25 (Review 2): this version's own send and approval history: when it was finalized,
            sent for the client's review or delivered, by whom, and the client's approval of
            exactly this version (a later version's approval is not this one's).
          */}
          {/* Review 3 R04: what went to the client with this version besides the plan itself. */}
          <div data-testid="version-client">
            <h3 className="mb-1 font-semibold text-heading">Given to the client with it</h3>
            <p className="text-muted">
              Note for the client:{' '}
              {d.clientNotes ? (
                <span className="whitespace-pre-wrap text-heading">{d.clientNotes}</span>
              ) : (
                'none'
              )}
            </p>
            {d.sharedDocuments.length === 0 ? (
              <p className="text-muted">No file was shared with this version.</p>
            ) : (
              <ul>
                {d.sharedDocuments.map((f) => (
                  <li key={f.documentId} className="text-heading" data-testid="version-file">
                    {f.fileName}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div data-testid="version-history">
            <h3 className="mb-1 font-semibold text-heading">Send and approval history</h3>
            <ul>
              {history
                .filter((h) => h.version === version)
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                .map((h) => (
                  <li key={`${h.event}${h.createdAt}`} className="text-muted">
                    {VERSION_EVENT[h.event] ?? h.event.toLowerCase()} by{' '}
                    {h.createdBy?.name ?? 'Former staff'}, {when(h.createdAt)}
                  </li>
                ))}
              {approvals
                .filter((a) => a.version === version)
                .map((a) => (
                  <li key={a.id} className="text-heading" data-testid="version-approval">
                    Approved by the client on {dayText(a.approvedOn)} (
                    {a.method === 'PORTAL'
                      ? 'in the portal'
                      : `documented manual approval${a.manualMethod ? `, ${TAX_PLAN_APPROVAL_METHOD_LABELS[a.manualMethod].toLowerCase()}` : ''}`}
                    ){a.note ? `: ${a.note}` : ''}. Recorded by {a.recordedBy?.name ?? 'the client'}
                    , {when(a.createdAt)}.
                  </li>
                ))}
            </ul>
            {!approvals.some((a) => a.version === version) ? (
              <p className="mt-1 text-xs text-muted">
                {history.some((h) => h.version === version && h.event === 'SENT')
                  ? 'The client has not approved this version.'
                  : 'This version was not sent for the client’s review, so it has no approval.'}
              </p>
            ) : null}
          </div>
          <Disclaimer text={d.disclaimer} />
        </div>
      ) : null}
    </Modal>
  );
}
