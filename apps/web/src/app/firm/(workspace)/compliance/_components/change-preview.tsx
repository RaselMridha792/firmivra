'use client';

import type {
  ComplianceChangeKind,
  ComplianceDeadline,
  DeadlineChangePreviewRequest,
} from '@firmivra/types';
import { Badge, type BadgeTone, Button, Modal } from '@firmivra/ui';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, dayText } from './compliance-shared';

const CHANGE: Record<ComplianceChangeKind, { label: string; tone: BadgeTone }> = {
  CHANGES: { label: 'Changes', tone: 'warning' },
  STAYS: { label: 'Stays', tone: 'neutral' },
  ADDED: { label: 'Added', tone: 'info' },
  REMOVED: { label: 'Removed', tone: 'danger' },
};
const DATE_LABEL = { DUE: 'Due date', STATUTORY: 'Statutory date', PAYMENT: 'Payment due date' };
const text = (date: string | null) => (date ? dayText(date) : 'None');

/**
 * Red-N4: whether an edit changes the deadline's dates or reminders (the ones a preview shows).
 * The statutory date is not edited here, so only the due date, the payment date and the reminder
 * days count.
 */
export function datesChange(initial: ComplianceDeadline, next: DeadlineChangePreviewRequest) {
  const days = (list: { daysBefore: number }[]) =>
    list
      .map((r) => r.daysBefore)
      .sort((a, b) => a - b)
      .join(',');
  return (
    initial.dueOn !== next.dueOn ||
    (initial.paymentDueOn ?? null) !== next.paymentDueOn ||
    days(initial.reminders) !== days(next.reminders)
  );
}

/**
 * Red-N4 (Compliance Review 3): before an edit of a deadline's dates or reminders is saved, which
 * dates, reminders and linked tasks change or stay, and that only this occurrence changes (the
 * recurring deadline's future occurrences keep their schedule). Continue goes on to the
 * linked-task choice (when the due date moves and tasks are linked) or saves.
 */
