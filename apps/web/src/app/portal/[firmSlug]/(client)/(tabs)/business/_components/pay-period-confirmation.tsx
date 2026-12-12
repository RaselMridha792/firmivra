'use client';

import type { MyPayrollConfirmation } from '@firmivra/types';
import { Button, Card, Textarea } from '@firmivra/ui';
import { CalendarCheck } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';

const day = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const ERRORS = {
  ALREADY_ANSWERED: 'This pay period was already answered.',
  FORBIDDEN: 'Only the primary login or an authorized contact can answer for this payroll.',
};

/**
 * Payroll Review 3 Flow-N3 (portal): the pay periods the firm asked this client to confirm. An
 * authorized login answers No Changes, or Submit Changes with what changed; the answer is saved
 * once, with who gave it and when. Until then it is Awaiting Response: silence is never approval.
 * Confirming approves no timesheet and submits no payroll; it only tells the firm.
 */
export function PayPeriodConfirmation({ slug }: { slug: string }) {
  const key = ['my-payroll-confirmations', slug];
  const q = useApiQuery(key, () => api.myPayrollConfirmations(slug).list());
  const items = q.data ?? [];
  if (q.isPending || q.isError || items.length === 0) return null;
  return (
    <Card
      id="pay-period-confirmation"
      className="grid min-w-0 scroll-mt-4 content-start gap-3 p-4!"
      data-testid="pay-period-confirmation"
    >
      <header className="flex items-start gap-3">
        <CalendarCheck aria-hidden className="size-8 shrink-0 text-firm-text" />
        <div className="flex-1">
          <h2 className="font-display text-lg font-bold text-heading">Confirm your pay periods</h2>
          <p className="text-sm text-muted">
            Tell your firm whether anything changed this pay period. Your answer does not submit
            payroll or approve timesheets.
          </p>
        </div>
      </header>
      <ul className="grid gap-3">
        {items.map((c) => (
          <Period key={c.id} slug={slug} c={c} invalidate={key} />
        ))}
      </ul>
    </Card>
  );
}

function Period({
  slug,
  c,
  invalidate,
}: {
  slug: string;
  c: MyPayrollConfirmation;
  invalidate: string[];
}) {
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const answer = useApiMutation(
    (body: Parameters<ReturnType<typeof api.myPayrollConfirmations>['answer']>[1]) =>
      api.myPayrollConfirmations(slug).answer(c.id, body),
    { invalidate },
  );
  const error = answer.error ? errorMessage(answer.error, ERRORS) : null;
  return (
    <li
      className="grid gap-2 rounded-lg border border-border p-3"
      data-testid="pay-period"
      data-status={c.status}
    >
      <p className="text-sm font-semibold text-heading">
        {c.clientName}: {day(c.periodStart)} – {day(c.periodEnd)}
        <span className="font-normal text-muted"> · Pay date {day(c.payDate)}</span>
      </p>
      {c.status === 'AWAITING' ? (
        <p className="text-sm text-warning" data-testid="pay-period-state">
          Awaiting your response
        </p>
      ) : (
        <p className="text-sm text-success" data-testid="pay-period-state">
          {c.status === 'NO_CHANGES' ? 'No changes' : 'Changes submitted'}
          {c.respondedAt
            ? ` · ${when(c.respondedAt)}${c.respondedByName ? ` by ${c.respondedByName}` : ''}`
            : ''}
        </p>
      )}
      {c.changesNote ? (
        <p className="text-sm break-words whitespace-pre-line text-text">{c.changesNote}</p>
      ) : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {c.canAnswer && c.status === 'AWAITING' ? (
        writing ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              answer.mutate({ answer: 'CHANGES_SUBMITTED', note: note.trim() });
            }}
          >
            <Textarea
              label="What changed this pay period?"
              hint="For example a new hire, a pay rate change, extra hours or a worker who left."
              value={note}
              maxLength={2000}
              required
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={answer.isPending || !note.trim()}>
                {answer.isPending ? 'Sending…' : 'Send Changes'}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setWriting(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              data-testid="period-no-changes"
              disabled={answer.isPending}
              onClick={() => answer.mutate({ answer: 'NO_CHANGES' })}
            >
              No Changes
            </Button>
            <Button data-testid="period-submit-changes" onClick={() => setWriting(true)}>
              Submit Changes
            </Button>
          </div>
        )
      ) : null}
    </li>
  );
}
