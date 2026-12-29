'use client';

import type { PayrollReport, PayrollRun, PayrollRunLine } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { DownloadSimple, Package } from '@phosphor-icons/react';
import { useState } from 'react';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { usePayrollApi } from './payroll-api';
import {
  FREQUENCY_LABEL,
  LINE_STATUS_LABEL,
  PAYROLL_ERRORS,
  PAYROLL_KEY,
  RUN_STATUS_LABEL,
  WORKER_STATUS_LABEL,
  WORKER_TYPE_LABEL,
  dayText,
  periodText,
} from './payroll-shared';

/** One CSV cell: quoted when it holds a comma, quote or line break. */
const cell = (value: string | number | null | undefined) => {
  const text = value == null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
const row = (...values: (string | number | null | undefined)[]) => values.map(cell).join(',');
const amount = (cents: number | null | undefined) =>
  cents == null ? '' : (Math.round(cents) / 100).toFixed(2);

/** The reports whose period overlaps the run's: the files that go with this pay period. */
const forPeriod = (run: PayrollRun, reports: PayrollReport[]) =>
  reports.filter((r) => r.periodStart <= run.periodEnd && r.periodEnd >= run.periodStart);

/**
 * Review 3 (Payroll Preparation & Handoff, Flow-N5): the pay-period record the provider handoff
 * needs, from this run's real data: the period, the provider, every worker line with hours and
 * pay, and the files kept in Firmivra for the period. Clock-in, timesheet approval and payroll
 * submission stay in the provider: Firmivra prepares the packet and sends nothing.
 */
export function HandoffPacket({ run }: { run: PayrollRun }) {
  const payroll = usePayrollApi();
  // F09/B02/B03: an imported payroll is already done at the provider: a record, not a handoff.
  const imported = run.source === 'provider';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reports = useApiQuery(
    [...PAYROLL_KEY, 'reports', run.payrollClientId, 'handoff', run.id],
    () => payroll.reports(run.payrollClientId, { pageSize: 100 }),
  );
  const files = forPeriod(run, reports.data?.items ?? []).filter((r) => r.documentId);

  async function allLines(): Promise<PayrollRunLine[]> {
    const lines: PayrollRunLine[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const list = await payroll.runLines(run.id, { page, pageSize: 100 });
      lines.push(...list.items);
      if (lines.length >= list.total || list.items.length === 0) break;
    }
    return lines;
  }

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const lines = await allLines();
      const csv = [
        row(imported ? 'Imported payroll details' : 'Payroll handoff packet'),
        row('Client', run.client.displayName),
        row('Pay period', periodText(run.periodStart, run.periodEnd)),
        row('Pay date', dayText(run.payDate)),
        row('Frequency', FREQUENCY_LABEL[run.frequency]),
        row(
          'Provider',
          run.provider
            ? `${run.provider.label} (${run.provider.connected ? 'connected' : 'not connected'})`
            : 'None',
        ),
        row('Run status', RUN_STATUS_LABEL[run.status]),
        row('Workers in this run', lines.length),
        '',
        row(
          'Worker',
          'Type',
          'Worker status',
          'Pay type',
          'Rate',
          'Hours',
          'Regular pay',
          'Overtime pay',
          'Other earnings',
          'Deductions',
          'Total pay',
          'Line status',
          'Note',
        ),
        ...lines.map((l) =>
          row(
            l.worker.displayName,
            WORKER_TYPE_LABEL[l.worker.workerType],
            WORKER_STATUS_LABEL[l.worker.status],
            l.worker.payType ?? '',
            amount(l.worker.rateCents),
            l.hours,
            amount(l.regularPayCents),
            amount(l.overtimePayCents),
            amount(l.otherEarningsCents),
            amount(l.deductionsCents),
            amount(l.totalPayCents),
            LINE_STATUS_LABEL[l.status],
            l.note ?? '',
          ),
        ),
        '',
        row('Files kept in Firmivra for this period'),
        row('Report', 'Period', 'Version', 'File'),
        ...(files.length
          ? files.map((r) =>
              row(
                r.kind,
                periodText(r.periodStart, r.periodEnd),
                `v${r.version}`,
                r.fileName ?? '',
              ),
            )
          : [row('None attached yet')]),
      ].join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `payroll-${imported ? 'details' : 'handoff'}-${run.client.displayName.replace(/[^A-Za-z0-9]+/g, '-')}-${run.periodEnd}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorMessage(e, PAYROLL_ERRORS));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col gap-3" data-testid="handoff-packet">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
        <Package aria-hidden weight="fill" className="size-5 text-action" />{' '}
        {imported ? 'Payroll Details' : 'Preparation & Handoff'}
      </h2>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted">Pay period</dt>
          <dd className="text-heading">{periodText(run.periodStart, run.periodEnd)}</dd>
        </div>
        <div>
          <dt className="text-muted">Pay date</dt>
          <dd className="text-heading">{dayText(run.payDate)}</dd>
        </div>
        <div>
          <dt className="text-muted">Provider</dt>
          <dd className="text-heading">
            {run.provider
              ? `${run.provider.label}${run.provider.connected ? '' : ' (not connected)'}`
              : 'None'}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Files for this period</dt>
          <dd className="text-heading" data-testid="handoff-files">
            {reports.isPending
              ? 'Loading…'
              : files.length
                ? `${files.length} in Firmivra`
                : 'None attached yet'}
          </dd>
        </div>
      </dl>
      <Button
        variant="secondary"
        onClick={() => void download()}
        disabled={busy}
        data-testid="handoff-download"
      >
        <DownloadSimple aria-hidden weight="bold" className="size-4" />{' '}
        {busy
          ? 'Preparing…'
          : imported
            ? 'Download payroll details (CSV)'
            : 'Download handoff packet (CSV)'}
      </Button>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <p className="text-xs text-muted">
        {imported ? 'The file' : 'The packet'} lists this run&apos;s period, provider, every
        worker&apos;s hours and pay, and the files kept in Firmivra for the period.{' '}
        {imported
          ? 'Open it beside the provider’s own payroll report to check line by line.'
          : 'Clock-in, timesheet approval and payroll submission stay in the provider; Firmivra sends nothing to it.'}
      </p>
    </Card>
  );
}
