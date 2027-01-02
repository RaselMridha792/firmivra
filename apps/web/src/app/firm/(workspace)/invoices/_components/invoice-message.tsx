'use client';

import type { Invoice, OutboundChannel } from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { type PickedTemplate, TemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import {
  firstInvoiceMessagePurpose,
  INVOICE_MESSAGE_PURPOSES,
  type InvoiceMessagePurpose,
  invoiceMessagePurposes,
} from './invoice-message-purposes';
import { cannotReceive, INVOICE_MESSAGE_ERRORS, unfilledIn } from './invoice-message-text';

const BODY_MAX = 10_000;

/**
 * Templates M07: message the client about this invoice from the firm's Invoice & Payment
 * templates. The ones that fit the chosen purpose are listed first and marked Suggested; the
 * template's words are filled from this invoice and client, reviewed, and stay editable. It goes
 * out as a message linked to the invoice, and Messages records which template and version it used.
 * When the client cannot receive it, it says why before anything is saved; a retry sends the same
 * draft, and one that was not delivered stays here with a link to it, never sent a second time.
 * The invoice's own design and its automatic notices are not changed.
 */
export function InvoiceMessageDialog({
  invoice,
  onClose,
  onSent,
}: {
  invoice: Invoice;
  onClose: () => void;
  onSent: (text: string) => void;
}) {
  const purposes = invoiceMessagePurposes(invoice);
  const [purpose, setPurpose] = useState<InvoiceMessagePurpose>(
    () => firstInvoiceMessagePurpose(purposes) ?? 'ISSUED',
  );
  const [channel, setChannel] = useState<OutboundChannel>('EMAIL');
  // The invoice's number until a template with a subject of its own replaces it.
  const [subject, setSubject] = useState(`Invoice ${invoice.number}`);
  const [body, setBody] = useState('');
  const [picked, setPicked] = useState<Pick<
    PickedTemplate,
    'templateId' | 'name' | 'unresolved'
  > | null>(null);
  const [problem, setProblem] = useState('');
  // The message that is finished in Messages, not here: already sent, or not delivered.
  const [done, setDone] = useState('');
  const draft = useRef<{ id: string; version: string } | null>(null);

  const reach = useApiQuery(
    ['messages', 'outbound', 'check', channel, [invoice.client.id], []],
    () => api.messages.outbound.check({ channel, clientIds: [invoice.client.id] }),
  );
  const reason = reach.data?.recipients[0]?.reason;
  const unfilled = channel === 'EMAIL' ? unfilledIn(subject, picked?.unresolved ?? []) : [];

  const send = useApiMutation(async () => {
    const message = {
      channel,
      subject: channel === 'EMAIL' ? subject.trim() : null,
      body,
      clientIds: [invoice.client.id],
      templateId: picked?.templateId ?? null,
      related: { type: 'invoice' as const, id: invoice.id },
    };
    const saved = draft.current
      ? await api.messages.outbound.update(draft.current.id, {
          ...message,
          version: draft.current.version,
        })
      : await api.messages.outbound.create(message);
    draft.current = { id: saved.id, version: saved.updatedAt };
    return api.messages.outbound.send(saved.id, { version: saved.updatedAt });
  });

  const submit = () => {
    setProblem('');
    if (channel === 'EMAIL' && !subject.trim()) {
      setProblem('Enter a subject.');
      return;
    }
    if (!body.trim()) {
      setProblem('Enter a message, or use a template.');
      return;
    }
    send.mutate(undefined, {
      onSuccess: (m) => {
        if (m.status === 'SENT') return onSent(`Message sent to ${invoice.client.displayName}.`);
        setDone(m.id);
        setProblem(
          channel === 'EMAIL'
            ? 'The email was not delivered, but the client may see the message in their portal.'
            : 'The message was not delivered.',
        );
      },
      onError: (e) => {
        setProblem(errorMessage(e, INVOICE_MESSAGE_ERRORS));
        if (['NOT_EDITABLE', 'STALE_VERSION'].includes(errorCode(e) ?? ''))
          setDone(draft.current?.id ?? '');
      },
    });
  };

  const fits = INVOICE_MESSAGE_PURPOSES[purpose].fits;
  return (
    <Modal
      open
      title={`Message ${invoice.client.displayName}`}
      subtitle={`About invoice ${invoice.number}. Start from one of your Invoice & Payment templates.`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {done ? 'Close' : 'Cancel'}
          </Button>
          <Button
            disabled={
              send.isPending || reach.isPending || !!reason || unfilled.length > 0 || done !== ''
            }
            onClick={submit}
          >
            {send.isPending ? 'Sending…' : 'Send Message'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="invoice-message">
        <div className="grid gap-3 md:grid-cols-2">
          <Select
            label="About"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as InvoiceMessagePurpose)}
            options={purposes.map((p) => ({ value: p, label: INVOICE_MESSAGE_PURPOSES[p].label }))}
          />
          <Select
            label="Send by"
            value={channel}
            onChange={(e) => setChannel(e.target.value as OutboundChannel)}
            options={[
              { value: 'EMAIL', label: 'Email' },
              { value: 'PORTAL', label: 'Client portal' },
            ]}
          />
        </div>
        {reason ? (
          <p
            role="alert"
            className="rounded-lg bg-warning-soft p-3 text-sm text-warning"
            data-testid="invoice-message-blocked"
          >
            {cannotReceive(reason, channel)}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <TemplatePicker
            kind="INVOICE_PAYMENT"
            context={{ clientId: invoice.client.id, invoiceId: invoice.id }}
            target="invoice-message"
            channel={channel === 'EMAIL' ? 'Email to the client' : 'Client portal message'}
            maxLength={BODY_MAX}
            emailed={channel === 'EMAIL'}
            suggest={(name) => fits.test(name)}
            onPick={(p) => {
              setBody(p.text);
              if (p.subject) setSubject(p.subject);
              setPicked((was) => ({
                templateId: p.templateId,
                name: p.name,
                // Without a subject of its own, the one there stays, with what it still misses.
                unresolved: p.subject ? p.unresolved : (was?.unresolved ?? []),
              }));
            }}
          />
          {picked ? (
            <span className="text-sm text-muted" data-testid="invoice-message-template">
              From the template {picked.name}
            </span>
          ) : null}
        </div>
        {channel === 'EMAIL' ? (
          <Input
            label="Subject"
            value={subject}
            maxLength={200}
            error={
              unfilled.length > 0
                ? `Replace ${unfilled.map((f) => `[${f}]`).join(', ')} before you send.`
                : undefined
            }
            onChange={(e) => setSubject(e.target.value)}
          />
        ) : null}
        <Textarea
          label="Message"
          rows={8}
          maxLength={BODY_MAX}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}{' '}
            {done ? (
              <Link href={`/messages/new?id=${done}`} className="font-medium text-link">
                Open it in Messages
              </Link>
            ) : null}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
