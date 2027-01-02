'use client';

import {
  type AdvisoryPlanDetail,
  planKindOf,
  planSections,
  planTypeLabel,
  sectionTodo,
} from '@firmivra/types';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  Input,
  Modal,
  Select,
  Table,
  Tabs,
  Textarea,
  Toast,
  type Column,
} from '@firmivra/ui';
import {
  ArrowRight,
  Briefcase,
  ChartLineUp,
  CheckCircle,
  Circle,
  ClockCounterClockwise,
  Coins,
  FileText,
  Flag,
  Gear,
  ListChecks,
  Lock,
  PaperPlaneTilt,
  Plus,
  SealCheck,
  Storefront,
  Target,
  UserCheck,
  Warning,
  X,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { LinkDownload, planPdfName } from '../../../../../components/link-download';
import { api } from '../../../../../lib/api';
import { AddActionItemDialog, AddRecommendationDialog } from './action-plans-screen';
import { AddGoalDialog } from './ba-dialogs';
import { Disclaimer } from './ba-shell';
import { FIELD_HELP } from './field-help';
import {
  ASSIGNEE_KIND,
  AREA_LABEL,
  ActionStatusPill,
  BASE,
  BA_KEY,
  GoalStatusPill,
  PlanStatusPill,
  PriorityPill,
  ProgressBar,
  RecStatusPill,
  SOURCE,
  SectionHead,
  card,
  centsOf,
  dayText,
  errorText,
  money,
  outlined,
  primary,
  quiet,
} from './ba-shared';
import { AddFiguresDialog } from './financials-screen';
import { type PlanNext, planNext } from './plan-next';
import { ChangeRequests } from './plan-change-requests';
import { SectionOrder, SectionsCard, sectionId, usePlanSections } from './plan-sections';
import { REGISTRATION_STATUS } from './plan-registration';
import { WEBSITE_STATUS, WebsiteTab, websiteBody, websiteForm } from './plan-website';
import { EditGoalDialog } from './goals-screen';
import { WizardFrame, stepHref, useStepSave } from './plan-frame';
import { RequestApprovalDialog, SendPlanDialog, VersionsDialog } from './plans-screen';

type Plan = AdvisoryPlanDetail;
const orNull = (v: string) => v.trim() || null;

/** Steps without fields of their own still record where the author is. */
function useMove(
  plan: Plan,
  more: Pick<Parameters<typeof api.advisory.updatePlan>[1], 'document'>,
) {
  const router = useRouter();
  const s = useStepSave(plan);
  const to = async (n: number) => {
    if (await s.save({ step: Math.max(plan.step, n), ...more })) router.push(stepHref(plan.id, n));
  };
  return { ...s, to };
}

// ---------- Step 2: Financial & Business Assessment ----------

/** A list of short lines (strengths, challenges): type one, add it, remove any. */
function LineList({
  label,
  hint,
  items,
  onChange,
}: {
  label: string;
  /** B14: helper text below the label, describing the add box. */
  hint?: string;
  items: string[];
  onChange: (items: string[]) => void;
}) {
  const hintId = useId();
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (t && !items.includes(t) && items.length < 30) onChange([...items, t]);
    setText('');
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-text">{label}</legend>
      {hint ? (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      <ul className="flex flex-wrap gap-2">
        {items.map((it) => (
          <li
            key={it}
            className="inline-flex items-center gap-1 rounded-pill bg-info-soft px-3 py-1 text-sm text-heading"
          >
            {it}
            <button
              type="button"
              aria-label={`Remove ${it}`}
              onClick={() => onChange(items.filter((x) => x !== it))}
              className="text-muted hover:text-danger"
            >
              <X aria-hidden weight="bold" className="size-3.5" />
            </button>
          </li>
        ))}
        {items.length === 0 ? <li className="text-sm text-muted">None yet.</li> : null}
      </ul>
      <div className="flex items-end gap-2">
        <Input
          label={`Add to ${label.toLowerCase()}`}
          hideLabel
          value={text}
          maxLength={300}
          placeholder={`Add one…`}
          aria-describedby={hint ? hintId : undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button
          variant="secondary"
          onClick={add}
          disabled={!text.trim()}
          aria-label={`Add to ${label.toLowerCase()}`}
        >
          <Plus aria-hidden weight="bold" className="size-4" />
        </Button>
      </div>
    </fieldset>
  );
}

export function AssessmentStep({ plan }: { plan: Plan }) {
  const router = useRouter();
  const { save, saving, error, setError, reload } = useStepSave(plan);
  const a = plan.assessment;
  const start = () => ({
    amount: a.funding?.amountNeededCents == null ? '' : String(a.funding.amountNeededCents / 100),
    purpose: a.funding?.purpose ?? '',
    timing: a.funding?.timing ?? '',
    readiness: a.funding?.readiness ?? '',
    customers: a.sales?.customers ?? '',
    salesTrend: a.sales?.salesTrend ?? '',
    targetMarket: a.sales?.targetMarket ?? '',
    competitors: a.sales?.competitors ?? '',
    differentiation: a.sales?.differentiation ?? '',
    howItOperates: a.operations?.howItOperates ?? '',
    systems: a.operations?.systemsChallenges ?? '',
    staffing: a.operations?.staffing ?? '',
    efficiency: a.operations?.efficiencyOpportunities ?? '',
    strengths: a.strengths ?? [],
    challenges: a.challenges ?? [],
    opportunities: a.opportunities ?? [],
    threats: a.threats ?? [],
    dataSource: a.dataSource ?? '',
  });
  const [form, setForm] = useState(start);
  const [initial] = useState(() => JSON.stringify(start()));
  const [adding, setAdding] = useState(false);
  const drafts = usePlanSections(plan, plan.planType ?? '');
  const set = (k: keyof ReturnType<typeof start>) => (v: string) =>
    setForm((f) => ({ ...f, [k]: v }));
  const persist = async (n: number) => {
    const amount = centsOf(form.amount);
    if (amount !== undefined && Number.isNaN(amount)) {
      setError('Enter the funding amount as a number, for example 250000.');
      return false;
    }
    return save({
      step: Math.max(plan.step, n),
      ...drafts.body,
      assessment: {
        funding: {
          amountNeededCents: amount ?? null,
          purpose: orNull(form.purpose),
          timing: orNull(form.timing),
          readiness: orNull(form.readiness),
        },
        sales: {
          customers: orNull(form.customers),
          salesTrend: orNull(form.salesTrend),
          targetMarket: orNull(form.targetMarket),
          competitors: orNull(form.competitors),
          differentiation: orNull(form.differentiation),
        },
        operations: {
          howItOperates: orNull(form.howItOperates),
          systemsChallenges: orNull(form.systems),
          staffing: orNull(form.staffing),
          efficiencyOpportunities: orNull(form.efficiency),
        },
        strengths: form.strengths,
        challenges: form.challenges,
        opportunities: form.opportunities,
        threats: form.threats,
        ...(form.dataSource ? { dataSource: form.dataSource as never } : {}),
      },
    });
  };
  type Fin = NonNullable<Plan['financials']>[number];
  const cols: Column<Fin>[] = [
    {
      id: 'period',
      label: 'Period',
      className: 'whitespace-nowrap',
      cell: (r) => `${dayText(r.periodStart)} – ${dayText(r.periodEnd)}`,
    },
    { id: 'rev', label: 'Revenue', cell: (r) => money(r.revenueCents) },
    { id: 'exp', label: 'Expenses', cell: (r) => money(r.expensesCents) },
    { id: 'net', label: 'Net Profit', cell: (r) => money(r.netProfitCents) },
    {
      id: 'margin',
      label: 'Margin',
      cell: (r) => (r.marginPercent === null ? '—' : `${r.marginPercent}%`),
    },
    { id: 'cash', label: 'Cash Flow', cell: (r) => money(r.cashFlowCents) },
    { id: 'debt', label: 'Debt', cell: (r) => money(r.debtCents) },
    {
      id: 'source',
      label: 'Source / As of',
      className: 'whitespace-nowrap',
      cell: (r) => (
        <span className="flex flex-col items-start gap-1">
          <Badge tone="info">{SOURCE[r.source] ?? r.source}</Badge>
          <span>
            {dayText(r.asOf)} {r.stale ? <Badge tone="danger">Stale</Badge> : null}
          </span>
        </span>
      ),
    },
  ];
  return (
    <WizardFrame
      step={2}
      savedAt={plan.updatedAt}
      planId={plan.id}
      saving={saving}
      dirty={JSON.stringify(form) !== initial || drafts.dirty}
      error={error}
      onReload={reload}
      onSaveDraft={() => persist(2)}
      onNext={() => void persist(3).then((ok) => ok && router.push(stepHref(plan.id, 3)))}
    >
      <section
        id="plan-figures"
        className={card}
        aria-label="Financial snapshot"
        data-testid="step-financials"
      >
        <SectionHead
          icon={ChartLineUp}
          title="Financial Snapshot"
          subtitle="Revenue, expenses, profit, cash flow and debt, with each figure's source and date."
        />
        {plan.financials === null ? (
          <Callout icon={Lock} title="Financial figures are restricted" surface="plain">
            Your role does not include &quot;View financial analysis&quot;.
          </Callout>
        ) : (
          <>
            {plan.staleFinancials ? (
              <div className="mb-3">
                <Callout
                  icon={Warning}
                  title="The figures are out of date"
                  surface="warning"
                  size="compact"
                >
                  The latest are as of {dayText(plan.sourceDataAsOf)}. Review them and add current
                  figures before you finalize.
                </Callout>
              </div>
            ) : null}
            <Table
              rows={plan.financials}
              columns={cols}
              rowKey={(r) => r.id}
              caption="Financial figures"
              dense
              noun="periods"
              showPagination={false}
              emptyTitle="No figures yet"
              emptyText="Add figures, or connect bookkeeping, payroll or a bank."
            />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" className={outlined} onClick={() => setAdding(true)}>
                <Plus aria-hidden weight="bold" className="size-4 text-action" /> Add Figures
              </button>
              <div className="w-60">
                <Select
                  label="Main data source"
                  value={form.dataSource}
                  onChange={(e) => set('dataSource')(e.target.value)}
                  options={[
                    { value: '', label: 'Not set' },
                    ...Object.entries(SOURCE).map(([value, label]) => ({ value, label })),
                  ]}
                />
              </div>
            </div>
          </>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Funding" data-testid="step-funding">
          <SectionHead
            icon={Coins}
            title="Funding"
            subtitle="Amount needed, purpose, timing and readiness."
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Amount Needed ($)"
              hint={FIELD_HELP.amountNeeded}
              inputMode="decimal"
              value={form.amount}
              onChange={(e) => set('amount')(e.target.value)}
            />
            <Input
              label="Timing"
              hint={FIELD_HELP.timing}
              maxLength={200}
              value={form.timing}
              onChange={(e) => set('timing')(e.target.value)}
            />
            <div className="sm:col-span-2">
              <Textarea
                label="Purpose"
                hint={FIELD_HELP.purpose}
                rows={2}
                maxLength={1000}
                value={form.purpose}
                onChange={(e) => set('purpose')(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <Textarea
                label="Readiness"
                hint={FIELD_HELP.readiness}
                rows={2}
                maxLength={1000}
                value={form.readiness}
                onChange={(e) => set('readiness')(e.target.value)}
              />
            </div>
          </div>
        </section>
        <section className={card} aria-label="Sales and market" data-testid="step-sales">
          <SectionHead
            icon={Storefront}
            title="Sales / Market"
            subtitle="Current customers, sales trend, market, competitors and what sets the business apart."
          />
          <div className="grid gap-3">
            <Textarea
              label="Current Customers"
              hint={FIELD_HELP.currentCustomers}
              rows={2}
              maxLength={1000}
              value={form.customers}
              onChange={(e) => set('customers')(e.target.value)}
            />
            <Textarea
              label="Sales Trend"
              hint={FIELD_HELP.salesTrend}
              rows={2}
              maxLength={1000}
              value={form.salesTrend}
              onChange={(e) => set('salesTrend')(e.target.value)}
            />
            <Textarea
              label="Target Market"
              hint={FIELD_HELP.targetMarket}
              rows={2}
              maxLength={1000}
              value={form.targetMarket}
              onChange={(e) => set('targetMarket')(e.target.value)}
            />
            <Textarea
              label="Competitors"
              hint={FIELD_HELP.competitors}
              rows={2}
              maxLength={1000}
              value={form.competitors}
              onChange={(e) => set('competitors')(e.target.value)}
            />
            <Textarea
              label="What Sets Your Business Apart"
              hint={FIELD_HELP.setsApart}
              rows={2}
              maxLength={1000}
              value={form.differentiation}
              onChange={(e) => set('differentiation')(e.target.value)}
            />
          </div>
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Operations" data-testid="step-operations">
          <SectionHead
            icon={Gear}
            title="Operations"
            subtitle="How the business operates, its systems and process challenges, staffing and efficiency."
          />
          <div className="grid gap-3">
            <Textarea
              label="How the Business Operates (optional)"
              hint={FIELD_HELP.howItOperates}
              rows={2}
              maxLength={1000}
              value={form.howItOperates}
              onChange={(e) => set('howItOperates')(e.target.value)}
            />
            <Textarea
              label="Systems / Process Challenges"
              hint={FIELD_HELP.systems}
              rows={2}
              maxLength={1000}
              value={form.systems}
              onChange={(e) => set('systems')(e.target.value)}
            />
            <Textarea
              label="Staffing"
              hint={FIELD_HELP.staffing}
              rows={2}
              maxLength={1000}
              value={form.staffing}
              onChange={(e) => set('staffing')(e.target.value)}
            />
            <Textarea
              label="Efficiency Opportunities"
              hint={FIELD_HELP.efficiency}
              rows={2}
              maxLength={1000}
              value={form.efficiency}
              onChange={(e) => set('efficiency')(e.target.value)}
            />
          </div>
        </section>
        <section
          className={card}
          aria-label="Strengths, challenges, opportunities and threats"
          data-testid="step-swot"
        >
          <SectionHead
            icon={Flag}
            title="Strengths, Challenges, Opportunities & Threats"
            subtitle="Inside the business, then outside it. Opportunities and Threats are optional."
          />
          <div className="grid gap-4">
            <LineList
              label="Strengths"
              hint={FIELD_HELP.strengths}
              items={form.strengths}
              onChange={(v) => setForm((f) => ({ ...f, strengths: v }))}
            />
            <LineList
              label="Challenges"
              hint={FIELD_HELP.weaknesses}
              items={form.challenges}
              onChange={(v) => setForm((f) => ({ ...f, challenges: v }))}
            />
            <LineList
              label="Opportunities"
              hint={FIELD_HELP.opportunities}
              items={form.opportunities}
              onChange={(v) => setForm((f) => ({ ...f, opportunities: v }))}
            />
            <LineList
              label="Threats"
              hint={FIELD_HELP.threats}
              items={form.threats}
              onChange={(v) => setForm((f) => ({ ...f, threats: v }))}
            />
          </div>
        </section>
      </div>
      {adding ? (
        <AddFiguresDialog
          advisoryClientId={plan.advisoryClientId}
          onClose={() => setAdding(false)}
          onAdded={() => setAdding(false)}
        />
      ) : null}
      <SectionsCard drafts={drafts} step={2} />
    </WizardFrame>
  );
}

// ---------- Step 3: Goals & Strategy ----------

export function StrategyStep({ plan }: { plan: Plan }) {
  const router = useRouter();
  const { save, saving, error, setError, reload } = useStepSave(plan);
  const start = () => ({
    summary: plan.strategy.summary ?? '',
    /** B13: None / Not Applicable, chosen on purpose; never with an area. */
    none: plan.strategy.noFocusArea === true,
    areas: Object.fromEntries(
      (plan.strategy.areas ?? []).map((x) => [
        x.area,
        { objective: x.objective, notes: x.notes ?? '' },
      ]),
    ) as Record<string, { objective: string; notes: string }>,
  });
  const [form, setForm] = useState(start);
  const [initial] = useState(() => JSON.stringify(start()));
  // BP-06: Website & Branding, a tab of this step.
  const [site, setSite] = useState(() => websiteForm(plan.strategy));
  const [firstSite] = useState(() => JSON.stringify(site));
  const [tab, setTab] = useState<'strategy' | 'website'>(() =>
    typeof window !== 'undefined' && window.location.hash === '#website' ? 'website' : 'strategy',
  );
  const [tried, setTried] = useState(false);
  const [dialog, setDialog] = useState<
    { kind: 'goal' | 'rec' } | { kind: 'edit'; goalId: string }
  >();
  // B13: an area and None / Not Applicable never stand together: choosing one clears the other.
  const toggle = (area: string, on: boolean) =>
    setForm((f) => {
      const areas = { ...f.areas };
      if (on) areas[area] = { objective: '', notes: '' };
      else delete areas[area];
      return { ...f, areas, none: on ? false : f.none };
    });
  const chooseNone = (on: boolean) =>
    setForm((f) => ({ ...f, none: on, areas: on ? {} : f.areas }));
  const summaryMissing = tried && !form.summary.trim();
  const focusMissing = tried && !form.none && Object.keys(form.areas).length === 0;
  const setArea = (area: string, k: 'objective' | 'notes', v: string) =>
    setForm((f) => ({ ...f, areas: { ...f.areas, [area]: { ...f.areas[area]!, [k]: v } } }));
  /** Save the step; moving on (`next`) also needs the summary and a focus choice (B13). */
  const persist = async (n: number, next = false) => {
    setTried(true);
    if (Object.values(form.areas).some((x) => !x.objective.trim())) {
      setError('Give each chosen area its objective.');
      return false;
    }
    if (next && (!form.summary.trim() || (!form.none && !Object.keys(form.areas).length))) {
      setTab('strategy');
      setError(
        !form.summary.trim()
          ? 'Write the strategy summary to continue, or save as a draft.'
          : 'Choose at least one focus area, or None / Not Applicable, to continue.',
      );
      return false;
    }
    return save({
      step: Math.max(plan.step, n),
      strategy: {
        summary: orNull(form.summary),
        noFocusArea: form.none,
        website: websiteBody(site),
        areas: Object.entries(form.areas).map(([area, x]) => ({
          area: area as never,
          objective: x.objective.trim(),
          notes: orNull(x.notes),
        })),
      },
    });
  };
  return (
    <WizardFrame
      step={3}
      savedAt={plan.updatedAt}
      planId={plan.id}
      saving={saving}
      dirty={JSON.stringify(form) !== initial || JSON.stringify(site) !== firstSite}
      error={error}
      onReload={reload}
      onSaveDraft={() => persist(3)}
      onNext={() => void persist(4, true).then((ok) => ok && router.push(stepHref(plan.id, 4)))}
    >
      <Tabs
        label="Goals and strategy"
        variant="underline"
        value={tab}
        onChange={(id) => {
          setTab(id as typeof tab);
          // In the address too: a save opens the step anew, on the same tab.
          window.history.replaceState(
            null,
            '',
            id === 'website' ? '#website' : window.location.pathname,
          );
        }}
        items={[
          { id: 'strategy', label: 'Goals & Strategy' },
          { id: 'website', label: 'Website & Branding' },
        ]}
      />
      {tab === 'website' ? (
        <WebsiteTab value={site} onChange={setSite} stepHref={stepHref(plan.id, 4)} />
      ) : (
        <>
          <section
            id="plan-strategy"
            className={card}
            aria-label="Strategy"
            data-testid="step-strategy"
          >
            <SectionHead
              icon={Target}
              title="Strategy"
              subtitle="The desired outcomes, in a few sentences the client will read."
            />
            <Textarea
              label="Strategy summary *"
              required
              rows={4}
              maxLength={3000}
              {...(summaryMissing ? { error: 'Write the strategy summary.' } : {})}
              value={form.summary}
              onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))}
            />
          </section>
          <section
            id="plan-areas"
            className={card}
            aria-label="Focus areas"
            data-testid="step-areas"
          >
            <SectionHead
              icon={Flag}
              title="Focus Areas"
              subtitle="Choose the areas the plan works on, each with its objective, or None / Not Applicable. *"
            />
            {focusMissing ? (
              <p
                role="alert"
                className="mb-2 text-sm font-medium text-danger"
                data-testid="focus-missing"
              >
                Choose at least one focus area, or None / Not Applicable.
              </p>
            ) : null}
            <ul className="grid items-start gap-3 md:grid-cols-2">
              <li
                className={`rounded-lg border p-3 ${form.none ? 'border-action bg-accent-soft' : 'border-divider'}`}
              >
                <Checkbox
                  label="None / Not Applicable"
                  checked={form.none}
                  onChange={(e) => chooseNone(e.target.checked)}
                />
                <p className="mt-1 text-xs text-muted">
                  The plan works on no focus area. Choosing an area clears this.
                </p>
              </li>
              {Object.entries(AREA_LABEL).map(([area, label]) => {
                const on = area in form.areas;
                return (
                  <li
                    key={area}
                    className={`rounded-lg border p-3 ${on ? 'border-action bg-accent-soft' : 'border-divider'}`}
                  >
                    <Checkbox
                      label={label}
                      checked={on}
                      onChange={(e) => toggle(area, e.target.checked)}
                    />
                    {on ? (
                      <div className="mt-2 grid gap-2">
                        <Input
                          label={`${label} objective`}
                          required
                          maxLength={500}
                          value={form.areas[area]!.objective}
                          onChange={(e) => setArea(area, 'objective', e.target.value)}
                          {...(tried && !form.areas[area]!.objective.trim()
                            ? { error: 'Required' }
                            : {})}
                        />
                        <Textarea
                          label={`${label} notes`}
                          rows={2}
                          maxLength={2000}
                          value={form.areas[area]!.notes}
                          onChange={(e) => setArea(area, 'notes', e.target.value)}
                        />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
          <div className="grid gap-4 lg:grid-cols-2">
            <section
              id="plan-goals"
              className={card}
              aria-label="Goals in this plan"
              data-testid="step-goals"
            >
              <SectionHead
                icon={Target}
                title="Goals"
                subtitle="What the plan aims for, with target dates and progress."
              />
              {plan.goals.length ? (
                <ul className="divide-y divide-divider">
                  {plan.goals.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center gap-3 py-2">
                      <button
                        type="button"
                        className="min-w-40 flex-1 text-left text-sm font-semibold text-link hover:underline"
                        onClick={() => setDialog({ kind: 'edit', goalId: g.id })}
                      >
                        {g.title}
                      </button>
                      <span className="text-xs text-muted">{dayText(g.targetDate)}</span>
                      <GoalStatusPill status={g.status} />
                      <ProgressBar value={g.progressPercent} label={`Progress of ${g.title}`} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={quiet}>
                  No goals in this plan yet. A plan needs at least one to be finalized.
                </p>
              )}
              <button
                type="button"
                className={`${outlined} mt-3`}
                onClick={() => setDialog({ kind: 'goal' })}
              >
                <Plus aria-hidden weight="bold" className="size-4 text-action" /> Add Goal
              </button>
            </section>
            <section
              className={card}
              aria-label="Recommendations in this plan"
              data-testid="step-recommendations"
            >
              <SectionHead
                icon={Briefcase}
                title="Recommendations"
                subtitle="Rationale, potential impact and status."
              />
              {plan.recommendations.length ? (
                <ul className="divide-y divide-divider">
                  {plan.recommendations.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                      <span className="min-w-40 flex-1 text-sm font-semibold text-heading">
                        {r.title}
                      </span>
                      <span className="text-xs text-muted">
                        {r.impactLabel ?? (r.impactCents === null ? '' : money(r.impactCents))}
                      </span>
                      <RecStatusPill status={r.status} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={quiet}>No recommendations in this plan yet.</p>
              )}
              <button
                type="button"
                className={`${outlined} mt-3`}
                onClick={() => setDialog({ kind: 'rec' })}
              >
                <Plus aria-hidden weight="bold" className="size-4 text-action" /> Add Recommendation
              </button>
            </section>
          </div>
        </>
      )}
      {dialog?.kind === 'goal' ? (
        <AddGoalDialog
          advisoryClientId={plan.advisoryClientId}
          planId={plan.id}
          onClose={() => setDialog(undefined)}
          onAdded={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'rec' ? (
        <AddRecommendationDialog
          advisoryClientId={plan.advisoryClientId}
          planId={plan.id}
          onClose={() => setDialog(undefined)}
          onAdded={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'edit' ? (
        <EditGoalDialog
          goalId={dialog.goalId}
          onClose={() => setDialog(undefined)}
          onSaved={() => setDialog(undefined)}
        />
      ) : null}
    </WizardFrame>
  );
}

// ---------- Step 4: Action Plan ----------

export function ActionStep({ plan }: { plan: Plan }) {
  const drafts = usePlanSections(plan, plan.planType ?? '');
  const { save, to, saving, error, reload } = useMove(plan, drafts.body);
  const [dialog, setDialog] = useState<{ kind: 'task' } | { kind: 'goal'; goalId: string }>();
  type Task = Plan['actionItems'][number];
  const cols: Column<Task>[] = [
    {
      id: 'title',
      label: 'Task',
      cell: (t) => <span className="font-semibold text-heading">{t.title}</span>,
    },
    {
      id: 'who',
      label: 'Assigned To',
      cell: (t) =>
        `${t.assignee?.name ?? (t.assigneeKind === 'CLIENT' ? t.client.name : 'Advisory team')} (${ASSIGNEE_KIND[t.assigneeKind]})`,
    },
    {
      id: 'due',
      label: 'Due Date',
      className: 'whitespace-nowrap',
      cell: (t) => (
        <span className="flex items-center gap-2">
          {dayText(t.dueOn)} {t.overdue ? <Badge tone="danger">Overdue</Badge> : null}
        </span>
      ),
    },
    { id: 'priority', label: 'Priority', cell: (t) => <PriorityPill priority={t.priority} /> },
    {
      id: 'status',
      label: 'Status',
      className: 'whitespace-nowrap',
      cell: (t) => <ActionStatusPill status={t.status} />,
    },
  ];
  return (
    <WizardFrame
      step={4}
      savedAt={plan.updatedAt}
      planId={plan.id}
      saving={saving}
      dirty={drafts.dirty}
      error={error}
      onReload={reload}
      onSaveDraft={() => save({ step: Math.max(plan.step, 4), ...drafts.body })}
      onNext={() => void to(5)}
    >
      <section className={card} aria-label="Milestones" data-testid="step-milestones">
        <SectionHead
          icon={Flag}
          title="Milestones"
          subtitle="Each goal's milestones: owner, target date, status and progress."
        />
        {plan.goals.length ? (
          <ul className="divide-y divide-divider">
            {plan.goals.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-3 py-2">
                <span className="min-w-40 flex-1 text-sm font-semibold text-heading">
                  {g.title}
                </span>
                <span className="text-sm text-muted">
                  {g.milestoneCount
                    ? `${g.milestonesDone} of ${g.milestoneCount} milestones done`
                    : 'No milestones yet'}
                </span>
                <button
                  type="button"
                  className={`${outlined} min-h-9 px-3`}
                  onClick={() => setDialog({ kind: 'goal', goalId: g.id })}
                >
                  Manage Milestones
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={quiet}>
            Add goals in{' '}
            <Link href={stepHref(plan.id, 3)} className="font-medium text-link hover:underline">
              Goals &amp; Strategy
            </Link>{' '}
            first; their milestones show here.
          </p>
        )}
      </section>
      <section className={card} aria-label="Tasks" data-testid="step-tasks">
        <SectionHead
          icon={ListChecks}
          title="Tasks"
          subtitle="Who does what by when: staff, the client or the advisory team."
        />
        <Table
          rows={plan.actionItems}
          columns={cols}
          rowKey={(t) => t.id}
          caption="Tasks in this plan"
          dense
          noun="tasks"
          showPagination={false}
          emptyTitle="No tasks yet"
          emptyText="Add the steps that carry out the plan."
        />
        <button
          type="button"
          className={`${outlined} mt-3`}
          onClick={() => setDialog({ kind: 'task' })}
        >
          <Plus aria-hidden weight="bold" className="size-4 text-action" /> Add Task
        </button>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Service workstreams" data-testid="step-workstreams">
          <SectionHead
            icon={Briefcase}
            title="Service Workstreams"
            subtitle="The client's services from Services & Pricing."
          />
          {plan.workstreams.length ? (
            <ul className="divide-y divide-divider">
              {plan.workstreams.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-40 flex-1 font-semibold text-heading">
                    {w.serviceName}
                  </span>
                  <Badge tone={w.role === 'PRIMARY' ? 'purple' : 'neutral'}>
                    {w.role === 'PRIMARY' ? 'Primary' : 'Additional'}
                  </Badge>
                  <Badge tone="info">
                    {w.status
                      .replace('_', ' ')
                      .toLowerCase()
                      .replace(/^\w/, (c) => c.toUpperCase())}
                  </Badge>
                  {w.openItems ? (
                    <span className="text-xs text-muted">{w.openItems} open</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className={quiet}>No services yet.</p>
          )}
          <Link
            href={`${BASE}/clients/${plan.advisoryClientId}`}
            className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-link hover:underline"
          >
            Manage the client&apos;s services{' '}
            <ArrowRight aria-hidden weight="bold" className="size-4" />
          </Link>
        </section>
        <section className={card} aria-label="Resources and documents" data-testid="step-resources">
          <SectionHead
            icon={FileText}
            title="Resources & Documents"
            subtitle="Templates and checklists to send, and the client's documents."
          />
          <ul className="flex flex-col gap-2 text-sm">
            <li>
              <Link
                href={`${BASE}/resources`}
                className="inline-flex items-center gap-1 font-medium text-link hover:underline"
              >
                Send a resource from the library{' '}
                <ArrowRight aria-hidden weight="bold" className="size-4" />
              </Link>
            </li>
            <li>
              <Link
                href={`${BASE}/clients/${plan.advisoryClientId}/documents`}
                className="inline-flex items-center gap-1 font-medium text-link hover:underline"
              >
                The client&apos;s advisory documents{' '}
                <ArrowRight aria-hidden weight="bold" className="size-4" />
              </Link>
            </li>
          </ul>
        </section>
      </div>
      {dialog?.kind === 'task' ? (
        <AddActionItemDialog
          advisoryClientId={plan.advisoryClientId}
          planId={plan.id}
          onClose={() => setDialog(undefined)}
          onAdded={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'goal' ? (
        <EditGoalDialog
          goalId={dialog.goalId}
          onClose={() => setDialog(undefined)}
          onSaved={() => setDialog(undefined)}
        />
      ) : null}
      <SectionsCard drafts={drafts} step={4} />
    </WizardFrame>
  );
}

// ---------- Step 5: Review & Save ----------

/** The rules the API checks before finalizing (advisory-plans.service.ts), checked here first. */
export function readiness(plan: Plan) {
  const at = (step: number, id: string) => `${stepHref(plan.id, step)}#${id}`;
  return [
    {
      id: 'name',
      label: 'Business name',
      todo: 'Add the business name (stage 1)',
      done: Boolean(plan.profile.businessName),
      href: at(1, 'plan-business'),
    },
    {
      id: 'planType',
      label: 'Plan type',
      todo: 'Choose the plan type (stage 1)',
      done: Boolean(plan.planType),
      href: at(1, 'plan-details'),
    },
    {
      id: 'strategy',
      label: 'Strategy summary',
      todo: 'Add the strategy summary (stage 3)',
      done: Boolean(plan.strategy.summary),
      href: at(3, 'plan-strategy'),
    },
    {
      id: 'focus',
      label: 'A focus area, or None / Not Applicable',
      todo: 'Choose a focus area, or None / Not Applicable (stage 3)',
      done: Boolean(plan.strategy.areas?.length) || plan.strategy.noFocusArea === true,
      href: at(3, 'plan-areas'),
    },
    {
      id: 'goal',
      label: 'At least one goal in the plan',
      todo: 'Add at least one goal to the plan',
      done: plan.goals.length > 0,
      href: at(3, 'plan-goals'),
    },
    {
      id: 'figures',
      label: 'Financial figures',
      todo: 'Add the financial figures',
      done: plan.sourceDataAsOf !== null,
      href: at(2, 'plan-figures'),
    },
    {
      id: 'current',
      label: 'Current financial figures',
      todo: 'The financial figures are out of date; add current ones',
      done: plan.sourceDataAsOf !== null && !plan.staleFinancials,
      href: at(2, 'plan-figures'),
    },
    // BP-03: a Comprehensive plan's written sections, in the order it prints them.
    ...(planKindOf(plan.planType) === 'COMPREHENSIVE'
      ? planSections(plan.planType, plan.document)
          .filter((x) => x.included && !x.optional)
          .map((x) => ({
            id: x.key,
            label: x.title,
            todo: sectionTodo(x),
            done: Boolean(x.text),
            href: at(x.step, sectionId(x.key)),
          }))
      : []),
  ];
}

export function ReviewStep({ plan }: { plan: Plan }) {
  const qc = useQueryClient();
  const { save, saving, setSaving, error, setError, reload } = useStepSave(plan);
  const [msg, setMsg] = useState<string>();
  const [dialog, setDialog] = useState<'versions' | 'send' | 'approval' | 'revise'>();
  const drafts = usePlanSections(plan, plan.planType ?? '');
  // B10: waiting for the client's approval in the portal: their Approve finalizes it.
  const awaiting = plan.status === 'AWAITING_CLIENT_APPROVAL';
  // BA-13: while their request for changes is open, only the revision goes to them.
  const withClient = awaiting || plan.status === 'CHANGES_REQUESTED';
  // B10 (the lead's decision B): with a portal login, the client's approval finalizes the plan.
  const approvalFirst = plan.clientApprovalRequired && !plan.clientApproval;
  // BP-09: the one next step; everything else here is secondary.
  const next = planNext(plan, { canSend: plan.canSend, atReview: true });
  const checks = readiness(plan);
  const missing = checks.filter((c) => !c.done);
  const p = plan.profile;
  const run = async (work: () => Promise<unknown>, done: string) => {
    setSaving(true);
    setError(undefined);
    try {
      await work();
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      setMsg(done);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  const summary = (title: string, n: number, rows: [string, string][]) => (
    <section className={card} aria-label={`${title} summary`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-heading">{title}</h2>
        <Link href={stepHref(plan.id, n)} className="text-sm font-medium text-link hover:underline">
          Edit
        </Link>
      </div>
      <dl className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="min-w-0 break-all text-heading">{v || '—'}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
  return (
    <WizardFrame
      step={5}
      savedAt={plan.updatedAt}
      planId={plan.id}
      saving={saving}
      dirty={drafts.dirty}
      error={error}
      onReload={reload}
      onSaveDraft={() => save({ step: 5, ...drafts.body })}
      hideNext
      onNext={() => undefined}
    >
      {msg ? <Toast message={msg} tone="success" onDismiss={() => setMsg(undefined)} /> : null}
      <section className={card} aria-label="Readiness" data-testid="step-readiness">
        <h2 className="font-display text-lg font-bold text-heading">
          {missing.length ? 'Before you finalize' : 'Ready to finalize'}
        </h2>
        {/* Each one opens the field it is about. */}
        <ul className="mt-2 grid gap-1 sm:grid-cols-2" data-testid="readiness-list">
          {checks.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-sm" data-done={c.done}>
              {c.done ? (
                <CheckCircle aria-hidden weight="fill" className="size-5 shrink-0 text-success" />
              ) : (
                <Circle aria-hidden className="size-5 shrink-0 text-danger" />
              )}
              <Link
                href={c.href}
                className="inline-flex min-h-11 items-center text-link hover:underline"
              >
                {c.label}
                <span className="sr-only">{c.done ? ', done' : ', still needed'}</span>
              </Link>
            </li>
          ))}
        </ul>
        {missing.length ? (
          <p className="mt-2 text-sm text-danger" data-testid="still-needed">
            Still needed: {missing.map((m) => m.todo).join('; ')}.
          </p>
        ) : null}
        {approvalFirst && !awaiting ? (
          <p className="mt-2 text-sm text-text" data-testid="finalize-needs-approval">
            {plan.client.name} has a portal login, so they approve this plan before it is finalized.
            {plan.status === 'IN_REVIEW'
              ? ' Send it for their approval; their approval finalizes it.'
              : ' Submit it for review, then send it for their approval.'}
          </p>
        ) : null}
      </section>
      <NextStep
        plan={plan}
        next={next}
        blocked={
          saving ||
          drafts.dirty ||
          !plan.canEdit ||
          (missing.length > 0 && NEEDS_READY.includes(next.kind))
        }
        unsaved={drafts.dirty}
        onRun={() => {
          if (next.kind === 'SUBMIT')
            void run(
              () => api.advisory.setPlanStatus(plan.id, { status: 'IN_REVIEW', etag: plan.etag }),
              'Plan submitted for review.',
            );
          else if (next.kind === 'APPROVAL') setDialog('approval');
          else if (next.kind === 'REVISE') setDialog('revise');
          else if (next.kind === 'FINALIZE')
            void run(
              () => api.advisory.finalizePlan(plan.id, { etag: plan.etag }),
              `${plan.name} finalized.`,
            );
        }}
      />
      <ChangeRequests plan={plan} />
      <section className={card} aria-label="Plan document" data-testid="plan-document-link">
        <h2 className="font-display text-lg font-bold text-heading">Plan Document</h2>
        <p className="mt-1 text-sm text-text">
          Lay the plan out on pages, with tables, charts, pictures and your logo. Once something is
          written there, the PDF is made from those pages instead of the sections here; the
          Executive Summary still comes first.
        </p>
        <Link
          href={`/business-advisory/plans/${plan.id}/document`}
          className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-link hover:underline"
        >
          Open the document editor
        </Link>
      </section>
      <SectionsCard drafts={drafts} step={5} />
      <SectionOrder
        plan={plan}
        disabled={saving || drafts.dirty || !plan.canEdit || LOCKED.includes(plan.status)}
        hrefOf={(x) => `${stepHref(plan.id, x.step)}#${sectionId(x.key)}`}
        onOrder={(sections) => void save({ document: { sections } })}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {summary('Business Profile', 1, [
          ['Plan', `${plan.name} (${plan.targetYear})`],
          ['Plan type', planTypeLabel(plan.planType) ?? ''],
          ['Purpose', p.focus ?? ''],
          [
            'Registration',
            [
              p.registration?.status ? REGISTRATION_STATUS[p.registration.status] : '',
              p.registration?.jurisdiction,
            ]
              .filter(Boolean)
              .join(' · '),
          ],
          ['Business', p.businessName ?? ''],
          ['Entity / industry', [p.entityType, p.industry].filter(Boolean).join(' · ')],
          [
            'Years / stage',
            [p.yearsInBusiness == null ? '' : `${p.yearsInBusiness} years`, p.businessStage]
              .filter(Boolean)
              .join(' · '),
          ],
          ['Location', [p.address?.city, p.address?.state].filter(Boolean).join(', ')],
          [
            'Contact',
            [p.primaryContact?.name, p.primaryContact?.email].filter(Boolean).join(' · '),
          ],
          ['Found us through', p.referralSource ?? ''],
          ['Notes', p.notes ?? ''],
        ])}
        {summary('Financial & Business Assessment', 2, [
          ['Figures as of', plan.sourceDataAsOf ? dayText(plan.sourceDataAsOf) : ''],
          [
            'Funding needed',
            plan.assessment.funding?.amountNeededCents == null
              ? ''
              : money(plan.assessment.funding.amountNeededCents),
          ],
          [
            'Data source',
            plan.assessment.dataSource ? (SOURCE[plan.assessment.dataSource] ?? '') : '',
          ],
          ['Strengths', (plan.assessment.strengths ?? []).join(', ')],
          ['Challenges', (plan.assessment.challenges ?? []).join(', ')],
          ['Opportunities', (plan.assessment.opportunities ?? []).join(', ')],
          ['Threats', (plan.assessment.threats ?? []).join(', ')],
        ])}
        {summary('Goals & Strategy', 3, [
          ['Summary', plan.strategy.summary ?? ''],
          [
            'Focus areas',
            (plan.strategy.areas ?? []).map((a) => AREA_LABEL[a.area] ?? a.area).join(', '),
          ],
          [
            'Website',
            plan.strategy.website?.status ? WEBSITE_STATUS[plan.strategy.website.status] : '',
          ],
          ['Goals', String(plan.goals.length)],
          ['Recommendations', String(plan.recommendations.length)],
        ])}
        {summary('Action Plan', 4, [
          ['Milestones', String(plan.goals.reduce((n, g) => n + g.milestoneCount, 0))],
          ['Tasks', String(plan.actionItems.length)],
          [
            'Open tasks',
            String(
              plan.actionItems.filter(
                (t) => t.status === 'NOT_STARTED' || t.status === 'IN_PROGRESS',
              ).length,
            ),
          ],
          ['Services', plan.workstreams.map((w) => w.serviceName).join(', ')],
        ])}
      </div>
      <section className={card} aria-label="Versions and delivery" data-testid="step-delivery">
        <SectionHead
          icon={SealCheck}
          title="Versions & Delivery"
          subtitle="A finalized version never changes; later edits make a new one."
        />
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <PlanStatusPill status={plan.status} />
          <span className="text-muted">
            {plan.currentVersion ? `Version ${plan.currentVersion}` : 'Not finalized yet'}
            {plan.finalizedAt ? ` · finalized ${dayText(plan.finalizedAt)}` : ''}
            {plan.sentAt ? ` · sent ${dayText(plan.sentAt)}` : ''}
          </span>
          <button
            type="button"
            className={`${outlined} min-h-9 px-3`}
            onClick={() => setDialog('versions')}
          >
            <ClockCounterClockwise aria-hidden weight="bold" className="size-4 text-action" />{' '}
            Version History
          </button>
          {plan.canSend && plan.currentVersion > 0 && !withClient ? (
            <button
              type="button"
              className={`${outlined} min-h-9 px-3`}
              onClick={() => setDialog('send')}
            >
              <PaperPlaneTilt aria-hidden weight="fill" className="size-4 text-action" /> Send to
              Client
            </button>
          ) : null}
        </div>
      </section>
      {awaiting || plan.clientApproval ? (
        <section className={card} aria-label="Client approval" data-testid="plan-client-approval">
          <SectionHead
            icon={UserCheck}
            title="Client Approval"
            subtitle="The client approves the plan in their portal before it is finalized."
          />
          {awaiting ? (
            <p className="text-sm text-text" data-testid="plan-awaiting-approval">
              Awaiting client approval{plan.sentAt ? ` since ${dayText(plan.sentAt)}` : ''}. The
              plan is locked; Modify Plan withdraws the request.
            </p>
          ) : null}
          {plan.clientApproval ? (
            <p className="text-sm text-text" data-testid="plan-approved-by">
              Approved by {plan.clientApproval.approvedBy ?? 'the client'} on{' '}
              {dayText(plan.clientApproval.approvedAt)} in the portal (version{' '}
              {plan.clientApproval.version}).
            </p>
          ) : null}
        </section>
      ) : null}
      <Disclaimer text={plan.disclaimer} />
      {dialog === 'approval' ? (
        <RequestApprovalDialog
          plan={plan}
          onClose={() => setDialog(undefined)}
          onSent={() => {
            setDialog(undefined);
            setMsg(`${plan.name} sent to ${plan.client.name} for approval.`);
          }}
        />
      ) : null}
      {dialog === 'revise' ? (
        <Modal
          open
          title="Revise this plan?"
          subtitle={`${plan.name} for ${plan.client.name}`}
          onClose={() => setDialog(undefined)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(undefined)}>
                Cancel
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  setDialog(undefined);
                  void run(
                    () => api.advisory.setPlanStatus(plan.id, { status: 'DRAFT', etag: plan.etag }),
                    `${plan.name} is a draft revision again.`,
                  );
                }}
              >
                Revise the Plan
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">
            The plan becomes a draft revision you can change. The version the client read stays as
            it was, with what they asked for, and the revision needs their approval again.
          </p>
        </Modal>
      ) : null}
      {dialog === 'versions' ? (
        <VersionsDialog plan={plan} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'send' ? (
        <SendPlanDialog
          plan={plan}
          onClose={() => setDialog(undefined)}
          onSent={() => {
            setDialog(undefined);
            setMsg(`${plan.name} sent.`);
            void qc.invalidateQueries({ queryKey: [...BA_KEY] });
          }}
        />
      ) : null}
    </WizardFrame>
  );
}

/** What cannot start until the readiness list is done. */
const NEEDS_READY: readonly PlanNext['kind'][] = ['APPROVAL', 'FINALIZE'];
/** With the client, finalized or done: nothing about it changes here. */
const LOCKED: readonly string[] = [
  'AWAITING_CLIENT_APPROVAL',
  'CHANGES_REQUESTED',
  'FINALIZED',
  'SENT',
  'ARCHIVED',
];

/** BP-09: one primary next step, for where the plan stands. */
function NextStep({
  plan,
  next,
  blocked,
  unsaved,
  onRun,
}: {
  plan: Plan;
  next: PlanNext;
  blocked: boolean;
  unsaved: boolean;
  onRun: () => void;
}) {
  return (
    <section
      className={`${card} flex flex-wrap items-center justify-between gap-3`}
      aria-label="Next step"
      data-testid="plan-next-step"
      data-next={next.kind}
    >
      <div className="min-w-0">
        <h2 className="font-display text-lg font-bold text-heading">Next step</h2>
        <p className="text-sm text-text">{NEXT_TEXT[next.kind]}</p>
        {unsaved ? (
          <p className="text-sm text-danger">Save as Draft first: this step has unsaved words.</p>
        ) : null}
      </div>
      {next.kind === 'WAIT' ? (
        <span className="text-sm font-semibold text-heading">{next.label}</span>
      ) : next.kind === 'PDF' ? (
        <LinkDownload
          label={next.label}
          name={`Version ${plan.currentVersion} as a PDF`}
          fileName={planPdfName(plan.name, plan.currentVersion)}
          fetchLink={() => api.advisory.versionPdf(plan.id, plan.currentVersion)}
        />
      ) : (
        <button
          type="button"
          className={`${primary} px-8`}
          disabled={blocked}
          onClick={onRun}
          data-testid="wizard-next"
        >
          {next.label} <ArrowRight aria-hidden weight="bold" className="size-4" />
        </button>
      )}
    </section>
  );
}
const NEXT_TEXT: Record<PlanNext['kind'], string> = {
  CONTINUE: 'Go on with the draft.',
  SUBMIT: 'A colleague reviews the draft before it goes further.',
  APPROVAL: 'The client reads the plan in their portal. Their approval finalizes it.',
  FINALIZE: 'Keeps this plan as a version that never changes.',
  REVISE: 'The client asked for changes. Start the revision that answers them.',
  PDF: 'The plan is finalized. Download it, or send it below.',
  WAIT: 'Nothing for you to do right now.',
};
