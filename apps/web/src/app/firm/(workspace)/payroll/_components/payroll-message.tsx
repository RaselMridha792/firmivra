'use client';

import type { PayrollRun, PayrollRunLine } from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { type ComponentProps, useState } from 'react';
import { ClientMessageDialog } from '../../../../../components/client-message-dialog';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { missingHours } from './missing-hours';
import { usePayrollApi } from './payroll-api';
import { PAYROLL_ERRORS, PAYROLL_KEY, periodText } from './payroll-shared';

type Run = Pick<PayrollRun, 'id' | 'payrollClientId' | 'client' | 'periodStart' | 'periodEnd'>;

/** Templates Review 3 M12: a message to the client about one pay period. */
export function PayrollMessageDialog({
  run,
  ...rest
}: { run: Run } & Omit<
  ComponentProps<typeof ClientMessageDialog>,
  'client' | 'about' | 'kind' | 'errors' | 'testId'
>) {
  return (
    <ClientMessageDialog
      {...rest}
      client={run.client}
      about={periodText(run.periodStart, run.periodEnd)}
      kind={['PAYROLL', 'PORTAL_MESSAGE']}
      errors={PAYROLL_ERRORS}
      testId="payroll-message"
    />
  );
}

/**
 * M12: Ask for Missing Hours, beside the run's employees while it can still be edited. It says
 * who has no hours yet; the names go into the message only when staff add them. In Employer mode
 * the company runs its own payroll, so there is no client to ask.
 */
export function MissingHoursNotice({
  run,
  className,
  notice,
}: {
  run: Run;
  className: string;
  notice: (text: string, tone: 'success' | 'error') => void;
}) {
  const payroll = usePayrollApi();
  const [open, setOpen] = useState(false);
  const ws = useApiQuery([...PAYROLL_KEY, 'client', run.payrollClientId], () =>
    payroll.getClient(run.payrollClientId),
  );
  if (!ws.data || ws.data.mode === 'EMPLOYER') return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        Ask for Missing Hours
      </button>
      {open ? (
        <PayrollMessageDialog
          run={run}
          engagementId={ws.data.engagementId}
          title="Ask for Missing Hours"
          subject={`Hours needed: ${periodText(run.periodStart, run.periodEnd)}`}
          target="Missing hours"
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
            notice('The client was asked for the missing hours in their portal.', 'success');
          }}
        >
          {(add) => <MissingNames runId={run.id} add={add} />}
        </PayrollMessageDialog>
      ) : null}
    </>
  );
}

/** Who has no hours yet, from every line of the run, not only the page on the screen. */
function MissingNames({ runId, add }: { runId: string; add: (line: string) => void }) {
  const payroll = usePayrollApi();
  const lines = useApiQuery([...PAYROLL_KEY, 'lines', runId, 'missing-hours'], async () => {
    const all: PayrollRunLine[] = [];
    for (let page = 1; ; page += 1) {
      const got = await payroll.runLines(runId, { page, pageSize: 100 });
      all.push(...got.items);
      if (got.items.length === 0 || all.length >= got.total) return all;
    }
  });
  const names = missingHours(lines.data ?? []);
  return (
    <div
      className="flex flex-col gap-2 rounded-control border border-border bg-subtle p-3 text-sm text-text"
      data-testid="missing-hours"
    >
      {lines.isPending ? (
        <p>Loading…</p>
      ) : lines.isError ? (
        <p role="alert">{errorMessage(lines.error, PAYROLL_ERRORS)}</p>
      ) : names.length === 0 ? (
        <p>Every hourly employee in this run has hours.</p>
      ) : (
        <>
          <p>No hours yet: {names.join(', ')}.</p>
          <Button
            variant="secondary"
            className="self-start"
            onClick={() => add(`No hours yet for: ${names.join(', ')}.`)}
          >
            Add the names to the message
          </Button>
        </>
      )}
    </div>
  );
}
