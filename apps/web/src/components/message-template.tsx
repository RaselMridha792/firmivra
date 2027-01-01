'use client';

import { type ReactNode, useState } from 'react';
import type { MessageTemplateKind } from '@firmivra/types';
import { type PickedTemplate, TemplatePicker } from './template-picker';

/** The longest message a client conversation takes. */
const MESSAGE_LIMIT = 10_000;

/**
 * Templates Review 3 M08: the firm's Portal Message templates in a message to one client. Such a
 * message is posted exactly as written, so the template is filled from that client first, and the
 * picker gives the words back only once no [field] is left in them.
 */
export function useMessageTemplate({
  kind = 'PORTAL_MESSAGE',
  clientId,
  text,
  target,
  values,
  maxLength = MESSAGE_LIMIT,
  onUse,
}: {
  /** The kinds that fit; Portal Message unless the screen has its own (M12 Payroll). */
  kind?: MessageTemplateKind | readonly MessageTemplateKind[];
  clientId: string | undefined;
  /** What would be sent now: once it is emptied, it no longer came from the template. */
  text: string;
  target: string;
  /** What the record itself knows (a due date, a tax year), by field name. */
  values?: Record<string, string>;
  /** The longest text this message takes, when shorter than a conversation's. */
  maxLength?: number;
  onUse: (picked: PickedTemplate) => void;
}): {
  picker: ReactNode;
  used: boolean;
  /** Sent with the message, so the template's use is recorded. */
  sent: { messageTemplateId?: string };
  reset: () => void;
} {
  const [picked, setPicked] = useState<PickedTemplate>();
  const picker = (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {clientId ? (
          <TemplatePicker
            kind={kind}
            target={target}
            channel="Message in the client portal conversation"
            maxLength={maxLength}
            context={{ clientId }}
            values={values}
            onPick={(t) => {
              setPicked(t);
              onUse(t);
            }}
          />
        ) : (
          <span className="text-sm text-muted">Choose the client first to use a template.</span>
        )}
        {picked && text.trim() ? (
          <span className="text-xs text-muted" data-testid="message-template-note">
            From “{picked.name}”. Edit it here; the template is not changed.
          </span>
        ) : null}
      </div>
    </div>
  );
  return {
    picker,
    used: picked !== undefined,
    sent: picked && text.trim() ? { messageTemplateId: picked.templateId } : {},
    reset: () => setPicked(undefined),
  };
}
