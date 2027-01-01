import type { Prisma } from '@firmivra/db';
import {
  type ComplianceDeadlineOverview,
  type ComplianceInternalTarget,
  type ComplianceTargetBasis,
  type ComplianceTargetSource,
  type DeadlineStatus,
  type DeadlineType,
  serviceTargetOn,
  settingEntry,
  type SettingKey,
} from '@firmivra/types';
import { wallTime } from '../appointments/calendar.js';
import { firmTimeZone } from '../appointments/calendar-data.js';
import { processingLeadOf } from '../payroll/payroll.shared.js';
import type { Db } from './compliance.mappers.js';
import { addDays, adjustForHoliday, isoDay, OPEN_STATUSES } from './compliance.shared.js';
import {
  type DueDateFields,
  dueDatesOf,
  isUnadjusted,
  officialDueOf,
} from './compliance-overview.js';
import type { DeadlineSchedule } from './compliance-schedule-lookup.js';

// Compliance Review 3, P18 / D05: the firm's internal targets. They are worked out on every read
// from the official dates and the firm's lead times and never stored, so no setting moves a date.

const TAX_LEAD = 'tax_payment.lead_business_days' satisfies SettingKey;
const TAX_CUTOFF = 'tax_payment.cutoff_time' satisfies SettingKey;

/** The firm's lead times: Payroll Settings, and Tax Payment Settings (`firm_setting_policies`). */
export interface LeadTimes {
  payrollDays: number;
  taxPaymentDays: number;
  /** `HH:MM` in the firm's time zone; null without a cut-off. */
  taxPaymentCutoff: string | null;
}

/** The firm's day and time of day now, in its time zone. */
export interface FirmNow {
  today: string;
  time: string;
}

/** What the targets need beyond a deadline's list row. */
export const targetSelect = {
  statutoryDueOn: true,
  extensionFiledOn: true,
  paymentDueOn: true,
  recurrence: { select: { holidayRule: true } },
} satisfies Prisma.ComplianceDeadlineSelect;

export async function loadLeadTimes(db: Db, businessId: string): Promise<LeadTimes> {
  const [payroll, policies] = await Promise.all([
    db.payrollSettings.findUnique({ where: { businessId }, select: { settings: true } }),
    db.firmSettingPolicy.findMany({
      where: { businessId, settingKey: { in: [TAX_LEAD, TAX_CUTOFF] } },
      select: { settingKey: true, value: true },
    }),
  ]);
  /** A stored value the catalog still allows; anything else counts as not set. */
  const saved = (key: SettingKey): unknown => {
    const parsed = settingEntry(key)?.value.safeParse(
      policies.find((p) => p.settingKey === key)?.value,
    );
    return parsed?.success ? parsed.data : null;
  };
  return {
    payrollDays: processingLeadOf(payroll?.settings),
    taxPaymentDays: (saved(TAX_LEAD) as number | null) ?? 0,
    taxPaymentCutoff: saved(TAX_CUTOFF) as string | null,
  };
}

export async function firmNow(db: Db, businessId: string): Promise<FirmNow> {
  const local = new Date(wallTime(await firmTimeZone(db, businessId), Date.now())).toISOString();
  return { today: local.slice(0, 10), time: local.slice(11, 16) };
}

/**
 * The business day `count` business days before a date: weekends and US federal holidays are not
 * counted, across month and year ends. 0 is the date itself, or the business day before it when
 * it is not one.
 */
export function businessDaysBefore(date: Date, count: number): Date {
  if (count === 0) return adjustForHoliday(date, 'PREVIOUS_BUSINESS_DAY');
  let d = date;
  for (let i = 0; i < count; i += 1) {
    d = adjustForHoliday(addDays(d, -1), 'PREVIOUS_BUSINESS_DAY');
  }
  return d;
}

/** The deadline types that are themselves a tax payment: their official due date is the payment's. */
const TAX_PAYMENT_TYPES: readonly DeadlineType[] = ['ESTIMATED_TAX', 'SALES_TAX'];

export type TargetFields = DueDateFields & { type: DeadlineType; status: DeadlineStatus };
export type DeadlineTargets = Pick<
  ComplianceDeadlineOverview,
  'officialDueOn' | 'internalTarget' | 'paymentTarget'
