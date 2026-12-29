'use client';

import type {
  IntegrationConnectionDetail,
  IntegrationSyncRun,
  IntegrationSyncRunDetail,
  IntegrationSyncRunStatus,
} from '@firmivra/types';
import { Badge, Button, Card, Drawer, HelpTip, Pagination, Select } from '@firmivra/ui';
import { useSearchParams } from 'next/navigation';
import {
  ArrowsClockwise,
  CheckCircle,
  Clock,
  WarningCircle,
  type Icon,
} from '@phosphor-icons/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../../lib/query';
import {
  EmptyLine,
  FIRM_COMPANY_LABEL,
  formatDate,
  hasClientCompanies,
  INTEGRATION_ERROR_TEXTS,
  ranAt,
  shortTime,
  syncBlockedReason,
} from '../../_components/manage-integration-shared';
import { integrationError, ManageShell, Notice } from '../../_components/manage-shell';

/**
 * Sync History (the spec: result, time, record count and status of every run; a failed run opens
 * useful error details). Filters by result, object and who started it; `?status=FAILED` opens it
 * filtered (Troubleshooting links here). A run opens its detail with the provider's guidance and,
 * when records failed, Retry failed records (Integrations Review 3 R11).
 */

const PAGE_SIZE = 20;
const STATUSES: IntegrationSyncRunStatus[] = [
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'PARTIAL',
  'FAILED',
];
const STATUS_LABELS: Record<IntegrationSyncRunStatus, string> = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  SUCCEEDED: 'Succeeded',
  PARTIAL: 'Partial',
  FAILED: 'Failed',
};
const STATUS_TONES = {
  QUEUED: 'neutral',
  RUNNING: 'info',
  SUCCEEDED: 'success',
  PARTIAL: 'warning',
  FAILED: 'danger',
} as const;
type Started = '' | 'true' | 'false';

/** The Overview's Recent Sync Activity marks: a green check, a warning, a clock. */
const RESULT_MARKS: Record<IntegrationSyncRunStatus, { icon: Icon; tone: string }> = {
  QUEUED: { icon: Clock, tone: 'text-muted' },
  RUNNING: { icon: ArrowsClockwise, tone: 'text-info' },
  SUCCEEDED: { icon: CheckCircle, tone: 'text-success' },
  PARTIAL: { icon: WarningCircle, tone: 'text-warning' },
  FAILED: { icon: WarningCircle, tone: 'text-danger' },
};

