'use client';

import type {
  ComplianceDeadline,
  ComplianceDeadlineOverview,
  ComplianceNextAction,
  ComplianceNextReminder,
} from '@firmivra/types';
import { dayText, StatusPill } from './compliance-shared';
import { TARGET_SOURCE, useTarget } from './target-date-card';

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

function Fact({ label, testId, children }: { label: string; testId: string; children: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid={testId}>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm font-semibold text-heading">{children}</dd>
    </div>
  );
}

/**
 * Red-N1 (Compliance Review 3): the deadline header. The official due date comes first and
 * largest, with the client, the owner, the status and the next action; the firm's internal target
 * and the next reminder are labelled on their own. The date history (the four due dates) stays in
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
  const target = useTarget(d.id).data;
  return (
    <section
      aria-label="Deadline summary"
      data-testid="deadline-headline"
      className="grid min-w-0 gap-4 rounded-xl bg-surface p-4 shadow-md md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]"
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
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
            <Fact label="Firm's internal target" testId="headline-target">
              {/* D01: the service's schedule sets the target; the firm's own due date otherwise. */}
              {target?.schedule
                ? `${dayText(target.targetOn)} (${TARGET_SOURCE[target.source]})`
                : overview.internalTargetOn
                  ? dayText(overview.internalTargetOn)
                  : 'Same as the official due date'}
            </Fact>
            <Fact label="Next reminder" testId="headline-reminder">
              {overview.nextReminder
                ? `${dayText(overview.nextReminder.on)} (${reminderText(overview.nextReminder)})`
                : 'No reminder still to come'}
            </Fact>
          </>
        ) : null}
      </dl>
    </section>
  );
}
