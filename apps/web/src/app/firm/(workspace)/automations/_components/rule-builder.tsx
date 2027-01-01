'use client';

import {
  type AutomationActionField,
  type AutomationCatalog,
  type AutomationDefinition,
  type AutomationModule,
  type AutomationOperator,
  type AutomationRuleDetail,
  type AutomationSettingsView,
  MAX_BUSINESS_DAY_OFFSET,
} from '@firmivra/types';
import {
  Button,
  Checkbox,
  Input,
  Modal,
  Radio,
  Select,
  Stepper,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  ArrowLeft,
  Flag,
  Gear,
  Info,
  Lightbulb,
  Plus,
  Trash,
  ArrowUp,
  ArrowDown,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import {
  ActivateReviewDialog,
  PreviewPanel,
  SaveTemplateDialog,
  TriggerSearch,
} from './automation-dialogs';
import { listedIn, needsConnection } from './automation-trigger';
import { businessHoursText, closedDaysText } from './business-days-text';
import { triggerSentence } from './trigger-sentence';

/** Automations Review 3 R03: the trigger that runs on a day the rule names. */
const ON_DATE = 'client.on_date';
import {
  conditionText,
  conditionValue,
  operatorLabel,
  takesDays,
  takesList,
  takesNoValue,
} from './operator-labels';
import {
  AUTOMATIONS_KEY,
  AUTOMATION_ERRORS,
  MISSED_POLICY_HINT,
  card,
  filled,
  outlined,
  quiet,
  replayWindowError,
  subtle,
  useAutomationRights,
} from './automations-shared';

interface Cond {
  key: string;
  field: string;
  operator: AutomationOperator;
  value: string;
}
interface Act {
  id: string;
  type: string;
  config: Record<string, string | number | boolean | string[] | null>;
  delay: string;
  /**
   * Automations Review 3 R20, R21: a custom delay (`delay` is 'custom'): any amount in minutes,
   * hours, days or business days, counted from the trigger or from when the previous action
   * finished. Absent: the preset in `delay`, from the trigger.
   */
  custom?: { amount: string; unit: DelayUnit; from: 'TRIGGER' | 'PREVIOUS_ACTION' };
  dependsOn: string;
  /** AU-F26 Conditional branch: the action runs only if these hold. */
  onlyIf: Cond[];
}
type DelayUnit = 'MINUTES' | 'HOURS' | 'DAYS' | 'BUSINESS_DAYS';
const UNIT_MINUTES: Record<DelayUnit, number> = {
  MINUTES: 1,
  HOURS: 60,
  DAYS: 1_440,
  BUSINESS_DAYS: 1_440,
};
/** A saved action's delay as the builder shows it: a preset, else a custom delay. */
function delayDraft(a: {
  delayMinutes: number;
  delayUnit?: DelayUnit | undefined;
  delayFrom?: 'TRIGGER' | 'PREVIOUS_ACTION' | undefined;
}): Pick<Act, 'delay' | 'custom'> {
  const preset = DELAYS.some((d) => d.value === String(a.delayMinutes));
  if (preset && !a.delayUnit && a.delayFrom !== 'PREVIOUS_ACTION')
    return { delay: String(a.delayMinutes) };
  const unit: DelayUnit =
    a.delayUnit ??
    (a.delayMinutes % 1_440 === 0 ? 'DAYS' : a.delayMinutes % 60 === 0 ? 'HOURS' : 'MINUTES');
  return {
    delay: 'custom',
    custom: {
      amount: String(a.delayMinutes / UNIT_MINUTES[unit]),
      unit,
      from: a.delayFrom ?? 'TRIGGER',
    },
  };
}
/** The delay the API stores for a draft action. */
function delayOut(a: Act, first: boolean) {
  if (a.delay !== 'custom' || !a.custom) return { delayMinutes: Number(a.delay) };
  const amount = Math.max(0, Math.round(Number(a.custom.amount) || 0));
  return {
    delayMinutes: amount * UNIT_MINUTES[a.custom.unit],
    ...(a.custom.unit !== 'MINUTES' ? { delayUnit: a.custom.unit } : {}),
    ...(a.custom.from === 'PREVIOUS_ACTION' && !first ? { delayFrom: a.custom.from } : {}),
  };
}
interface Form {
  name: string;
  category: AutomationModule;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  module: AutomationModule;
  event: string;
  timing: 'IMMEDIATE' | 'BEFORE' | 'AFTER' | 'SCHEDULED';
  offsetValue: string;
  offsetUnit: 'MINUTE' | 'HOUR' | 'DAY' | 'BUSINESS_DAY';
  matchMode: 'ALL' | 'ANY';
  conditions: Cond[];
  actions: Act[];
  enabled: boolean;
  dedupe: boolean;
  dedupeDays: string;
  missedPolicy: 'FIRM_DEFAULT' | 'RUN_ONCE' | 'SKIP' | 'REPLAY_WINDOW';
  missedWindowDays: string;
  logAll: boolean;
  notifyMe: boolean;
  calendar: boolean;
  expires: boolean;
  expiresOn: string;
  /** AU-F30: a confirmed outcome's source. */
  source: 'MANUAL' | 'EITHER' | 'INTEGRATION_VERIFIED';
  /** Automations Review 3 R03: the day an "On a date you choose" rule runs on (YYYY-MM-DD). */
  onDate: string;
  /** AU-F28: the Owner or Admin responsible for the rule; '' keeps the default (the creator). */
  ownerUserId: string;
}
let counter = 0;
const key = () => `k${(counter += 1)}`;
const actionId = (acts: Act[]) => {
  let n = acts.length + 1;
  while (acts.some((a) => a.id === `a${n}`)) n += 1;
  return `a${n}`;
};
/** AU-F24: the actions with one moved from `from` to `to` (each keeps its id and settings). */
const moved = <T extends { id: string; dependsOn: string }>(
  list: T[],
  from: number,
  to: number,
): T[] => {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  // An action may only wait for an earlier one: a dependency that no longer is, is cleared.
  return next.map((a, i) =>
    a.dependsOn && !next.slice(0, i).some((x) => x.id === a.dependsOn)
      ? { ...a, dependsOn: '' }
      : a,
  );
};

/** Automations Review Two R08: a list with one item moved (each keeps its key and values). */
const reordered = <T,>(list: T[], from: number, to: number): T[] => {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
};

const blank = (): Form => ({
  name: '',
  category: 'COMPLIANCE_DEADLINES',
  priority: 'MEDIUM',
  module: 'COMPLIANCE_DEADLINES',
  event: '',
  timing: 'IMMEDIATE',
  offsetValue: '14',
  offsetUnit: 'DAY',
  matchMode: 'ALL',
  conditions: [],
  actions: [],
  enabled: false,
  dedupe: true,
  dedupeDays: '7',
  missedPolicy: 'FIRM_DEFAULT',
  missedWindowDays: '7',
  logAll: true,
  notifyMe: true,
  calendar: false,
  expires: false,
  expiresOn: '',
  source: 'MANUAL',
  onDate: '',
  ownerUserId: '',
});
const fromDetail = (d: AutomationRuleDetail, catalog?: AutomationCatalog): Form => {
  const v = d.definition;
  return {
    ...blank(),
    name: d.name,
    category: d.category,
    priority: d.priority,
    enabled: d.status === 'ACTIVE',
    expires: d.expiresOn !== null,
    expiresOn: d.expiresOn ?? '',
    source: d.definition?.trigger.source ?? 'MANUAL',
    onDate: d.definition?.trigger.onDate ?? '',
    ownerUserId: d.owner?.userId ?? '',
    ...(v
      ? {
          module: v.trigger.module,
          event: v.trigger.event,
          timing: v.trigger.timing,
          offsetValue: String(v.trigger.offsetValue ?? 14),
          offsetUnit: v.trigger.offsetUnit ?? 'DAY',
          matchMode: v.matchMode,
          conditions: v.conditions.map((c) => ({
            key: key(),
            field: c.field,
            operator: c.operator,
            value: conditionText(
              catalog?.events
                .find((e) => e.code === v.trigger.event)
                ?.conditionFields.find((x) => x.field === c.field)?.type,
              c.value,
            ),
          })),
          actions: v.actions.map((a) => ({
            id: a.id,
            type: a.type,
            config: a.config,
            ...delayDraft(a),
            dependsOn: a.dependsOn ?? '',
            onlyIf: (a.onlyIf ?? []).map((c) => ({
              key: key(),
              field: c.field,
              operator: c.operator,
              value: conditionText(
                catalog?.events
                  .find((e) => e.code === v.trigger.event)
                  ?.conditionFields.find((x) => x.field === c.field)?.type,
                c.value,
              ),
            })),
          })),
          dedupe: v.settings.preventDuplicatesDays > 0,
          dedupeDays: String(v.settings.preventDuplicatesDays || 7),
          missedPolicy: v.settings.missedRunPolicy ?? 'FIRM_DEFAULT',
          missedWindowDays: String(v.settings.missedRunWindowDays ?? 7),
          logAll: v.settings.logAll,
          notifyMe: v.settings.notifyOnFailureUserIds.length > 0,
          calendar: v.settings.addToCalendar,
        }
      : {}),
  };
};

const DELAYS = [
  { value: '0', label: 'Immediately' },
  { value: '60', label: '1 hour after' },
  { value: '1440', label: '1 day after' },
  { value: '4320', label: '3 days after' },
  { value: '10080', label: '7 days after' },
  // Automations Review 3 R21: any delay, in business days too, from the trigger or the previous action.
  { value: 'custom', label: 'Custom delay…' },
];

/** /automations/new and /automations/[id]/edit: the five-step rule builder. */
export function RuleBuilderScreen({ id }: { id?: string }) {
  const detail = useApiQuery([...AUTOMATIONS_KEY, 'rule', id ?? 'new'], async () =>
    id ? api.automations.rule(id) : null,
  );
  const catalog = useApiQuery([...AUTOMATIONS_KEY, 'catalog'], () => api.automations.catalog());
  if ((id && !detail.data) || !catalog.data) {
    return (
      <div className="flex flex-col gap-4">
        <Link
          href="/automations"
          className="flex w-fit items-center gap-2 text-sm font-medium text-link"
        >
          <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Automation
        </Link>
        <p className={`${card} ${quiet}`}>
          {detail.isError || catalog.isError ? 'This rule is not available right now.' : 'Loading…'}
        </p>
      </div>
    );
  }
  return (
    <Builder key={id ?? 'new'} id={id} initial={detail.data ?? undefined} catalog={catalog.data} />
  );
}

function Builder({
  id,
  initial,
  catalog,
}: {
  id: string | undefined;
  initial: AutomationRuleDetail | undefined;
  catalog: AutomationCatalog;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const [saved, setSaved] = useState<AutomationRuleDetail | undefined>(initial);
  const [f, setF] = useState<Form>(() => (initial ? fromDetail(initial, catalog) : blank()));
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [errors, setErrors] = useState<
    Partial<Record<'name' | 'event' | 'actions' | 'missedWindow', string>>
  >({});
  const [template, setTemplate] = useState(false);
  const [matching, setMatching] = useState(false);
  // Automations Review 3 R27: Activate first shows one review; Test Only shows it without saving.
  const [review, setReview] = useState<'activate' | 'test'>();
  // Automations Review 3 R29: the trigger search, across every module.
  const [find, setFind] = useState('');
  const set = (change: Partial<Form>) => setF((cur) => ({ ...cur, ...change }));
  const team = useApiQuery([...AUTOMATIONS_KEY, 'members'], () => api.team.list());
  const members = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  // AU-F28: a rule's owner is an active Owner or Admin; only they change it.
  const { role } = useFirm();
  const canOwn = role === 'OWNER' || role === 'ADMIN';
  // Automations Review 3 R33: a view-only member opens a rule to read it; saving, testing and
  // activating need a write right, as the API requires.
  const { write } = useAutomationRights();
  const owners = members.filter((m) => m.role === 'OWNER' || m.role === 'ADMIN');
  const ownerName =
    owners.find((m) => m.user.id === f.ownerUserId)?.user.name ??
    (saved?.owner?.userId === f.ownerUserId ? saved.owner?.name : undefined);
  const events = catalog.events.filter((e) => listedIn(e, f.module));
  const ev = catalog.events.find((e) => e.code === f.event);
  // AU-F18 to F20: an event about the firm itself (no client) takes only actions that need none.
  const fitting = catalog.actions.filter(
    (x) =>
      (ev?.hasClient !== false || !x.needsClient) &&
      (!x.recordKind || x.recordKind === ev?.recordKind),
  );
  const offset = f.timing === 'BEFORE' || f.timing === 'AFTER';
  // AU-F06: a whole number, 0 (at the anchor) to 100,000. Automations Review 3 R20: business
  // days stop at one business year, as the API does.
  const offsetNumber = Number(f.offsetValue);
  const offsetMax = f.offsetUnit === 'BUSINESS_DAY' ? MAX_BUSINESS_DAY_OFFSET : 100_000;
  const offsetProblem =
    offset &&
    !(
      f.offsetValue !== '' &&
      Number.isInteger(offsetNumber) &&
      offsetNumber >= 0 &&
      offsetNumber <= offsetMax
    )
      ? f.offsetUnit === 'BUSINESS_DAY'
        ? `Enter a whole number from 0 to ${MAX_BUSINESS_DAY_OFFSET} business days`
        : 'Enter a whole number from 0 to 100,000'
      : undefined;
  // AU-F07: the firm's time zone, which every timing uses.
  const zone = useApiQuery([...AUTOMATIONS_KEY, 'settings'], () => api.automations.settings());
  const timezone = zone.data?.timezone ?? '';
  // Automations Review 3 R20: the calendar a delay in business days counts on.
  const businessDays = zone.data?.businessDays;
  // Automations Review 3 R15: the merge fields this trigger's record has (an invoice's balance
  // still owed only on an invoice trigger).
  const mergeFields = catalog.variables.filter(
    (v) => !v.recordKind || v.recordKind === ev?.recordKind,
  );

  /** A condition as the API takes it (the rule's, or an action's Only if). */
  const condOut = (c: Cond) =>
    takesNoValue(c.operator)
      ? { field: c.field, operator: c.operator }
      : takesList(c.operator)
        ? { field: c.field, operator: c.operator, value: c.value.split(',').filter(Boolean) }
        : {
            field: c.field,
            operator: c.operator,
            value: conditionValue(
              ev?.conditionFields.find((x) => x.field === c.field)?.type,
              c.operator,
              c.value,
            ),
          };
  const definition = (): AutomationDefinition => ({
    trigger: {
      // The event's own module: the Custom category only offers the firm's custom triggers too.
      module: ev?.module ?? f.module,
      event: f.event,
      timing: f.timing,
      ...(offset ? { offsetValue: Number(f.offsetValue), offsetUnit: f.offsetUnit } : {}),
      ...(ev?.confirmation ? { source: f.source } : {}),
      ...(f.event === ON_DATE && f.onDate ? { onDate: f.onDate } : {}),
    },
    matchMode: f.matchMode,
    conditions: f.conditions.map((c) => condOut(c)),
    actions: f.actions.map((a, i) => ({
      id: a.id,
      type: a.type,
      config: a.config,
      ...delayOut(a, i === 0),
      ...(a.dependsOn ? { dependsOn: a.dependsOn } : {}),
      ...(a.onlyIf.length ? { onlyIf: a.onlyIf.map((c) => condOut(c)) } : {}),
    })),
    settings: {
      ...(f.dedupe
        ? { preventDuplicatesDays: Number(f.dedupeDays) }
        : { preventDuplicatesDays: 0 }),
      ...(f.missedPolicy === 'FIRM_DEFAULT'
        ? { missedRunPolicy: null, missedRunWindowDays: null }
        : {
            missedRunPolicy: f.missedPolicy,
            ...(f.missedPolicy === 'REPLAY_WINDOW'
              ? { missedRunWindowDays: Number(f.missedWindowDays) }
              : {}),
          }),
      logAll: f.logAll,
      notifyOnFailureUserIds: f.notifyMe && members[0] ? [members[0].user.id] : [],
      addToCalendar: f.calendar,
    },
  });
  const ready = f.event !== '' && f.actions.length > 0 && !offsetProblem;
  const defKey = JSON.stringify(ready ? definition() : null);
  // AU-F21: the trigger and conditions alone, counted as they change.
  const matchBody = ev
    ? { trigger: definition().trigger, matchMode: f.matchMode, conditions: definition().conditions }
    : null;
  // R33: counting and checking a rule need the write right in the API, so a reader asks for neither.
  const matchQuery = useApiQuery(
    [...AUTOMATIONS_KEY, 'matches', write, JSON.stringify(matchBody)],
    async () => (write && matchBody && !offsetProblem ? api.automations.matches(matchBody) : null),
  );
  const preview = useApiQuery([...AUTOMATIONS_KEY, 'preview', write, defKey], async () =>
    write && ready ? api.automations.validate({ definition: definition(), sample: 5 }) : null,
  );
  const p = preview.data ?? undefined;

  const options = { invalidate: [...AUTOMATIONS_KEY] };
  const save = useApiMutation(async (activate: boolean) => {
    const meta = {
      name: f.name.trim(),
      category: f.category,
      priority: f.priority,
      expiresOn: f.expires && f.expiresOn ? f.expiresOn : null,
      ...(canOwn && f.ownerUserId ? { ownerUserId: f.ownerUserId } : {}),
    };
    let rule: AutomationRuleDetail;
    if (saved) {
      rule = await api.automations.updateRule(saved.id, { ...meta, etag: saved.etag });
      rule = await api.automations.saveDefinition(saved.id, {
        definition: definition(),
        etag: rule.etag,
      });
    } else {
      rule = await api.automations.createRule({
        ...meta,
        definition: definition(),
        activate: false,
      });
    }
    if (activate && rule.status !== 'ACTIVE')
      rule = await api.automations.activate(rule.id, { etag: rule.etag });
    if (!activate && !f.enabled && rule.status === 'ACTIVE')
      rule = await api.automations.pause(rule.id, { etag: rule.etag });
    return rule;
  }, options);
  const check = (): boolean => {
    const e: typeof errors = {};
    if (!f.name.trim()) e.name = 'Enter the rule name';
    if (!f.event) e.event = 'Choose what starts the automation';
    if (f.actions.length === 0) e.actions = 'Add at least one action';
    // Automations Review 3 R11: the rule's own replay window, as the API takes it.
    const windowError =
      f.missedPolicy === 'REPLAY_WINDOW' ? replayWindowError(f.missedWindowDays) : undefined;
    if (windowError) e.missedWindow = windowError;
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const run = (activate: boolean, then?: (r: AutomationRuleDetail) => void) => {
    if (!check()) return;
    save.mutate(activate, {
      onSuccess: (r) => {
        setSaved(r);
        // Reopening the rule shows what was saved, even before the refetch lands.
        qc.setQueryData([...AUTOMATIONS_KEY, 'rule', r.id], r);
        setMessage({
          text: activate ? `${r.name} is active.` : 'Rule saved as a draft.',
          tone: 'success',
        });
        if (then) then(r);
        else if (!id) router.replace(`/automations/${r.id}/edit`);
      },
      onError: (e) => setMessage({ text: errorMessage(e, AUTOMATION_ERRORS), tone: 'error' }),
    });
  };

  const step = !f.event ? '1' : f.actions.length === 0 ? '3' : !f.name.trim() ? '4' : '5';
  const setCond = (k: string, change: Partial<Cond>) =>
    set({ conditions: f.conditions.map((c) => (c.key === k ? { ...c, ...change } : c)) });
  const setAct = (aid: string, change: Partial<Act>) =>
    set({ actions: f.actions.map((a) => (a.id === aid ? { ...a, ...change } : a)) });
  const catalogModule = (m: string) => catalog.modules.find((x) => x.module === m)?.label ?? m;
  const section = 'min-w-0 rounded-xl bg-surface p-4 shadow-md';
  const head = (n: number, title: string, hint: string, aside?: React.ReactNode) => (
    <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-action text-sm font-bold text-on-action"
        >
          {n}
        </span>
        <div>
          <h2 className="font-display text-lg font-bold text-heading">{title}</h2>
          <p className="text-sm text-muted">{hint}</p>
        </div>
      </div>
      {aside}
    </header>
  );

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="rule-builder">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
        <Link href="/automations" aria-label="Back to Automation" className="text-link">
          <ArrowLeft aria-hidden weight="bold" className="size-4" />
        </Link>
        <Link href="/automations" className="text-link">
          Automation
        </Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">
          {id ? 'Edit Automation Rule' : 'Create Automation Rule'}
        </span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-navigation text-on-action">
            <Gear aria-hidden weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1
              className="font-display text-3xl font-bold text-heading sm:text-4xl"
              data-testid="builder-title"
            >
              {id ? 'Edit' : 'Create'} Automation Rule
            </h1>
            <p className="text-base text-muted">Set up a workflow that runs automatically.</p>
          </div>
        </div>
        <Link href="/automations" className={outlined}>
          <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Automation
        </Link>
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {saved?.status === 'ARCHIVED' ? (
        <p className="rounded-lg bg-info-soft p-3 text-sm text-info">
          This rule is archived. Restore it from the list to change it.
        </p>
      ) : null}

      <section className={section} aria-label="Steps">
        <Stepper
          variant="wizard"
          label="Rule steps"
          current={step}
          steps={[
            { id: '1', label: 'Trigger' },
            { id: '2', label: 'Conditions' },
            { id: '3', label: 'Actions' },
            { id: '4', label: 'Settings' },
            { id: '5', label: 'Review' },
          ]}
        />
      </section>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_21rem]">
        {/* R33: without the write right every step reads, and none of its fields change. */}
        <fieldset
          disabled={!write}
          className="flex min-w-0 flex-col gap-4"
          data-testid="builder-fields"
        >
          <legend className="sr-only">Rule details</legend>
          <section className={section} data-testid="step-trigger">
            {head(1, 'Trigger', 'Choose what starts this automation.')}
            <TriggerSearch
              catalog={catalog}
              query={find}
              onQuery={setFind}
              onPick={(next) => {
                setFind('');
                set({
                  module: next.module,
                  event: next.code,
                  timing: next.timings.includes(f.timing)
                    ? f.timing
                    : (next.timings[0] ?? 'IMMEDIATE'),
                });
              }}
            />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Select
                label="Trigger Category *"
                value={f.module}
                onChange={(e) =>
                  set({
                    module: e.target.value as AutomationModule,
                    event: '',
                    timing: 'IMMEDIATE',
                  })
                }
                // Automations Review Two R03: only categories that have events to choose (a
                // category gets its place back once its events exist).
                options={catalog.modules
                  .filter(
                    (m) =>
                      m.module === f.module || catalog.events.some((e) => listedIn(e, m.module)),
                  )
                  .map((m) => ({ value: m.module, label: m.label }))}
              />
              <Select
                label="Trigger Event *"
                value={f.event}
                onChange={(e) => {
                  const next = catalog.events.find((x) => x.code === e.target.value);
                  set({
                    event: e.target.value,
                    timing: next?.timings.includes(f.timing)
                      ? f.timing
                      : (next?.timings[0] ?? 'IMMEDIATE'),
                  });
                }}
                options={[
                  {
                    value: '',
                    label: events.length ? 'Choose an event' : 'No events for this category',
                  },
                  ...events.map((e) => ({ value: e.code, label: e.label })),
                ]}
              />
              {ev?.confirmation ? (
                <fieldset className="flex flex-col gap-1 sm:col-span-2">
                  <legend className="text-sm font-medium text-text">Outcome comes from</legend>
                  {(
                    [
                      ['MANUAL', 'Manual confirmation'],
                      ['EITHER', 'Either'],
                      ['INTEGRATION_VERIFIED', 'Integration verified'],
                    ] as const
                  ).map(([value, label]) => (
                    <Radio
                      key={value}
                      name="trigger-source"
                      label={label}
                      value={value}
                      checked={f.source === value}
                      disabled={
                        value === 'INTEGRATION_VERIFIED' && !ev.confirmation?.integrationAvailable
                      }
                      onChange={() => set({ source: value })}
                    />
                  ))}
                  {!ev.confirmation.integrationAvailable ? (
                    <p className="text-xs text-muted">
                      Integration verified: not available yet, no verified integration sends this
                      event.
                    </p>
                  ) : null}
                </fieldset>
              ) : null}
              {f.event === ON_DATE ? (
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label htmlFor="trigger-on-date" className="text-sm font-medium text-text">
                    Date *
                  </label>
                  <input
                    id="trigger-on-date"
                    type="date"
                    data-testid="trigger-on-date"
                    value={f.onDate}
                    onChange={(e) => set({ onDate: e.target.value })}
                    className="min-h-9 rounded-control border border-border bg-surface px-2 text-sm sm:max-w-xs"
                  />
                  <p className="text-xs text-muted">
                    The rule runs on this day in your firm&apos;s time zone, once for each client
                    that matches the conditions. A day already past when you save never runs.
                  </p>
                </div>
              ) : null}
              <Select
                label="When *"
                value={f.timing}
                disabled={!ev}
                onChange={(e) => set({ timing: e.target.value as Form['timing'] })}
                options={(ev?.timings ?? ['IMMEDIATE']).map((t) => ({
                  value: t,
                  label: {
                    IMMEDIATE: 'Immediately',
                    BEFORE: `Before ${ev?.anchor ?? 'it happens'}`,
                    AFTER: `After ${ev?.anchor ?? 'it happens'}`,
                    SCHEDULED: 'On a schedule',
                  }[t],
                }))}
              />
              {offset ? (
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label={`${f.timing === 'BEFORE' ? 'Before' : 'After'} *`}
                    type="number"
                    min={0}
                    max={offsetMax}
                    step={1}
                    value={f.offsetValue}
                    error={offsetProblem}
                    onChange={(e) => set({ offsetValue: e.target.value })}
                  />
                  <Select
                    label="Unit"
                    value={f.offsetUnit}
                    onChange={(e) => set({ offsetUnit: e.target.value as Form['offsetUnit'] })}
                    options={[
                      { value: 'MINUTE', label: 'Minutes' },
                      { value: 'HOUR', label: 'Hours' },
                      { value: 'DAY', label: 'Days' },
                      { value: 'BUSINESS_DAY', label: 'Business days' },
                    ]}
                  />
                </div>
              ) : null}
            </div>
            {errors.event ? <p className="mt-1 text-xs text-danger">{errors.event}</p> : null}
            {ev && needsConnection(ev, catalog.connectedProviders) ? (
              <p className="mt-3 text-sm text-warning" data-testid="trigger-needs-connection">
                {needsConnection(ev, catalog.connectedProviders)}
              </p>
            ) : null}
            {/* AU-F04, F07: the trigger in words with an example, in the firm's time zone. */}
            {ev ? (
              <p className="mt-3 text-sm text-text" data-testid="trigger-sentence">
                {triggerSentence(ev, f, timezone)}
              </p>
            ) : null}
            <p className="mt-1 text-xs text-muted" data-testid="trigger-timezone">
              Times use your firm&apos;s time zone{timezone ? ` (${timezone})` : ''}.
            </p>
            {offset && f.offsetUnit === 'BUSINESS_DAY' && businessDays ? (
              <BusinessDaysNote
                businessDays={businessDays}
                timezone={timezone}
                testId="trigger-business-days"
              />
            ) : null}
            {p ? (
              <p
                className="mt-3 flex items-start gap-2 rounded-lg bg-info-soft p-3 text-sm text-info"
                data-testid="trigger-hint"
              >
                <Info aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" /> This
                automation will run: {p.triggerPreview}.
              </p>
            ) : ev ? (
              <p className="mt-3 text-sm text-muted">{ev.example}</p>
            ) : null}
          </section>

          <section className={section} data-testid="step-conditions">
            {head(
              2,
              'Conditions (Optional)',
              'Add conditions to control who this rule applies to.',
              <fieldset className="flex items-center gap-4">
                <legend className="sr-only">Match</legend>
                <Radio
                  name="match"
                  label="Match All"
                  checked={f.matchMode === 'ALL'}
                  onChange={() => set({ matchMode: 'ALL' })}
                />
                <Radio
                  name="match"
                  label="Match Any"
                  checked={f.matchMode === 'ANY'}
                  onChange={() => set({ matchMode: 'ANY' })}
                />
              </fieldset>,
            )}
            <div className="flex flex-col gap-2">
              {f.conditions.map((c, i) => {
                const def = ev?.conditionFields.find((x) => x.field === c.field);
                return (
                  <div
                    key={c.key}
                    className="grid items-end gap-2 sm:grid-cols-[1fr_13rem_1fr_auto_auto]"
                  >
                    <Select
                      label={`Condition ${i + 1} field`}
                      hideLabel
                      value={c.field}
                      onChange={(e) => {
                        const nd = ev?.conditionFields.find((x) => x.field === e.target.value);
                        setCond(c.key, {
                          field: e.target.value,
                          operator: nd?.operators[0] ?? 'IS',
                          value: '',
                        });
                      }}
                      options={(ev?.conditionFields ?? []).map((x) => ({
                        value: x.field,
                        label: x.label,
                      }))}
                    />
                    <Select
                      label={`Condition ${i + 1} operator`}
                      hideLabel
                      value={c.operator}
                      onChange={(e) => {
                        const next = e.target.value as AutomationOperator;
                        // A value that no longer fits the operator is cleared.
                        const keep =
                          !takesNoValue(next) &&
                          takesList(next) === takesList(c.operator) &&
                          takesDays(next) === takesDays(c.operator);
                        setCond(c.key, { operator: next, ...(keep ? {} : { value: '' }) });
                      }}
                      options={(def?.operators ?? ['IS']).map((o) => ({
                        value: o,
                        label: operatorLabel(o, def?.type ?? 'TEXT'),
                      }))}
                    />
                    {takesNoValue(c.operator) ? (
                      <span className="text-xs text-muted">No value needed</span>
                    ) : def && def.options.length > 0 && takesList(c.operator) ? (
                      <fieldset className="flex flex-wrap gap-x-3">
                        <legend className="sr-only">{`Condition ${i + 1} values`}</legend>
                        {def.options.map((o) => {
                          const chosen = c.value.split(',').filter(Boolean);
                          return (
                            <Checkbox
                              key={o.value}
                              label={o.label}
                              className="min-h-8 text-sm"
                              checked={chosen.includes(o.value)}
                              onChange={(e) =>
                                setCond(c.key, {
                                  value: (e.target.checked
                                    ? [...chosen, o.value]
                                    : chosen.filter((x) => x !== o.value)
                                  ).join(','),
                                })
                              }
                            />
                          );
                        })}
                      </fieldset>
                    ) : def && def.options.length > 0 ? (
                      <Select
                        label={`Condition ${i + 1} value`}
                        hideLabel
                        value={c.value}
                        onChange={(e) => setCond(c.key, { value: e.target.value })}
                        options={[{ value: '', label: 'Choose…' }, ...def.options]}
                      />
                    ) : (
                      <Input
                        label={`Condition ${i + 1} value`}
                        hideLabel
                        type={
                          takesDays(c.operator) || def?.type === 'NUMBER' || def?.type === 'MONEY'
                            ? 'number'
                            : def?.type === 'DATE'
                              ? 'date'
                              : 'text'
                        }
                        {...(takesDays(c.operator) ? { min: 0, step: 1 } : {})}
                        {...(def?.type === 'MONEY' ? { min: 0, step: 0.01 } : {})}
                        value={c.value}
                        onChange={(e) => setCond(c.key, { value: e.target.value })}
                      />
                    )}
                    {/* R08: move it; its field, operator and value stay with it, and All/Any
                        is the rule's, so the meaning never changes. */}
                    <span className="flex items-center self-end">
                      <button
                        type="button"
                        aria-label={`Move condition ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() => set({ conditions: reordered(f.conditions, i, i - 1) })}
                        className="inline-flex size-10 items-center justify-center rounded-lg text-action hover:bg-canvas disabled:text-muted"
                      >
                        <ArrowUp aria-hidden weight="bold" className="size-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move condition ${i + 1} down`}
                        disabled={i === f.conditions.length - 1}
                        onClick={() => set({ conditions: reordered(f.conditions, i, i + 1) })}
                        className="inline-flex size-10 items-center justify-center rounded-lg text-action hover:bg-canvas disabled:text-muted"
                      >
                        <ArrowDown aria-hidden weight="bold" className="size-5" />
                      </button>
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete condition ${i + 1}`}
                      onClick={() =>
                        set({ conditions: f.conditions.filter((x) => x.key !== c.key) })
                      }
                      className="inline-flex size-10 items-center justify-center rounded-lg text-danger hover:bg-canvas"
                    >
                      <Trash aria-hidden weight="fill" className="size-5" />
                    </button>
                  </div>
                );
              })}
              {f.conditions.some(
                (c) => ev?.conditionFields.find((x) => x.field === c.field)?.type === 'DATE',
              ) ? (
                <p className="text-xs text-muted" data-testid="condition-timezone">
                  Dates are your firm&apos;s days{timezone ? ` (${timezone})` : ''}; the last or
                  next days count today.
                </p>
              ) : null}
              {f.conditions.length === 0 ? (
                <p className="text-sm text-muted">
                  {ev?.hasClient === false
                    ? 'No conditions: it applies every time it happens.'
                    : 'No conditions: it applies to all clients.'}
                </p>
              ) : null}
              <button
                type="button"
                className={`${outlined} w-fit`}
                disabled={!ev}
                onClick={() => {
                  const first = ev?.conditionFields[0];
                  if (first)
                    set({
                      conditions: [
                        ...f.conditions,
                        {
                          key: key(),
                          field: first.field,
                          operator: first.operators[0] ?? 'IS',
                          value: '',
                        },
                      ],
                    });
                }}
              >
                <Plus aria-hidden weight="bold" className="size-4" /> Add Condition
              </button>
              {/* AU-F21: how many records match now, and a few of them; nothing runs. */}
              {write && ev && !offsetProblem ? (
                <div className="rounded-lg bg-canvas p-3 text-sm" data-testid="condition-matches">
                  {matchQuery.isPending ? (
                    <p className="text-muted">Counting matching records…</p>
                  ) : matchQuery.isError || !matchQuery.data ? (
                    <p className="text-muted">The match count is not available right now.</p>
                  ) : (
                    <>
                      <p className="font-medium text-heading">
                        {matchQuery.data.matchCount === 1
                          ? '1 record matches right now.'
                          : `${matchQuery.data.matchCount} records match right now.`}{' '}
                        <span className="font-normal text-muted">A count only; nothing runs.</span>
                      </p>
                      {/* Automations Review Two R02: the same window as the preview and Test. */}
                      <p className="text-xs text-muted" data-testid="match-window">
                        Events from the last 7 days count; once live, the rule acts only on what
                        happens after it is activated.
                      </p>
                      {matchQuery.data.sample.length > 0 ? (
                        <ul className="mt-1 list-disc pl-5 text-text">
                          {matchQuery.data.sample.map((m) => (
                            <li key={`${m.recordKind}:${m.recordId}`}>
                              {m.label}
                              {m.client && !m.label.includes(m.client.name)
                                ? ` · ${m.client.name}`
                                : ''}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </div>
          </section>

          <section className={section} data-testid="step-actions">
            {head(3, 'Actions', 'Choose what happens when the trigger and conditions are met.')}
            <div className="flex flex-col gap-3">
              {f.actions.map((a, i) => {
                const info = catalog.actions.find((x) => x.type === a.type);
                return (
                  <div
                    key={a.id}
                    className="grid gap-2 rounded-lg border border-divider p-3 lg:grid-cols-[14rem_1fr_11rem_auto_auto]"
                    data-testid="action-row"
                  >
                    <Select
                      label={`Action ${i + 1}`}
                      value={a.type}
                      onChange={(e) => setAct(a.id, { type: e.target.value, config: {} })}
                      options={[...fitting, ...(info && !fitting.includes(info) ? [info] : [])].map(
                        (x) => ({ value: x.type, label: x.label }),
                      )}
                      error={
                        info && !fitting.includes(info)
                          ? 'This event has no client: choose an action that needs none'
                          : undefined
                      }
                    />
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2">
                      {(info?.fields ?? []).map((fld) => (
                        <ActionField
                          key={fld.key}
                          field={fld}
                          actionLabel={`Action ${i + 1}`}
                          variables={mergeFields}
                          value={a.config[fld.key]}
                          members={members.map((m) => ({ value: m.user.id, label: m.user.name }))}
                          onChange={(v) => setAct(a.id, { config: { ...a.config, [fld.key]: v } })}
                        />
                      ))}
                      {i > 0 ? (
                        <Select
                          label={`Action ${i + 1} runs after`}
                          value={a.dependsOn}
                          onChange={(e) => setAct(a.id, { dependsOn: e.target.value })}
                          options={[
                            { value: '', label: 'Runs on its own' },
                            ...f.actions
                              .slice(0, i)
                              .map((x, j) => ({ value: x.id, label: `After action ${j + 1}` })),
                          ]}
                        />
                      ) : null}
                    </div>
                    <OnlyIf
                      actionLabel={`Action ${i + 1}`}
                      fields={ev?.conditionFields ?? []}
                      rows={a.onlyIf}
                      onChange={(rows) => setAct(a.id, { onlyIf: rows })}
                    />
                    <Select
                      label={`Action ${i + 1} timing`}
                      value={a.delay}
                      onChange={(e) =>
                        setAct(a.id, {
                          delay: e.target.value,
                          ...(e.target.value === 'custom' && !a.custom
                            ? {
                                custom: {
                                  amount: '1',
                                  unit: 'BUSINESS_DAYS' as const,
                                  from: 'TRIGGER' as const,
                                },
                              }
                            : {}),
                        })
                      }
                      options={DELAYS}
                    />
                    {a.delay === 'custom' && a.custom ? (
                      <div className="flex flex-wrap items-end gap-2">
                        <Input
                          label={`Action ${i + 1} delay amount`}
                          type="number"
                          min={0}
                          step={1}
                          value={a.custom.amount}
                          onChange={(e) =>
                            setAct(a.id, { custom: { ...a.custom!, amount: e.target.value } })
                          }
                        />
                        <Select
                          label={`Action ${i + 1} delay unit`}
                          value={a.custom.unit}
                          onChange={(e) =>
                            setAct(a.id, {
                              custom: { ...a.custom!, unit: e.target.value as DelayUnit },
                            })
                          }
                          options={[
                            { value: 'MINUTES', label: 'Minutes' },
                            { value: 'HOURS', label: 'Hours' },
                            { value: 'DAYS', label: 'Days' },
                            { value: 'BUSINESS_DAYS', label: 'Business days' },
                          ]}
                        />
                        <Select
                          label={`Action ${i + 1} delay counts from`}
                          value={i === 0 ? 'TRIGGER' : a.custom.from}
                          disabled={i === 0}
                          onChange={(e) =>
                            setAct(a.id, {
                              custom: {
                                ...a.custom!,
                                from: e.target.value as 'TRIGGER' | 'PREVIOUS_ACTION',
                              },
                            })
                          }
                          options={[
                            { value: 'TRIGGER', label: 'The trigger' },
                            {
                              value: 'PREVIOUS_ACTION',
                              label: 'When the previous action finishes',
                            },
                          ]}
                        />
                        {a.custom.unit === 'BUSINESS_DAYS' ? (
                          <p className="basis-full text-xs text-muted">
                            Business days follow your firm’s time zone, office hours and closed
                            days. Inside opening hours the same day counts; after closing it starts
                            the next business day at opening.
                          </p>
                        ) : null}
                        {a.custom.unit === 'BUSINESS_DAYS' && businessDays ? (
                          <BusinessDaysNote
                            businessDays={businessDays}
                            timezone={timezone}
                            testId="action-business-days"
                          />
                        ) : null}
                      </div>
                    ) : null}
                    {/* AU-F24: move it; its id, settings and dependency stay with it. */}
                    <span className="flex items-center self-end">
                      <button
                        type="button"
                        aria-label={`Move action ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() => set({ actions: moved(f.actions, i, i - 1) })}
                        className="inline-flex size-10 items-center justify-center rounded-lg text-action hover:bg-canvas disabled:text-muted"
                      >
                        <ArrowUp aria-hidden weight="bold" className="size-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move action ${i + 1} down`}
                        disabled={i === f.actions.length - 1}
                        onClick={() => set({ actions: moved(f.actions, i, i + 1) })}
                        className="inline-flex size-10 items-center justify-center rounded-lg text-action hover:bg-canvas disabled:text-muted"
                      >
                        <ArrowDown aria-hidden weight="bold" className="size-5" />
                      </button>
                    </span>
                    <button
                      type="button"
                      aria-label={`Delete action ${i + 1}`}
                      onClick={() =>
                        set({
                          actions: f.actions
                            .filter((x) => x.id !== a.id)
                            .map((x) => (x.dependsOn === a.id ? { ...x, dependsOn: '' } : x)),
                        })
                      }
                      className="inline-flex size-10 items-center justify-center self-end rounded-lg text-danger hover:bg-canvas"
                    >
                      <Trash aria-hidden weight="fill" className="size-5" />
                    </button>
                  </div>
                );
              })}
              {errors.actions ? <p className="text-xs text-danger">{errors.actions}</p> : null}
              <button
                type="button"
                className={`${outlined} w-fit`}
                onClick={() =>
                  set({
                    actions: [
                      ...f.actions,
                      {
                        id: actionId(f.actions),
                        type: fitting[0]?.type ?? 'CREATE_TASK',
                        config: {},
                        delay: '0',
                        dependsOn: '',
                        onlyIf: [],
                      },
                    ],
                  })
                }
              >
                <Plus aria-hidden weight="bold" className="size-4" /> Add Action
              </button>
            </div>
          </section>

          <section className={section} data-testid="step-settings">
            {head(4, 'Settings', 'Configure additional options.')}
            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                label="Rule Name *"
                value={f.name}
                maxLength={120}
                onChange={(e) => set({ name: e.target.value })}
                {...(errors.name ? { error: errors.name } : {})}
              />
              <Select
                label="Rule Category *"
                value={f.category}
                onChange={(e) => set({ category: e.target.value as AutomationModule })}
                // Tasks A4: task automations are the Owner's and Admins' (the API refuses others).
                options={catalog.modules
                  .filter((m) => m.module !== 'TASKS' || canOwn || f.category === 'TASKS')
                  .map((m) => ({ value: m.module, label: m.label }))}
              />
              <Select
                label="Priority"
                value={f.priority}
                onChange={(e) => set({ priority: e.target.value as Form['priority'] })}
                options={[
                  { value: 'HIGH', label: 'High' },
                  { value: 'MEDIUM', label: 'Medium' },
                  { value: 'LOW', label: 'Low' },
                ]}
              />
              <Select
                label="Rule Owner"
                value={f.ownerUserId}
                disabled={!canOwn}
                onChange={(e) => set({ ownerUserId: e.target.value })}
                options={[
                  ...(f.ownerUserId
                    ? []
                    : [{ value: '', label: canOwn ? 'You (the rule’s creator)' : 'Not set' }]),
                  ...owners.map((m) => ({ value: m.user.id, label: m.user.name })),
                  ...(f.ownerUserId && !owners.some((m) => m.user.id === f.ownerUserId)
                    ? [{ value: f.ownerUserId, label: ownerName ?? 'Current owner' }]
                    : []),
                ]}
              />
            </div>
            <p className="mt-1 text-xs text-muted">
              {canOwn
                ? 'The Owner or Admin responsible for this rule; its actions run as them.'
                : 'Only an Owner or Admin sets the rule’s owner.'}
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <Checkbox
                label="Enable rule (runs automatically when active)"
                checked={f.enabled}
                onChange={(e) => set({ enabled: e.target.checked })}
              />
              <Checkbox
                label="Notify me if rule fails"
                checked={f.notifyMe}
                onChange={(e) => set({ notifyMe: e.target.checked })}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Checkbox
                  label="Prevent duplicate actions (within"
                  checked={f.dedupe}
                  onChange={(e) => set({ dedupe: e.target.checked })}
                />
                <input
                  type="number"
                  min={1}
                  max={365}
                  aria-label="Duplicate window in days"
                  value={f.dedupeDays}
                  disabled={!f.dedupe}
                  onChange={(e) => set({ dedupeDays: e.target.value })}
                  className="min-h-9 w-16 rounded-control border border-border bg-surface px-2 text-sm disabled:bg-canvas"
                />
                <span className="text-sm text-text">days)</span>
              </div>
              <div className="flex flex-col gap-1">
                <Select
                  label="Missed-run policy"
                  value={f.missedPolicy}
                  onChange={(e) => set({ missedPolicy: e.target.value as Form['missedPolicy'] })}
                  options={[
                    { value: 'FIRM_DEFAULT', label: 'Use firm default' },
                    { value: 'RUN_ONCE', label: 'Run once on recovery' },
                    { value: 'SKIP', label: 'Skip missed runs' },
                    { value: 'REPLAY_WINDOW', label: 'Replay within a window' },
                  ]}
                />
                {f.missedPolicy === 'REPLAY_WINDOW' ? (
                  <Input
                    label="Replay window (days)"
                    type="number"
                    min={1}
                    max={90}
                    value={f.missedWindowDays}
                    {...(errors.missedWindow ? { error: errors.missedWindow } : {})}
                    onChange={(e) => set({ missedWindowDays: e.target.value })}
                  />
                ) : null}
                <p className="text-xs text-muted" data-testid="rule-missed-policy-hint">
                  {f.missedPolicy === 'FIRM_DEFAULT'
                    ? 'This rule follows the firm’s choice in Automation Settings.'
                    : MISSED_POLICY_HINT[f.missedPolicy]}
                </p>
              </div>
              <Checkbox
                label="Add to calendar"
                checked={f.calendar}
                onChange={(e) => set({ calendar: e.target.checked })}
              />
              <Checkbox
                label="Log all activity"
                checked={f.logAll}
                onChange={(e) => set({ logAll: e.target.checked })}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Checkbox
                  label="Set expiration date (optional)"
                  checked={f.expires}
                  onChange={(e) => set({ expires: e.target.checked })}
                />
                <input
                  type="date"
                  aria-label="Expiration date"
                  value={f.expiresOn}
                  disabled={!f.expires}
                  onChange={(e) => set({ expiresOn: e.target.value })}
                  className="min-h-9 rounded-control border border-border bg-surface px-2 text-sm disabled:bg-canvas"
                />
              </div>
            </div>
          </section>

          <section className={section} data-testid="step-review">
            {head(5, 'Review & Activate', 'Review your rule details before saving.')}
            {p ? (
              <PreviewPanel preview={p} />
            ) : (
              <p className={quiet}>
                {!write
                  ? 'The review checks a rule before it is saved, so it needs a create or edit right on Automations.'
                  : preview.isError
                    ? 'The review is not available right now.'
                    : 'Choose a trigger and add an action to see the review.'}
              </p>
            )}
          </section>
        </fieldset>

        <aside className="flex min-w-0 flex-col gap-4" aria-label="Rule summary">
          <section className="rounded-xl bg-success-soft p-4" data-testid="rule-summary">
            <h2 className="mb-2 font-display text-lg font-bold text-heading">Rule Summary</h2>
            <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-2 text-sm">
              <dt className="text-text">Name:</dt>
              <dd className="break-words text-heading">{f.name || '—'}</dd>
              <dt className="text-text">Trigger:</dt>
              <dd className="text-heading">{p?.triggerPreview ?? ev?.label ?? '—'}</dd>
              <dt className="text-text">Conditions:</dt>
              <dd className="text-heading">
                {f.conditions.length === 0
                  ? 'None'
                  : f.conditions
                      .map(
                        (c) =>
                          `${ev?.conditionFields.find((x) => x.field === c.field)?.label ?? c.field}: ${ev?.conditionFields.find((x) => x.field === c.field)?.options.find((o) => o.value === c.value)?.label ?? (c.value || '…')}`,
                      )
                      .join('; ')}
              </dd>
              <dt className="text-text">Actions:</dt>
              <dd className="text-heading">
                {f.actions.length === 0 ? (
                  '—'
                ) : (
                  <ul className="list-disc pl-4">
                    {f.actions.map((a) => (
                      <li key={a.id}>
                        {catalog.actions
                          .find((x) => x.type === a.type)
                          ?.label.replace(' (optional)', '')}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
              <dt className="text-text">Category:</dt>
              <dd className="text-heading">{catalogModule(f.category)}</dd>
              <dt className="text-text">Rule Owner:</dt>
              <dd className="text-heading">
                {ownerName ?? (f.ownerUserId ? 'Current owner' : canOwn ? 'You' : 'Not set')}
              </dd>
              <dt className="text-text">Priority:</dt>
              <dd className="flex items-center gap-1 text-heading">
                <Flag
                  aria-hidden
                  weight="fill"
                  className={`size-4 ${f.priority === 'HIGH' ? 'text-danger' : f.priority === 'MEDIUM' ? 'text-action' : 'text-success'}`}
                />
                {f.priority.charAt(0) + f.priority.slice(1).toLowerCase()}
              </dd>
              <dt className="text-text">Status:</dt>
              <dd className="text-heading">
                {saved
                  ? saved.status.charAt(0) + saved.status.slice(1).toLowerCase()
                  : f.enabled
                    ? 'Active when saved'
                    : 'Draft'}
              </dd>
            </dl>
          </section>
          <section className={card} data-testid="affects">
            <h2 className="mb-2 font-display text-lg font-bold text-heading">Affects</h2>
            {p ? (
              <>
                <p className="text-sm text-text">{appliesLine(f, ev)}</p>
                <button
                  type="button"
                  className={`${outlined} mt-3 w-full justify-between`}
                  onClick={() => setMatching(true)}
                >
                  View Matching Clients ({p.matchCount})
                </button>
              </>
            ) : (
              <p className={quiet}>
                {write
                  ? 'Add a trigger and an action to see who it affects.'
                  : 'Seeing the matching clients needs a create or edit right on Automations.'}
              </p>
            )}
          </section>
          <section className={card} data-testid="related">
            <h2 className="mb-2 font-display text-lg font-bold text-heading">Related Templates</h2>
            {p && p.templates.length > 0 ? (
              <ul className="flex flex-col text-sm">
                {p.templates.map((t) => (
                  <li key={t.id} className="border-t border-divider py-1.5 first:border-t-0">
                    <span className="font-semibold text-heading">{t.kind}:</span> {t.name}
                    {t.active ? '' : ' (not active)'}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={quiet}>
                {write
                  ? 'No templates are used yet.'
                  : 'Seeing the templates it uses needs a create or edit right on Automations.'}
              </p>
            )}
            <Link href="/templates" className={`${outlined} mt-3 w-full`}>
              Edit Templates
            </Link>
          </section>
          <aside
            className="flex items-start gap-3 rounded-xl bg-success-soft p-4"
            aria-label="Pro Tip"
          >
            <Lightbulb aria-hidden weight="fill" className="size-6 shrink-0 text-success" />
            <div>
              <h2 className="text-sm font-bold text-heading">Pro Tip</h2>
              <p className="text-sm text-text">
                Use templates to save time and ensure consistency across your workflows.
              </p>
            </div>
          </aside>
        </aside>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/automations" className={subtle}>
          Cancel
        </Link>
        {write ? (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={outlined}
              disabled={save.isPending}
              onClick={() => {
                if (!check()) return;
                if (saved) setTemplate(true);
                else
                  run(false, (r) => {
                    setSaved(r);
                    setTemplate(true);
                    router.replace(`/automations/${r.id}/edit`);
                  });
              }}
            >
              Save as Template
            </button>
            <button
              type="button"
              className={outlined}
              disabled={save.isPending}
              data-testid="test-only"
              onClick={() => {
                if (check()) setReview('test');
              }}
            >
              Test Only
            </button>
            <button
              type="button"
              className={outlined}
              disabled={save.isPending || saved?.status === 'ARCHIVED'}
              data-testid="save-draft"
              onClick={() => run(false)}
            >
              Save as Draft
            </button>
            <button
              type="button"
              className={filled}
              disabled={save.isPending || saved?.status === 'ARCHIVED'}
              data-testid="save-activate"
              onClick={() => {
                if (check()) setReview('activate');
              }}
            >
              Save &amp; Activate
            </button>
          </div>
        ) : (
          <p className="text-sm text-muted" data-testid="builder-read-only">
            You can read this rule. Saving, testing or activating it needs a create or edit right on
            Automations.
          </p>
        )}
      </footer>
      {review ? (
        <ActivateReviewDialog
          name={f.name.trim() || 'This rule'}
          mode={review}
          preview={p}
          loading={preview.isLoading}
          failed={preview.isError}
          pending={save.isPending}
          resuming={saved?.status === 'PAUSED'}
          onClose={() => setReview(undefined)}
          onActivate={() => {
            setReview(undefined);
            set({ enabled: true });
            run(true, (r) => {
              if (!id) router.replace(`/automations/${r.id}/edit`);
            });
          }}
        />
      ) : null}
      {template && saved ? (
        <SaveTemplateDialog
          id={saved.id}
          name={f.name || saved.name}
          onClose={() => setTemplate(false)}
          onDone={() => {
            setTemplate(false);
            setMessage({ text: 'Saved as a template.', tone: 'success' });
          }}
        />
      ) : null}
      {matching && p ? (
        <Modal
          open
          title="Matching records"
          subtitle={`${p.matchCount} match right now. This is a count, nothing runs.`}
          onClose={() => setMatching(false)}
          footer={
            <Button variant="secondary" onClick={() => setMatching(false)}>
              Close
            </Button>
          }
        >
          <ul className="rounded-lg border border-divider" data-testid="matching">
            {p.sample.length === 0 ? (
              <li className="p-3 text-sm text-muted">No record matches yet.</li>
            ) : (
              p.sample.map((s) => (
                <li
                  key={s.recordId}
                  className="border-t border-divider px-3 py-1.5 text-sm first:border-t-0"
                >
                  {s.label}
                </li>
              ))
            )}
          </ul>
        </Modal>
      ) : null}
    </div>
  );
}

const appliesLine = (f: Form, ev: AutomationCatalog['events'][number] | undefined) =>
  f.conditions.length === 0
    ? 'Applies to all clients that reach the trigger.'
    : `Applies to clients where ${f.conditions
        .map(
          (c) =>
            `${ev?.conditionFields.find((x) => x.field === c.field)?.label ?? c.field} ${c.operator.toLowerCase().replace(/_/g, ' ')} ${ev?.conditionFields.find((x) => x.field === c.field)?.options.find((o) => o.value === c.value)?.label ?? c.value}`,
        )
        .join(f.matchMode === 'ANY' ? ' or ' : ' and ')}.`;

/**
 * Automations Review 3 R20: the calendar a delay in business days counts on, as the API reads it
 * for the engine: Monday to Friday with the firm's opening hours, without the days the firm
 * calendar closes the whole firm.
 */
function BusinessDaysNote({
  businessDays,
  timezone,
  testId,
}: {
  businessDays: AutomationSettingsView['businessDays'];
  timezone: string;
  testId: string;
}) {
  return (
    <div
      className="mt-3 flex basis-full flex-col gap-1 rounded-lg bg-info-soft p-3 text-sm text-info"
      data-testid={testId}
    >
      <p>
        Business days: {businessHoursText(businessDays.hours)}
        {timezone ? ` (${timezone})` : ''}. Saturdays and Sundays never count.
      </p>
      <p>{closedDaysText(businessDays.closedDays)}</p>
      <p>
        If it comes due while your firm is open, that day counts. After closing, or on a closed day,
        it moves to the next business day at opening.
      </p>
    </div>
  );
}

/** Templates Review 3 M15: what a template choice is called when there is none to choose. */
const TEMPLATE_NOUN: Record<string, string> = {
  EMAIL: 'email',
  SMS: 'text message',
  PORTAL_MESSAGE: 'portal message',
  DOCUMENT_REQUEST: 'document request',
  TASK: 'task',
};

/** One field of an action's settings, by its type. */
function ActionField({
  field,
  actionLabel,
  variables,
  value,
  members,
  onChange,
}: {
  field: AutomationActionField;
  actionLabel: string;
  /** Automations Review 3 R15: the merge fields a message or note may use on this trigger. */
  variables: AutomationCatalog['variables'];
  value: string | number | boolean | string[] | null | undefined;
  members: { value: string; label: string }[];
  onChange: (v: string | number | boolean | string[] | null) => void;
}) {
  const label = `${actionLabel}: ${field.label}${field.required ? ' *' : ''}`;
  const templates = useApiQuery(
    ['automations', 'template-choices', field.templateKind ?? ''],
    async () =>
      field.type === 'TEMPLATE' && field.templateKind
        ? api.templates.list({
            kind: field.templateKind as 'EMAIL',
            status: 'ACTIVE',
            automations: true,
            pageSize: 100,
          })
        : { items: [] },
  );
  // Communications Review 3 R04: with none to choose, why: active templates of this kind that are
  // not included in automations, and (for email) campaign templates, which are for bulk sends.
  const noTemplates =
    field.type === 'TEMPLATE' && !!field.templateKind && templates.data?.items.length === 0;
  const why = useApiQuery(
    ['automations', 'template-why', field.templateKind ?? '', noTemplates],
    async () => {
      if (!noTemplates) return null;
      const kind = field.templateKind as 'EMAIL';
      const [same, campaigns] = await Promise.all([
        api.templates.list({ kind, status: 'ACTIVE', pageSize: 1 }),
        kind === 'EMAIL'
          ? api.templates.list({ kind: 'CAMPAIGN', status: 'ACTIVE', pageSize: 1 })
          : Promise.resolve({ total: 0 }),
      ]);
      return { notIncluded: same.total, campaigns: campaigns.total };
    },
  );
  // Its own key: a field of another type caches an empty list here, never under ['tags'].
  const firmTags = useApiQuery(['automations', 'tag-choices', field.type === 'TAGS'], async () =>
    field.type === 'TAGS' ? api.tags.list() : { items: [] },
  );
  const categories = useApiQuery(
    ['automations', 'category-choices', field.type === 'DOCUMENT_CATEGORY'],
    async () => (field.type === 'DOCUMENT_CATEGORY' ? api.documents.categories() : []),
  );
  const intakeForms = useApiQuery(
    ['automations', 'intake-form-choices', field.type === 'INTAKE_FORM'],
    async () =>
      field.type === 'INTAKE_FORM'
        ? api.intakeForms.forms({ templates: 'all', status: 'PUBLISHED' })
        : [],
  );
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  // AU-F26: a task template or a service of the firm: the catalog brings the firm's own.
  if (field.type === 'TASK_TEMPLATE' || field.type === 'SERVICE' || field.type === 'RESOURCE') {
    return (
      <Select
        label={label}
        value={text}
        onChange={(e) => onChange(e.target.value || null)}
        options={[
          {
            value: '',
            label:
              field.type === 'SERVICE'
                ? 'Choose a service'
                : field.type === 'RESOURCE'
                  ? 'Choose a resource'
                  : 'No template',
          },
          ...(text && !field.choices.some((c) => c.value === text)
            ? [{ value: text, label: 'No longer available: choose again' }]
            : []),
          ...field.choices,
        ]}
      />
    );
  }
  if (field.type === 'INTAKE_FORM') {
    const rows = intakeForms.data ?? [];
    return (
      <Select
        label={label}
        value={text}
        onChange={(e) => onChange(e.target.value || null)}
        options={[
          { value: '', label: rows.length ? 'Choose a form' : 'No published forms' },
          ...(text && !rows.some((f) => f.id === text)
            ? [{ value: text, label: 'Form no longer published: choose again' }]
            : []),
          ...rows.map((f) => ({ value: f.id, label: f.name })),
        ]}
      />
    );
  }
  if (field.type === 'DOCUMENT_CATEGORY') {
    const rows = (categories.data ?? []).filter((c) => !c.archivedAt);
    return (
      <Select
        label={label}
        value={text}
        onChange={(e) => onChange(e.target.value || null)}
        options={[
          { value: '', label: 'No category' },
          ...(text && !rows.some((c) => c.id === text)
            ? [{ value: text, label: 'Archived category: choose again' }]
            : []),
          ...rows.map((c) => ({ value: c.id, label: c.name })),
        ]}
      />
    );
  }
  if (field.type === 'TAGS') {
    const chosen = Array.isArray(value) ? value : [];
    const rows = firmTags.data?.items ?? [];
    return (
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">{label}</legend>
        {rows.length === 0 ? (
          <p className="text-sm text-muted">
            {firmTags.isLoading ? 'Loading tags…' : 'Your firm has no tags yet.'}
          </p>
        ) : (
          <span className="flex flex-wrap gap-x-3">
            {rows.map((t) => (
              <Checkbox
                key={t.id}
                label={t.name}
                className="min-h-8 text-sm"
                checked={chosen.includes(t.id)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...chosen, t.id] : chosen.filter((x) => x !== t.id))
                }
              />
            ))}
          </span>
        )}
        {chosen.some((id) => !rows.some((t) => t.id === id)) && rows.length > 0 ? (
          <p className="text-xs text-danger">A chosen tag was archived: choose again.</p>
        ) : null}
      </fieldset>
    );
  }
  if (field.type === 'MEMBERS') {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">{label}</legend>
        <span className="flex flex-wrap gap-x-3">
          {members.map((m) => (
            <Checkbox
              key={m.value}
              label={m.label}
              className="min-h-8 text-sm"
              checked={chosen.includes(m.value)}
              onChange={(e) =>
                onChange(
                  e.target.checked ? [...chosen, m.value] : chosen.filter((x) => x !== m.value),
                )
              }
            />
          ))}
        </span>
        {field.help ? <p className="text-xs text-muted">{field.help}</p> : null}
      </fieldset>
    );
  }
  if (field.type === 'TEMPLATE') {
    const rows = templates.data?.items ?? [];
    const w = why.data;
    const noun = TEMPLATE_NOUN[field.templateKind ?? ''] ?? 'message';
    return (
      <div className="flex flex-col gap-1">
        <Select
          label={label}
          value={text}
          onChange={(e) => onChange(e.target.value || null)}
          options={[
            {
              value: '',
              // Communications follow-up R04: still loading is not "none".
              label: rows.length
                ? 'Choose a template'
                : templates.isPending
                  ? 'Loading…'
                  : templates.isError
                    ? 'Templates could not be loaded'
                    : 'No templates available',
            },
            ...(text && !rows.some((t) => t.id === text)
              ? [{ value: text, label: 'Selected template' }]
              : []),
            ...rows.map((t) => ({ value: t.id, label: t.name })),
          ]}
        />
        {field.help && !noTemplates ? <p className="text-xs text-muted">{field.help}</p> : null}
        {noTemplates && w ? (
          <p className="text-xs text-muted" data-testid="template-why">
            {w.notIncluded > 0
              ? `${w.notIncluded} active ${noun} ${w.notIncluded === 1 ? 'template has' : 'templates have'} “Include in Automations” off. Turn it on in the template to use it here. `
              : `There is no active ${noun} template yet. `}
            {w.campaigns > 0
              ? `Campaign templates (${w.campaigns}) are for bulk sends from Communications and are not used by automations. `
              : ''}
            <Link href="/templates" className="font-medium text-link hover:underline">
              Open Templates
            </Link>
          </p>
        ) : null}
      </div>
    );
  }
  if (field.type === 'MEMBER')
    return (
      <Select
        label={label}
        value={text}
        onChange={(e) => onChange(e.target.value || null)}
        options={[{ value: '', label: field.required ? 'Choose…' : 'Unassigned' }, ...members]}
      />
    );
  if (field.type === 'SELECT' || field.type === 'DATE_RULE')
    return (
      <Select
        label={label}
        value={text}
        onChange={(e) => onChange(e.target.value || null)}
        options={[{ value: '', label: 'Choose…' }, ...field.choices]}
      />
    );
  if (field.type === 'TOGGLE')
    return (
      <Checkbox
        label={label}
        checked={value === true}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  if (field.type === 'LONG_TEXT')
    return (
      <div className="flex flex-col gap-1">
        <Textarea label={label} value={text} rows={3} onChange={(e) => onChange(e.target.value)} />
        {variables.length > 0 ? (
          <div
            role="group"
            aria-label={`Merge fields for ${label}`}
            className="flex flex-wrap items-center gap-1"
            data-testid="merge-fields"
          >
            <span className="text-xs text-muted">Insert:</span>
            {variables.map((v) => (
              <button
                key={v.key}
                type="button"
                className="inline-flex min-h-9 items-center rounded-control border border-border bg-surface px-2 text-xs text-action hover:bg-canvas"
                onClick={() => onChange(`${text}{{${v.key}}}`)}
              >
                {v.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  if (field.type === 'NUMBER')
    return (
      <Input
        label={label}
        type="number"
        value={text}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      />
    );
  return <Input label={label} value={text} onChange={(e) => onChange(e.target.value)} />;
}

/**
 * AU-F26 Conditional branch: an action's own conditions on the event's fields. It runs only if
 * all of them hold when its turn comes; otherwise it is skipped (and so are those after it).
 */
function OnlyIf({
  actionLabel,
  fields,
  rows,
  onChange,
}: {
  actionLabel: string;
  fields: AutomationCatalog['events'][number]['conditionFields'];
  rows: Cond[];
  onChange: (rows: Cond[]) => void;
}) {
  const change = (k: string, patch: Partial<Cond>) =>
    onChange(rows.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2 lg:col-span-5" data-testid="only-if">
      {rows.map((r, j) => {
        const def = fields.find((x) => x.field === r.field);
        const label = `${actionLabel} only if ${j + 1}`;
        return (
          <div key={r.key} className="grid items-end gap-2 sm:grid-cols-[1fr_13rem_1fr_auto]">
            <Select
              label={`${label} field`}
              hideLabel
              value={r.field}
              onChange={(e) => {
                const nd = fields.find((x) => x.field === e.target.value);
                change(r.key, {
                  field: e.target.value,
                  operator: nd?.operators[0] ?? 'IS',
                  value: '',
                });
              }}
              options={fields.map((x) => ({ value: x.field, label: `Only if ${x.label}` }))}
            />
            <Select
              label={`${label} operator`}
              hideLabel
              value={r.operator}
              onChange={(e) => {
                const next = e.target.value as AutomationOperator;
                const keep =
                  !takesNoValue(next) &&
                  takesList(next) === takesList(r.operator) &&
                  takesDays(next) === takesDays(r.operator);
                change(r.key, { operator: next, ...(keep ? {} : { value: '' }) });
              }}
              options={(def?.operators ?? ['IS']).map((o) => ({
                value: o,
                label: operatorLabel(o, def?.type ?? 'TEXT'),
              }))}
            />
            {takesNoValue(r.operator) ? (
              <span className="text-xs text-muted">No value needed</span>
            ) : def && def.options.length > 0 && !takesList(r.operator) ? (
              <Select
                label={`${label} value`}
                hideLabel
                value={r.value}
                onChange={(e) => change(r.key, { value: e.target.value })}
                options={[{ value: '', label: 'Choose…' }, ...def.options]}
              />
            ) : def && def.options.length > 0 ? (
              <fieldset className="flex flex-wrap gap-x-3">
                <legend className="sr-only">{`${label} values`}</legend>
                {def.options.map((o) => {
                  const chosen = r.value.split(',').filter(Boolean);
                  return (
                    <Checkbox
                      key={o.value}
                      label={o.label}
                      className="min-h-8 text-sm"
                      checked={chosen.includes(o.value)}
                      onChange={(e) =>
                        change(r.key, {
                          value: (e.target.checked
                            ? [...chosen, o.value]
                            : chosen.filter((x) => x !== o.value)
                          ).join(','),
                        })
                      }
                    />
                  );
                })}
              </fieldset>
            ) : (
              <Input
                label={`${label} value`}
                hideLabel
                type={
                  takesDays(r.operator) || def?.type === 'NUMBER' || def?.type === 'MONEY'
                    ? 'number'
                    : def?.type === 'DATE'
                      ? 'date'
                      : 'text'
                }
                value={r.value}
                onChange={(e) => change(r.key, { value: e.target.value })}
              />
            )}
            <button
              type="button"
              aria-label={`Delete ${label}`}
              onClick={() => onChange(rows.filter((x) => x.key !== r.key))}
              className="inline-flex size-10 items-center justify-center rounded-lg text-danger hover:bg-canvas"
            >
              <Trash aria-hidden weight="fill" className="size-5" />
            </button>
          </div>
        );
      })}
      {fields.length > 0 && rows.length < 10 ? (
        <button
          type="button"
          className="w-fit text-sm font-semibold text-action hover:underline"
          onClick={() => {
            const first = fields[0]!;
            onChange([
              ...rows,
              { key: key(), field: first.field, operator: first.operators[0] ?? 'IS', value: '' },
            ]);
          }}
        >
          {rows.length ? 'Add another condition' : 'Run only if…'}
        </button>
      ) : null}
    </div>
  );
}
