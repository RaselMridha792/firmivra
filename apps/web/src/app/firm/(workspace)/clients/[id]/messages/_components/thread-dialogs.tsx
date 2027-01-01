'use client';

import { type CreateMessageThreadRequest, MESSAGE_ERRORS } from '@firmivra/types';
import { Button, Checkbox, Input, Modal } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  EmailChoices,
  useEmailChoices,
} from '../../../../../../../components/message-email-choices';
import { useMessageTemplate } from '../../../../../../../components/message-template';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { LeaveDialog } from '../../../../../../../components/leave-message-dialog';
import { useClientRecord } from '../../_components/use-client-record';
import { textareaClass, when } from './parts';

const refresh = { invalidate: ['messages'] };

function Problem({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {errorMessage(error, MESSAGE_ERRORS)}
    </p>
  );
}

/**
 * Octavia's E9: before sending, who it goes to, where and how they hear of it. A firm message goes
 * to the client's portal conversation; the client's active primary portal login gets the email
 * the choices below make (Tax Returns Review 2, Messaging).
 */
function Recipient({ clientId }: { clientId: string }) {
  const record = useClientRecord(clientId);
  const c = record.data;
  const login = c?.portalLogins.find((l) => l.portalRole === 'PRIMARY' && l.status === 'ACTIVE');
  return (
    <dl
      className="grid gap-1 rounded-control border border-border bg-subtle p-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4"
      data-testid="message-recipient"
      aria-label="Who this goes to"
    >
      <dt className="text-muted">To</dt>
      <dd className="wrap-anywhere text-text">{c?.displayName ?? 'The client'}</dd>
      <dt className="text-muted">Where</dt>
      <dd className="text-text">Their client portal conversation</dd>
      <dt className="text-muted">Notice</dt>
      <dd className="wrap-anywhere text-text">
        {record.isPending
          ? '…'
          : login
            ? `An email to ${login.email}, as chosen below`
            : 'None: they have no active portal login yet, so they see it once they sign in'}
      </dd>
    </dl>
  );
}

/** One thread, oldest message first. Opening it marks the client's messages read for the firm. */
export function ThreadDialog({ threadId, onClose }: { threadId: string; onClose: () => void }) {
  const thread = useApiQuery(['messages', 'thread', threadId], () => api.messages.get(threadId));
  const { mutate: markRead } = useApiMutation((tid: string) => api.messages.markRead(tid), refresh);
  const choices = useEmailChoices(thread.data?.client.id);
  const [reply, setReply] = useState('');
  // Templates Review 3 M08: the firm's Portal Message templates, filled from this client.
  const template = useMessageTemplate({
    clientId: thread.data?.client.id,
    text: reply,
    target: 'Reply',
    onUse: (t) => setReply(reply.trim() ? `${reply.trimEnd()}\n\n${t.text}` : t.text),
  });
  const send = useApiMutation(
    (body: string) =>
      api.messages.send(threadId, {
        body,
        ...template.sent,
        ...(choices.delivery ? { delivery: choices.delivery } : {}),
      }),
    refresh,
  );
  useEffect(() => markRead(threadId), [threadId, markRead]);

  return (
    <Modal open title={thread.data?.subject ?? 'Message'} onClose={onClose}>
      <PageState query={thread}>
        {(t) => (
          <div className="flex flex-col gap-4">
            <ol aria-label="Conversation" className="flex flex-col gap-3">
              {t.messages.map((m) => {
                const firm = m.direction === 'FIRM_TO_CLIENT';
                return (
                  <li
                    key={m.id}
                    className={`max-w-prose rounded-card p-3 ${firm ? 'ml-auto bg-folder-surface' : 'mr-auto border border-border bg-subtle'}`}
                  >
                    <p className="text-xs text-muted">
                      {m.sender.name} · {when.format(new Date(m.createdAt))}
                      {firm && m.readAt ? ' · Read' : ''}
                    </p>
                    <p className="whitespace-pre-wrap">{m.body}</p>
                  </li>
                );
              })}
            </ol>
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (template.unfilled) return;
                send.mutate(reply, {
                  onSuccess: () => {
                    setReply('');
                    template.reset();
                    choices.reset();
                  },
                });
              }}
            >
              {template.picker}
              <label htmlFor="reply" className="text-sm font-medium">
                Reply
              </label>
              <textarea
                id="reply"
                rows={4}
                required
                className={textareaClass}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
              />
              <Recipient clientId={t.client.id} />
              <EmailChoices choices={choices} clientName={t.client.displayName} />
              <Problem error={send.error} />
              <Button
                type="submit"
                className="self-end"
                disabled={send.isPending || template.unfilled}
              >
                {send.isPending ? 'Sending…' : 'Send Reply'}
              </Button>
            </form>
          </div>
        )}
      </PageState>
    </Modal>
  );
}

