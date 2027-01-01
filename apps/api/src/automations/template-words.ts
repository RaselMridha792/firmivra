import type { TxClient } from '@firmivra/db';
import type { MessageTemplateKind } from '@firmivra/types';
import type { ClientsActor } from '../clients/clients.service.js';
import { toPlainText } from '../templates/html.js';
import type { TemplateRenderService } from '../templates/template-render.service.js';
import { fill } from './logic.js';

/** What an action takes from a template, or why it takes nothing (then nothing is sent). */
export type TemplateWords =
  | { ok: true; subject: string | undefined; body: string; used: { id: string; version: number } }
  | { ok: false; code: string; retryable: false; detail: string };

/** The records whose own values a template may use, by the run's record kind. */
const RECORD_ID = {
  invoice: 'invoiceId',
  appointment: 'appointmentId',
  task: 'taskId',
} as const;

const refuse = (code: string, detail: string): TemplateWords => ({
  ok: false,
  code,
  retryable: false,
  detail,
});

/**
 * Templates Review 3 M15: an approved template's words for one automation action, as plain text.
 * Approved is active and offered to Automations ("Include in Automations"). The library's own
 * `[Client First Name]` fields are filled by the Templates renderer from the client and the run's
 * record, as when staff use the template by hand; `{{client.name}}` fields from the rule's values.
 * A field with no value, or words longer than the action takes, stops the step: a client never
 * gets a bare placeholder or a message cut short. `own`: what the rule itself writes, which wins.
 */
export async function templateWords(
  tx: TxClient,
  renderer: TemplateRenderService,
  use: {
    businessId: string;
    actor: ClientsActor;
    clientId: string;
    record: { kind: string; id: string | null };
    templateId: string;
    /** The kind the action takes; undefined takes any kind (rules saved before kinds were checked). */
    kind?: MessageTemplateKind;
    values: Record<string, string>;
    own?: { subject?: string | undefined; body?: string | undefined };
    max: number;
  },
): Promise<TemplateWords> {
  const { businessId } = use;
  const t = await tx.messageTemplate.findFirst({
    where: {
      businessId,
      id: use.templateId,
      ...(use.kind ? { kind: use.kind } : {}),
      status: 'ACTIVE',
      includeInAutomations: true,
    },
    select: { id: true, version: true, kind: true, subject: true, body: true },
  });
  if (!t)
    return refuse(
      'TEMPLATE_UNAVAILABLE',
      'The template is not active or no longer included in automations',
    );
  const own = RECORD_ID[use.record.kind as keyof typeof RECORD_ID];
  const values = await renderer.liveValues(tx, businessId, use.actor, {
    clientId: use.clientId,
    ...(own && use.record.id ? { [own]: use.record.id } : {}),
  });
  const shown = renderer.render(
    {
      kind: t.kind,
      // Only the parts used are checked: the rule's own words need nothing from the template's.
      subject: use.own?.subject ? null : t.subject,
      previewText: null,
      body: use.own?.body ? '' : t.body,
    },
    values,
    false,
  );
  const missing = [...shown.unresolved, ...(shown.withheld ?? [])];
  if (missing.length > 0)
    return refuse(
      'TEMPLATE_FIELDS_EMPTY',
      `The template has a field with no value here (${missing.join(', ')}), so nothing was sent`.slice(
        0,
        280,
      ),
    );
  const body = use.own?.body || fill(toPlainText(shown.body), use.values);
  if (body.length > use.max)
    return refuse(
      'TEMPLATE_TOO_LONG',
      `The template is longer than this step takes (${use.max.toLocaleString('en-US')} characters), so nothing was sent`,
    );
  const subject = use.own?.subject || (shown.subject ? fill(shown.subject, use.values) : undefined);
  return { ok: true, subject, body, used: { id: t.id, version: t.version } };
}
