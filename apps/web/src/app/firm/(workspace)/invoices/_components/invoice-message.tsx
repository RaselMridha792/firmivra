'use client';

import type { Invoice, OutboundChannel } from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useState } from 'react';
import { type PickedTemplate, TemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import {
  firstInvoiceMessagePurpose,
  INVOICE_MESSAGE_PURPOSES,
  type InvoiceMessagePurpose,
  invoiceMessagePurposes,
} from './invoice-message-purposes';

const BODY_MAX = 10_000;

/**
 * Templates M07: message the client about this invoice from the firm's Invoice & Payment
 * templates. The ones that fit the chosen purpose are listed first and marked Suggested; the
 * template's words are filled from this invoice and client, reviewed, and stay editable. It goes
 * out as a message linked to the invoice, and Messages records which template and version it used.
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
  const [picked, setPicked] = useState<Pick<PickedTemplate, 'templateId' | 'name'> | null>(null);
  const [problem, setProblem] = useState('');

  const send = useApiMutation(async () => {
    const draft = await api.messages.outbound.create({
      channel,
      subject: channel === 'EMAIL' ? subject.trim() : null,
      body,
      clientIds: [invoice.client.id],
      templateId: picked?.templateId ?? null,
      related: { type: 'invoice', id: invoice.id },
    });
    return api.messages.outbound.send(draft.id, { version: draft.updatedAt });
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
      onSuccess: () => onSent(`Message sent to ${invoice.client.displayName}.`),
      onError: (e) => setProblem(errorMessage(e)),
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
            Cancel
          </Button>
          <Button disabled={send.isPending} onClick={submit}>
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
              setPicked({ templateId: p.templateId, name: p.name });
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
            {problem}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
