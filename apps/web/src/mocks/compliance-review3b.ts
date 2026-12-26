import type {
  ComplianceClient,
  ComplianceDeadline,
  ComplianceDueDates,
  ComplianceRecurrence,
} from '@firmivra/types';
import { fail, nowIso, plus } from './compliance-base';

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

type Methods = Pick<ComplianceClient, 'deadlineOverview' | 'restoreRecurrence'>;

export function createReview3bMock({ run, find, recurrences, staffBlocked }: Context): Methods {
  return {
    deadlineOverview: (deadlineId) =>
      run(() => {
        const d = find(deadlineId);
        return { id: d.id, dueDates: mockDueDates(d) };
      }),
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
  };
}
