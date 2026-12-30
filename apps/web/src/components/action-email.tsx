'use client';

import type { ActionMessage } from '@firmivra/types';
import { Button, Input, Textarea } from '@firmivra/ui';
import { type ReactNode, useState } from 'react';
import { TemplatePicker } from './template-picker';

/** The words chosen for an action's email, with the template's fields still to fill. */
export type ActionEmailDraft = ActionMessage & { name: string; unresolved: string[] };

/** The `[fields]` of the draft nobody has replaced yet: they hold the send. */
export const openFields = (draft: ActionEmailDraft | undefined): string[] =>
  (draft?.unresolved ?? []).filter((f) => `${draft?.subject}\n${draft?.text}`.includes(`[${f}]`));

/** Whether the email cannot go out as it stands: a field, the subject or the text is missing. */
export const emailBlocked = (draft: ActionEmailDraft | undefined): boolean =>
  !!draft && (openFields(draft).length > 0 || !draft.subject.trim() || !draft.text.trim());

/** The request's `message` from the draft. */
export const messageOf = (draft: ActionEmailDraft): ActionMessage => ({
  templateId: draft.templateId,
  subject: draft.subject.trim(),
  text: draft.text.trim(),
});

/** The longest text an action's email takes (ActionMessage). */
const TEXT_LIMIT = 4000;
const SUBJECT_LIMIT = 200;

/**
 * Templates Review 3 M02: the email an action sends (a portal invitation, an approved or declined
 * sign-up), worded from one of the firm's Email templates right where the action is confirmed.
 * Nothing chosen sends the standard email. The words stay editable; the secure link and its
 * button are always added by Firmivra. `blocked` holds the action while a field is unfilled or
 * the subject or text is empty.
 */
export function useActionEmail({
  context,
  target,
  audience,
  adds,
  store,
  fill = (text) => text,
  maxLength = TEXT_LIMIT,
}: {
  /** An existing client, a waiting sign-up or a lead: one only, so their notices stay separate. */
  context: { clientId: string } | { signUpId: string } | { leadId: string } | null;
  /** The action, for tests (data-target). */
  target: string;
  /** Who reads it, to choose a fitting template. */
  audience: string;
  /** What Firmivra adds under the words. */
  adds: string;
  /** The longest text this action's email takes. */
  maxLength?: number;
  /** Fills what the record itself knows into the words, e.g. a form's link (M05). */
  fill?: (text: string) => string;
  /** Where the words are kept when they outlast this screen (M04: Convert to Client's steps). */
  store?: {
    draft: ActionEmailDraft | undefined;
    setDraft: (draft: ActionEmailDraft | undefined) => void;
  };
}): {
  section: ReactNode;
  message: ActionMessage | undefined;
  blocked: boolean;
  reset: () => void;
} {
  const own = useState<ActionEmailDraft>();
  const [draft, setDraft] = store ? ([store.draft, store.setDraft] as const) : own;
  const open = openFields(draft);
  const reset = () => setDraft(undefined);
  const section = context ? (
    <section
      aria-label="Email wording"
      data-testid="action-email"
      className="flex flex-col gap-3 rounded-control border border-border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-text">
          {draft ? `Words from “${draft.name}”.` : 'The standard email is sent.'} {adds}
        </p>
        <TemplatePicker
          kind="EMAIL"
          target={target}
          context={context}
          channel="Email"
          subtitle={audience}
          maxLength={maxLength}
          onPick={(t) =>
            setDraft({
              templateId: t.templateId,
              name: t.name,
              subject: fill(t.subject ?? '').slice(0, SUBJECT_LIMIT),
              text: fill(t.text).slice(0, maxLength),
              unresolved: t.unresolved,
            })
          }
        />
      </div>
      {draft ? (
        <>
          <Input
            label="Email subject"
            maxLength={SUBJECT_LIMIT}
            value={draft.subject}
            onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
          />
          <Textarea
            label="Email message"
            rows={6}
            maxLength={maxLength}
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          />
          {open.length > 0 ? (
            <p role="alert" className="text-sm text-warning" data-testid="action-email-unfilled">
              Replace {open.map((f) => `[${f}]`).join(', ')} before you send.
            </p>
          ) : null}
          <Button variant="ghost" className="self-start" onClick={reset}>
            Use the standard email
          </Button>
        </>
      ) : null}
    </section>
  ) : null;
  return {
    section,
    message: draft ? messageOf(draft) : undefined,
    blocked: emailBlocked(draft),
    reset,
  };
}

/** Who each email is for: a new sign-up is never sent an existing client's notice, or the reverse. */
export const NEW_SIGN_UP =
  'This goes to a new sign-up, not an existing client. Choose a template written for new clients.';
export const DECLINED_SIGN_UP =
  'This goes to someone whose sign-up you decline. Choose a template written for that; your internal reason is never added.';
export const CONVERTED_LEAD =
  'This goes to a lead you are making a new client, with their first portal invitation. Choose a welcome template.';
export const EXISTING_CLIENT =
  'This goes to a client you already have, not a new sign-up. Choose a template for existing clients.';
