'use client';

import type { PayrollPeriodConfirmation } from '@firmivra/types';
import { CalendarCheck } from '@phosphor-icons/react';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { usePayrollApi } from './payroll-api';
import { CardHead, PAYROLL_ERRORS, PAYROLL_KEY, card, outlined, stamp } from './payroll-shared';

const STATE: Record<PayrollPeriodConfirmation['status'], { label: string; tone: string }> = {
  AWAITING: { label: 'Awaiting Response', tone: 'bg-warning-soft text-warning' },
  NO_CHANGES: { label: 'No Changes', tone: 'bg-success-soft text-success' },
  CHANGES_SUBMITTED: { label: 'Changes Submitted', tone: 'bg-info-soft text-action' },
};

/**
 * Payroll Review 3 Flow-N3, the firm's side: ask the client to confirm this run's pay period in
 * their portal, then see the answer (No Changes, or Submit Changes with what changed), who gave it
 * and when. Awaiting until a client login answers: silence is never approval, and the answer
 * approves no timesheet and submits no payroll.
 */
export function ClientConfirmation({
  runId,
  notice,
}: {
  runId: string;
  notice: (text: string, tone: 'success' | 'error') => void;
}) {
  const payroll = usePayrollApi();
  const key = [...PAYROLL_KEY, 'run', runId, 'confirmation'];
  const q = useApiQuery(key, () => payroll.confirmation(runId));
  const ask = useApiMutation(() => payroll.requestConfirmation(runId), { invalidate: key });
  const c = q.data;
  return (
    <section
      className={card}
      aria-label="Client Pay-Period Confirmation"
      data-testid="client-confirmation"
    >
      <CardHead icon={CalendarCheck} title="Client Pay-Period Confirmation" />
      {q.isPending ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : q.isError ? (
        <p className="text-sm text-danger" role="alert">
          {errorMessage(q.error, PAYROLL_ERRORS)}
        </p>
      ) : !c ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-text">
            Not asked yet. The client answers No Changes or Submit Changes for this pay period in
            their portal; until they answer it stays Awaiting Response, never approved.
          </p>
          <button
            type="button"
            className={outlined}
            data-testid="ask-confirmation"
            disabled={ask.isPending}
            onClick={() =>
              ask.mutate(undefined, {
                onSuccess: () =>
                  notice(
                    'The client was asked to confirm this pay period in their portal.',
                    'success',
                  ),
                onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
              })
            }
          >
            {ask.isPending ? 'Asking…' : 'Ask the Client to Confirm'}
          </button>
        </div>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">Status</dt>
          <dd>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATE[c.status].tone}`}
              data-testid="confirmation-status"
            >
              {STATE[c.status].label}
            </span>
          </dd>
          <dt className="text-muted">Asked</dt>
          <dd className="text-text">
            {stamp(c.requestedAt)}
            {c.requestedBy ? ` by ${c.requestedBy.name}` : ''}
          </dd>
          {c.respondedAt ? (
            <>
              <dt className="text-muted">Answered</dt>
              <dd className="text-text" data-testid="confirmation-answered">
                {stamp(c.respondedAt)}
                {c.respondedByName ? ` by ${c.respondedByName}` : ''}
              </dd>
            </>
          ) : null}
          {c.changesNote ? (
            <>
              <dt className="text-muted">What changed</dt>
              <dd
                className="text-text break-words whitespace-pre-line"
                data-testid="confirmation-note"
              >
                {c.changesNote}
              </dd>
            </>
          ) : null}
        </dl>
      )}
    </section>
  );
}
