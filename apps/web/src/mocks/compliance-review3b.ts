import type { ComplianceClient, ComplianceDeadline, ComplianceDueDates } from '@firmivra/types';
import { plus } from './compliance-base';

/**
 * The calls Compliance Review 3 (firmivra-team #91, part 2) adds to `api.compliance`, as the API
 * answers them, over the same store as mocks/compliance.ts. Like the rest of the mock, a date is
 * moved for weekends only (the API also moves it for US federal holidays).
 */
interface Context {
  run: <T>(work: () => T) => Promise<T>;
  /** The stored deadline, or 404 NOT_FOUND. */
  find: (deadlineId: string) => ComplianceDeadline;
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

type Methods = Pick<ComplianceClient, 'deadlineOverview'>;

export function createReview3bMock({ run, find }: Context): Methods {
  return {
    deadlineOverview: (deadlineId) =>
      run(() => {
        const d = find(deadlineId);
        return { id: d.id, dueDates: mockDueDates(d) };
      }),
  };
}
