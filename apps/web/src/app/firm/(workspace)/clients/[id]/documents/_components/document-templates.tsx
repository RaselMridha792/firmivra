'use client';

import type { OutboundChannel } from '@firmivra/types';
import { Button, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useState } from 'react';
import { OriginLink } from '../../../../../../../components/origin-link';
import {
  type PickedTemplate,
  TemplatePicker,
} from '../../../../../../../components/template-picker';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { isDocumentMessage } from './document-message-fit';

/**
 * Templates M06: the client's record keeps the two kinds of document template apart. A request
 * checklist is the list of documents to ask for: it starts Create Document Request for this
 * client with those documents (the message to send is chosen there). A document message is words
 * only, sent to the client now (a follow-up, a received confirmation).
 */
export function DocumentTemplates({
  clientId,
  canRequest,
  onSent,
}: {
  clientId: string;
  canRequest: boolean;
  onSent: (text: string) => void;
}) {
  const checklists = useApiQuery(['document-request-templates'], () =>
    api.documentLibrary.templates(),
  );
  const [messaging, setMessaging] = useState(false);
  const list = checklists.data ?? [];
  return (
    <section
      aria-labelledby="document-templates-title"
      data-testid="document-templates"
      className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="document-templates-title" className="text-base font-semibold text-heading">
          Document templates
        </h2>
        <Button
          variant="secondary"
          data-testid="document-message-open"
          onClick={() => setMessaging(true)}
        >
          Message About Documents
        </Button>
      </div>
      {canRequest ? (
        <div className="flex flex-col gap-2" data-testid="request-checklists">
          <p className="text-sm text-muted">
            Request checklists set which documents are asked for. The message sent with the request
            is chosen when you create it.
          </p>
          {checklists.isPending ? (
            <p className="text-sm text-muted">Loading checklists…</p>
          ) : checklists.isError ? (
            <p className="text-sm text-text">{errorMessage(checklists.error)}</p>
          ) : list.length === 0 ? (
            <p className="text-sm text-muted">
              The firm has no request checklists yet. They are set up in Documents &gt; Settings.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-divider">
              {list.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-heading">
                      {t.name}
                    </span>
                    <span className="block text-xs text-muted">
                      {t.items.length} {t.items.length === 1 ? 'document' : 'documents'}
                    </span>
                  </span>
                  <OriginLink
                    href={`/documents/requests/new?clientId=${encodeURIComponent(clientId)}&template=${encodeURIComponent(t.id)}`}
                    aria-label={`Request with ${t.name}`}
                    className="text-sm font-medium text-action underline"
                  >
                    Request
                  </OriginLink>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      {messaging ? (
        <DocumentMessageDialog
          clientId={clientId}
          onClose={() => setMessaging(false)}
          onSent={(text) => {
            setMessaging(false);
            onSent(text);
          }}
        />
      ) : null}
    </section>
  );
}

const BODY_MAX = 10_000;

/** Templates M06: words about documents, from an Email template, sent to this client now. */
function DocumentMessageDialog({
  clientId,
  onClose,
  onSent,
}: {
  clientId: string;
  onClose: () => void;
  onSent: (text: string) => void;
}) {
  const [channel, setChannel] = useState<OutboundChannel>('EMAIL');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [picked, setPicked] = useState<Pick<PickedTemplate, 'templateId' | 'name'> | null>(null);
  const [problem, setProblem] = useState('');
  const send = useApiMutation(async () => {
    const draft = await api.messages.outbound.create({
      channel,
      subject: channel === 'EMAIL' ? subject.trim() : null,
      body,
      clientIds: [clientId],
      templateId: picked?.templateId ?? null,
    });
    return api.messages.outbound.send(draft.id, { version: draft.updatedAt });
  });
  const submit = () => {
    setProblem('');
    if (channel === 'EMAIL' && !subject.trim()) return setProblem('Enter a subject.');
    if (!body.trim()) return setProblem('Enter a message, or use a template.');
    send.mutate(undefined, {
      onSuccess: () => onSent('Message sent.'),
      onError: (e) => setProblem(errorMessage(e)),
    });
  };
  return (
    <Modal
      open
      title="Message About Documents"
      subtitle="Words only, sent to this client now. To ask for documents, use a request checklist."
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
      <div className="flex flex-col gap-3" data-testid="document-message">
        <Select
          label="Send by"
          value={channel}
          onChange={(e) => setChannel(e.target.value as OutboundChannel)}
          options={[
            { value: 'EMAIL', label: 'Email' },
            { value: 'PORTAL', label: 'Client portal' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-3">
          <TemplatePicker
            kind="EMAIL"
            context={{ clientId }}
            target="document-message"
            channel={channel === 'EMAIL' ? 'Email to the client' : 'Client portal message'}
            maxLength={BODY_MAX}
            suggest={isDocumentMessage}
            onPick={(p) => {
              setBody(p.text);
              if (p.subject) setSubject(p.subject);
              setPicked({ templateId: p.templateId, name: p.name });
            }}
          />
          {picked ? (
            <span className="text-sm text-muted" data-testid="document-message-template">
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
