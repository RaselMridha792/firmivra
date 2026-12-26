import {
  type ComplianceClient,
  type ComplianceDeadline,
  type ComplianceDeadlineOverview,
  type ComplianceDueDates,
  type ComplianceNextAction,
  type ComplianceRecurrence,
  type ComplianceRiskReason,
  type ComplianceSettings,
  type ComplianceWorkQueueItem,
  ComplianceWorkQueueQuery,
  parseInput,
} from '@firmivra/types';
import { effectiveDue, fail, nowIso, plus, toRow, today } from './compliance-base';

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
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** D05: the four due dates, as the API gives them. */
export function mockDueDates(d: ComplianceDeadline): ComplianceDueDates {
  const original = d.statutoryDueOn ?? d.dueOn;
  const day = weekday(original);
  const shift = day === 6 ? 2 : day === 0 ? 1 : 0;
  return {
    original: { date: original, basis: d.statutoryDueOn ? 'STATUTORY' : 'ENTERED' },
    adjusted: shift
      ? { date: plus(original, shift), movedFor: 'WEEKEND' }
      : { date: null, movedFor: null },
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

/** N1 / N2: the one next step, most urgent first, as the API judges it. */
export function mockNextAction(
  d: Pick<ComplianceDeadline, 'status' | 'assignedTo' | 'dueOn' | 'extendedDueOn'>,
): ComplianceNextAction {
  if (!OPEN.includes(d.status)) return 'NONE';
  if (effectiveDue(d) < today()) return 'FILE_OR_EXTEND';
  if (d.status === 'WAITING_ON_CLIENT') return 'FOLLOW_UP_CLIENT';
  if (!d.assignedTo) return 'ASSIGN_OWNER';
  return d.status === 'IN_PROGRESS' ? 'FINISH_WORK' : 'START_WORK';
}

/** Red-N1: the deadline header and its four due dates, as the API gives them. */
export function mockOverview(d: ComplianceDeadline): ComplianceDeadlineOverview {
  const dueDates = mockDueDates(d);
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
    internalTargetOn: d.extendedDueOn === null && d.dueOn !== officialDueOn ? d.dueOn : null,
    nextAction: mockNextAction(d),
    nextReminder: upcoming[0] ?? null,
    dueDates,
  };
}

/** Red-N2: why a deadline is at risk, as the API judges it (empty when it is not). */
export function mockRiskReasons(d: ComplianceDeadline, atRiskDays: number): ComplianceRiskReason[] {
  if (!OPEN.includes(d.status) || d.archived || d.daysUntilDue > atRiskDays) return [];
  return [
    ...(d.daysUntilDue < 0 ? (['OVERDUE'] as const) : []),
    ...(d.status === 'WAITING_ON_CLIENT' ? (['BLOCKED'] as const) : []),
    ...(d.assignedTo ? [] : (['UNASSIGNED'] as const)),
    ...(d.priority === 'HIGH' ? (['HIGH_PRIORITY'] as const) : []),
  ];
}

type Methods = Pick<ComplianceClient, 'deadlineOverview' | 'restoreRecurrence' | 'workQueue'>;

export function createReview3bMock({
  run,
  find,
  recurrences,
  staffBlocked,
  live,
  settings,
}: Context): Methods {
  return {
    deadlineOverview: (deadlineId) => run(() => mockOverview(find(deadlineId))),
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
          .map((d) => ({
            deadline: toRow(d),
            reasons: mockRiskReasons(d, atRiskDays),
            nextAction: mockNextAction(d),
          }))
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
  };
}
