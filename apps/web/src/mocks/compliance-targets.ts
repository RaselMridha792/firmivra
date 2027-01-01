import {
  type ClientServiceSchedule,
  type ComplianceDeadline,
  type ComplianceDeadlineOverview,
  type ComplianceDueDates,
  type ComplianceInternalTarget,
  type ComplianceTargetBasis,
  type ComplianceTargetSource,
  serviceTargetOn,
} from '@firmivra/types';
import { plus, today } from './compliance-base';
import { mockLeadTimes } from './lead-times';

/** The business day `count` business days before a date (weekends only, like the rest of the mock). */
function businessDaysBefore(date: string, count: number): string {
  const weekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  const back = (day: string) => {
    let d = day;
    while (weekend(d)) d = plus(d, -1);
    return d;
  };
  let day = count === 0 ? back(date) : date;
  for (let i = 0; i < count; i += 1) day = back(plus(day, -1));
  return day;
}

/** The due date the firm chose on the deadline, when it is another day than the official one. */
function firmDateOf(d: ComplianceDeadline, dates: ComplianceDueDates): string | null {
  const unadjusted = dates.adjusted.date !== null && d.dueOn === dates.original.date;
  return d.extendedDueOn === null && d.dueOn !== officialOf(dates) && !unadjusted ? d.dueOn : null;
}
const officialOf = (dates: ComplianceDueDates): string =>
  dates.extendedFiling.date ?? dates.adjusted.date ?? dates.original.date;

/** D01: the schedule's target, never after the official date or the one the firm chose. */
export function mockScheduledTarget(
  d: ComplianceDeadline,
  dates: ComplianceDueDates,
  item: MockSchedule | undefined,
): { on: string; source: Exclude<ComplianceTargetSource, 'AUTHORITY'> } | null {
  if (!item?.schedule || item.source === 'AUTHORITY') return null;
  const on = serviceTargetOn(item.schedule, officialOf(dates));
  const firmDate = firmDateOf(d, dates);
  return firmDate !== null && on > firmDate
    ? { on: firmDate, source: 'FIRM_DATE' }
    : { on, source: item.source };
}

/** D01: the schedule that counts for a deadline, as mocks/compliance-schedules.ts gives it. */
export type MockSchedule = Pick<ClientServiceSchedule, 'source' | 'schedule'>;

/** D01, P18 / D05: the official due date and the firm's targets next to it, as the API gives them. */
export function mockTargets(
  d: ComplianceDeadline,
  dates: ComplianceDueDates,
  scheduled?: MockSchedule,
): Pick<ComplianceDeadlineOverview, 'officialDueOn' | 'internalTarget' | 'paymentTarget'> {
  const lead = mockLeadTimes();
  const officialDueOn = officialOf(dates);
  const open = ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'].includes(d.status);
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
    passed: open && today() > on,
  });
  const planned = (
    officialOn: string,
    basis: ComplianceTargetBasis,
    days: number,
    cutoffTime: string | null,
  ) =>
    days === 0 && cutoffTime === null
      ? null
      : target(businessDaysBefore(officialOn, days), officialOn, basis, days, cutoffTime);
  const chosen = firmDateOf(d, dates);
  const firmDate = chosen === null ? null : target(chosen, officialDueOn, 'FIRM_DATE', null, null);
  const item = mockScheduledTarget(d, dates, scheduled);
  const byService = item && target(item.on, officialDueOn, item.source, null, null);
  const isPayment = d.type === 'ESTIMATED_TAX' || d.type === 'SALES_TAX';
  const payOn =
    dates.payment.date ?? (isPayment ? (dates.adjusted.date ?? dates.original.date) : null);
  const payment = payOn
    ? planned(payOn, 'TAX_PAYMENT_LEAD_TIME', lead.taxPaymentDays, lead.taxPaymentCutoff)
    : null;
  if (isPayment && payOn === officialDueOn && !byService) {
    return { officialDueOn, internalTarget: firmDate ?? payment, paymentTarget: null };
  }
  const payroll =
    d.type === 'PAYROLL'
      ? planned(officialDueOn, 'PAYROLL_LEAD_TIME', lead.payrollDays, null)
      : null;
  return {
    officialDueOn,
    internalTarget: byService ?? firmDate ?? payroll,
    paymentTarget: payment,
  };
}
