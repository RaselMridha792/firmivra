'use client';

import type { PayrollRun } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { DownloadSimple, Package } from '@phosphor-icons/react';
import { dayText, periodText } from './payroll-shared';

/**
 * Review 3 (Payroll Preparation & Handoff): the pay-period record, worker list and attachments
 * the provider handoff needs, gathered in one place. The packet is a synthetic download in mock
 * mode; no payroll is sent to a provider.
 */
export function HandoffPacket({ run }: { run: PayrollRun }) {
  const download = () => {
    const text = [
      `Payroll handoff — ${run.client.displayName}`,
      `Period: ${periodText(run.periodStart, run.periodEnd)}`,
      `Pay date: ${dayText(run.payDate)}`,
      `Frequency: ${run.frequency}`,
      `Workers: ${run.figures.employeeCount ?? 0}`,
      '',
      'Attachments: no files attached in this demo.',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `payroll-handoff-${run.periodEnd}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Card className="flex flex-col gap-3" data-testid="handoff-packet">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
        <Package aria-hidden weight="fill" className="size-5 text-action" /> Preparation & Handoff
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
          <dt className="text-muted">Workers in this run</dt>
          <dd className="text-heading">{run.figures.employeeCount ?? 0}</dd>
        </div>
        <div>
          <dt className="text-muted">Attachments</dt>
          <dd className="text-heading">None in this demo</dd>
        </div>
      </dl>
      <Button variant="secondary" onClick={download} data-testid="handoff-download">
        <DownloadSimple aria-hidden weight="bold" className="size-4" /> Download handoff packet
      </Button>
      <p className="text-xs text-muted">
        The packet lists the period, workers and attachments for the provider handoff. Nothing is
        sent to a provider in this demo.
      </p>
    </Card>
  );
}
