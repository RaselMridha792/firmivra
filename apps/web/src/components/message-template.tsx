'use client';

import { type ReactNode, useState } from 'react';
import type { MessageTemplateKind } from '@firmivra/types';
import { type PickedTemplate, TemplatePicker } from './template-picker';

/** The longest message a client conversation takes. */
const MESSAGE_LIMIT = 10_000;

/**
 * Templates Review 3 M08: the firm's Portal Message templates in a message to one client. Such a
 * message is posted exactly as written, so the template is filled from that client first; a field
 * that has no value is named, and `unfilled` holds the send until it is replaced.
 */
export function useMessageTemplate({
  kind = 'PORTAL_MESSAGE',
  clientId,
  text,
  target,
  maxLength = MESSAGE_LIMIT,
  onUse,
}: {
  /** The kinds that fit; Portal Message unless the screen has its own (M12 Payroll). */
  kind?: MessageTemplateKind | readonly MessageTemplateKind[];
  clientId: string | undefined;
  /** What would be sent now, to see which unfilled fields are still in it. */
  text: string;
  target: string;
  /** The longest text this message takes, when shorter than a conversation's. */
  maxLength?: number;
  onUse: (picked: PickedTemplate) => void;
}): {
  picker: ReactNode;
  unfilled: boolean;
  used: boolean;
  /** Sent with the message, so the template's use is recorded. */
  sent: { messageTemplateId?: string };
  reset: () => void;
} {
  const [picked, setPicked] = useState<PickedTemplate>();
  const open = (picked?.unresolved ?? []).filter((f) => text.includes(`[${f}]`));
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
            onPick={(t) => {
              // A second template keeps the first one's unfilled fields in sight.
              setPicked({
                ...t,
                unresolved: [...new Set([...(picked?.unresolved ?? []), ...t.unresolved])],
              });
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
      {open.length > 0 ? (
        <p role="alert" className="text-xs text-warning" data-testid="message-template-unfilled">
          Replace {open.map((f) => `[${f}]`).join(', ')} before you send.
        </p>
      ) : null}
    </div>
  );
  return {
    picker,
    unfilled: open.length > 0,
    used: picked !== undefined,
    sent: picked && text.trim() ? { messageTemplateId: picked.templateId } : {},
    reset: () => setPicked(undefined),
  };
}
