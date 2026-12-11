'use client';

import {
  CreateMyMessageThreadRequest,
  MESSAGE_ERRORS,
  type MyMessageThreadDetail,
  SendMessageRequest,
} from '@firmivra/types';
import { Button, Input, Modal } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { MessageFiles } from '../../../../../../../components/message-files';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';
import { ATTACH_ERRORS, AttachFiles } from './attach-files';
import { draftKey, draftStore, type MessageDraft, readDraft } from './message-draft';
import { fromLabel, textareaClass, when } from './message-parts';
import { useMessageDraft } from './use-message-draft';

/** One thread: its messages, oldest first. Opening it marks the firm's messages read. */
export function ThreadDialog({
  slug,
  threadId,
  onClose,
}: {
  slug: string;
  threadId: string | null;
  onClose: () => void;
}) {
  return (
    <Modal open={threadId !== null} title="Conversation" onClose={onClose}>
      <div className="grid max-w-modal gap-4">
        {threadId ? (
          <ThreadBody key={threadId} slug={slug} threadId={threadId} onClose={onClose} />
        ) : null}
      </div>
    </Modal>
  );
}

function ThreadBody({
  slug,
  threadId,
  onClose,
}: {
  slug: string;
  threadId: string;
  onClose: () => void;
}) {
  const thread = useApiQuery(['my-messages', slug, 'thread', threadId], () =>
    api.myMessages(slug).get(threadId),
  );
  const markRead = useApiMutation((id: string) => api.myMessages(slug).markRead(id), {
    invalidate: ['my-messages', slug],
  });
  const markUnread = useApiMutation((id: string) => api.myMessages(slug).markUnread(id), {
    invalidate: ['my-messages', slug],
  });
  const unread = thread.data?.unreadCount ?? 0;
  const { mutate } = markRead;
  useEffect(() => {
    if (unread > 0) mutate(threadId);
  }, [threadId, unread, mutate]);
  return (
    <PageState query={thread}>
      {(t) => (
        <>
          <h3 className="font-display text-xl font-bold text-heading">{t.subject}</h3>
          <Messages thread={t} slug={slug} />
          {markUnread.isError ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(markUnread.error, MESSAGE_ERRORS)}
            </p>
          ) : null}
          {t.messages.some((m) => m.from === 'FIRM') ? (
            <Button
              variant="ghost"
              className="justify-self-start text-firm-text! underline hover:bg-folder-surface! enabled:cursor-pointer"
              disabled={markUnread.isPending}
              onClick={() => markUnread.mutate(t.id, { onSuccess: onClose })}
            >
              Mark unread
            </Button>
          ) : null}
          {t.repliesEnabled ? (
            <ReplyForm slug={slug} threadId={t.id} />
          ) : (
            <p className="text-sm text-muted">{MESSAGE_ERRORS.REPLIES_CLOSED}</p>
          )}
        </>
      )}
    </PageState>
  );
}

function Messages({ thread, slug }: { thread: MyMessageThreadDetail; slug: string }) {
  const { business } = usePortal();
  const documents = api.myDocuments(slug);
  const messages = api.myMessages(slug);
  return (
    <ol aria-label="Conversation" className="grid max-h-96 gap-3 overflow-y-auto">
      {thread.messages.map((m) => (
        <li
          key={m.id}
          className={`grid gap-1 rounded-card p-3 ${m.from === 'FIRM' ? 'bg-folder-surface' : 'border border-border'}`}
        >
          <span className="flex flex-wrap justify-between gap-2 text-xs text-muted">
            <span className="font-semibold text-heading">{fromLabel(m, business.name)}</span>
            {when.format(new Date(m.createdAt))}
          </span>
          <p className="text-sm whitespace-pre-wrap text-text">{m.body}</p>
          {/* MSG-F12: the files this login may open: a document through My Documents' own link,
              a file the firm's New Message sent through Messages'. */}
          <MessageFiles
            files={m.attachments}
            open={(f) =>
              f.kind === 'FILE' ? messages.fileDownload(f.id) : documents.download(f.id)
            }
          />
        </li>
      ))}
    </ol>
  );
}

