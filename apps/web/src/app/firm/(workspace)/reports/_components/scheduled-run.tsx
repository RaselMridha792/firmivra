'use client';

import { EmptyState, Skeleton } from '@firmivra/ui';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { withDates } from './report-dates';
import {
  RP_ERRORS,
  RP_KEY,
  card,
  outlined,
  primary,
  rangeText,
  useReportTime,
} from './reports-shared';
import { downloadRun } from './run-download';

/**
 * Where a scheduled report's notice and email open (Reports Review 3 row 02): what was made and
 * for which dates. The report itself opens under the reader's own access, so its numbers are the
 * ones they may see; the file is only for who scheduled it, Owners and Admins.
 */
export function ScheduledRun({ runId }: { runId: string }) {
  const timeText = useReportTime();
  const run = useApiQuery([...RP_KEY, 'run', runId], () => api.reports.runStatus(runId));
  const [error, setError] = useState<string>();
  const r = run.data;
  const key = r?.savedReportId ?? r?.systemKey;
  const range = r?.rangeFrom && r.rangeTo ? { from: r.rangeFrom, to: r.rangeTo } : null;
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="scheduled-run">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-link">
        <Link href="/reports">Reports</Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">Scheduled Report</span>
      </nav>
      {run.isPending ? (
        <div className={card} role="status" aria-label="Loading the scheduled report">
          <Skeleton className="w-1/2" />
        </div>
      ) : !r || !key ? (
        <EmptyState
          title="This scheduled report is not available"
          description="It was removed, or it was not sent to you."
          action={
            <Link href="/reports" className={outlined}>
              Back to Reports
            </Link>
          }
        />
      ) : (
        <section className={`${card} flex flex-col gap-3`} aria-label="Scheduled report">
          <h1 className="font-display text-3xl font-bold text-heading">{r.title}</h1>
          <p className="text-sm text-text">
            {range ? `Dates: ${rangeText(range)}. ` : ''}
            {r.ready && r.finishedAt
              ? `Made ${timeText(r.finishedAt)}.`
              : 'This report was not made.'}
          </p>
          <p className="text-sm text-muted">
            The report opens with today’s data for these dates, showing only what your role can see.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link
              href={
                range
                  ? withDates(`/reports/${key}`, { rule: 'FIXED', ...range })
                  : `/reports/${key}`
              }
              className={primary}
            >
              Open Report
            </Link>
            {r.canDownload
              ? r.formats.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={outlined}
                    onClick={() => {
                      setError(undefined);
                      downloadRun(runId, f).catch((e: unknown) =>
                        setError(errorMessage(e, RP_ERRORS)),
                      );
                    }}
                  >
                    Download {f === 'XLSX' ? 'Excel' : f}
                  </button>
                ))
              : null}
          </div>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
        </section>
      )}
    </div>
  );
}
