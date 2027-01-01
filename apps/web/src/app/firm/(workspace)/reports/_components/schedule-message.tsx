'use client';

import { REPORT_DELIVERY_MESSAGE_MAX } from '@firmivra/types';
import { Textarea } from '@firmivra/ui';
import { TemplatePicker } from '../../../../../components/template-picker';

/** The schedule's own email message, and the template its words came from. */
export interface DeliveryMessage {
  text: string;
  templateId?: string;
  /** The template's fields that had no value. */
  unresolved: string[];
}

/** The unfilled fields still in the message: it goes out as written, so they hold the save. */
export const openIn = (m: DeliveryMessage): string[] =>
  m.unresolved.filter((f) => m.text.includes(`[${f}]`));

/**
 * Templates Review 3 M17: what the firm says in a scheduled report's email, above the link to the
 * report. Empty, the standard email goes out. Words come from an Email template or are typed;
 * the email never carries the file or a figure, so the hint asks to keep them out here too.
 */
export function ScheduleMessage({
  value,
  onChange,
}: {
  value: DeliveryMessage;
  onChange: (value: DeliveryMessage) => void;
}) {
  const open = openIn(value);
  return (
    <section
      aria-label="Email message"
      data-testid="schedule-message"
      className="flex flex-col gap-2 rounded-control border border-border p-3"
    >
      <div className="self-end">
        <TemplatePicker
          kind="EMAIL"
          target="report-schedule-message"
          context={{}}
          team="The people this schedule is sent to"
          channel="Email, above the link to the report"
          subtitle="The template's words fill the box. You can edit them; the template itself is not changed."
          maxLength={REPORT_DELIVERY_MESSAGE_MAX}
          onPick={(t) =>
            onChange({ text: t.text, templateId: t.templateId, unresolved: t.unresolved })
          }
        />
      </div>
      <Textarea
        label="Email message (optional)"
        hint="Shown above the link to the report. Leave it empty for the standard email. Keep client details and figures out of it: they stay in the report."
        rows={4}
        maxLength={REPORT_DELIVERY_MESSAGE_MAX}
        value={value.text}
        onChange={(e) => onChange({ ...value, text: e.target.value })}
      />
      {open.length > 0 ? (
        <p role="alert" className="text-sm text-warning" data-testid="schedule-message-unfilled">
          Replace {open.map((f) => `[${f}]`).join(', ')} before you save.
        </p>
      ) : null}
    </section>
  );
}
