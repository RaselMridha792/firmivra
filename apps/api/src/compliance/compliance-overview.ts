import type {
  ComplianceChangeKind,
  ComplianceDeadlineOverview,
  ComplianceDeadlineRow,
  ComplianceDueDates,
  ComplianceNextAction,
  ComplianceNextReminder,
  ComplianceRiskReason,
  DeadlineChangePreview,
  DeadlineStatus,
  DeliveryChannel,
} from '@firmivra/types';
import { addDays, adjustForHoliday, day, isoDay, parseDay } from './compliance.shared.js';

/** The stored dates the four due dates come from. */
export interface DueDateFields {
  statutoryDueOn: Date | null;
  dueOn: Date;
  extensionFiledOn: Date | null;
  extendedDueOn: Date | null;
  paymentDueOn: Date | null;
}

/**
 * D05 (Compliance Review 3): the original, weekend/holiday-adjusted, extended filing and payment
 * due dates, each on its own. The original is the statutory date when one is on file (otherwise
 * the due date as entered) and is never moved; the adjusted date is the next business day when
 * the original falls on a weekend or a US federal holiday; a filing extension never moves the
 * payment date.
 */
export function dueDatesOf(d: DueDateFields): ComplianceDueDates {
  const original = d.statutoryDueOn ?? d.dueOn;
  const moved = adjustForHoliday(original, 'NEXT_BUSINESS_DAY');
  const weekday = original.getUTCDay();
  // Moved off a weekday only for a federal holiday (adjustForHoliday moves nothing else).
  const movedFor =
    moved.getTime() === original.getTime()
      ? null
      : weekday === 0 || weekday === 6
        ? 'WEEKEND'
        : 'HOLIDAY';
  return {
    original: {
      date: isoDay(original),
      basis: d.statutoryDueOn ? 'STATUTORY' : 'ENTERED',
    },
    adjusted: { date: movedFor ? isoDay(moved) : null, movedFor },
    extendedFiling: { date: day(d.extendedDueOn), filedOn: day(d.extensionFiledOn) },
    payment: {
      date: day(d.paymentDueOn),
      filingExtensionDoesNotApply: d.paymentDueOn !== null && d.extendedDueOn !== null,
    },
  };
}

/** The open statuses: anything else (Completed, Not Applicable, Cancelled) needs nothing more. */
const OPEN: readonly DeadlineStatus[] = ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'];

/** What the next action is judged by. `effectiveDue` is the extended date, else the due date. */
export interface ActionFields {
  status: DeadlineStatus;
  assignedUserId: string | null;
  effectiveDue: string;
}

/**
 * N1 / N2: the one next step on a deadline, most urgent first: past its date it is filed or
 * extended, then the client is followed up, then an owner is assigned, then the work is started or
 * finished. `today` is the firm's calendar day (its time zone).
 */
export function nextActionOf(d: ActionFields, today: string): ComplianceNextAction {
  if (!OPEN.includes(d.status)) return 'NONE';
  if (d.effectiveDue < today) return 'FILE_OR_EXTEND';
  if (d.status === 'WAITING_ON_CLIENT') return 'FOLLOW_UP_CLIENT';
  if (!d.assignedUserId) return 'ASSIGN_OWNER';
  return d.status === 'IN_PROGRESS' ? 'FINISH_WORK' : 'START_WORK';
}

export interface HeaderFields extends DueDateFields {
  status: DeadlineStatus;
  assignedUserId: string | null;
  reminders: { daysBefore: number; inApp: boolean; channels: DeliveryChannel[] }[];
}

/**
 * Red-N1: the deadline header. The official due date is the extended filing date when an
 * extension was filed, else the weekend/holiday-adjusted date, else the original; the firm's
 * internal target is its own due date only when that is another day. The next reminder is the
 * earliest one still to come (on or after `today`, the firm's day) on an open deadline.
 */
export function headerOf(d: HeaderFields, today: string): Omit<ComplianceDeadlineOverview, 'id'> {
  const dueDates = dueDatesOf(d);
  const officialDueOn =
    dueDates.extendedFiling.date ?? dueDates.adjusted.date ?? dueDates.original.date;
  const working = isoDay(d.dueOn);
  const effectiveDue = day(d.extendedDueOn) ?? working;
  const open = OPEN.includes(d.status);
  const upcoming: ComplianceNextReminder[] = open
    ? d.reminders
        .map((r) => ({
          on: isoDay(addDays(parseDay(effectiveDue), -r.daysBefore)),
          daysBefore: r.daysBefore,
          inApp: r.inApp,
          channels: r.channels,
        }))
        .filter((r) => r.on >= today)
        .sort((a, b) => a.on.localeCompare(b.on))
    : [];
  return {
    officialDueOn,
    internalTargetOn: d.extendedDueOn === null && working !== officialDueOn ? working : null,
    nextAction: nextActionOf(
      { status: d.status, assignedUserId: d.assignedUserId, effectiveDue },
      today,
    ),
    nextReminder: upcoming[0] ?? null,
    dueDates,
  };
}

