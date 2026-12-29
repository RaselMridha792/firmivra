'use client';

import type { ActionMessage } from '@firmivra/types';
import { Button, Input, Textarea } from '@firmivra/ui';
import { type ReactNode, useState } from 'react';
import { TemplatePicker } from './template-picker';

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
}: {
  /** An existing client, or a waiting sign-up: never both, so their notices stay separate. */
  context: { clientId: string } | { signUpId: string } | null;
  /** The action, for tests (data-target). */
  target: string;
  /** Who reads it, to choose a fitting template. */
  audience: string;
  /** What Firmivra adds under the words. */
  adds: string;
}): {
  section: ReactNode;
  message: ActionMessage | undefined;
  blocked: boolean;
  reset: () => void;
} {
  const [draft, setDraft] = useState<ActionMessage & { name: string; unresolved: string[] }>();
  const open = (draft?.unresolved ?? []).filter((f) =>
    `${draft?.subject}\n${draft?.text}`.includes(`[${f}]`),
  );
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
          maxLength={TEXT_LIMIT}
          onPick={(t) =>
            setDraft({
              templateId: t.templateId,
              name: t.name,
              subject: (t.subject ?? '').slice(0, SUBJECT_LIMIT),
              text: t.text,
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
            maxLength={TEXT_LIMIT}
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
    message: draft
      ? { templateId: draft.templateId, subject: draft.subject.trim(), text: draft.text.trim() }
      : undefined,
    blocked: !!draft && (open.length > 0 || !draft.subject.trim() || !draft.text.trim()),
    reset,
  };
}

/** Who each email is for: a new sign-up is never sent an existing client's notice, or the reverse. */
export const NEW_SIGN_UP =
  'This goes to a new sign-up, not an existing client. Choose a template written for new clients.';
export const DECLINED_SIGN_UP =
  'This goes to someone whose sign-up you decline. Choose a template written for that; your internal reason is never added.';
export const EXISTING_CLIENT =
  'This goes to a client you already have, not a new sign-up. Choose a template for existing clients.';