function RunResult({ status }: { status: IntegrationSyncRunStatus }) {
  const { icon: Mark, tone } = RESULT_MARKS[status];
  return (
    <span className={`flex items-center gap-2 font-medium whitespace-nowrap ${tone}`}>
      <Mark aria-hidden weight="fill" className="size-5 shrink-0" />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function RunStatus({ status }: { status: IntegrationSyncRunStatus }) {
  return (
    <Badge tone={STATUS_TONES[status]} dot>
      {STATUS_LABELS[status]}
    </Badge>
  );
}

const duration = (run: IntegrationSyncRun) => {
  if (!run.startedAt || !run.finishedAt) return '—';
  const seconds = Math.max(0, (Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000);
  return seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;
};

export function SyncHistoryTab({ integrationId }: { integrationId: string }) {
  return (
    <ManageShell integrationId={integrationId} current="/sync-history" testId="sync-history-tab">
      {(detail) => <History integrationId={integrationId} detail={detail} />}
    </ManageShell>
  );
}

function History({
  integrationId,
  detail,
}: {
  integrationId: string;
  detail: IntegrationConnectionDetail | null;
}) {
  const params = useSearchParams();
  const [status, setStatus] = useState<IntegrationSyncRunStatus | ''>(
    () => STATUSES.find((s) => s === params.get('status')) ?? '',
  );
  const [entity, setEntity] = useState('');
  const [started, setStarted] = useState<Started>('');
  const [page, setPage] = useState(1);
  const [runId, setRunId] = useState<string | null>(null);
  // I-R2-05: the page shown stays while another filter loads, so the Object choices (every object
  // the runs have, `entities`) never lose the one chosen.
  const query = useQuery({
    queryKey: ['integrations', 'history', integrationId, status, entity, started, page],
    queryFn: () =>
      api.integrations.history(integrationId, {
        ...(status ? { status } : {}),
        ...(entity ? { entity } : {}),
        ...(started ? { manual: started === 'true' } : {}),
        page,
        pageSize: PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  const seen = data?.entities ?? [];
  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtered = !!(status || entity || started);
  // Integrations Review 3 (R06): an accounting provider's runs say whose books they update (the
  // firm's own company; client companies sync from their clients' Bookkeeping).
  const company =
    detail && hasClientCompanies(detail.provider.provider) ? FIRM_COMPANY_LABEL : null;
  const reset = (apply: () => void) => {
    apply();
    setPage(1);
  };

  return (
    <Card data-testid="sync-history" className="flex min-w-0 flex-col gap-4 p-5!">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-heading">Sync History</h2>
          <HelpTip topic="Sync history">
            Every sync, newest first: what ran, when it ran, how many records moved and any errors.
            Open a failed run to see what to do.
          </HelpTip>
          <p className="text-sm text-muted">Every sync, test and webhook run, newest first.</p>
        </div>
        <div className="grid w-full gap-2 sm:grid-cols-3 lg:w-auto">
          <Select
            label="Result"
            hideLabel
            value={status}
            onChange={(event) =>
              reset(() => setStatus(STATUSES.find((s) => s === event.target.value) ?? ''))
            }
            options={[
              { value: '', label: 'All results' },
              ...STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] })),
            ]}
          />
          <Select
            label="Object"
            hideLabel
            value={entity}
            onChange={(event) => reset(() => setEntity(event.target.value))}
            options={[
              { value: '', label: 'All objects' },
              // I-R2-05: the provider's objects and any object its past runs have.
              ...[...(detail?.provider.entities ?? []), ...seen]
                .filter((e, i, all) => all.findIndex((x) => x.key === e.key) === i)
                .map((e) => ({ value: e.key, label: e.label })),
              { value: 'test', label: 'Connection tests' },
              { value: 'webhook', label: 'Webhooks' },
            ]}
          />
          <Select
            label="Started by"
            hideLabel
            value={started}
            onChange={(event) =>
              reset(() =>
                setStarted(
                  event.target.value === 'true' || event.target.value === 'false'
                    ? event.target.value
                    : '',
                ),
              )
            }
            options={[
              { value: '', label: 'Manual and scheduled' },
              { value: 'true', label: 'Manual only' },
              { value: 'false', label: 'Scheduled only' },
            ]}
          />
        </div>
      </div>

      {query.isError ? (
        <Notice tone="error" onRetry={() => void query.refetch()}>
          {integrationError(query.error)}
        </Notice>
      ) : !data ? (
        <EmptyLine>Sync runs show when they load.</EmptyLine>
      ) : !data.items.length ? (
        <div className="flex flex-col items-start gap-3 py-2">
          <EmptyLine>
            {filtered ? 'No runs match these filters.' : 'No syncs have run yet.'}
          </EmptyLine>
          {filtered ? (
            <Button
              variant="secondary"
              onClick={() =>
                reset(() => {
                  setStatus('');
                  setEntity('');
                  setStarted('');
                })
              }
            >
              Clear Filters
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="relative w-full max-w-full min-w-0 overflow-x-auto rounded-control border border-divider">
          <table className="w-full min-w-[44rem] text-sm">
            <caption className="sr-only">Sync runs</caption>
            <thead>
              <tr className="bg-table-head text-left text-xs text-heading">
                {[
                  'Time',
                  'Object',
                  ...(company ? ['Company'] : []),
                  'Started by',
                  'Result',
                  'Records',
                  'Failed',
                  'Duration',
                  '',
                ].map((label) => (
                  <th key={label || 'actions'} scope="col" className="px-3 py-2 font-semibold">
                    {label || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-divider">
              {data.items.map((run) => (
                // A failed run is the pink row of the Overview's Recent Sync Activity.
                <tr key={run.id} className={run.status === 'FAILED' ? 'bg-danger-soft' : undefined}>
                  <td className="px-3 py-2 whitespace-nowrap text-heading">
                    {/* I-R2-04: when it ran (its start), as the drawer and the Overview say. */}
                    <time dateTime={ranAt(run)} title={formatDate(ranAt(run))}>
                      {shortTime(ranAt(run))}
                    </time>
                  </td>
                  <td className="px-3 py-2 text-heading">{run.entityLabel}</td>
                  {company ? <td className="px-3 py-2 text-text">{company}</td> : null}
                  <td className="px-3 py-2 text-text">
                    {run.manual ? (run.requestedBy?.name ?? 'Manual') : 'Scheduled'}
                  </td>
                  <td className="px-3 py-2">
                    <RunResult status={run.status} />
                  </td>
                  <td className="px-3 py-2 text-text">{run.recordCount}</td>
                  <td className={`px-3 py-2 ${run.failedCount ? 'text-danger' : 'text-text'}`}>
                    {run.failedCount}
                  </td>
                  <td className="px-3 py-2 text-text">{duration(run)}</td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      variant="secondary"
                      className="min-h-9! border-action! px-4! py-1! text-action!"
                      onClick={() => setRunId(run.id)}
                    >
                      View<span className="sr-only"> {run.entityLabel} run</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.total > 0 ? (
        <Pagination
          page={data.page}
          pageCount={pageCount}
          onPage={setPage}
          summary={`Showing ${(data.page - 1) * data.pageSize + 1} – ${Math.min(data.page * data.pageSize, data.total)} of ${data.total} runs`}
        />
      ) : null}

      {runId ? (
        <RunDrawer
          integrationId={integrationId}
          runId={runId}
          company={company}
          detail={detail}
          onOpenRun={setRunId}
          onClose={() => setRunId(null)}
        />
      ) : null}
    </Card>
  );
}

function RunDrawer({
  integrationId,
  runId,
  company,
  detail,
  onOpenRun,
  onClose,
}: {
  integrationId: string;
  runId: string;
  /** R06: whose books the run updates, for an accounting provider; else null. */
  company: string | null;
  detail: IntegrationConnectionDetail | null;
  onOpenRun: (runId: string) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['integrations', 'run', integrationId, runId],
    queryFn: () => api.integrations.run(integrationId, runId),
    // A run that is still going is followed until it finishes.
    refetchInterval: ({ state }) => (state.data && unfinished(state.data) ? 2_000 : false),
  });
  const run = query.data;
  const retry = useApiMutation((id: string) => api.integrations.retryFailed(integrationId, id), {
    invalidate: ['integrations'],
    // The retry is a run of its own: show its progress and result.
    onSuccess: (started) => onOpenRun(started.id),
  });
  // The button turns off a moment after a click: a double click still sends one retry.
  const sendingRef = useRef(false);
  const retryRun = (id: string) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    retry.mutate(id, {
      onSettled: () => {
        sendingRef.current = false;
      },
    });
  };
  const isRetry = !!run?.retryOfRunId || retry.data?.id === runId;
  // Once the retry shown here finishes, the list behind it and the connection's status follow.
  const finishedRetry = retry.data?.id === runId && !!run && !unfinished(run);
  useEffect(() => {
    if (!finishedRetry) return;
    void client.invalidateQueries({ queryKey: ['integrations', 'history', integrationId] });
    void client.invalidateQueries({ queryKey: ['integrations', 'connection', integrationId] });
  }, [client, finishedRetry, integrationId]);
  return (
    <Drawer
      open
      title={run ? `${run.entityLabel} run` : 'Sync run'}
      subtitle={run ? formatDate(ranAt(run)) : undefined}
      onClose={onClose}
    >
      {query.isError ? (
        <Notice tone="error" onRetry={() => void query.refetch()}>
          {integrationError(query.error)}
        </Notice>
      ) : !run ? (
        <EmptyLine>The run shows when it loads.</EmptyLine>
      ) : (
        <div data-testid="run-detail" className="flex flex-col gap-4 text-sm">
          <RunStatus status={run.status} />
          {isRetry ? <RetryResult run={run} /> : null}
          <dl className="grid grid-cols-2 gap-3">
            {[
              ...(company ? [['Company', company]] : []),
              ['Started by', run.manual ? (run.requestedBy?.name ?? 'Manual') : 'Scheduled'],
              ['Records', String(run.recordCount)],
              ['Failed', String(run.failedCount)],
              ['Duration', duration(run)],
              ['Started', formatDate(run.startedAt)],
              ['Finished', formatDate(run.finishedAt)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="font-medium text-heading">{value}</dd>
              </div>
            ))}
          </dl>
          {run.errorMessage ? (
            <div className="rounded-control bg-danger-soft px-3 py-2 text-danger">
              <p className="font-medium">{run.errorMessage}</p>
              {run.errorCode ? <p className="font-mono text-xs">{run.errorCode}</p> : null}
            </div>
          ) : null}
          {run.guidance.length ? (
            <div>
              <h3 className="font-semibold text-heading">What to do</h3>
              <ol className="mt-1 list-decimal space-y-1 pl-5 text-text">
                {run.guidance.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ) : null}
          {run.failedCount ? (
            <FailedRecords
              run={run}
              detail={detail}
              busy={retry.isPending}
              error={retry.isError && retry.variables === run.id ? retry.error : null}
              onRetry={() => retryRun(run.id)}
            />
          ) : null}
        </div>
      )}
    </Drawer>
  );
}

const unfinished = (run: IntegrationSyncRun) => run.status === 'QUEUED' || run.status === 'RUNNING';
const recordsText = (count: number) => `${count} ${count === 1 ? 'record' : 'records'}`;

/** R11: what a retry did, in one line. */
function RetryResult({ run }: { run: IntegrationSyncRunDetail }) {
  const sent = run.recordCount - run.failedCount;
  const [tone, text] = unfinished(run)
    ? ['bg-info-soft text-info', 'Retrying the failed records of the earlier run…']
    : run.status === 'FAILED'
      ? [
          'bg-danger-soft text-danger',
          'The retry did not go through. The failed records are still waiting: retry them from the earlier run.',
        ]
      : run.failedCount === 0
        ? ['bg-success-soft text-success', `Retry finished: ${recordsText(sent)} synced.`]
        : [
            'bg-warning-soft text-warning',
            `Retry finished: ${sent} of ${recordsText(run.recordCount)} synced, ${run.failedCount} failed again.`,
          ];
  return (
    <p role="status" data-testid="retry-result" className={`rounded-control px-3 py-2 ${tone}`}>
      {text}
    </p>
  );
}

/**
 * Integrations Review 3 (R11): why records failed, and Retry failed records, which sends only
 * those again. Where that is not possible, it says why.
 */
function FailedRecords({
  run,
  detail,
  busy,
  error,
  onRetry,
}: {
  run: IntegrationSyncRunDetail;
  detail: IntegrationConnectionDetail | null;
  busy: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  const provider = detail?.provider.name ?? 'This provider';
  const available = run.retry?.state === 'AVAILABLE';
  const blocked =
    syncBlockedReason(detail?.status) ??
    (detail?.syncing ? 'A sync is running. Wait for it to finish, then retry.' : null);
  const note = !run.retry
    ? null
    : {
        AVAILABLE: `Sends only the ${recordsText(run.retry.records)} that failed. Records that already synced are not sent again.`,
        DONE: 'Every failed record of this run was retried or has synced since.',
        NOT_SUPPORTED: `${provider} can't retry failed records on their own yet.`,
        NOT_LISTED:
          "This run kept no list of its failed records, so they can't be retried on their own.",
        RECONNECTED:
          "The integration was reconnected after this run, so its records can't be retried on their own. Use Sync Now instead.",
      }[run.retry.state];
  return (
    <section aria-labelledby="failed-records" data-testid="failed-records">
      <h3 id="failed-records" className="font-semibold text-heading">
        Failed records
      </h3>
      {run.failures.length ? (
        <ul className="mt-1 divide-y divide-divider">
          {run.failures.map((failure) => (
            <li key={failure.message} className="flex justify-between gap-3 py-1.5">
              <span className="text-text">{failure.message}</span>
              <span className="font-medium text-heading">{failure.count}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {note ? <p className="mt-2 text-muted">{note}</p> : null}
      {available && detail?.canManage ? (
        <div className="mt-3 flex flex-col items-start gap-2">
          <Button
            disabled={busy || !!blocked}
            aria-describedby={blocked ? 'retry-blocked' : undefined}
            onClick={onRetry}
          >
            {busy ? 'Retrying…' : 'Retry failed records'}
          </Button>
          {blocked ? (
            <p id="retry-blocked" className="text-muted">
              {blocked}
            </p>
          ) : null}
        </div>
      ) : available && detail ? (
        <p className="mt-2 text-muted">Only someone who can manage integrations can retry them.</p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-danger">
          {errorMessage(error, {
            ...INTEGRATION_ERROR_TEXTS,
            NOT_SUPPORTED: `${provider} can't retry failed records on their own yet.`,
            INVALID_CONFIGURATION: `${run.entityLabel} is switched off for this connection. Switch it on in Sync Settings first.`,
          })}
        </p>
      ) : null}
    </section>
  );
}