>;

/** The due date the firm chose on this deadline, when it is another day than the official one. */
function firmDateOf(d: DueDateFields): string | null {
  const dates = dueDatesOf(d);
  const working = isoDay(d.dueOn);
  return d.extendedDueOn === null && working !== officialDueOf(dates) && !isUnadjusted(d, dates)
    ? working
    : null;
}

/**
 * D01: the target a service's schedule gives a deadline, or null with no schedule. It is never
 * after the official due date, nor after the due date the firm chose on this deadline: that is the
 * target then (FIRM_DATE).
 */
export function scheduledTarget(
  d: DueDateFields,
  item: Pick<DeadlineSchedule, 'source' | 'schedule'> | undefined,
): { on: string; source: Exclude<ComplianceTargetSource, 'AUTHORITY'> } | null {
  if (!item?.schedule || item.source === 'AUTHORITY') return null;
  const on = serviceTargetOn(item.schedule, officialDueOf(dueDatesOf(d)));
  const firmDate = firmDateOf(d);
  return firmDate !== null && on > firmDate
    ? { on: firmDate, source: 'FIRM_DATE' }
    : { on, source: item.source };
}

/**
 * A deadline's official due date and the firm's targets next to it:
 * - D01: the schedule of the client's service (the client's own preference, then the client's
 *   schedule, then the firm default) wins over the rest, within the limits of scheduledTarget;
 * - the firm's own due date on the deadline, when it chose another day, wins over a lead time;
 * - a payroll deadline is planned from its official due date by the payroll lead time;
 * - a tax payment is planned from its own official date by the tax payment lead time and cut-off:
 *   the payment date on file, or the due date of a deadline that is itself a payment. A filing
 *   extension never moves it, so then it is shown apart from the filing's date.
 */
export function targetsOf(
  d: TargetFields,
  lead: LeadTimes,
  now: FirmNow,
  schedule?: Pick<DeadlineSchedule, 'source' | 'schedule'>,
): DeadlineTargets {
  const dates = dueDatesOf(d);
  const officialDueOn = officialDueOf(dates);
  const open = (OPEN_STATUSES as readonly string[]).includes(d.status);
  const target = (
    on: string,
    officialOn: string,
    basis: ComplianceTargetBasis,
    leadBusinessDays: number | null,
    cutoffTime: string | null,
  ): ComplianceInternalTarget => ({
    on,
    officialOn,
    basis,
    leadBusinessDays,
    cutoffTime,
    passed:
      open &&
      (now.today > on || (now.today === on && cutoffTime !== null && now.time > cutoffTime)),
  });
  const planned = (
    officialOn: string,
    basis: ComplianceTargetBasis,
    days: number,
    cutoffTime: string | null,
  ) =>
    days === 0 && cutoffTime === null
      ? null
      : target(
          isoDay(businessDaysBefore(new Date(`${officialOn}T00:00:00.000Z`), days)),
          officialOn,
          basis,
          days,
          cutoffTime,
        );

  const chosen = firmDateOf(d);
  const firmDate = chosen === null ? null : target(chosen, officialDueOn, 'FIRM_DATE', null, null);
  const byService = scheduledTarget(d, schedule);
  const scheduled = byService && target(byService.on, officialDueOn, byService.source, null, null);
  const isPayment = TAX_PAYMENT_TYPES.includes(d.type);
  const payOn =
    dates.payment.date ?? (isPayment ? (dates.adjusted.date ?? dates.original.date) : null);
  const payment = payOn
    ? planned(payOn, 'TAX_PAYMENT_LEAD_TIME', lead.taxPaymentDays, lead.taxPaymentCutoff)
    : null;
  // Its own payment lead time and cut-off stay in sight next to a schedule's target.
  if (isPayment && payOn === officialDueOn && !scheduled) {
    return { officialDueOn, internalTarget: firmDate ?? payment, paymentTarget: null };
  }
  const payroll =
    d.type === 'PAYROLL'
      ? planned(officialDueOn, 'PAYROLL_LEAD_TIME', lead.payrollDays, null)
      : null;
  return {
    officialDueOn,
    internalTarget: scheduled ?? firmDate ?? payroll,
    paymentTarget: payment,
  };
}