export function NewThreadDialog({
  clientId,
  onClose,
  engagementId,
  related,
  initialSubject = '',
  onSent,
}: {
  clientId: string;
  onClose: () => void;
  /** TX-F05: the service record the conversation is about (a tax return's engagement). */
  engagementId?: string;
  /** TR-4: the record the conversation is about (MSG-F13's Related To), e.g. a tax return. */
  related?: CreateMessageThreadRequest['related'];
  initialSubject?: string;
  /** Called once the message is sent, before the dialog closes. */
  onSent?: () => void;
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState('');
  const template = useMessageTemplate({
    clientId,
    text: `${subject}\n${body}`,
    target: 'New Message',
    onUse: (t) => {
      setBody(body.trim() ? `${body.trimEnd()}\n\n${t.text}` : t.text);
      if (t.subject && !subject.trim()) setSubject(t.subject);
    },
  });
  // Clients Review 2 (N8-05): on by default, as the owner wants every client action reported.
  const [addToTimeline, setAddToTimeline] = useState(true);
  const qc = useQueryClient();
  const choices = useEmailChoices(clientId);
  const create = useApiMutation(
    () =>
      api.messages.create(clientId, {
        subject,
        body,
        addToTimeline,
        ...template.sent,
        ...(engagementId ? { engagementId } : {}),
        ...(related ? { related } : {}),
        ...(choices.delivery ? { delivery: choices.delivery } : {}),
      }),
    refresh,
  );
  // M21 (Messaging Review 2): closing with unsaved text asks first.
  const [leaving, setLeaving] = useState(false);
  const unsaved = body.trim() !== '' || subject !== initialSubject;
  return (
    <>
      <LeaveDialog open={leaving} onStay={() => setLeaving(false)} onLeave={onClose} />
      <Modal
        open={!leaving}
        title="New Message"
        onClose={() => (unsaved ? setLeaving(true) : onClose())}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (template.unfilled) return;
            create.mutate(undefined, {
              onSuccess: () => {
                // The client's Activity and Last Activity show the new entry.
                if (addToTimeline) void qc.invalidateQueries({ queryKey: ['clients', clientId] });
                onSent?.();
                onClose();
              },
            });
          }}
        >
          <Input
            label="Subject"
            required
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          {template.picker}
          <div className="flex flex-col gap-1">
            <label htmlFor="new-message" className="text-sm font-medium">
              Message
            </label>
            <textarea
              id="new-message"
              rows={6}
              required
              className={textareaClass}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <Recipient clientId={clientId} />
          <EmailChoices choices={choices} />
          <div className="flex flex-col">
            <Checkbox
              label="Add to Client Timeline"
              checked={addToTimeline}
              onChange={(e) => setAddToTimeline(e.target.checked)}
            />
            <p className="text-xs text-muted">
              Once sent, the client&apos;s Activity shows the subject, who sent it and when, never
              the message.
            </p>
          </div>
          <Problem error={create.error} />
          <Button type="submit" disabled={create.isPending || template.unfilled}>
            {create.isPending ? 'Sending…' : 'Send Message'}
          </Button>
        </form>
      </Modal>
    </>
  );
}
