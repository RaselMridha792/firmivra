'use client';
import {
  INVOICE_ERRORS,
  INVOICE_TIMELINE_EVENT_LABELS,
  INVOICE_TIMELINE_OUTCOME_LABELS,
  type InvoiceListItem,
  type InvoiceTimelineItem,
  type InvoiceTimelineOutcome,
} from '@firmivra/types';
import { Badge, type BadgeTone, Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { useFirmZone, zonedWhen } from '../../../../../lib/firm-zone';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { INV_KEY, card, quiet } from './inv-shared';

// Invoices Review 3 R07: the invoice's activity timeline. Every time the invoice, a reminder or a
// receipt went to the client: who did it, when, where it went and what became of it. "Sent" means
// the email left Firmivra; nothing here says "delivered" (the mail service does not tell us).

const OUTCOME_TONE: Record<InvoiceTimelineOutcome, BadgeTone> = {
  QUEUED: 'warning',
  SENT: 'success',
  FAILED: 'danger',
  NOT_EMAILED: 'neutral',
};

/** "Olivia Owner", "Automatic" (a schedule or a reminder), or not recorded (an older send). */
export const actorText = (i: Pick<InvoiceTimelineItem, 'actor' | 'automatic'>) =>
  i.actor?.name ?? (i.automatic ? 'Automatic' : 'Not recorded');

/** "Email to j•••@example.test" or the portal-only words. */
export const destinationText = (i: Pick<InvoiceTimelineItem, 'channel' | 'destination'>) =>
  i.channel === 'EMAIL' ? `Email to ${i.destination}` : i.destination;

export const timelineKey = (invoiceId: string) => [...INV_KEY, 'timeline', invoiceId] as const;

/** The invoice page's Activity Timeline card, newest first. */
export function InvoiceTimelineCard({ invoiceId }: { invoiceId: string }) {
  const timeZone = useFirmZone();
  const q = useApiQuery(timelineKey(invoiceId), () => api.invoices.timeline(invoiceId));
  const items = q.data?.items ?? [];
  return (
    <section className={card} aria-labelledby="inv-timeline" data-testid="invoice-timeline">
      <h2 id="inv-timeline" className="font-display text-xl font-bold text-heading">
        Activity Timeline
      </h2>
      <p className="mb-3 text-xs text-muted">
        Each time the invoice, a reminder or a receipt went to the client. Sent means the email left
        Firmivra.
      </p>
      {q.isError ? (
        <p className={quiet}>The timeline could not be loaded. Try again in a moment.</p>
      ) : q.isPending ? (
        <p className={quiet}>Loading…</p>
      ) : items.length === 0 ? (
        <p className={quiet}>Nothing has gone to the client yet.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {items.map((i) => (
            <li
              key={i.id}
              data-testid="timeline-item"
              className="flex flex-wrap items-start justify-between gap-2 border-t border-divider pt-3 first:border-t-0 first:pt-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-semibold text-heading">
                  {INVOICE_TIMELINE_EVENT_LABELS[i.event]}
                </p>
                <p className="text-sm wrap-anywhere text-text">{destinationText(i)}</p>
                <p className="text-xs text-muted">
                  {actorText(i)} · {zonedWhen(i.at, timeZone)}
                </p>
              </div>
              <Badge tone={OUTCOME_TONE[i.outcome]}>
                {INVOICE_TIMELINE_OUTCOME_LABELS[i.outcome]}
              </Badge>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * Resend, with the last send first: when it went, to whom and what became of it, and where this
 * one will go. Nothing is sent until Resend is pressed here.
 */
export function ResendDialog({
  invoice,
  onClose,
  onDone,
}: {
  invoice: Pick<InvoiceListItem, 'id' | 'number'>;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const timeZone = useFirmZone();
  const q = useApiQuery(timelineKey(invoice.id), () => api.invoices.timeline(invoice.id));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const last = q.data?.lastSend ?? null;
  const recipients = q.data?.recipients ?? [];
  const emailed = q.data?.emailClient ?? true;
  const resend = async () => {
    setBusy(true);
    setFailure('');
    try {
      await api.invoices.resend(invoice.id);
      onDone(`${invoice.number} sent to the client again.`);
      onClose();
    } catch (e) {
      setFailure(errorMessage(e, INVOICE_ERRORS));
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      title={`Resend ${invoice.number}`}
      subtitle="Check the last send before sending the invoice again."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || q.isPending} onClick={() => void resend()}>
            {busy ? 'Sending…' : 'Resend'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm" data-testid="resend-dialog">
        {q.isPending ? (
          <p className={quiet}>Loading the last send…</p>
        ) : (
          <dl className="grid gap-3">
            <div data-testid="resend-last">
              <dt className="font-semibold text-heading">Last sent</dt>
              <dd className="text-text">
                {q.isError
                  ? 'The last send could not be loaded.'
                  : last
                    ? `${zonedWhen(last.at, timeZone)} · ${destinationText(last)} · ${
                        INVOICE_TIMELINE_OUTCOME_LABELS[last.outcome]
                      } · by ${actorText(last)}`
                    : 'No send is recorded for this invoice yet.'}
              </dd>
            </div>
            <div data-testid="resend-next">
              <dt className="font-semibold text-heading">This resend goes to</dt>
              <dd className="text-text">
                {recipients.length === 0
                  ? 'Nobody yet: the client has no active portal login to notify.'
                  : emailed
                    ? `Email to ${recipients.join(', ')}, and a notice in the client portal.`
                    : `A notice in the client portal only (${recipients.join(', ')}). No email: email is off for this invoice.`}
              </dd>
            </div>
          </dl>
        )}
        {failure ? (
          <p role="alert" className="text-sm text-danger">
            {failure}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
