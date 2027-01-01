'use client';

import type {
  ClientStatus,
  ComplianceApplicabilityRule,
  ComplianceRuleEvaluation,
  ComplianceSuggestion,
  GenerateSuggestionsResult,
} from '@firmivra/types';
import {
  CLASSIFICATION_LABEL,
  COMPLIANCE_STATES,
  FEDERAL_CLASSIFICATIONS,
  type FederalClassification,
  classificationOf,
} from '@firmivra/types';
import {
  Badge,
  Button,
  Checkbox,
  type Column,
  Input,
  Modal,
  Table,
  Textarea,
  Toast,
  Toggle,
} from '@firmivra/ui';
import { Plus } from '@phosphor-icons/react';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { ExplainSuggestion } from './suggestion-explanation';
import {
  COMPLIANCE_ERRORS,
  COMPLIANCE_KEY,
  Selectbox,
  dayText,
  quiet,
  subtle,
  today,
} from './compliance-shared';
import { GeneratedList } from './generate-results';

const frame = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';
/** CD-F14: a rule's words for a classification (an older free-text entry shows as typed). */
const classificationText = (x: string) => {
  const k = classificationOf(x);
  return k && k !== 'LLC' ? CLASSIFICATION_LABEL[k] : x;
};
const SERVICES = [
  { value: 'ANNUAL_TAX', label: 'Annual Tax' },
  { value: 'QUARTERLY_TAX', label: 'Quarterly Tax' },
  { value: 'BOOKKEEPING', label: 'Bookkeeping' },
  { value: 'PAYROLL', label: 'Payroll' },
  { value: 'TAX_PLANNING', label: 'Tax Planning' },
] as const;
/** CD-F13 (Octavia, Oct 28): a client's statuses, chosen from the list rather than typed. */
const CLIENT_STATUSES: Record<ClientStatus, string> = {
  NEW: 'New Client',
  PENDING_DOCUMENTS: 'Pending Docs',
  IN_PROGRESS: 'In Progress',
  ACTIVE: 'Active',
  ON_HOLD: 'On Hold',
  INACTIVE: 'Inactive',
};

