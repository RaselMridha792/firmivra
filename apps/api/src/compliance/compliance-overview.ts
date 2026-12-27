import type { Prisma } from '@firmivra/db';
import type {
  ComplianceChangeKind,
  ComplianceDeadlineOverview,
  ComplianceDeadlineRow,
  ComplianceDueDates,
  ComplianceNextAction,
  ComplianceNextReminder,
  ComplianceRiskReason,
  DeadlineChangePreview,
  DeadlineSource,
  DeadlineStatus,
  DeliveryChannel,
  HolidayRule,
} from '@firmivra/types';
import {
  addDays,
  adjustForHoliday,
  day,
  isoDay,
  parseDay,
  statutoryAfter,
} from './compliance.shared.js';

/** The stored dates the four due dates come from. */
export interface DueDateFields {
  statutoryDueOn: Date | null;
  dueOn: Date;
  extensionFiledOn: Date | null;
  extendedDueOn: Date | null;
  paymentDueOn: Date | null;
  source: DeadlineSource;
  recurrence: { holidayRule: HolidayRule } | null;
}

/**
 * Whether a weekend or holiday moves the deadline's official date: never when its recurring
 * definition says not to, nor for the firm's own internal date.
 */
const movesOffWeekends = (d: Pick<DueDateFields, 'source' | 'recurrence'>) =>
  d.recurrence ? d.recurrence.holidayRule !== 'NONE' : d.source !== 'FIRM';

/**
 * D05 (Compliance Review 3): the original, weekend/holiday-adjusted, extended filing and payment
 * due dates, each on its own. The original is the statutory date when one is on file (otherwise
 * the due date as entered) and is never moved; the adjusted date is the next business day when
 * the original falls on a weekend or a US federal holiday (see movesOffWeekends); a filing
 * extension never moves the payment date.
 */
export function dueDatesOf(d: DueDateFields): ComplianceDueDates {
  const original = d.statutoryDueOn ?? d.dueOn;
  const moves = movesOffWeekends(d);
  const moved = adjustForHoliday(original, moves ? 'NEXT_BUSINESS_DAY' : 'NONE');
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
    adjusted: { date: movedFor ? isoDay(moved) : null, movedFor, applies: moves },
    extendedFiling: { date: day(d.extendedDueOn), filedOn: day(d.extensionFiledOn) },
    payment: {
      date: day(d.paymentDueOn),
      filingExtensionDoesNotApply: d.paymentDueOn !== null && d.extendedDueOn !== null,
    },
  };
}

/** The fields the due dates are read from. */
export const officialDueSelect = {
  source: true,
  statutoryDueOn: true,
  dueOn: true,
  extensionFiledOn: true,
  extendedDueOn: true,
  paymentDueOn: true,
  recurrence: { select: { holidayRule: true } },
} satisfies Prisma.ComplianceDeadlineSelect;

/** The official due date: the extended filing date, else the adjusted one, else the original. */
export function officialDueOnOf(d: DueDateFields): string {
  const dates = dueDatesOf(d);
  return dates.extendedFiling.date ?? dates.adjusted.date ?? dates.original.date;
}

/** The open statuses: anything else (Completed, Not Applicable, Cancelled) needs nothing more. */
const OPEN: readonly DeadlineStatus[] = ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'];

/** What the next action is judged by. `effectiveDue` is the date from judgedDueOn. */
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

/** Whether the due date is only the original date, before the move off a weekend or holiday. */
const isUnadjusted = (d: DueDateFields, dates: ComplianceDueDates) =>
  dates.adjusted.date !== null && isoDay(d.dueOn) === dates.original.date;

/**
 * The day a deadline is past due after: the extended date when there is one, else the firm's due
 * date, or the adjusted date when the due date is only the weekend or holiday original.
 */
export function judgedDueOn(d: DueDateFields): string {
  const dates = dueDatesOf(d);
  if (dates.extendedFiling.date) return dates.extendedFiling.date;
  return isUnadjusted(d, dates) && dates.adjusted.date ? dates.adjusted.date : isoDay(d.dueOn);
}

/**
 * Red-N1: the deadline header. The official due date is the extended filing date when an
 * extension was filed, else the weekend/holiday-adjusted date, else the original; the firm's
 * internal target is its own due date only when that is another day the firm chose (never just
 * the original date before it moved off a weekend or holiday). The next reminder is the
 * earliest one still to come (on or after `today`, the firm's day) on an open deadline.
 */
export function headerOf(d: HeaderFields, today: string): Omit<ComplianceDeadlineOverview, 'id'> {
  const dueDates = dueDatesOf(d);
  const officialDueOn = officialDueOnOf(d);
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
    internalTargetOn:
      d.extendedDueOn === null && working !== officialDueOn && !isUnadjusted(d, dueDates)
        ? working
        : null,
    nextAction: nextActionOf(
      { status: d.status, assignedUserId: d.assignedUserId, effectiveDue: judgedDueOn(d) },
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
  source: DeadlineSource;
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
 * the open linked tasks, which keep their dates unless chosen in the linked-task step. The
 * statutory date is what the save will leave: moving a government or imported deadline that has
 * none on file keeps its due date until now as the statutory one.
 */
export function changePreviewOf(
  current: PreviewCurrent,
  next: {
    dueOn: string;
    source?: DeadlineSource | undefined;
    paymentDueOn: string | null;
    reminders: { daysBefore: number }[];
  },
): DeadlineChangePreview {
  const dueBefore = isoDay(current.dueOn);
  const judgedBefore = day(current.extendedDueOn) ?? dueBefore;
  const judgedAfter = day(current.extendedDueOn) ?? next.dueOn;
  const statutory = statutoryAfter(
    current.statutoryDueOn,
    next.source ?? current.source,
    current.dueOn,
    next.dueOn,
  );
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
      date('STATUTORY', day(current.statutoryDueOn), statutory),
      date('PAYMENT', day(current.paymentDueOn), next.paymentDueOn),
    ],
    // The save refuses a due date moved past the extended filing date.
    dueAfterExtended:
      next.dueOn !== dueBefore &&
      current.extendedDueOn !== null &&
      next.dueOn > isoDay(current.extendedDueOn),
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
