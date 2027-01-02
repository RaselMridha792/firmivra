'use client';

import type { PayrollPeriodConfirmation, PayrollRun } from '@firmivra/types';
import { CalendarCheck } from '@phosphor-icons/react';
import { useState } from 'react';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { usePayrollApi } from './payroll-api';
import { PayrollMessageDialog } from './payroll-message';
import {
  CardHead,
  PAYROLL_ERRORS,
  PAYROLL_KEY,
  card,
  outlined,
  periodText,
  stamp,
} from './payroll-shared';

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
  run,
  notice,
}: {
  run: PayrollRun;
  notice: (text: string, tone: 'success' | 'error') => void;
}) {
  const { id: runId, payrollClientId } = run;
  const payroll = usePayrollApi();
  // Templates Review 3 M12: the request (or a reminder) with a message worded from a template.
  const [messaging, setMessaging] = useState(false);
  const key = [...PAYROLL_KEY, 'run', runId, 'confirmation'];
  const q = useApiQuery(key, () => payroll.confirmation(runId));
  const ask = useApiMutation(() => payroll.requestConfirmation(runId), { invalidate: key });
  // Flow-N4 with N3: in Employer mode an authorized internal contact answers here.
  const ws = useApiQuery([...PAYROLL_KEY, 'client', payrollClientId], () =>
    payroll.getClient(payrollClientId),
  );
  const employer = ws.data?.mode === 'EMPLOYER';
  const internal = useApiMutation(
    (body: { answer: 'NO_CHANGES' } | { answer: 'CHANGES_SUBMITTED'; note: string }) =>
      payroll.answerConfirmationInternally(runId, body),
    { invalidate: key },
  );
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const answer = (body: { answer: 'NO_CHANGES' } | { answer: 'CHANGES_SUBMITTED'; note: string }) =>
    internal.mutate(body, {
      onSuccess: () => {
        setWriting(false);
        notice('Pay period confirmed by your team.', 'success');
      },
      onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
    });
  const c = q.data;
  const title = employer ? 'Pay-Period Confirmation (internal)' : 'Client Pay-Period Confirmation';
  return (
    <section className={card} aria-label={title} data-testid="client-confirmation">
      <CardHead icon={CalendarCheck} title={title} />
      {employer && (!c || c.status === 'AWAITING') && !q.isPending ? (
        <div className="mb-3 flex flex-col gap-2" data-testid="internal-confirmation">
          <p className="text-sm text-text">
            Employer mode: your company runs this payroll, so an authorized member of your team
            confirms the pay period here. It approves no timesheet and submits no payroll.
          </p>
          {writing ? (
            <div className="flex flex-col gap-2">
              <label className="text-sm text-heading" htmlFor="internal-changes">
                What changed this pay period
              </label>
              <textarea
                id="internal-changes"
                className="min-h-20 rounded-lg border border-divider bg-canvas p-2 text-sm"
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={outlined}
                  disabled={internal.isPending || !note.trim()}
                  onClick={() => answer({ answer: 'CHANGES_SUBMITTED', note: note.trim() })}
                >
                  Send Changes
                </button>
                <button type="button" className={outlined} onClick={() => setWriting(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={outlined}
                data-testid="internal-no-changes"
                disabled={internal.isPending}
                onClick={() => answer({ answer: 'NO_CHANGES' })}
              >
                No Changes
              </button>
              <button
                type="button"
                className={outlined}
                data-testid="internal-submit-changes"
                disabled={internal.isPending}
                onClick={() => setWriting(true)}
              >
                Submit Changes
              </button>
            </div>
          )}
        </div>
      ) : null}
      {q.isPending ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : q.isError ? (
        <p className="text-sm text-danger" role="alert">
          {errorMessage(q.error, PAYROLL_ERRORS)}
        </p>
      ) : !c && employer ? null : !c ? (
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
          {run.status === 'COMPLETED' ? null : (
            <button type="button" className={outlined} onClick={() => setMessaging(true)}>
              Ask with a Message
            </button>
          )}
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
      {c?.status === 'AWAITING' && ws.data && !employer ? (
        <button type="button" className={`${outlined} mt-3`} onClick={() => setMessaging(true)}>
          Send a Reminder
        </button>
      ) : null}
      {messaging ? (
        <PayrollMessageDialog
          run={run}
          engagementId={ws.data?.engagementId}
          title={c ? 'Remind the Client to Confirm' : 'Ask the Client to Confirm'}
          subject={`Please confirm your pay period: ${periodText(run.periodStart, run.periodEnd)}`}
          target="Pay-period confirmation"
          before={c ? undefined : () => payroll.requestConfirmation(runId)}
          sendLabel={c ? 'Send Reminder' : 'Ask and Send'}
          onClose={() => {
            setMessaging(false);
            void q.refetch();
          }}
          onSent={() => {
            setMessaging(false);
            void q.refetch();
            notice(
              c
                ? 'The reminder was sent to the client’s portal.'
                : 'The client was asked to confirm this pay period, with your message.',
              'success',
            );
          }}
        >
          {() => (
            <p className="text-sm text-text">
              The client answers No Changes or Submit Changes in their portal. This message approves
              no timesheet and submits no payroll.
            </p>
          )}
        </PayrollMessageDialog>
      ) : null}
    </section>
  );
}
