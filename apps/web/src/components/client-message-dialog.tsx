'use client';

import {
  type CreateMessageThreadRequest,
  MESSAGE_ERRORS,
  type MessageTemplateKind,
} from '@firmivra/types';
import { Button, Input, Modal, Textarea } from '@firmivra/ui';
import { type ReactNode, useState } from 'react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { useApiMutation } from '../lib/query';
import { LeaveDialog } from './leave-message-dialog';
import { EmailChoices, useEmailChoices } from './message-email-choices';
import { useMessageTemplate } from './message-template';

/**
 * Templates Review 3 M12 and M16: a message to one client about one record, sent from the action
 * it belongs to. The words come from the firm's templates of `kind` or are typed; it goes to the
 * client's portal conversation, only when someone sends it. `before` runs once ahead of the
 * message: a retry after a failed message does not repeat it.
 */
export function ClientMessageDialog({
  client,
  about,
  kind,
  errors,
  testId,
  title,
  subject: initialSubject,
  target,
  engagementId,
  related,
  before,
  fill = (text) => text,
  sendLabel = 'Send Message',
  children,
  onSent,
  onClose,
}: {
  client: { id: string; displayName: string };
  /** The record it is about, beside the client's name. */
  about: string;
  kind: MessageTemplateKind | readonly MessageTemplateKind[];
  /** The screen's own words for its API errors. */
  errors?: Record<string, string>;
  testId: string;
  title: string;
  subject: string;
  target: string;
  engagementId: string | undefined;
  /** M10: the record the conversation is linked to, as Send Message does from it. */
  related?: CreateMessageThreadRequest['related'];
  before?: () => Promise<unknown>;
  /** Fills what the record itself knows into a template's words, e.g. its due date. */
  fill?: (text: string) => string;
  sendLabel?: string;
  /** What staff should know first; `add` puts a line under the message. */
  children?: (add: (line: string) => void) => ReactNode;
  onSent: () => void;
  onClose: () => void;
}) {
  const [subject, setSubject] = useState(initialSubject);
  const [body, setBody] = useState('');
  const [ready, setReady] = useState(!before);
  const [leaving, setLeaving] = useState(false);
  const add = (line: string) => setBody((b) => (b.trim() ? `${b.trimEnd()}\n\n${line}` : line));
  const template = useMessageTemplate({
    kind,
    clientId: client.id,
    text: `${subject}\n${body}`,
    target,
    onUse: (t) => add(fill(t.text)),
  });
  const choices = useEmailChoices(client.id);
  const send = useApiMutation(
    async () => {
      if (before && !ready) {
        await before();
        setReady(true);
      }
      return api.messages.create(client.id, {
        subject,
        body,
        addToTimeline: true,
        ...template.sent,
        ...(engagementId ? { engagementId } : {}),
        ...(related ? { related } : {}),
        ...(choices.delivery ? { delivery: choices.delivery } : {}),
      });
    },
    { invalidate: ['messages'], onSuccess: onSent },
  );
  const unsaved = body.trim() !== '' || subject !== initialSubject;
  return (
    <>
      <LeaveDialog open={leaving} onStay={() => setLeaving(false)} onLeave={onClose} />
      <Modal
        open={!leaving}
        title={title}
        subtitle={`${client.displayName} · ${about}`}
        onClose={() => (unsaved ? setLeaving(true) : onClose())}
      >
        <form
          className="flex flex-col gap-4"
          data-testid={testId}
          onSubmit={(e) => {
            e.preventDefault();
            if (!template.unfilled) send.mutate();
          }}
        >
          {children?.(add)}
          <Input
            label="Subject"
            required
            maxLength={200}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          {template.picker}
          <Textarea
            label="Message"
            required
            rows={7}
            maxLength={10_000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <p className="text-sm text-muted">
            It goes to the client’s portal conversation, and they get the email you choose here.
          </p>
          <EmailChoices choices={choices} clientName={client.displayName} />
          {send.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(send.error, { ...MESSAGE_ERRORS, ...errors })}
            </p>
          ) : null}
          <Button
            type="submit"
            className="self-end"
            disabled={send.isPending || template.unfilled || !subject.trim() || !body.trim()}
          >
            {send.isPending ? 'Sending…' : sendLabel}
          </Button>
        </form>
      </Modal>
    </>
  );
}