/**
 * Red-N2: why an open deadline is at risk, most urgent first, or none when it is not. A deadline
 * past its date is OVERDUE; one due within the firm's At Risk window (`atRiskDays`), or overdue, is
 * also BLOCKED while it waits on the client, UNASSIGNED with no owner and HIGH_PRIORITY when so.
 * The row's `daysUntilDue` is counted from the firm's day.
 */
export function riskReasonsOf(
  row: Pick<ComplianceDeadlineRow, 'status' | 'daysUntilDue' | 'assignedTo' | 'priority'>,
  atRiskDays: number,
): ComplianceRiskReason[] {
  if (!OPEN.includes(row.status) || row.daysUntilDue > atRiskDays) return [];
  return [
    ...(row.daysUntilDue < 0 ? (['OVERDUE'] as const) : []),
    ...(row.status === 'WAITING_ON_CLIENT' ? (['BLOCKED'] as const) : []),
    ...(row.assignedTo ? [] : (['UNASSIGNED'] as const)),
    ...(row.priority === 'HIGH' ? (['HIGH_PRIORITY'] as const) : []),
  ];
}

const changeOf = (before: string | null, after: string | null): ComplianceChangeKind =>
  before === after ? 'STAYS' : before === null ? 'ADDED' : after === null ? 'REMOVED' : 'CHANGES';
const minus = (date: string, days: number) => isoDay(addDays(parseDay(date), -days));

/** The stored deadline a change preview compares with. */
export interface PreviewCurrent {
  dueOn: Date;
  extendedDueOn: Date | null;
  statutoryDueOn: Date | null;
  paymentDueOn: Date | null;
  reminders: { daysBefore: number }[];
  tasks: { id: string; title: string; dueOn: Date | null }[];
  recurrence: { id: string; name: string } | null;
}

/**
 * Red-N4: what saving the edited dates and reminders would change on the deadline: each date and
 * each reminder before and after (a reminder falls `daysBefore` the date the deadline is judged
 * by, the extended date when one was filed, which an edit of the due date does not move), and
 * the open linked tasks, which keep their dates unless chosen in the linked-task step.
 */
export function changePreviewOf(
  current: PreviewCurrent,
  next: {
    dueOn: string;
    statutoryDueOn: string | null;
    paymentDueOn: string | null;
    reminders: { daysBefore: number }[];
  },
): DeadlineChangePreview {
  const dueBefore = isoDay(current.dueOn);
  const judgedBefore = day(current.extendedDueOn) ?? dueBefore;
  const judgedAfter = day(current.extendedDueOn) ?? next.dueOn;
  const oldDays = new Set(current.reminders.map((r) => r.daysBefore));
  const newDays = new Set(next.reminders.map((r) => r.daysBefore));
  const reminders = [...new Set([...oldDays, ...newDays])]
    .sort((a, b) => b - a)
    .map((daysBefore) => {
      const before = oldDays.has(daysBefore) ? minus(judgedBefore, daysBefore) : null;
      const after = newDays.has(daysBefore) ? minus(judgedAfter, daysBefore) : null;
      return { daysBefore, before, after, change: changeOf(before, after) };
    });
  const date = (
    field: 'DUE' | 'STATUTORY' | 'PAYMENT',
    before: string | null,
    after: string | null,
  ) => ({
    field,
    before,
    after,
    change: changeOf(before, after),
  });
  return {
    dates: [
      date('DUE', dueBefore, next.dueOn),
      date('STATUTORY', day(current.statutoryDueOn), next.statutoryDueOn),
      date('PAYMENT', day(current.paymentDueOn), next.paymentDueOn),
    ],
    remindersCountFrom: { field: current.extendedDueOn ? 'EXTENDED' : 'DUE', on: judgedAfter },
    reminders,
    tasks: current.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      dueOn: day(t.dueOn),
      followsDueDate: day(t.dueOn) === dueBefore,
    })),
    recurrence: current.recurrence,
  };
}
