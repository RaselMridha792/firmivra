'use client';

import type {
  ReportDeliveryRow,
  ReportRunHistoryRow,
  ReportRunOutcome,
  ReportScheduleRow,
} from '@firmivra/types';
import { Badge, Button, Modal, Pagination } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import type { Notice } from './report-dialogs';
import { RP_ERRORS, RP_KEY, linkBtn, useReportTime } from './reports-shared';
import { downloadRun } from './run-download';

type Tone = 'success' | 'danger' | 'neutral' | 'info';
/** Reports Review 3 row 02: "Sent" is never called delivered; nothing confirmed it arrived. */
export const OUTCOMES: Record<ReportRunOutcome, { label: string; tone: Tone }> = {
  QUEUED: { label: 'Queued', tone: 'info' },
  SENT: { label: 'Sent', tone: 'neutral' },
  DELIVERED: { label: 'Delivered', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  CANCELED: { label: 'Canceled', tone: 'neutral' },
  NOT_SENT: { label: 'Made, not sent', tone: 'neutral' },
};
const CHANNEL = { EMAIL: 'Email', IN_APP: 'In-app notice' } as const;

/** Making the report, in its own words: never mixed up with delivering it. */
function madeText(r: ReportRunHistoryRow, timeText: (iso: string) => string): string {
  if (r.runId === null) return 'Not made yet. This is the next run.';
  if (r.status === 'CANCELED')
    return `Canceled${r.canceledBy ? ` by ${r.canceledBy.name}` : ''}${r.finishedAt ? ` on ${timeText(r.finishedAt)}` : ''}. The report was not made.`;
  if (r.status === 'FAILED') return `The report was not made. ${r.reason ?? ''}`.trim();
  if (r.status === 'SUCCEEDED') return `Report made ${r.finishedAt ? timeText(r.finishedAt) : ''}.`;
  return 'The report is being made.';
}

const deliveryText = (d: ReportDeliveryRow, timeText: (iso: string) => string) =>
  d.status === 'QUEUED'
    ? 'Waiting to be sent'
    : d.status === 'SENT'
      ? `Sent ${timeText(d.at)}. Delivery is not confirmed.`
      : `${OUTCOMES[d.status].label} ${timeText(d.at)}`;

/**
 * A schedule's run history (rows 02 and 03): the next run, which can be canceled until it starts,
 * then every earlier one with its time, how it was made and what became of each delivery.
 */
export function ScheduleHistoryDialog({
  schedule,
  onClose,
  onNotice,
}: {
  schedule: Pick<ReportScheduleRow, 'id' | 'name'>;
  onClose: () => void;
  onNotice: Notice;
}) {
  const qc = useQueryClient();
  const timeText = useReportTime();
  const [page, setPage] = useState(1);
  const [canceling, setCanceling] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const history = useApiQuery([...RP_KEY, 'schedule-runs', schedule.id, page], () =>
    api.reports.scheduleRuns(schedule.id, { page }),
  );
  const items = history.data?.items ?? [];
  const pages = Math.max(1, Math.ceil((history.data?.total ?? 0) / (history.data?.pageSize ?? 10)));
  const cancel = async (scheduledFor: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await api.reports.cancelScheduleRun(schedule.id, { scheduledFor });
      onNotice('Run canceled. Later runs stay as scheduled.', 'success');
    } catch (e) {
      setError(errorMessage(e, RP_ERRORS));
    }
    // Either way what is shown may have changed: a refused one just started.
    setCanceling(undefined);
    await qc.invalidateQueries({ queryKey: [...RP_KEY] });
    setBusy(false);
  };
  const download = async (runId: string, format: ReportRunHistoryRow['formats'][number]) => {
    setError(undefined);
    try {
      await downloadRun(runId, format);
    } catch (e) {
      setError(errorMessage(e, RP_ERRORS));
    }
  };
  return (
    <Modal
      open
      title="Run History"
      subtitle={schedule.name}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3" data-testid="run-history">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {history.isPending ? (
          <p role="status" className="text-sm text-muted">
            Loading the run history…
          </p>
        ) : history.isError ? (
          <p role="alert" className="text-sm text-danger">
            The run history could not be loaded. Close this and try again.
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">
            This schedule has not run yet, and it is paused. Resume it to plan the next run.
          </p>
        ) : (
          <ul aria-label="Runs">
            {items.map((r) => {
              const o = OUTCOMES[r.outcome];
              const at = r.scheduledFor ?? r.createdAt;
              return (
                <li
                  key={r.runId ?? 'next'}
                  className="flex flex-col gap-1.5 border-t border-divider py-3 first:border-t-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-heading">
                      {at ? timeText(at) : ''}
                      {r.scheduledFor ? '' : ' (Run Now)'}
                    </span>
                    <Badge tone={o.tone}>{o.label}</Badge>
                  </div>
                  <p className="text-sm text-text">{madeText(r, timeText)}</p>
                  {r.deliveries.length > 0 ? (
                    <ul aria-label="Deliveries" className="flex flex-col gap-1 text-sm text-muted">
                      {r.deliveries.map((d) => (
                        <li key={`${d.recipient.userId}-${d.channel}`}>
                          <span className="font-medium text-heading">{d.recipient.name}</span>,{' '}
                          {CHANNEL[d.channel]}: {deliveryText(d, timeText)}
                          {d.reason ? <span className="block text-danger">{d.reason}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {r.runId && r.formats.length > 0 ? (
                    <div className="flex flex-wrap gap-3">
                      {r.formats.map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={linkBtn}
                          onClick={() => void download(r.runId!, f)}
                        >
                          Download {f === 'XLSX' ? 'Excel' : f}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {r.canCancel && r.scheduledFor ? (
                    canceling === r.scheduledFor ? (
                      <div className="flex flex-col gap-2 rounded-control bg-canvas p-3 text-sm text-text">
                        <p>
                          Cancel this run only? The report and the schedule stay, and the run after
                          it goes ahead.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setCanceling(undefined)}
                          >
                            Keep Run
                          </Button>
                          <Button disabled={busy} onClick={() => void cancel(r.scheduledFor!)}>
                            Cancel Run
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={`${linkBtn} self-start`}
                        onClick={() => setCanceling(r.scheduledFor!)}
                      >
                        Cancel This Run
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 ? (
          <Pagination
            page={page}
            onPage={setPage}
            pageCount={pages}
            hasNext={page < pages}
            summary={`${history.data?.total ?? 0} runs`}
          />
        ) : null}
      </div>
    </Modal>
  );
}
