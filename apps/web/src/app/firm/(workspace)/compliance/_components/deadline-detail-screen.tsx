'use client';

import { DOCUMENT_ERRORS } from '@firmivra/types';
import { Badge, Toast } from '@firmivra/ui';
import {
  ArrowCounterClockwise,
  ArrowLeft,
  Archive,
  CalendarPlus,
  CheckCircle,
  ClockCounterClockwise,
  Hourglass,
  ListChecks,
  ListMagnifyingGlass,
  PencilSimple,
  Prohibit,
  Spinner,
  UserSwitch,
  Warning,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { OriginLink } from '../../../../../components/origin-link';
import { ConfirmEventButton } from './confirm-event';
import { dueDateRows } from './due-dates';
import { DeadlineHeadline } from './deadline-headline';
import { RequireRole } from '../../../../../components/require-role';
import { api } from '../../../../../lib/api';
import { ORIGIN_PARAM, safeOrigin, withOrigin } from '../../../../../lib/origin';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import {
  COMPLIANCE_ERRORS,
  COMPLIANCE_KEY,
  PRIORITY_LABEL,
  PriorityPill,
  SOURCE_LABEL,
  StatusPill,
  TYPE_LABEL,
  dayText,
  quiet,
  shortName,
  stamp,
  subtle,
  timeText,
} from './compliance-shared';
import { DeadlineDialog, type SingleKind } from './deadline-dialogs';
import { DetailCard, Facts } from './detail-card';
import { FiscalYearCard } from './fiscal-year-card';
import { DeadlineTemplatesCard } from './deadline-templates';
import { RemindersCard } from './reminders-card';
import { TargetDateCard } from './target-date-card';

/** /compliance/[id]: one deadline: facts, the calendar rule behind it, reminders, tasks, documents. */
export function DeadlineDetailScreen({ id }: { id: string }) {
  const query = useApiQuery([...COMPLIANCE_KEY, 'deadline', id], () =>
    api.compliance.getDeadline(id),
  );
  const d = query.data;
  const overview = useApiQuery([...COMPLIANCE_KEY, 'deadline', id, 'overview'], () =>
    api.compliance.deadlineOverview(id),
  );
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [dialog, setDialog] = useState<SingleKind>();
  const options = { invalidate: [...COMPLIANCE_KEY] };
  const done = (text: string) => () => setMessage({ text, tone: 'success' });
  // CD-F06 (Octavia, Oct 28): a document opens as a download through the Documents module (a
  // short-lived link; a file still being scanned or blocked says so).
  const download = async (documentId: string, fileName: string) => {
    try {
      const link = await api.documents.download(documentId);
      const a = document.createElement('a');
      a.href = link.url;
      a.download = fileName;
      a.rel = 'noopener';
      a.click();
    } catch (e) {
      setMessage({ text: errorMessage(e, DOCUMENT_ERRORS), tone: 'error' });
    }
  };
  const fail = (e: unknown) =>
    setMessage({ text: errorMessage(e, COMPLIANCE_ERRORS), tone: 'error' });
  const start = useApiMutation(() => api.compliance.startDeadline(id), options);
  const wait = useApiMutation(() => api.compliance.waitOnClient(id), options);
  const reopen = useApiMutation(() => api.compliance.reopenDeadline(id), options);
  const archive = useApiMutation(() => api.compliance.archiveDeadline(id), options);
  const addTask = useApiMutation(() => api.compliance.addTask(id), options);
  const note = query.isPending ? 'Loading…' : 'This deadline is not available right now.';
  const open = d ? ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'].includes(d.status) : false;
  // CD-F01: the task this deadline's Create Task made (asking again returns it).
  const made = d?.tasks.find((t) => t.madeHere);
  const btn = subtle;
  // Opened from another page (Logs, a client, Tasks), SH1's bar above says where Back goes.
  const origin = safeOrigin(useSearchParams().get(ORIGIN_PARAM));
  // P08: Edit comes back here with that same way back, saved or cancelled.
  const editHref = origin
    ? withOrigin(`/compliance/${id}/edit`, withOrigin(`/compliance/${id}`, origin))
    : `/compliance/${id}/edit`;

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="deadline-detail">
      {origin ? null : (
        <Link
          href="/compliance"
          className="flex w-fit items-center gap-2 text-sm font-medium text-link"
        >
          <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Compliance &amp;
          Deadlines
        </Link>
      )}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-heading" data-testid="deadline-title">
            {d?.name ?? 'Deadline'}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-base text-muted">
            {d ? (
              <>
                <StatusPill status={d.displayStatus} />
                <PriorityPill priority={d.priority} />
                {d.client.displayName} · {TYPE_LABEL[d.type]}
                {d.archived ? <Badge tone="neutral">Archived</Badge> : null}
              </>
            ) : (
              note
            )}
          </p>
        </div>
        {d && !d.archived ? (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Deadline actions"
          >
            {open ? (
              <>
                {d.status !== 'IN_PROGRESS' ? (
                  <button
                    type="button"
                    className={btn}
                    onClick={() =>
                      start.mutate(undefined, {
                        onSuccess: done('Marked in progress.'),
                        onError: fail,
                      })
                    }
                  >
                    <Spinner aria-hidden weight="fill" className="size-4" /> In Progress
                  </button>
                ) : null}
                {d.status !== 'WAITING_ON_CLIENT' ? (
                  <button
                    type="button"
                    className={btn}
                    onClick={() =>
                      wait.mutate(undefined, {
                        onSuccess: done('Waiting on the client.'),
                        onError: fail,
                      })
                    }
                  >
                    <Hourglass aria-hidden weight="fill" className="size-4" /> Waiting on Client
                  </button>
                ) : null}
                <button type="button" className={btn} onClick={() => setDialog('complete')}>
                  <CheckCircle aria-hidden weight="fill" className="size-4" /> Complete
                </button>
                <button type="button" className={btn} onClick={() => setDialog('reassign')}>
                  <UserSwitch aria-hidden weight="fill" className="size-4" /> Reassign
                </button>
                <button type="button" className={btn} onClick={() => setDialog('extension')}>
                  <CalendarPlus aria-hidden weight="fill" className="size-4" /> File Extension
                </button>
                <button type="button" className={btn} onClick={() => setDialog('notApplicable')}>
                  <Prohibit aria-hidden weight="fill" className="size-4" /> Not Applicable
                </button>
              </>
            ) : (
              <button
                type="button"
                className={btn}
                onClick={() =>
                  reopen.mutate(undefined, { onSuccess: done('Deadline reopened.'), onError: fail })
                }
              >
                <ArrowCounterClockwise aria-hidden weight="bold" className="size-4" /> Reopen
              </button>
            )}
            <Link href={editHref} className={btn}>
              <PencilSimple aria-hidden weight="fill" className="size-4" /> Edit
            </Link>
            <button
              type="button"
              className={`${btn} text-danger`}
              onClick={() =>
                archive.mutate(undefined, { onSuccess: done('Deadline archived.'), onError: fail })
              }
            >
              <Archive aria-hidden weight="fill" className="size-4" /> Archive
            </button>
            {/* AU-F31 (#1264): the authority's confirmation of a completed deadline's filing,
                for the automations waiting on it. It never changes the deadline. */}
            {d.status === 'COMPLETED' ? (
              <ConfirmEventButton
                event="deadline.filing_confirmed"
                module="COMPLIANCE"
                recordId={d.id}
                occurrence={d.dueOn}
                what="this deadline's filing"
              />
            ) : null}
            {/* CD-F15 (Octavia, Oct 28): its own events in the module Logs, and every change in
                the firm's Audit Log (Owners and Admins). */}
            <OriginLink
              href={`/compliance/recurring/new?tab=logs&logq=${id}`}
              className={btn}
              data-testid="deadline-activity"
            >
              <ClockCounterClockwise aria-hidden weight="bold" className="size-4" /> Activity
            </OriginLink>
            <RequireRole roles={['OWNER', 'ADMIN']}>
              <Link
                href={`/audit-log?entityType=compliance_deadline&entityId=${id}`}
                className={btn}
                data-testid="deadline-audit"
              >
                <ListMagnifyingGlass aria-hidden weight="bold" className="size-4" /> Audit history
              </Link>
            </RequireRole>
          </div>
        ) : null}
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {d?.calendarStale ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning"
        >
          <Warning aria-hidden weight="fill" className="mt-0.5 size-4 shrink-0" />
          The calendar behind this date was verified a long time ago. Check the official source.
        </p>
      ) : null}
      {d ? (
        <DeadlineHeadline deadline={d} overview={overview.data} failed={overview.isError} />
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <DetailCard title="Details" testId="detail-facts">
          {d ? (
            <Facts
              rows={[
                ['Type', TYPE_LABEL[d.type]],
                ['Source', SOURCE_LABEL[d.source]],
                ['Agency', d.agency ?? '—'],
                [
                  'Jurisdiction',
                  d.jurisdiction
                    ? d.jurisdiction.charAt(0) + d.jurisdiction.slice(1).toLowerCase()
                    : '—',
                ],
                ['State', d.state ?? '—'],
                ['Related form', d.relatedForm ?? '—'],
                ['Entity type', d.entityType ?? '—'],
                ['Tax year', d.taxYear ? String(d.taxYear) : '—'],
                ['Filing period', d.filingPeriod ?? '—'],
                ['Assigned to', d.assignedTo ? shortName(d.assignedTo.name) : 'Unassigned'],
                ['Priority', PRIORITY_LABEL[d.priority]],
                ['Client visible', d.clientVisible ? 'Yes' : 'No'],
                ['Description', d.description ?? '—'],
              ]}
            />
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </DetailCard>
        <DetailCard title="Dates" testId="detail-dates">
          {d ? (
            <>
              <Facts
                rows={[
                  [
                    'Due date',
                    `${dayText(d.dueOn)}${d.dueTime ? ` at ${timeText(d.dueTime)}` : ''}`,
                  ],
                  // Compliance Review 3, D05: the four due dates, each labelled on its own.
                  ...(overview.data
                    ? dueDateRows(overview.data.dueDates)
                    : ([
                        [
                          'Original due date',
                          overview.isError ? 'Not available right now.' : 'Loading…',
                        ],
                      ] as [string, ReactNode][])),
                  ['Days until due', String(d.daysUntilDue)],
                  ...(d.status === 'COMPLETED'
                    ? ([
                        ['Filed on', d.filedOn ? dayText(d.filedOn) : '—'],
                        ['Confirmation', d.confirmationNumber ?? '—'],
                        [
                          'Completed',
                          d.completedAt
                            ? `${stamp(d.completedAt)}${d.completedBy ? ` by ${shortName(d.completedBy.name)}` : ''}`
                            : '—',
                        ],
                      ] as [string, ReactNode][])
                    : open && (d.filedOn || d.confirmationNumber)
                      ? // Compliance Review 3, R06: reopened, the filing record it kept, with its values.
                        ([
                          ['Filed on (kept)', d.filedOn ? dayText(d.filedOn) : '—'],
                          ['Confirmation (kept)', d.confirmationNumber ?? '—'],
                        ] as [string, ReactNode][])
                      : []),
                  ...(d.status === 'NOT_APPLICABLE'
                    ? ([['Not applicable because', d.notApplicableReason ?? '—']] as [
                        string,
                        ReactNode,
                      ][])
                    : d.notApplicableReason
                      ? // CD-Y09 (Octavia, Oct 28): reopened, the reason it was set aside stays in view.
                        ([['Earlier not applicable because', d.notApplicableReason]] as [
                          string,
                          ReactNode,
                        ][])
                      : []),
                ]}
              />
              {open && (d.filedOn || d.confirmationNumber) ? (
                <p
                  className="mt-3 rounded-lg bg-canvas p-3 text-sm text-text"
                  data-testid="detail-retained"
                >
                  Reopened: the filing record from the earlier completion was kept
                  {d.filedOn ? ` (filed on ${dayText(d.filedOn)}` : ' ('}
                  {d.filedOn && d.confirmationNumber ? ', ' : ''}
                  {d.confirmationNumber ? `confirmation ${d.confirmationNumber}` : ''}). It is
                  replaced when the deadline is completed again.
                </p>
              ) : null}
              {d.dueOverridden ? (
                <p className="mt-3 rounded-lg bg-info-soft p-3 text-sm text-info">
                  The date was changed from the statutory date. Reason: {d.dueOverrideReason}
                </p>
              ) : null}
            </>
          ) : (
            <p className={quiet}>{note}</p>
          )}
        </DetailCard>
        <DetailCard title="Calendar Source" testId="detail-source">
          {d?.calendarEntry ? (
            <Facts
              rows={[
                ['Entry', d.calendarEntry.name],
                ['Calendar', `${d.calendarEntry.calendarName} (v${d.calendarEntry.version})`],
                ['Authority', d.calendarEntry.authority],
                ['Effective year', String(d.calendarEntry.effectiveYear)],
                [
                  'Last verified',
                  d.calendarEntry.verifiedAt
                    ? dayText(d.calendarEntry.verifiedAt.slice(0, 10))
                    : 'Needs Verification',
                ],
                [
                  'Official source',
                  <a
                    key="u"
                    href={d.calendarEntry.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-link underline"
                  >
                    {d.calendarEntry.sourceUrl}
                  </a>,
                ],
                ...(d.applicabilityReason
                  ? ([['Why it applies', d.applicabilityReason]] as [string, ReactNode][])
                  : []),
              ]}
            />
          ) : (
            <p className={quiet} data-testid="source-note">
              {/* CD-Y07 (Octavia, Oct 28): a Government date typed by hand has no source, year or
                  verified date on file, so it says so instead of passing for checked law. */}
              {!d
                ? note
                : d.source === 'GOVERNMENT' || d.source === 'IMPORTED'
                  ? 'Needs Verification: this date was entered by hand, with no official source, effective year or verified date on file. Check it against the authority before relying on it.'
                  : 'This deadline was not made from a government calendar.'}
            </p>
          )}
        </DetailCard>
        <RemindersCard
          deadline={d}
          open={open}
          note={note}
          onEdit={() => setDialog('reminders')}
          onDone={(text) => setMessage({ text, tone: 'success' })}
          onError={fail}
        />
        {/* Templates Review 3 M16: the firm's own words for this deadline, while it is open. */}
        {d && open && !d.archived ? <DeadlineTemplatesCard deadline={d} onDone={done} /> : null}
        {/* Compliance Review 3, D01: the firm's target date and the schedule behind it. */}
        {d && !overview.isPending ? (
          <TargetDateCard
            deadlineId={d.id}
            clientId={d.client.id}
            internal={overview.data?.internalTarget ?? null}
          />
        ) : null}
        {d ? <FiscalYearCard clientId={d.client.id} onSaved={done('Fiscal year saved.')} /> : null}
        <div id="related" className="grid min-w-0 gap-4 lg:col-span-2 lg:grid-cols-3">
          <DetailCard title="Tasks" testId="detail-tasks">
            {d && d.tasks.length > 0 ? (
              <ul className="flex flex-col gap-2 text-sm">
                {d.tasks.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2">
                    <Link
                      href={`/tasks/${t.id}`}
                      className="min-w-0 truncate font-medium text-heading hover:underline"
                    >
                      {t.title}
                    </Link>
                    <Badge tone={t.status === 'DONE' ? 'success' : 'info'}>
                      {t.status === 'DONE' ? 'Done' : 'Open'}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={quiet}>{d ? 'No tasks are linked.' : note}</p>
            )}
            {/* CD-F01: one task per deadline; once made, View Task opens it, and the action
                waits while a request runs. */}
            {d && made ? (
              <Link href={`/tasks/${made.id}`} className={`${btn} mt-3`}>
                <ListChecks aria-hidden weight="fill" className="size-4" /> View Task
              </Link>
            ) : d && open ? (
              <button
                type="button"
                className={`${btn} mt-3`}
                disabled={addTask.isPending}
                aria-busy={addTask.isPending}
                onClick={() =>
                  addTask.mutate(undefined, { onSuccess: done('Task created.'), onError: fail })
                }
              >
                <ListChecks aria-hidden weight="fill" className="size-4" />{' '}
                {addTask.isPending ? 'Creating Task…' : 'Create Task'}
              </button>
            ) : null}
          </DetailCard>
          <DetailCard title="Documents" testId="detail-documents">
            {d && d.documents.length > 0 ? (
              <ul className="flex flex-col gap-2 text-sm text-heading">
                {d.documents.map((x) => (
                  <li key={x.documentId} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{x.fileName}</span>
                    <span className="flex shrink-0 items-center gap-3 text-xs text-muted">
                      {stamp(x.addedAt)}
                      <button
                        type="button"
                        className="font-medium text-link underline"
                        data-testid="document-download"
                        onClick={() => void download(x.documentId, x.fileName)}
                      >
                        Download
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={quiet}>{d ? 'No documents are added.' : note}</p>
            )}
            {d ? (
              <p className="mt-3 text-sm">
                <Link href={editHref} className="text-link underline">
                  Change related items
                </Link>
              </p>
            ) : null}
          </DetailCard>
          <DetailCard title="Related Deadlines" testId="detail-links">
            {d && d.relatedDeadlines.length > 0 ? (
              <ul className="flex flex-col gap-2 text-sm">
                {d.relatedDeadlines.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <Link
                      href={`/compliance/${r.id}`}
                      className="min-w-0 truncate font-medium text-heading hover:underline"
                    >
                      {r.name}
                    </Link>
                    <span className="shrink-0 text-muted">{dayText(r.dueOn)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={quiet}>{d ? 'No related deadlines.' : note}</p>
            )}
          </DetailCard>
        </div>
        <div className="grid min-w-0 gap-4 lg:col-span-2 lg:grid-cols-2">
          <DetailCard title="Internal Notes" testId="detail-internal">
            <p className={d?.internalNotes ? 'text-sm whitespace-pre-wrap text-heading' : quiet}>
              {d ? (d.internalNotes ?? 'No internal notes.') : note}
            </p>
          </DetailCard>
          <DetailCard title="Client-Facing Notes" testId="detail-client-notes">
            <p className={d?.clientNotes ? 'text-sm whitespace-pre-wrap text-heading' : quiet}>
              {d ? (d.clientNotes ?? 'No client-facing notes.') : note}
            </p>
          </DetailCard>
        </div>
      </div>
      {d && dialog ? (
        <DeadlineDialog
          kind={dialog}
          deadline={d}
          reminders={d.reminders}
          onClose={() => setDialog(undefined)}
          onDone={(text) => {
            setDialog(undefined);
            setMessage({ text, tone: 'success' });
          }}
        />
      ) : null}
    </div>
  );
}
