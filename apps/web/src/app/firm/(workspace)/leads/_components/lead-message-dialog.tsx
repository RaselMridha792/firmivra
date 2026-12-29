'use client';

import { LeadMessageRequest as LeadMessageSchema, type LeadMessageRequest } from '@firmivra/types';
import { Button, Input, Modal, Textarea } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useCallback, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { type PickedTemplate, TemplatePicker } from '../../../../../components/template-picker';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { EmailMessageField } from './lead-email-field';
import { LEAD_PIPELINE_KEY } from './lead-shared';
import {
  htmlToText,
  MESSAGE_ERRORS,
  type MessageRecipient,
  sendSummary,
  textToHtml,
} from './lead-message';

export { type MessageRecipient, recipientOf } from './lead-message';

interface LeadMessageDialogProps {
  open: boolean;
  recipients: MessageRecipient[];
  channel: 'EMAIL' | 'SMS';
  onClose: () => void;
  /** M04: the lead's appointment this message invites them to (its fields fill the template). */
  appointmentId?: string;
}

/** The longest message (LeadMessageRequest). */
const LIMIT = 5000;

/**
 * Shared single-lead and bulk email/SMS composer (Octavia's Leads review, item 9): it shows who
 * the message goes to, at the saved number or address, before anything is sent, and leaves out a
 * lead with no saved phone for a text. After sending it says how many went and why the others did
 * not, and the refusal when texts are not set up for the firm, in plain words. An email is
 * formatted (item 8): fonts, sizes, images and the member's signature (lead-email-field.tsx), sent
 * as HTML with its plain form as `body`. To one lead, Use a Template (Templates Review 3 M04) gives
 * a first response, a follow-up, a consultation invite or a welcome, filled in from that lead; the
 * send waits until every `[Field]` it could not fill is replaced.
 */
export function LeadMessageDialog({
  open,
  recipients,
  channel,
  onClose,
  appointmentId,
}: LeadMessageDialogProps) {
  const ids = recipients.map((r) => r.id);
  const { register, handleSubmit, formState, setValue, control } = useForm<LeadMessageRequest>({
    resolver: zodResolver(LeadMessageSchema),
    defaultValues: { ids, channel, subject: '', body: '' },
  });
  // The formatted email and its plain form, as the editor changes (never for a text).
  const setEmail = useCallback(
    (html: string) => {
      setValue('html', html);
      setValue('body', htmlToText(html));
    },
    [setValue],
  );
  const send = useApiMutation((body: LeadMessageRequest) => api.leadPipeline.message(body), {
    invalidate: LEAD_PIPELINE_KEY,
  });
  const sms = channel === 'SMS';
  const [words, setWords] = useState<PickedTemplate & { n: number }>();
  const [subject, text] = useWatch({ control, name: ['subject', 'body'] });
  const unfilled = (words?.unresolved ?? []).filter((f) =>
    `${subject ?? ''}\n${text}`.includes(`[${f}]`),
  );
  const only = recipients.length === 1 ? recipients[0] : undefined;
  const fillFrom = (t: PickedTemplate) => {
    setWords((w) => ({ ...t, n: (w?.n ?? 0) + 1 }));
    if (sms) setValue('body', t.text, { shouldValidate: true });
    else if (t.subject) setValue('subject', t.subject.slice(0, 200));
  };
  const reachable = sms ? recipients.filter((r) => r.phone) : recipients;
  const title = sms ? 'Send SMS' : 'Send Email';
  const sent = send.data;
  return (
    <Modal
      open={open}
      title={title}
      subtitle={
        only
          ? appointmentId
            ? 'Invite this lead to their consultation.'
            : 'Send a message to this lead.'
          : `Send a message to ${recipients.length} selected leads.`
      }
      onClose={onClose}
      footer={
        sent ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="lead-message-form"
              disabled={send.isPending || reachable.length === 0 || unfilled.length > 0}
            >
              {send.isPending ? 'Sending…' : 'Send'}
            </Button>
          </>
        )
      }
    >
      <form
        id="lead-message-form"
        className="flex flex-col gap-4"
        data-testid={`lead-message-${channel.toLowerCase()}`}
        noValidate
        onSubmit={handleSubmit((body) => {
          if (unfilled.length === 0)
            send.mutate({
              ...body,
              ids,
              ...(words ? { templateId: words.templateId } : {}),
            });
        })}
      >
        <section aria-label="Recipients" className="flex flex-col gap-1 text-sm">
          <h3 className="font-semibold text-heading">
            {sms ? 'Texted at the saved number' : 'Sent to the saved address'}
          </h3>
          <ul
            className="max-h-36 overflow-y-auto rounded-lg bg-canvas px-3 py-2"
            data-testid="message-recipients"
          >
            {recipients.map((r) => (
              <li key={r.id} className="flex flex-wrap justify-between gap-x-3">
                <span className="text-heading">{r.name}</span>
                {sms ? (
                  r.phone ? (
                    <span className="text-text">{r.phone}</span>
                  ) : (
                    <span className="text-danger">No phone number: left out</span>
                  )
                ) : (
                  <span className="break-all text-text">{r.email}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
        {sent ? (
          <p role="status" data-testid="message-result" className="text-sm text-success">
            {sendSummary(sent, recipients, channel)}
          </p>
        ) : (
          <>
            {only ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 text-sm text-text">
                  {words
                    ? `Words from “${words.name}”.`
                    : 'Start from a template, filled in from this lead.'}
                </p>
                <TemplatePicker
                  kind={
                    appointmentId
                      ? ['LEAD_FOLLOW_UP', 'APPOINTMENT']
                      : ['LEAD_FOLLOW_UP', sms ? 'SMS' : 'EMAIL']
                  }
                  context={{ leadId: only.id, appointmentId }}
                  target={sms ? 'Lead SMS' : 'Lead Email'}
                  channel={sms ? 'Text message' : 'Email'}
                  maxLength={LIMIT}
                  subtitle="The template's words fill the message, from this lead where they are known. You can edit them; the template itself is not changed."
                  onPick={fillFrom}
                />
              </div>
            ) : null}
            {sms ? null : <Input label="Subject" maxLength={200} {...register('subject')} />}
            {sms ? (
              <Textarea
                label="Message"
                required
                rows={5}
                maxLength={LIMIT}
                error={formState.errors.body?.message}
                {...register('body')}
              />
            ) : (
              <EmailMessageField
                key={words?.n ?? 0}
                start={words ? textToHtml(words.text) : undefined}
                onChange={setEmail}
                error={
                  formState.errors.body?.type === 'too_small'
                    ? 'Write a message'
                    : (formState.errors.body?.message ?? formState.errors.html?.message)
                }
              />
            )}
            {unfilled.length > 0 ? (
              <p role="alert" className="text-sm text-warning" data-testid="lead-message-unfilled">
                Replace {unfilled.map((f) => `[${f}]`).join(', ')} before you send.
              </p>
            ) : null}
            {reachable.length === 0 ? (
              <p className="text-sm text-muted">
                None of these leads has a saved phone number. Add one on the lead, or send an email.
              </p>
            ) : null}
          </>
        )}
        {send.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(send.error, MESSAGE_ERRORS)}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
