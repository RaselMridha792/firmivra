import type { TxClient } from '@firmivra/db';
import type { MessageTemplateKind, TemplateUsePurpose } from '@firmivra/types';
import type { AuditService } from '../audit/audit.service.js';
import type { ClientsActor } from '../clients/clients.service.js';
import { notFound } from '../workspaces/common.js';
import { visibleTo } from './templates.common.js';

/**
 * Templates Review 3 M02: the firm's active Email template an action's words came from. Another
 * firm's, an unknown, a draft or another kind is 404.
 */
export const requireEmailTemplate = (tx: TxClient, businessId: string, id: string) =>
  requireTemplate(tx, businessId, id, ['EMAIL']);

/** M04: the same for a message that more than one kind fits (a lead's). */
export async function requireTemplate(
  tx: TxClient,
  businessId: string,
  id: string,
  kinds: MessageTemplateKind[],
): Promise<void> {
  const found = await tx.messageTemplate.findFirst({
    where: { businessId, id, status: 'ACTIVE', kind: { in: kinds } },
    select: { id: true },
  });
  if (!found) throw notFound();
}

/**
 * The firm's active template the words of a message, a request or a checklist came from, one the
 * member may use (theirs, a team one, or one shared with them). Any other is 404.
 */
export async function requireUsableTemplate(
  tx: TxClient,
  businessId: string,
  actor: ClientsActor,
  id: string,
  kind?: MessageTemplateKind,
): Promise<void> {
  const found = await tx.messageTemplate.findFirst({
    where: {
      AND: [{ businessId, id, status: 'ACTIVE', ...(kind ? { kind } : {}) }, visibleTo(actor)],
    },
    select: { id: true },
  });
  if (!found) throw notFound();
}

/**
 * Templates Review Two Y04/Y09: one use of a template, written when what it gave actually goes
 * out (a campaign starts, a message is sent, an automation sends it): which version, for what,
 * by whom and when. The log is append-only (the database refuses an update or a delete), and the
 * sent content itself stays on the message, so a later edit, archive or restore never rewrites
 * it. `version` is the one the content was copied from when it is known (Communications keeps
 * it); otherwise the template's version at the time of sending. The purpose is stored in lower
 * case (the table's check), and read back as the contract's value.
 *
 * Templates M20: each use is also an Audit Log entry (`message_template.used`), in the same
 * transaction: the template, its version, the purpose and the record it went into, never the
 * words. An automation's use has no person as its actor.
 */
export async function recordTemplateUse(
  tx: TxClient,
  use: {
    businessId: string;
    templateId: string;
    version?: number | null;
    purpose: TemplateUsePurpose;
    entityType: string;
    entityId: string;
    usedByUserId: string | null;
  },
  audit: Pick<AuditService, 'logIn'>,
): Promise<void> {
  const version =
    use.version ??
    (
      await tx.messageTemplate.findFirst({
        where: { businessId: use.businessId, id: use.templateId },
        select: { version: true },
      })
    )?.version;
  if (version === undefined) return;
  await tx.messageTemplateUse.create({
    data: {
      businessId: use.businessId,
      templateId: use.templateId,
      version,
      purpose: use.purpose.toLowerCase(),
      entityType: use.entityType,
      entityId: use.entityId,
      usedByUserId: use.usedByUserId,
    },
  });
  await audit.logIn(
    tx,
    'message_template.used',
    { type: 'message_template', id: use.templateId },
    {
      version,
      purpose: use.purpose,
      usedFor: use.entityType,
      usedForId: use.entityId,
      ...(use.usedByUserId ? {} : { automated: true }),
    },
    { businessId: use.businessId, ...(use.usedByUserId ? { actorUserId: use.usedByUserId } : {}) },
  );
}
