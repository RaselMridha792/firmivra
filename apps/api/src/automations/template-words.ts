import type { TxClient } from '@firmivra/db';
import type { MessageTemplateKind } from '@firmivra/types';
import type { ClientsActor } from '../clients/clients.service.js';
import { toPlainText } from '../templates/html.js';
import { BUILT_IN_FIELDS, fieldsIn } from '../templates/merge-fields.js';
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

/**
 * What each action takes from its template: the most characters, and the rule's own settings that
 * win over the template's body and subject (no `subject`: the action never uses the template's).
 */
export const TEMPLATE_STEPS = {
  SEND_CLIENT_MESSAGE: { max: 10_000, body: 'body', subject: 'subject' },
  SEND_CLIENT_EMAIL: { max: 10_000, body: 'body', subject: 'subject' },
  SEND_CLIENT_SMS: { max: 1_600, body: 'body' },
  SEND_INTAKE: { max: 500, body: 'message', subject: 'subject' },
  REQUEST_DOCUMENTS: { max: 1_000, body: 'instructions', subject: 'title' },
  SEND_RESOURCE: { max: 2_000, body: 'message' },
  INVITE_TO_BOOK: { max: 2_000, body: 'message' },
} as const;

/** An emailed form carries its own link under the words, as the manual send says it. */
export const intakeValues = (channel: unknown): Record<string, string> =>
  channel === 'EMAIL' ? { 'Organizer Link': 'the link below' } : {};

/** The fields every client's message can fill, and the ones only its trigger's record gives. */
const ALWAYS = [
  ...BUILT_IN_FIELDS.filter((f) => ['CLIENT', 'COMPANY', 'STAFF'].includes(f.group)).map(
    (f) => f.key,
  ),
  'Reschedule Link',
  'Document Upload Link',
  'Portal Message Link',
];
const BY_RECORD: Record<string, string[]> = {
  invoice: BUILT_IN_FIELDS.filter((f) => f.group === 'INVOICE').map((f) => f.key),
  appointment: [
    'Appointment Date',
    'Appointment Time',
    'Appointment Type',
    'Appointment Location/Link',
    'Service Name',
  ],
  task: ['Task Name', 'Service Name'],
};

/**
 * Why an action could never use this template, whoever the client is: a field no automation on this
 * record fills, or more words than the action takes. Null when it can. Read before a rule turns on,
 * so the firm does not learn it from failed runs.
 */
export async function templateProblem(
  tx: TxClient,
  businessId: string,
  action: { type: string; config: Record<string, unknown> },
  t: { kind: string; subject: string | null; body: string; taskTemplateId: string | null },
  recordKind: string | undefined,
): Promise<string | null> {
  const step: { max: number; body?: string; subject?: string } | undefined =
    action.type === 'CREATE_TASK'
      ? { max: Infinity }
      : TEMPLATE_STEPS[action.type as keyof typeof TEMPLATE_STEPS];
  // A Task template that stands for a task template gives that one's steps, not its own words.
  if (!step || (action.type === 'CREATE_TASK' && t.taskTemplateId)) return null;
  const body = step.body && action.config[step.body] ? '' : toPlainText(t.body);
  const subject = step.subject && !action.config[step.subject] ? t.subject : null;
  if (body.length > step.max)
    return `The template is longer than this step takes (${step.max.toLocaleString('en-US')} characters), so the step would stop`;
  const fields = fieldsIn(subject, body);
  if (fields.length === 0) return null;
  const custom = await tx.customMergeField.findMany({
    where: { businessId, fallback: { not: null } },
    select: { key: true },
  });
  const filled = new Set(
    [
      ...ALWAYS,
      ...(BY_RECORD[recordKind ?? ''] ?? []),
      ...custom.map((c) => c.key),
      ...(action.type === 'SEND_INTAKE' ? Object.keys(intakeValues(action.config.channel)) : []),
    ].map((key) => key.toLowerCase()),
  );
  // R3-R03: a text never carries a sensitive field.
  if (t.kind === 'SMS')
    for (const f of BUILT_IN_FIELDS) if (f.sensitive) filled.delete(f.key.toLowerCase());
  const empty = fields.filter((f) => !filled.has(f.toLowerCase())).map((f) => `[${f}]`);
  return empty.length > 0
    ? `The template uses ${empty.join(', ')}, which this automation cannot fill, so the step would stop`
    : null;
}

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
    /** Library fields the action itself has a value for, by field name. */
    given?: Record<string, string>;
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
    renderer.withSample(values, use.given),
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