/** R11: the reply is kept until it is sent (closing the conversation or a failed send loses nothing). */
function ReplyForm({ slug, threadId }: { slug: string; threadId: string }) {
  const [kept] = useState(() => readDraft(draftStore(), draftKey(slug, threadId)));
  const form = useForm<SendMessageRequest>({
    resolver: zodResolver(SendMessageRequest),
    defaultValues: { body: kept?.body ?? '' },
  });
  const [files, setFiles] = useState<MessageDraft['files']>(kept?.files ?? []);
  const draft = useMessageDraft(draftKey(slug, threadId), {
    body: form.watch('body') ?? '',
    files,
  });
  const reply = useApiMutation(
    (body: SendMessageRequest) => api.myMessages(slug).reply(threadId, body),
    { invalidate: ['my-messages', slug] },
  );
  return (
    <form
      noValidate
      className="grid gap-2"
      onSubmit={form.handleSubmit((body) =>
        reply.mutate(
          { body: body.body, ...(files.length ? { documentIds: files.map((f) => f.id) } : {}) },
          {
            onSuccess: () => {
              draft.clear();
              setFiles([]);
              form.reset({ body: '' });
            },
          },
        ),
      )}
    >
      <label className="grid gap-1 text-sm font-medium text-text">
        Reply
        <textarea rows={3} className={textareaClass} {...form.register('body')} />
      </label>
      {draft.restored ? (
        <p role="status" className="text-xs text-muted">
          Your unsent reply was kept. Send it when you&apos;re ready.
        </p>
      ) : null}
      {form.formState.errors.body ? (
        <p className="text-sm text-danger">{form.formState.errors.body.message}</p>
      ) : null}
      <AttachFiles slug={slug} files={files} onChange={setFiles} disabled={reply.isPending} />
      {reply.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(reply.error, { ...ATTACH_ERRORS, ...MESSAGE_ERRORS })} Your reply is still
          here.
        </p>
      ) : null}
      <Button
        type="submit"
        className="justify-self-start bg-firm-button! text-on-firm-button! hover:bg-firm-button-hover! focus-visible:outline-firm-primary enabled:cursor-pointer"
        disabled={reply.isPending}
      >
        Send Reply
      </Button>
    </form>
  );
}

/**
 * "Send a Message": a new thread to the firm. `draft` fills the subject and message each time it
 * opens (R06: "Request Deletion" of a document); the client can still change both.
 */
export function NewMessageDialog({
  slug,
  open,
  onClose,
  onSent,
  draft,
  title = 'Send a Message',
}: {
  slug: string;
  open: boolean;
  onClose: () => void;
  onSent: (threadId: string) => void;
  draft?: CreateMyMessageThreadRequest;
  title?: string;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose}>
      {/* Made each time it opens, so a filled draft or a kept one starts the form afresh. */}
      {open ? (
        <NewMessageForm
          slug={slug}
          onClose={onClose}
          onSent={onSent}
          {...(draft ? { draft } : {})}
        />
      ) : null}
    </Modal>
  );
}

/** R11: a new message is kept until it is sent; one the screen fills (draft) is not. */
function NewMessageForm({
  slug,
  onClose,
  onSent,
  draft,
}: {
  slug: string;
  onClose: () => void;
  onSent: (threadId: string) => void;
  draft?: CreateMyMessageThreadRequest;
}) {
  const key = draft ? null : draftKey(slug, null);
  const [saved] = useState(() => (key ? readDraft(draftStore(), key) : null));
  const form = useForm<CreateMyMessageThreadRequest>({
    resolver: zodResolver(CreateMyMessageThreadRequest),
    defaultValues: draft ?? { subject: saved?.subject ?? '', body: saved?.body ?? '' },
  });
  const [files, setFiles] = useState<MessageDraft['files']>(saved?.files ?? []);
  const kept = useMessageDraft(key, {
    subject: form.watch('subject') ?? '',
    body: form.watch('body') ?? '',
    files,
  });
  const create = useApiMutation(
    (body: CreateMyMessageThreadRequest) => api.myMessages(slug).create(body),
    { invalidate: ['my-messages', slug] },
  );
  const errors = form.formState.errors;
  return (
    <form
      noValidate
      className="grid max-w-modal gap-4"
      onSubmit={form.handleSubmit((body) =>
        create.mutate(
          { ...body, ...(files.length ? { documentIds: files.map((f) => f.id) } : {}) },
          {
            onSuccess: (t) => {
              kept.clear();
              setFiles([]);
              form.reset({ subject: '', body: '' });
              onSent(t.id);
            },
          },
        ),
      )}
    >
      <Input label="Subject" error={errors.subject?.message} {...form.register('subject')} />
      <label className="grid gap-1 text-sm font-medium text-text">
        Message
        <textarea rows={6} className={textareaClass} {...form.register('body')} />
      </label>
      {errors.body ? <p className="text-sm text-danger">{errors.body.message}</p> : null}
      {kept.restored ? (
        <p role="status" className="text-xs text-muted">
          Your unsent message was kept. Send it when you&apos;re ready.
        </p>
      ) : null}
      <AttachFiles slug={slug} files={files} onChange={setFiles} disabled={create.isPending} />
      {create.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(create.error, { ...ATTACH_ERRORS, ...MESSAGE_ERRORS })} Your message is
          still here.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          className="bg-firm-button! text-on-firm-button! hover:bg-firm-button-hover! focus-visible:outline-firm-primary enabled:cursor-pointer"
          disabled={create.isPending}
        >
          Send Message
        </Button>
        <Button
          variant="secondary"
          className="border-folder-border! text-firm-text! hover:bg-folder-surface! enabled:cursor-pointer"
          onClick={onClose}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