export function DeadlineChangePreviewDialog({
  deadlineId,
  body,
  continueLabel,
  onBack,
  onContinue,
}: {
  deadlineId: string;
  body: DeadlineChangePreviewRequest;
  continueLabel: string;
  onBack: () => void;
  onContinue: () => void;
}) {
  const preview = useApiQuery([...COMPLIANCE_KEY, 'deadline', deadlineId, 'preview', body], () =>
    api.compliance.deadlineChangePreview(deadlineId, body),
  );
  const p = preview.data;
  const dueMoves = p?.dates.find((x) => x.field === 'DUE')?.change === 'CHANGES';
  return (
    <Modal
      open
      title="Review Changes"
      subtitle="Nothing is saved until you continue."
      onClose={onBack}
      footer={
        <>
          <Button variant="secondary" onClick={onBack}>
            Back to Editing
          </Button>
          <Button
            data-testid="preview-continue"
            disabled={!p || p.dueAfterExtended}
            onClick={onContinue}
          >
            {continueLabel}
          </Button>
        </>
      }
    >
      {!p ? (
        <p className="text-sm text-muted" role={preview.isError ? 'alert' : undefined}>
          {preview.isError ? errorMessage(preview.error, COMPLIANCE_ERRORS) : 'Loading…'}
        </p>
      ) : (
        <div className="flex flex-col gap-4" data-testid="change-preview">
          <p className="rounded-lg bg-info-soft p-3 text-sm text-info" data-testid="preview-scope">
            {p.recurrence
              ? `This occurrence only: the recurring deadline “${p.recurrence.name}” and its future occurrences keep their schedule.`
              : 'This deadline only: it is not part of a recurring deadline.'}
          </p>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-bold text-heading">Dates</h3>
            <ul className="flex flex-col gap-1.5 text-sm" data-testid="preview-dates">
              {p.dates.map((x) => (
                <li key={x.field} className="flex flex-wrap items-center gap-2">
                  <span className="w-36 text-text">{DATE_LABEL[x.field]}</span>
                  <span className="text-heading">
                    {x.change === 'STAYS' ? text(x.after) : `${text(x.before)} → ${text(x.after)}`}
                  </span>
                  <Badge tone={CHANGE[x.change].tone}>{CHANGE[x.change].label}</Badge>
                </li>
              ))}
            </ul>
            {p.dueAfterExtended ? (
              <p
                role="alert"
                className="rounded-lg bg-danger-soft p-3 text-sm text-danger"
                data-testid="preview-after-extended"
              >
                The new due date is after the extended filing date
                {p.remindersCountFrom.field === 'EXTENDED'
                  ? `, ${dayText(p.remindersCountFrom.on)}`
                  : ''}
                , so it cannot be saved. Go back and choose a date on or before it.
              </p>
            ) : null}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-bold text-heading">Reminders</h3>
            {p.reminders.length === 0 ? (
              <p className="text-sm text-muted">No reminders before or after.</p>
            ) : (
              <>
                <p className="text-sm text-text" data-testid="preview-reminders-from">
                  {p.remindersCountFrom.field === 'EXTENDED'
                    ? `Reminders count from the extended filing date, ${dayText(p.remindersCountFrom.on)}, which this change does not move.`
                    : `Reminders count from the due date, ${dayText(p.remindersCountFrom.on)}.`}
                </p>
                <ul className="flex flex-col gap-1.5 text-sm" data-testid="preview-reminders">
                  {p.reminders.map((r) => (
                    <li key={r.daysBefore} className="flex flex-wrap items-center gap-2">
                      <span className="w-36 text-text">
                        {r.daysBefore === 0
                          ? 'On the due day'
                          : `${r.daysBefore} ${r.daysBefore === 1 ? 'day' : 'days'} before`}
                      </span>
                      <span className="text-heading">
                        {r.change === 'STAYS'
                          ? text(r.after)
                          : `${text(r.before)} → ${text(r.after)}`}
                      </span>
                      <Badge tone={CHANGE[r.change].tone}>{CHANGE[r.change].label}</Badge>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-bold text-heading">Linked tasks</h3>
            {p.tasks.length === 0 ? (
              <p className="text-sm text-muted">No open tasks are linked.</p>
            ) : (
              <>
                <ul className="flex flex-col gap-1.5 text-sm" data-testid="preview-tasks">
                  {p.tasks.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-heading">{t.title}</span>
                      <span className="text-text">{text(t.dueOn)}</span>
                      <Badge tone="neutral">Keeps its date</Badge>
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-text">
                  {dueMoves
                    ? 'Next, choose which tasks move to the new due date. Any task you leave keeps its date.'
                    : 'The due date stays, so every task keeps its date.'}
                </p>
              </>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}

/** One setting of a recurring deadline before and after an edit. */
export interface SettingChange {
  label: string;
  before: string;
  after: string;
}

/**
 * Red-N4: before an edit of a recurring deadline is saved, its next dates now and after the change
 * and each reminder or task setting that changes. The deadlines it already made keep their dates,
 * tasks and reminders; only future occurrences follow. Save waits for the dates to load.
 */
export function RecurrenceChangePreviewDialog({
  before,
  after,
  settings,
  failure,
  onRetry,
  onBack,
  onContinue,
}: {
  /** The next dates, or undefined while they load. */
  before: string[] | undefined;
  after: string[] | undefined;
  settings: SettingChange[];
  /** Why the dates could not be loaded. */
  failure: string | undefined;
  onRetry: () => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  const ready = !failure && before !== undefined && after !== undefined;
  const list = (dates: string[], testId: string) =>
    dates.length === 0 ? (
      <p className="text-sm text-muted" data-testid={testId}>
        No dates.
      </p>
    ) : (
      <ol className="flex flex-col gap-1 text-sm text-heading" data-testid={testId}>
        {dates.map((d) => (
          <li key={d}>{dayText(d)}</li>
        ))}
      </ol>
    );
  return (
    <Modal
      open
      title="Review Schedule Change"
      subtitle="Nothing is saved until you continue."
      onClose={onBack}
      footer={
        <>
          <Button variant="secondary" onClick={onBack}>
            Back to Editing
          </Button>
          <Button data-testid="schedule-continue" disabled={!ready} onClick={onContinue}>
            Save Changes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="schedule-preview">
        <p className="rounded-lg bg-info-soft p-3 text-sm text-info">
          Future occurrences only: the deadlines already made keep their dates, tasks and reminders.
          Change one of them on its own page.
        </p>
        {ready ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-bold text-heading">Next dates now</h3>
              {list(before, 'schedule-before')}
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-bold text-heading">Next dates after saving</h3>
              {list(after, 'schedule-after')}
            </section>
          </div>
        ) : failure ? (
          <div className="flex flex-wrap items-center gap-3" data-testid="schedule-error">
            <p role="alert" className="text-sm text-danger">
              The next dates could not be loaded: {failure}
            </p>
            <Button variant="secondary" onClick={onRetry}>
              Try Again
            </Button>
          </div>
        ) : (
          <p role="status" className="text-sm text-muted">
            Loading the next dates…
          </p>
        )}
        {settings.length > 0 ? (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-bold text-heading">Reminders and tasks</h3>
            <ul className="flex flex-col gap-1.5 text-sm" data-testid="schedule-settings">
              {settings.map((x) => (
                <li key={x.label} className="flex flex-wrap items-center gap-2">
                  <span className="w-36 text-text">{x.label}</span>
                  <span className="min-w-0 text-heading">
                    {x.before} → {x.after}
                  </span>
                  <Badge tone={CHANGE.CHANGES.tone}>{CHANGE.CHANGES.label}</Badge>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
