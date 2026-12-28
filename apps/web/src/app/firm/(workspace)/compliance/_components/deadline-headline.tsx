'use client';

import type {
  ComplianceDeadline,
  ComplianceDeadlineOverview,
  ComplianceNextAction,
  ComplianceNextReminder,
} from '@firmivra/types';
import { dayText, StatusPill } from './compliance-shared';
import { targetBasis, targetText } from './internal-target';

/** N1 / N2: the next step on a deadline, in plain words. */
export const NEXT_ACTION_TEXT: Record<ComplianceNextAction, string> = {
  FILE_OR_EXTEND: 'File it or file an extension: it is past due',
  FOLLOW_UP_CLIENT: 'Follow up with the client: it is waiting on them',
  ASSIGN_OWNER: 'Assign an owner',
  START_WORK: 'Start the work',
  FINISH_WORK: 'Finish the work and mark it complete',
  NONE: 'Nothing: this deadline is closed',
};

const officialBasis = (o: ComplianceDeadlineOverview) =>
  o.dueDates.extendedFiling.date
    ? 'The extended filing date.'
    : o.dueDates.adjusted.date
      ? `Moved off ${o.dueDates.adjusted.movedFor === 'HOLIDAY' ? 'a federal holiday' : 'a weekend'} from ${dayText(o.dueDates.original.date)}.`
      : 'The original due date.';

const reminderText = (r: ComplianceNextReminder) => {
  const ways = [
    ...(r.inApp ? ['in-app'] : []),
    ...r.channels.map((c) => (c === 'EMAIL' ? 'email' : 'text message')),
  ].join(' and ');
  const when =
    r.daysBefore === 0
      ? 'on the due day'
      : `${r.daysBefore} ${r.daysBefore === 1 ? 'day' : 'days'} before`;
  return ways ? `${when}, by ${ways}` : when;
};

function Fact({
  label,
  testId,
  note,
  children,
}: {
  label: string;
  testId: string;
  note?: string;
  children: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid={testId}>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm font-semibold text-heading">
        {children}
        {note ? <span className="block text-xs font-normal text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}

/**
 * Red-N1 (Compliance Review 3): the deadline header. The official due date comes first and
 * largest, with the firm's internal target next to it (P18 / D05), then the client, the owner, the
 * status, the next action and the next reminder. The date history (the four due dates) stays in
 * Dates below.
 */
export function DeadlineHeadline({
  deadline: d,
  overview,
  failed,
}: {
  deadline: ComplianceDeadline;
  overview: ComplianceDeadlineOverview | undefined;
  failed: boolean;
}) {
  return (
    <section
      aria-label="Deadline summary"
      data-testid="deadline-headline"
      className="grid min-w-0 gap-4 rounded-xl bg-surface p-4 shadow-md md:grid-cols-2 xl:grid-cols-[minmax(0,14rem)_minmax(0,14rem)_minmax(0,1fr)]"
    >
      <div className="flex min-w-0 flex-col gap-1 border-divider md:border-r md:pr-4">
        <span className="text-xs font-medium text-muted">Official due date</span>
        {overview ? (
          <>
            <span
              className="font-display text-3xl font-bold text-heading"
              data-testid="headline-official"
            >
              {dayText(overview.officialDueOn)}
            </span>
            <span className="text-xs text-muted">{officialBasis(overview)}</span>
          </>
        ) : (
          <span className="text-sm text-muted">
            {failed ? 'Not available right now.' : 'Loading…'}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1 border-divider xl:border-r xl:pr-4">
        <span className="text-xs font-medium text-muted">Firm's internal target</span>
        {overview ? (
          <>
            <span className="text-xl font-semibold text-heading" data-testid="headline-target">
              {overview.internalTarget
                ? targetText(overview.internalTarget)
                : 'Same as the official due date'}
            </span>
            {overview.internalTarget ? (
              <span className="text-xs text-muted" data-testid="headline-target-basis">
                {targetBasis(overview.internalTarget)}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-sm text-muted">
            {failed ? 'Not available right now.' : 'Loading…'}
          </span>
        )}
      </div>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2 md:col-span-2 xl:col-span-1 xl:grid-cols-3">
        <Fact label="Client" testId="headline-client">
          {d.client.displayName}
        </Fact>
        <Fact label="Owner" testId="headline-owner">
          {d.assignedTo?.name ?? 'Unassigned'}
        </Fact>
        <div className="flex min-w-0 flex-col gap-0.5" data-testid="headline-status">
          <dt className="text-xs font-medium text-muted">Status</dt>
          <dd>
            <StatusPill status={d.displayStatus} />
          </dd>
        </div>
        {overview ? (
          <>
            <Fact label="Next action" testId="headline-action">
              {NEXT_ACTION_TEXT[overview.nextAction]}
            </Fact>
            <Fact label="Next reminder" testId="headline-reminder">
              {overview.nextReminder
                ? `${dayText(overview.nextReminder.on)} (${reminderText(overview.nextReminder)})`
                : 'No reminder still to come'}
            </Fact>
          </>
        ) : null}
      </dl>
      {overview?.paymentTarget ? (
        // The payment's own pair, under the filing's: official date, then the firm's target.
        <dl className="grid min-w-0 gap-3 border-t border-divider pt-4 md:col-span-full md:grid-cols-2 xl:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] xl:gap-4">
          <Fact label="Official payment date" testId="headline-payment-official">
            {dayText(overview.paymentTarget.officialOn)}
          </Fact>
          <Fact
            label="Payment internal target"
            testId="headline-payment-target"
            note={targetBasis(overview.paymentTarget)}
          >
            {targetText(overview.paymentTarget)}
          </Fact>
        </dl>
      ) : null}
    </section>
  );
}
