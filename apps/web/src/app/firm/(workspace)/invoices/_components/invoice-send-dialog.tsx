'use client';
import { INVOICE_ERRORS } from '@firmivra/types';
import { Button, Modal, Radio } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { dayText, INV_KEY, quiet } from './inv-shared';
import { type InvoiceSaved } from './invoice-flash';
import { timelineKey } from './invoice-timeline';

// Invoices Review 3 R08: one confirm step for every way an invoice goes out. Send to Client (the
// email and the portal notice), Publish to Portal (the portal notice only) and Schedule Send (on
// its send day) are told apart, and the step shows who it goes to, by which channel and when
// before anything is sent. A portal-only publish never reads like an email.

/** What the button that opened the step asked for. */
export type SendAction = 'SEND' | 'PUBLISH' | 'SCHEDULE' | 'SEND_NOW';

export interface SendTarget {
  id: string;
  number: string;
  clientName: string;
  /** The send day of a scheduled send (YYYY-MM-DD); only for SCHEDULE. */
  sendOn?: string | null;
}

const TITLE: Record<SendAction, string> = {
  SEND: 'Send to Client',
  PUBLISH: 'Publish to Portal',
  SCHEDULE: 'Schedule Send',
  SEND_NOW: 'Send Now',
};

/** What was done, in the words the invoice page and the list then show. */
export const sentText = (number: string, what: InvoiceSaved, sendOn?: string | null): string =>
  what === 'scheduled'
    ? `${number} scheduled${sendOn ? ` for ${dayText(sendOn)}` : ''}. Nothing goes to the client until then.`
    : what === 'published'
      ? `${number} published to the client portal. No email was sent.`
      : `${number} sent to the client: an email and a notice in their portal.`;

export function SendInvoiceDialog({
  invoice,
  action,
  onClose,
  onDone,
}: {
  invoice: SendTarget;
  action: SendAction;
  onClose: () => void;
  /** After the send went through (the caller closes the step): what happened, and its words. */
  onDone: (what: InvoiceSaved, text: string) => void;
}) {
  // Where a send goes now (the client's active primary portal logins) and the invoice's own
  // email setting, for the actions that keep it.
  const qc = useQueryClient();
  const q = useApiQuery(timelineKey(invoice.id), () => api.invoices.timeline(invoice.id));
  const kept = q.data?.emailClient ?? true;
  // Send to Client and Publish to Portal name their channel; a schedule or Send Now starts from
  // the invoice's own and can still be changed here.
  const [choice, setChoice] = useState<boolean | null>(
    action === 'SEND' ? true : action === 'PUBLISH' ? false : null,
  );
  const email = choice ?? kept;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const recipients = q.data?.recipients ?? [];
  const scheduled = action === 'SCHEDULE';
  const confirm = async () => {
    setBusy(true);
    setFailure('');
    try {
      await api.invoices.send(invoice.id, { emailClient: email });
      // The invoice, the lists and its timeline (read above while still a draft) are stale now.
      await qc.invalidateQueries({ queryKey: [...INV_KEY] });
      const what: InvoiceSaved = scheduled ? 'scheduled' : email ? 'sent' : 'published';
      onDone(what, sentText(invoice.number, what, invoice.sendOn));
    } catch (e) {
      setFailure(errorMessage(e, INVOICE_ERRORS));
      setBusy(false);
    }
  };
  const label = scheduled
    ? 'Schedule Send'
    : action === 'SEND_NOW'
      ? 'Send Now'
      : email
        ? 'Send to Client'
        : 'Publish to Portal';
  return (
    <Modal
      open
      title={`${TITLE[action]}: ${invoice.number}`}
      subtitle="Check where it goes, how and when. Nothing is sent until you confirm."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || q.isPending} onClick={() => void confirm()}>
            {busy ? 'Working…' : label}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm" data-testid="send-dialog">
        {q.isPending ? (
          <p className={quiet}>Loading where it goes…</p>
        ) : (
          <>
            <fieldset className="grid gap-1">
              <legend className="mb-1 font-semibold text-heading">Channel</legend>
              <Radio
                name="send-channel"
                label="Send to Client: an email and a notice in the client portal"
                checked={email}
                onChange={() => setChoice(true)}
              />
              <Radio
                name="send-channel"
                label="Publish to Portal: a notice in the client portal only, no email"
                checked={!email}
                onChange={() => setChoice(false)}
              />
            </fieldset>
            <dl className="grid gap-3">
              <div data-testid="send-destination">
                <dt className="font-semibold text-heading">Destination</dt>
                <dd className="text-text">
                  {invoice.clientName}
                  {q.isError
                    ? '. The address could not be loaded.'
                    : recipients.length === 0
                      ? '. No active portal login yet: nobody is notified until the client has one.'
                      : email
                        ? `: email to ${recipients.join(', ')}, and their client portal.`
                        : `: their client portal only (${recipients.join(', ')}). No email is sent.`}
                </dd>
              </div>
              <div data-testid="send-timing">
                <dt className="font-semibold text-heading">Timing</dt>
                <dd className="text-text">
                  {scheduled
                    ? `On ${invoice.sendOn ? dayText(invoice.sendOn) : 'its send day'}. Nothing goes to the client before that day.`
                    : 'Now, as soon as you confirm.'}
                </dd>
              </div>
            </dl>
          </>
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
