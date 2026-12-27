import {
  CLASSIFICATION_LABEL,
  type ComplianceApplicabilityRule,
  type ComplianceCalendar,
  type ComplianceClient,
  type ComplianceDeadline,
  type ComplianceDeadlineOverview,
  type ComplianceDueDates,
  type ComplianceNextAction,
  type ComplianceRecurrence,
  type ComplianceRiskReason,
  type ComplianceRuleInput,
  type ComplianceSettings,
  type ComplianceSuggestion,
  type ComplianceChangeKind,
  type ComplianceWorkQueueItem,
  ComplianceWorkQueueQuery,
  DeadlineChangePreviewRequest,
  parseInput,
} from '@firmivra/types';
import {
  daysBetween,
  effectiveDue,
  fail,
  fiscalFactsOf,
  nowIso,
  plus,
  statutoryAfter,
  toRow,
  today,
} from './compliance-base';

/**
 * The calls Compliance Review 3 (firmivra-team #91, part 2) adds to `api.compliance`, as the API
 * answers them, over the same store as mocks/compliance.ts. Like the rest of the mock, a date is
 * moved for weekends only (the API also moves it for US federal holidays).
 */
interface Context {
  run: <T>(work: () => T) => Promise<T>;
  /** The stored deadline, or 404 NOT_FOUND. */
  find: (deadlineId: string) => ComplianceDeadline;
  /** The stored recurring definitions and templates. */
  recurrences: ComplianceRecurrence[];
  /** 403 FORBIDDEN for Staff. */
  staffBlocked: () => void;
  /** Every stored deadline, its Due Soon and Overdue worked out for today. */
  live: () => ComplianceDeadline[];
  settings: () => ComplianceSettings;
  /** The library's calendars, rules and suggestions (mocks/compliance-library.ts). */
  library: () => {
    calendars: ComplianceCalendar[];
    rules: ComplianceApplicabilityRule[];
    suggestions: ComplianceSuggestion[];
  };
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** D05: the four due dates, as the API gives them (a firm date, or a schedule set so, never moves). */
export function mockDueDates(
  d: ComplianceDeadline,
  recurrences: ComplianceRecurrence[],
): ComplianceDueDates {
  const original = d.statutoryDueOn ?? d.dueOn;
  const schedule = d.recurrence && recurrences.find((r) => r.id === d.recurrence?.id);
  const applies = schedule ? schedule.holidayRule !== 'NONE' : d.source !== 'FIRM';
  const day = weekday(original);
  const shift = !applies ? 0 : day === 6 ? 2 : day === 0 ? 1 : 0;
  return {
    original: { date: original, basis: d.statutoryDueOn ? 'STATUTORY' : 'ENTERED' },
    adjusted: shift
      ? { date: plus(original, shift), movedFor: 'WEEKEND', applies }
      : { date: null, movedFor: null, applies },
    extendedFiling: { date: d.extendedDueOn, filedOn: d.extensionFiledOn },
    payment: {
      date: d.paymentDueOn,
      filingExtensionDoesNotApply: d.paymentDueOn !== null && d.extendedDueOn !== null,
    },
  };
}

const OPEN: readonly ComplianceDeadline['status'][] = [
  'UPCOMING',
  'IN_PROGRESS',
  'WAITING_ON_CLIENT',
];

/** Whether the due date is only the original date, before it moved off a weekend. */
const isUnadjusted = (d: ComplianceDeadline, dates: ComplianceDueDates) =>
  dates.adjusted.date !== null && d.dueOn === dates.original.date;

/** The day the deadline is past due after, as the API judges it. */
function judgedDueOn(d: ComplianceDeadline, dates: ComplianceDueDates): string {
  if (d.extendedDueOn) return d.extendedDueOn;
  return isUnadjusted(d, dates) && dates.adjusted.date ? dates.adjusted.date : d.dueOn;
}

/** N1 / N2: the one next step, most urgent first, as the API judges it. */
export function mockNextAction(
  d: Pick<ComplianceDeadline, 'status' | 'assignedTo'>,
  judgedOn: string,
): ComplianceNextAction {
  if (!OPEN.includes(d.status)) return 'NONE';
  if (judgedOn < today()) return 'FILE_OR_EXTEND';
  if (d.status === 'WAITING_ON_CLIENT') return 'FOLLOW_UP_CLIENT';
  if (!d.assignedTo) return 'ASSIGN_OWNER';
  return d.status === 'IN_PROGRESS' ? 'FINISH_WORK' : 'START_WORK';
}

/** Red-N1: the deadline header and its four due dates, as the API gives them. */
export function mockOverview(
  d: ComplianceDeadline,
  recurrences: ComplianceRecurrence[],
): ComplianceDeadlineOverview {
  const dueDates = mockDueDates(d, recurrences);
  const officialDueOn =
    dueDates.extendedFiling.date ?? dueDates.adjusted.date ?? dueDates.original.date;
  const due = effectiveDue(d);
  const upcoming = OPEN.includes(d.status)
    ? d.reminders
        .map((r) => ({ ...r, on: plus(due, -r.daysBefore) }))
        .filter((r) => r.on >= today())
        .sort((a, b) => a.on.localeCompare(b.on))
    : [];
  return {
    id: d.id,
    officialDueOn,
    internalTargetOn:
      d.extendedDueOn === null && d.dueOn !== officialDueOn && !isUnadjusted(d, dueDates)
        ? d.dueOn
        : null,
    nextAction: mockNextAction(d, judgedDueOn(d, dueDates)),
    nextReminder: upcoming[0] ?? null,
    dueDates,
  };
}

/** Red-N2: why a deadline is at risk, as the API judges it (empty when it is not). */
export function mockRiskReasons(
  d: ComplianceDeadline,
  judgedOn: string,
  atRiskDays: number,
): ComplianceRiskReason[] {
  const days = daysBetween(today(), judgedOn);
  if (!OPEN.includes(d.status) || d.archived || days > atRiskDays) return [];
  return [
    ...(days < 0 ? (['OVERDUE'] as const) : []),
    ...(d.status === 'WAITING_ON_CLIENT' ? (['BLOCKED'] as const) : []),
    ...(d.assignedTo ? [] : (['UNASSIGNED'] as const)),
    ...(d.priority === 'HIGH' ? (['HIGH_PRIORITY'] as const) : []),
  ];
}

/** R08: what a calculated date was counted from, read from the recorded reason as the API does. */
const basisOf = (s: ComplianceSuggestion) =>
  s.reason.includes('fiscal year-end unknown')
    ? ('UNKNOWN' as const)
    : s.reason.includes('calendar-year fallback')
      ? ('CALENDAR_FALLBACK' as const)
      : s.reason.includes('(saved on the client), due')
        ? ('FISCAL_YEAR' as const)
        : null;

/**
 * Red-N3: the client inputs of a suggestion. The mock keeps no client profile but the fiscal year,
 * so a client that needs review for anything else has its first field missing and any other client
 * has the value the rule asks for.
 */
function mockInputs(
  r: ComplianceApplicabilityRule,
  s: ComplianceSuggestion,
  formula: { monthsAfterYearEnd: number; day: number } | null,
): ComplianceRuleInput[] {
  const edit = (field: string) => ({
    label: `Edit Client > ${field}`,
    href: `/clients/${s.client.id}?edit=1`,
  });
  const label = (code: string) =>
    code in CLASSIFICATION_LABEL
      ? CLASSIFICATION_LABEL[code as keyof typeof CLASSIFICATION_LABEL]
      : code;
  const inputs: ComplianceRuleInput[] = [
    ...(r.entityTypes.length > 0
      ? [
          {
            field: 'ENTITY_TYPE' as const,
            label: 'Entity type',
            ruleAsks: `One of: ${r.entityTypes.map(label).join(', ')}`,
            clientValue: label(r.entityTypes[0] ?? ''),
            updateAt: edit('Entity type'),
          },
        ]
      : []),
    ...(r.states.length > 0
      ? [
          {
            field: 'STATE' as const,
            label: 'State',
            ruleAsks: `One of: ${r.states.join(', ')}`,
            clientValue: r.states[0] ?? null,
            updateAt: edit('State'),
          },
        ]
      : []),
  ];
  const basis = basisOf(s);
  if (basis && formula) {
    const saved = fiscalFactsOf(s.client.id);
    const month = saved.fiscalYearEndMonth;
    inputs.push({
      field: 'FISCAL_YEAR_END',
      label: 'Fiscal year end',
      ruleAsks: `The year-end the due date counts from (day ${formula.day}, ${formula.monthsAfterYearEnd} ${
        formula.monthsAfterYearEnd === 1 ? 'month' : 'months'
      } after)`,
      clientValue:
        month !== null
          ? new Date(Date.UTC(2024, month - 1, saved.fiscalYearEndDay ?? 1)).toLocaleDateString(
              'en-US',
              {
                timeZone: 'UTC',
                month: 'long',
                ...(saved.fiscalYearEndDay ? { day: 'numeric' as const } : {}),
              },
            )
          : s.client.accountType === 'INDIVIDUAL'
            ? 'None saved: the calendar year is used'
            : null,
      updateAt: edit('Fiscal year end'),
    });
    return inputs;
  }
  return s.decision === 'NEEDS_REVIEW'
    ? inputs.map((x, i) => (i === 0 ? { ...x, clientValue: null } : x))
    : inputs;
}

type Methods = Pick<
  ComplianceClient,
  | 'deadlineOverview'
  | 'restoreRecurrence'
  | 'workQueue'
  | 'suggestionExplanation'
  | 'deadlineChangePreview'
>;

export function createReview3bMock({
  run,
  find,
  recurrences,
  staffBlocked,
  live,
  settings,
  library,
}: Context): Methods {
  return {
    deadlineOverview: (deadlineId) => run(() => mockOverview(find(deadlineId), recurrences)),
    restoreRecurrence: (recurrenceId) =>
      run(() => {
        staffBlocked();
        const r = recurrences.find((x) => x.id === recurrenceId);
        if (!r) throw fail(404, 'NOT_FOUND', 'That recurring deadline was not found.');
        if (r.status !== 'ARCHIVED') {
          throw fail(409, 'RECURRENCE_STATE', 'Only an archived definition can be restored');
        }
        const at = nowIso();
        // A template is usable again at once; a recurring definition waits for Resume.
        r.status = r.isTemplate ? 'ACTIVE' : 'PAUSED';
        r.pausedAt = r.isTemplate ? null : at;
        r.endedAt = null;
        r.nextDueOn = null;
        r.updatedAt = at;
        return r;
      }),
    workQueue: (query = {}) =>
      run(() => {
        const q = parseInput(ComplianceWorkQueueQuery, query);
        const { atRiskDays } = settings();
        const all: ComplianceWorkQueueItem[] = live()
          .map((d) => {
            const judgedOn = judgedDueOn(d, mockDueDates(d, recurrences));
            return {
              deadline: toRow(d),
              reasons: mockRiskReasons(d, judgedOn, atRiskDays),
              nextAction: mockNextAction(d, judgedOn),
            };
          })
          .filter((x) => x.reasons.length > 0)
          .sort(
            (a, b) =>
              a.deadline.daysUntilDue - b.deadline.daysUntilDue ||
              a.deadline.name.localeCompare(b.deadline.name),
          );
        const having = (reason: ComplianceRiskReason) =>
          all.filter((x) => x.reasons.includes(reason));
        const shown = q.filter === 'ALL' ? all : having(q.filter);
        return {
          items: shown.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
          counts: {
            all: all.length,
            unassigned: having('UNASSIGNED').length,
            overdue: having('OVERDUE').length,
            blocked: having('BLOCKED').length,
          },
          atRiskDays,
          total: shown.length,
          page: q.page,
          pageSize: q.pageSize,
        };
      }),
    suggestionExplanation: (suggestionId) =>
      run(() => {
        const { calendars, rules, suggestions } = library();
        const s = suggestions.find((x) => x.id === suggestionId);
        const r = s ? rules.find((x) => x.id === s.rule.id) : undefined;
        if (!s || !r) throw fail(404, 'NOT_FOUND', 'That suggestion was not found.');
        const cal =
          r.target.kind === 'CALENDAR_ENTRY'
            ? calendars.find((c) => c.entries.some((e) => e.id === r.target.id))
            : undefined;
        const entry = cal?.entries.find((e) => e.id === r.target.id);
        return {
          id: s.id,
          decision: s.decision,
          reason: s.reason,
          rule: { id: r.id, name: r.name, version: s.rule.version, currentVersion: r.version },
          inputs: mockInputs(r, s, entry?.rule ?? null),
          manualChecks: Object.keys(r.criteria).filter(
            (k) => !['fiscalYearEndMonth', 'fiscalYear', 'liabilityTaxYear'].includes(k),
          ),
          dateSource: {
            kind: cal ? 'LIBRARY_ENTRY' : 'RECURRENCE',
            name: r.target.name,
            dueOn: s.dueOn,
            fixed: entry?.dueOn === s.dueOn,
            basis: basisOf(s),
            calendar: cal
              ? {
                  name: cal.name,
                  authority: cal.authority,
                  effectiveYear: cal.effectiveYear,
                  version: cal.version,
                  sourceUrl: cal.sourceUrl,
                  verifiedAt: cal.verifiedAt,
                }
              : null,
          },
        };
      }),
    deadlineChangePreview: (deadlineId, body) =>
      run(() => {
        const next = parseInput(DeadlineChangePreviewRequest, body);
        const d = find(deadlineId);
        const change = (before: string | null, after: string | null): ComplianceChangeKind =>
          before === after
            ? 'STAYS'
            : before === null
              ? 'ADDED'
              : after === null
                ? 'REMOVED'
                : 'CHANGES';
        const judgedBefore = d.extendedDueOn ?? d.dueOn;
        const judgedAfter = d.extendedDueOn ?? next.dueOn;
        const oldDays = new Set(d.reminders.map((r) => r.daysBefore));
        const newDays = new Set(next.reminders.map((r) => r.daysBefore));
        const date = (
          field: 'DUE' | 'STATUTORY' | 'PAYMENT',
          before: string | null,
          after: string | null,
        ) => ({ field, before, after, change: change(before, after) });
        return {
          dates: [
            date('DUE', d.dueOn, next.dueOn),
            date(
              'STATUTORY',
              d.statutoryDueOn,
              statutoryAfter(d, next.source ?? d.source, next.dueOn),
            ),
            date('PAYMENT', d.paymentDueOn, next.paymentDueOn),
          ],
          dueAfterExtended:
            next.dueOn !== d.dueOn && d.extendedDueOn !== null && next.dueOn > d.extendedDueOn,
          remindersCountFrom: { field: d.extendedDueOn ? 'EXTENDED' : 'DUE', on: judgedAfter },
          reminders: [...new Set([...oldDays, ...newDays])]
            .sort((a, b) => b - a)
            .map((daysBefore) => {
              const before = oldDays.has(daysBefore) ? plus(judgedBefore, -daysBefore) : null;
              const after = newDays.has(daysBefore) ? plus(judgedAfter, -daysBefore) : null;
              return { daysBefore, before, after, change: change(before, after) };
            }),
          tasks: d.tasks
            .filter((t) => t.status !== 'DONE' && t.status !== 'CANCELLED')
            .map((t) => ({
              id: t.id,
              title: t.title,
              dueOn: t.dueOn,
              followsDueDate: t.dueOn === d.dueOn,
            })),
          recurrence: d.recurrence,
        };
      }),
  };
}