const summaryOf = (r: ComplianceApplicabilityRule) =>
  [
    r.entityTypes.length ? r.entityTypes.map(classificationText).join(', ') : 'All entity types',
    r.states.length ? r.states.join(', ') : 'all states',
    r.services.length
      ? r.services.map((s) => SERVICES.find((x) => x.value === s)?.label ?? s).join(', ')
      : '',
    r.priorYearLiabilityOverCents
      ? `prior-year liability over $${(r.priorYearLiabilityOverCents / 100).toLocaleString('en-US')}${
          typeof r.criteria['liabilityTaxYear'] === 'number'
            ? ` (needs the ${r.criteria['liabilityTaxYear']} liability)`
            : ''
        }`
      : '',
    r.excludeStatuses.length
      ? `excluding ${r.excludeStatuses
          .map((x) => CLIENT_STATUSES[x as ClientStatus] ?? x)
          .join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join(' · ');

/**
 * Audit Log Review 3, AL-R02: `?rule=<id>` (the audit log's link to an applicability rule) shows
 * that rule first. The API answers only for the firm's own rule; a rule that is gone says so.
 */
function LinkedRule({ id }: { id: string }) {
  const rule = useApiQuery([...COMPLIANCE_KEY, 'rule', id], () => api.compliance.getRule(id));
  return (
    <section className={frame} aria-label="Rule from the audit log" data-testid="linked-rule">
      <p className="text-xs font-semibold tracking-wide text-muted uppercase">
        Opened from the audit log
      </p>
      {rule.isPending ? (
        <p className="mt-2 text-sm text-muted">Loading the rule…</p>
      ) : rule.data ? (
        <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-muted">Rule</dt>
            <dd className="font-medium text-heading wrap-anywhere">{rule.data.name}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">Deadline</dt>
            <dd className="wrap-anywhere">{rule.data.target.name}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">Applies to</dt>
            <dd className="wrap-anywhere">{summaryOf(rule.data)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted">State</dt>
            <dd>{rule.data.active ? 'On' : 'Off'}</dd>
          </div>
        </dl>
      ) : (
        <p className="mt-2 text-sm text-muted">This rule is no longer available.</p>
      )}
    </section>
  );
}

/** The "Applicability Rules" tab: who gets or is suggested each deadline, and the open suggestions. */
export function RulesTab() {
  const linked = useSearchParams().get('rule');
  const [page, setPage] = useState(1);
  const rules = useApiQuery([...COMPLIANCE_KEY, 'rules', page], () =>
    api.compliance.rules({ page, pageSize: 10 }),
  );
  const suggestions = useApiQuery([...COMPLIANCE_KEY, 'suggestions'], () =>
    api.compliance.suggestions({ pageSize: 25 }),
  );
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [creating, setCreating] = useState(false);
  const [checked, setChecked] = useState<ComplianceRuleEvaluation>();
  const [dismissing, setDismissing] = useState<ComplianceSuggestion>();
  // Compliance Review 3, R08: what the last Generate decided, client by client.
  const [generated, setGenerated] = useState<{
    rule: string;
    result: GenerateSuggestionsResult;
  }>();
  const options = { invalidate: [...COMPLIANCE_KEY] };
  const fail = (e: unknown) =>
    setMessage({ text: errorMessage(e, COMPLIANCE_ERRORS), tone: 'error' });
  const toggle = useApiMutation(
    (v: { id: string; active: boolean }) => api.compliance.updateRule(v.id, { active: v.active }),
    options,
  );
  const evaluate = useApiMutation((id: string) => api.compliance.evaluateRule(id), {});
  const generate = useApiMutation(
    (id: string) => api.compliance.generateSuggestions({ ruleId: id }),
    options,
  );
  const confirm = useApiMutation((id: string) => api.compliance.confirmSuggestion(id), options);

  const columns: Column<ComplianceApplicabilityRule>[] = [
    {
      id: 'name',
      label: 'Rule',
      cell: (r) => <span className="font-medium text-heading">{r.name}</span>,
    },
    { id: 'target', label: 'Deadline', cell: (r) => r.target.name },
    { id: 'who', label: 'Applies to', cell: (r) => summaryOf(r) },
    {
      id: 'outcome',
      label: 'Then',
      cell: (r) => (
        <Badge tone={r.outcome === 'APPLY' ? 'info' : 'neutral'}>
          {r.outcome === 'APPLY' ? 'Apply' : 'Suggest'}
        </Badge>
      ),
    },
    {
      id: 'active',
      label: 'On',
      cell: (r) => (
        <Toggle
          label={`${r.name} ${r.active ? 'is on' : 'is off'}`}
          checked={r.active}
          onChange={(active) => toggle.mutate({ id: r.id, active }, { onError: fail })}
        />
      ),
    },
  ];
  const sColumns: Column<ComplianceSuggestion>[] = [
    {
      id: 'client',
      label: 'Client',
      cell: (s) => <span className="font-medium text-heading">{s.client.displayName}</span>,
    },
    { id: 'name', label: 'Deadline', cell: (s) => s.name },
    {
      id: 'due',
      label: 'Due',
      // Compliance Review 3, R09: a date already gone keeps its original day and says Past Due.
      cell: (s) => (
        <span className="flex flex-wrap items-center gap-2">
          {dayText(s.dueOn)}
          {s.dueOn < today() ? <Badge tone="danger">Past Due</Badge> : null}
        </span>
      ),
    },
    { id: 'why', label: 'Why', cell: (s) => s.reason },
    {
      id: 'state',
      label: 'State',
      cell: (s) => (
        <Badge tone={s.decision === 'NEEDS_REVIEW' ? 'warning' : 'info'}>
          {s.decision === 'NEEDS_REVIEW' ? 'Needs review' : 'Suggested'}
        </Badge>
      ),
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="rules-tab">
      {linked && /^[0-9a-f-]{36}$/i.test(linked) ? <LinkedRule id={linked} /> : null}
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      <section className={frame} aria-label="Applicability Rules">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-heading">Applicability Rules</h2>
            <p className="text-sm text-muted">
              Imported government deadlines are only suggested until a rule says they apply.
            </p>
          </div>
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden weight="bold" className="mr-2 inline size-4" /> New Rule
          </Button>
        </header>
        <div className="relative">
          <Table
            rows={rules.data?.items ?? []}
            columns={columns}
            rowKey={(r) => r.id}
            caption="Applicability rules"
            dense
            noun="rules"
            pageSize={10}
            loading={rules.isPending}
            emptyTitle={rules.isError ? 'Rules are not available' : 'No rules yet'}
            emptyText={
              rules.isError
                ? 'We could not load the rules. Try again in a moment.'
                : 'Add a rule to say which clients a deadline applies to.'
            }
            rowActions={(r) => (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={subtle}
                  aria-label={`Check ${r.name}`}
                  onClick={() => evaluate.mutate(r.id, { onSuccess: setChecked, onError: fail })}
                >
                  Check
                </button>
                <button
                  type="button"
                  className={subtle}
                  aria-label={`Generate suggestions for ${r.name}`}
                  onClick={() =>
                    generate.mutate(r.id, {
                      onSuccess: (g) => {
                        setGenerated({ rule: r.name, result: g });
                        setMessage({
                          text: `${g.suggested + g.needsReview} suggestion(s) made${g.applied ? `, ${g.applied} deadline(s) added` : ''}${g.alreadyDecided ? `, ${g.alreadyDecided} already decided` : ''}.`,
                          tone: 'success',
                        });
                      },
                      onError: fail,
                    })
                  }
                >
                  Generate
                </button>
              </div>
            )}
            server={{
              page: rules.data?.page ?? 1,
              total: rules.data?.total ?? 0,
              hasNext: (rules.data?.page ?? 1) * 10 < (rules.data?.total ?? 0),
              hasPrevious: (rules.data?.page ?? 1) > 1,
              onNext: () => setPage(page + 1),
              onPrevious: () => setPage(Math.max(1, page - 1)),
              onPage: (next: number) => setPage(next),
              onSort: () => undefined,
            }}
          />
        </div>
        {checked ? (
          <div
            className="mt-3 rounded-lg bg-canvas p-3 text-sm text-heading"
            data-testid="rule-check"
          >
            <p className="font-semibold">
              {checked.matchingCount} client(s) match, {checked.needsReviewCount} need review,{' '}
              {checked.excludedCount} excluded.
            </p>
            {checked.matching.length ? (
              <p className="mt-1 text-text">
                Match: {checked.matching.map((c) => c.displayName).join(', ')}
              </p>
            ) : null}
            {checked.needsReview.length ? (
              <ul className="mt-1 text-text">
                {checked.needsReview.map((n) => (
                  <li key={n.client.id}>
                    {n.client.displayName}: {n.reason}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {generated ? <GeneratedList rule={generated.rule} result={generated.result} /> : null}
      </section>

      <section className={frame} aria-label="Suggested deadlines">
        <h2 className="mb-1 font-display text-lg font-bold text-heading">Suggested Deadlines</h2>
        <p className="mb-3 text-sm text-muted">
          Confirm a suggestion to add the deadline to the client, or dismiss it with a reason.
        </p>
        <div className="relative">
          <Table
            rows={suggestions.data?.items ?? []}
            columns={sColumns}
            rowKey={(s) => s.id}
            caption="Suggested deadlines"
            dense
            noun="suggestions"
            pageSize={25}
            loading={suggestions.isPending}
            emptyTitle={
              suggestions.isError ? 'Suggestions are not available' : 'No suggestions to review'
            }
            emptyText={
              suggestions.isError
                ? 'We could not load the suggestions. Try again in a moment.'
                : 'Generate suggestions from a rule to see them here.'
            }
            rowActions={(s) => (
              <div className="flex items-center gap-2">
                <ExplainSuggestion suggestion={s} />
                <button
                  type="button"
                  className={subtle}
                  aria-label={`Confirm ${s.name} for ${s.client.displayName}`}
                  onClick={() =>
                    confirm.mutate(s.id, {
                      onSuccess: () => setMessage({ text: 'Deadline added.', tone: 'success' }),
                      onError: fail,
                    })
                  }
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className={`${subtle} text-danger`}
                  aria-label={`Dismiss ${s.name} for ${s.client.displayName}`}
                  onClick={() => setDismissing(s)}
                >
                  Dismiss
                </button>
              </div>
            )}
          />
        </div>
      </section>
      {creating ? (
        <RuleDialog
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            setMessage({ text: 'Rule saved.', tone: 'success' });
          }}
        />
      ) : null}
      {dismissing ? (
        <DismissDialog
          suggestion={dismissing}
          onClose={() => setDismissing(undefined)}
          onDone={() => {
            setDismissing(undefined);
            setMessage({ text: 'Suggestion dismissed.', tone: 'success' });
          }}
        />
      ) : null}
    </div>
  );
}

function DismissDialog({
  suggestion,
  onClose,
  onDone,
}: {
  suggestion: ComplianceSuggestion;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const send = useApiMutation(
    () => api.compliance.dismissSuggestion(suggestion.id, { reason: reason.trim() }),
    { invalidate: [...COMPLIANCE_KEY] },
  );
  return (
    <Modal
      open
      title="Dismiss Suggestion"
      subtitle={`${suggestion.name} for ${suggestion.client.displayName}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!reason.trim() || send.isPending}
            onClick={() => send.mutate(undefined, { onSuccess: onDone })}
          >
            Dismiss
          </Button>
        </>
      }
    >
      <Textarea
        label="Why does this not apply?"
        value={reason}
        maxLength={400}
        onChange={(e) => setReason(e.target.value)}
      />
      {send.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(send.error, COMPLIANCE_ERRORS)}
        </p>
      ) : null}
    </Modal>
  );
}

function RuleDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'CALENDAR_ENTRY' | 'RECURRENCE'>('CALENDAR_ENTRY');
  const [calendarId, setCalendarId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [outcome, setOutcome] = useState<'APPLY' | 'SUGGEST'>('SUGGEST');
  const [entities, setEntities] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [services, setServices] = useState<string[]>([]);
  const [exclude, setExclude] = useState<ClientStatus[]>([]);
  const [liability, setLiability] = useState('');
  const [liabilityYear, setLiabilityYear] = useState('');
  const [error, setError] = useState<string>();
  const calendars = useApiQuery([...COMPLIANCE_KEY, 'calendars', 'rule-target'], () =>
    api.compliance.calendars({ pageSize: 50 }),
  );
  const calendar = useApiQuery([...COMPLIANCE_KEY, 'calendar', calendarId], async () =>
    // A query never answers undefined (TanStack refuses it): null until a calendar is chosen.
    calendarId ? api.compliance.getCalendar(calendarId) : null,
  );
  const recurrences = useApiQuery([...COMPLIANCE_KEY, 'recurrences', false, 'rule-target'], () =>
    api.compliance.recurrences({ templates: false, pageSize: 50 }),
  );
  const send = useApiMutation(
    () =>
      api.compliance.createRule({
        name: name.trim(),
        target: { kind, id: targetId },
        outcome,
        entityTypes: entities as FederalClassification[],
        states: states as (typeof COMPLIANCE_STATES)[number][],
        services: services as (
          'ANNUAL_TAX' | 'QUARTERLY_TAX' | 'BOOKKEEPING' | 'PAYROLL' | 'TAX_PLANNING'
        )[],
        excludeStatuses: exclude,
        priorYearLiabilityOverCents: liability ? Math.round(Number(liability) * 100) : null,
        // Compliance Review 3, R09: the year of the liability the rule needs.
        criteria: liability && liabilityYear ? { liabilityTaxYear: Number(liabilityYear) } : {},
        active: true,
      }),
    { invalidate: [...COMPLIANCE_KEY] },
  );
  const flip = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  return (
    <Modal
      open
      title="New Applicability Rule"
      subtitle="Say which clients a deadline applies to."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={send.isPending}
            onClick={() => {
              if (!name.trim() || !targetId)
                return setError('Name the rule and choose its deadline');
              setError(undefined);
              send.mutate(undefined, {
                onSuccess: onDone,
                onError: (e) => setError(errorMessage(e, COMPLIANCE_ERRORS)),
              });
            }}
          >
            Save Rule
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="rule-form">
        <Input
          label="Rule name"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
        />
        <Selectbox
          label="Applies to a"
          value={kind}
          onChange={(v) => {
            setKind(v as typeof kind);
            setTargetId('');
          }}
          options={[
            { value: 'CALENDAR_ENTRY', label: 'Government calendar record' },
            { value: 'RECURRENCE', label: 'Recurring deadline' },
          ]}
        />
        {kind === 'CALENDAR_ENTRY' ? (
          <>
            <Selectbox
              label="Calendar"
              value={calendarId}
              onChange={(v) => {
                setCalendarId(v);
                setTargetId('');
              }}
              options={[
                { value: '', label: 'Select calendar' },
                ...(calendars.data?.items ?? []).map((c) => ({
                  value: c.id,
                  label: `${c.name} (v${c.version}, ${c.status.charAt(0)}${c.status.slice(1).toLowerCase()})`,
                })),
              ]}
            />
            <Selectbox
              label="Record"
              value={targetId}
              disabled={!calendarId}
              onChange={setTargetId}
              options={[
                { value: '', label: 'Select record' },
                ...(calendar.data?.entries ?? []).map((e) => ({ value: e.id, label: e.name })),
              ]}
            />
          </>
        ) : (
          <Selectbox
            label="Recurring deadline"
            value={targetId}
            onChange={setTargetId}
            options={[
              { value: '', label: 'Select recurring deadline' },
              ...(recurrences.data?.items ?? []).map((r) => ({ value: r.id, label: r.name })),
            ]}
          />
        )}
        <Selectbox
          label="When a client matches"
          value={outcome}
          onChange={(v) => setOutcome(v as typeof outcome)}
          options={[
            { value: 'SUGGEST', label: 'Suggest the deadline' },
            { value: 'APPLY', label: 'Add the deadline' },
          ]}
        />
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-text">
            Federal tax classification (none means all)
          </legend>
          <div className="grid gap-1 sm:grid-cols-2" data-testid="rule-entities">
            {FEDERAL_CLASSIFICATIONS.map((t) => (
              <Checkbox
                key={t}
                label={CLASSIFICATION_LABEL[t]}
                checked={entities.includes(t)}
                onChange={() => setEntities(flip(entities, t))}
              />
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">
            An LLC counts by how it is taxed: a rule for S corporations also applies to an LLC
            electing S, one for partnerships to a multi-member LLC. A client whose profile says only
            &ldquo;LLC&rdquo; goes to review, with the reason.
          </p>
        </fieldset>
        {/* CD-F13 (Octavia, Oct 28): states from the list, never typed codes. */}
        <fieldset data-testid="rule-states">
          <legend className="mb-1 text-sm font-medium text-text">
            States (none means all){states.length ? `: ${states.length} chosen` : ''}
          </legend>
          <div className="grid max-h-40 grid-cols-3 gap-1 overflow-y-auto rounded-control border border-border p-2 sm:grid-cols-6">
            {COMPLIANCE_STATES.map((code) => (
              <Checkbox
                key={code}
                label={code}
                checked={states.includes(code)}
                onChange={() => setStates(flip(states, code))}
              />
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-text">Services</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {SERVICES.map((s) => (
              <Checkbox
                key={s.value}
                label={s.label}
                checked={services.includes(s.value)}
                onChange={() => setServices(flip(services, s.value))}
              />
            ))}
          </div>
        </fieldset>
        <fieldset data-testid="rule-exclude">
          <legend className="mb-1 text-sm font-medium text-text">
            Never for clients who are (none means any status)
          </legend>
          <div className="grid gap-1 sm:grid-cols-3">
            {(Object.keys(CLIENT_STATUSES) as ClientStatus[]).map((v) => (
              <Checkbox
                key={v}
                label={CLIENT_STATUSES[v]}
                checked={exclude.includes(v)}
                onChange={() => setExclude(flip(exclude, v) as ClientStatus[])}
              />
            ))}
          </div>
        </fieldset>
        <Input
          label="Only if prior-year tax liability is over ($)"
          type="number"
          min={0}
          value={liability}
          onChange={(e) => setLiability(e.target.value)}
        />
        {liability ? (
          <Input
            label="Liability tax year the rule needs"
            type="number"
            min={2000}
            max={2100}
            placeholder="For example 2025"
            hint="A client whose prior-year liability is for another year goes to Needs review."
            value={liabilityYear}
            onChange={(e) => setLiabilityYear(e.target.value)}
          />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <p className={quiet}>
          The rule is saved with its version, so each deadline can say why it applies.
        </p>
      </div>
    </Modal>
  );
}
