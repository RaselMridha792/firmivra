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
// before anything is sent. The lead's Dec 25 answers: the button picks the channel (Send to Client
// and Publish to Portal have no channel switch), Publish to Portal never says "email", and a bulk
// send of drafts gets the same step (BulkSendDialog).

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
      ? `${number} published to the client portal only.`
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
  // Send to Client and Publish to Portal are their channel; a schedule or Send Now starts from
  // the invoice's own and can still be changed here.
  const fixed = action === 'SEND' ? true : action === 'PUBLISH' ? false : null;
  const [choice, setChoice] = useState<boolean | null>(null);
  const email = fixed ?? choice ?? kept;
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
            {fixed === null ? (
              <ChannelChoice email={email} onChange={setChoice} />
            ) : (
              <div data-testid="send-channel">
                <p className="font-semibold text-heading">Channel</p>
                <p className="text-text">{channelText(email)}</p>
              </div>
            )}
            <dl className="grid gap-3">
              <div data-testid="send-destination">
                <dt className="font-semibold text-heading">Destination</dt>
                <dd className="text-text">
                  {invoice.clientName}
                  {q.isError
                    ? '. Who it reaches could not be loaded.'
                    : recipients.length === 0
                      ? '. No active portal login yet: nobody is notified until the client has one.'
                      : email
                        ? `: email to ${recipients.join(', ')}, and their client portal.`
                        : `: their client portal only, for ${logins(recipients.length)}.`}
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

/** The channel in words; the portal-only one never mentions email (the lead, Dec 25). */
const channelText = (email: boolean) =>
  email
    ? 'Send to Client: an email and a notice in the client portal'
    : 'Publish to Portal: a notice in the client portal only';
const logins = (n: number) => `${n} active portal login${n === 1 ? '' : 's'}`;

/** Schedule Send, Send Now and a bulk send: the two channels to pick from. */
function ChannelChoice({
  email,
  onChange,
}: {
  email: boolean;
  onChange: (email: boolean) => void;
}) {
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1 font-semibold text-heading">Channel</legend>
      <Radio
        name="send-channel"
        label={channelText(true)}
        checked={email}
        onChange={() => onChange(true)}
      />
      <Radio
        name="send-channel"
        label={channelText(false)}
        checked={!email}
        onChange={() => onChange(false)}
      />
    </fieldset>
  );
}

/** One draft of a bulk send. */
export interface BulkDraft {
  id: string;
  number: string;
  client: { id: string; displayName: string };
  totalCents: number;
  scheduledFor: string | null;
}

/**
 * Invoices R08 (the lead's Dec 25 answer): "send selected drafts" asks first, like a single send:
 * how many invoices, to how many clients, by which channel and when. A $0.00 draft is never sent
 * (it is left as a draft and named); a draft with a later Send On day is scheduled for that day.
 * `onConfirm` gets the drafts to send and the channel (true: email and portal).
 */
export function BulkSendDialog({
  drafts,
  today,
  onClose,
  onConfirm,
}: {
  drafts: readonly BulkDraft[];
  /** The firm's today (YYYY-MM-DD), to tell a later Send On day. */
  today: string;
  onClose: () => void;
  onConfirm: (send: readonly BulkDraft[], emailClient: boolean) => Promise<void>;
}) {
  const [email, setEmail] = useState(true);
  const [busy, setBusy] = useState(false);
  const zero = drafts.filter((d) => d.totalCents <= 0);
  const send = drafts.filter((d) => d.totalCents > 0);
  const clients = [...new Map(send.map((d) => [d.client.id, d.client.displayName])).values()];
  const later = send.filter((d) => d.scheduledFor !== null && d.scheduledFor > today).length;
  const n = send.length;
  const invoices = `${n} invoice${n === 1 ? '' : 's'}`;
  const named =
    clients.length <= 3
      ? clients.join(', ')
      : `${clients.slice(0, 3).join(', ')} and ${clients.length - 3} more`;
  const label = email ? `Send ${invoices}` : `Publish ${invoices}`;
  return (
    <Modal
      open
      title={`Send selected drafts: ${invoices}`}
      subtitle="Check where they go, how and when. Nothing is sent until you confirm."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || n === 0}
            onClick={() => {
              setBusy(true);
              void onConfirm(send, email);
            }}
          >
            {busy ? 'Working…' : label}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm" data-testid="bulk-send-dialog">
        <ChannelChoice email={email} onChange={setEmail} />
        <dl className="grid gap-3">
          <div data-testid="bulk-send-destination">
            <dt className="font-semibold text-heading">Destination</dt>
            <dd className="text-text">
              {n === 0
                ? 'None of the selected drafts can be sent.'
                : `${invoices} to ${clients.length} client${clients.length === 1 ? '' : 's'} (${named}), ${email ? 'by email and in their client portal' : 'in their client portal only'}.`}
            </dd>
          </div>
          <div data-testid="bulk-send-timing">
            <dt className="font-semibold text-heading">Timing</dt>
            <dd className="text-text">
              {later === 0
                ? 'Now, as soon as you confirm.'
                : later === n
                  ? 'Each on its own Send On day. Nothing goes to the client before then.'
                  : `Now, as soon as you confirm; ${later} with a later Send On day ${later === 1 ? 'goes' : 'go'} on that day instead.`}
            </dd>
          </div>
          {zero.length > 0 ? (
            <div data-testid="bulk-send-skipped">
              <dt className="font-semibold text-heading">Not sent</dt>
              <dd className="text-text">
                {zero.map((d) => d.number).join(', ')}: a $0.00 invoice can&apos;t be sent, so{' '}
                {zero.length === 1 ? 'it stays a draft' : 'they stay drafts'}.
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
    </Modal>
  );
}
