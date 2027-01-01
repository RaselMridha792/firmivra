import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import {
  type AutomationConfirmationList,
  type AutomationEventConfirmation,
  type ConfirmAutomationEventRequest,
  type PermissionModule,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import { providerName } from './audit-events.js';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { isUniqueViolation } from '../workspaces/common.js';
import { autoErrors, memberCan } from './automations.common.js';
import { AutomationsReadService } from './automations-read.service.js';
import { eventOf } from './catalog.js';

// Manual Event Confirmation (Octavia's Oct 28 review, AU-F31 to F33; R1's
// automation_event_confirmations). A member reports one known external outcome for one record and
// occurrence: one row each (no bulk), only while Automation Settings has it on, by an Owner or
// Admin or a member with that module's manage right. It records the fact and nothing else: no
// return is filed, no payment made, no record's status changed. Rules on the event pick it up as
// an occurrence keyed as the engine keys runs, so provider evidence added later (AU-F32) never
// starts a second run.

type Body = z.output<typeof ConfirmAutomationEventRequest>;

/** The permission module a confirmable event's module answers to. */
const PERMISSION_MODULE: Record<string, PermissionModule> = {
  TAX_RETURNS: 'TAX_RETURNS',
  PAYROLL: 'PAYROLL',
  COMPLIANCE_DEADLINES: 'COMPLIANCE',
};

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });

const confirmationSelect = {
  id: true,
  eventCode: true,
  recordKind: true,
  recordId: true,
  occurrenceKey: true,
  confirmedAt: true,
  reference: true,
  note: true,
  evidenceDocumentId: true,
  providerVerifiedAt: true,
  providerCode: true,
  providerReference: true,
  client: { select: { id: true, displayName: true } },
  confirmedBy: { select: { userId: true, user: { select: { name: true } } } },
} satisfies Prisma.AutomationEventConfirmationSelect;
type Row = Prisma.AutomationEventConfirmationGetPayload<{ select: typeof confirmationSelect }>;

const viewOf = (r: Row): AutomationEventConfirmation => ({
  id: r.id,
  event: r.eventCode,
  eventLabel: eventOf(r.eventCode)?.label ?? r.eventCode,
  recordKind: r.recordKind,
  recordId: r.recordId,
  occurrence: r.occurrenceKey.slice(`${r.eventCode}:${r.recordId}:`.length).split('#')[0]!,
  client: r.client,
  confirmedBy: { userId: r.confirmedBy.userId, name: r.confirmedBy.user.name },
  confirmedAt: r.confirmedAt.toISOString(),
  reference: r.reference,
  note: r.note,
  evidenceDocumentId: r.evidenceDocumentId,
  providerEvidence:
    r.providerVerifiedAt && r.providerCode && r.providerReference
      ? {
          verifiedAt: r.providerVerifiedAt.toISOString(),
          provider: r.providerCode,
          providerName: providerName(r.providerCode),
          reference: r.providerReference,
        }
      : null,
});

/** The record a confirmable event is about, in this firm: its client, or 404. */
async function clientOfRecord(
  tx: TxClient,
  businessId: string,
  recordKind: string,
  recordId: string,
): Promise<string> {
  // Automations Review 3 R03: a custom event is about the client itself (a live one).
  if (recordKind === 'client') {
    const c = await tx.client.findFirst({
      where: { businessId, id: recordId, archivedAt: null },
      select: { id: true },
    });
    if (c) return c.id;
  } else if (recordKind === 'tax_return') {
    const r = await tx.taxReturn.findFirst({
      where: { businessId, id: recordId },
      select: { clientId: true },
    });
    if (r) return r.clientId;
  } else if (recordKind === 'payroll_run') {
    const r = await tx.payrollRun.findFirst({
      where: { businessId, id: recordId },
      select: { payrollClient: { select: { clientId: true } } },
    });
    if (r) return r.payrollClient.clientId;
  } else if (recordKind === 'deadline') {
    const r = await tx.complianceDeadline.findFirst({
      where: { businessId, id: recordId, archivedAt: null },
      select: { clientId: true },
    });
    if (r) return r.clientId;
  }
  throw notFound();
}

@Injectable()
export class ConfirmationsService {
  constructor(
    private readonly read: AutomationsReadService,
    private readonly audit: AuditService,
    private readonly grants: PermissionGrantsService,
  ) {}

  confirm(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    body: Body,
  ): Promise<AutomationEventConfirmation> {
    return this.read.inFirm(businessId, async (tx) => {
      const ctx = await this.read.ctx(tx, businessId, tenant, userId);
      const event = eventOf(body.event);
      if (!event?.confirmation)
        throw autoErrors.invalid('event', 'This is not an outcome a member confirms');
      // Automations Review 3 R03: a custom event is named by its reference.
      if (event.recordKind === 'client' && !body.reference)
        throw autoErrors.invalid('reference', 'Enter the event’s name');
      // Who may: an Owner or Admin, or a member with the source module's manage right.
      const module = PERMISSION_MODULE[event.module];
      const allowed =
        ctx.perms.admin ||
        (module !== undefined &&
          tenant.kind === 'staff' &&
          (await memberCan(this.grants, tenant, userId, module, 'MANAGE')));
      if (!allowed) throw autoErrors.forbidden();
      // Another firm's record or document is 404 before anything else; then the switch; then
      // the evidence must be the record's client's.
      const clientId = await clientOfRecord(tx, businessId, event.recordKind, body.recordId);
      // The legacy Staff role reaches only its assigned clients, as in the list below.
      if (
        tenant.kind === 'staff' &&
        tenant.role === 'STAFF' &&
        (await tx.client.count({ where: { businessId, id: clientId, assignedUserId: userId } })) ===
          0
      )
        throw notFound();
      const evidence = body.evidenceDocumentId
        ? await tx.document.findFirst({
            where: { businessId, id: body.evidenceDocumentId, trashedAt: null, archivedAt: null },
            select: { clientId: true },
          })
        : null;
      if (body.evidenceDocumentId && !evidence) throw notFound();
      if (!ctx.settings.manualConfirmationEnabled) throw autoErrors.manualConfirmationOff();
      if (evidence && evidence.clientId !== clientId) throw notFound();
      let occurrenceKey = `${event.code}:${body.recordId}:${body.occurrence}`;
      const find = () =>
        tx.automationEventConfirmation.findFirst({
          where: { businessId, occurrenceKey },
          select: { reference: true },
        });
      let known = await find();
      // Two custom events of one client on the same day are told apart by their names: the second
      // one's key also carries its name (hashed, after a '#', which an occurrence never holds).
      const name = body.reference?.toLowerCase();
      if (known && event.recordKind === 'client' && known.reference?.toLowerCase() !== name) {
        occurrenceKey += `#${createHash('sha256').update(name!).digest('hex').slice(0, 16)}`;
        known = await find();
      }
      if (known) throw autoErrors.alreadyConfirmed();
      const saved = tx.automationEventConfirmation.create({
        data: {
          businessId,
          sourceModule: event.module,
          eventCode: event.code,
          recordKind: event.recordKind,
          recordId: body.recordId,
          occurrenceKey,
          clientId,
          confirmedByUserId: userId,
          reference: body.reference ?? null,
          note: body.note ?? null,
          evidenceDocumentId: body.evidenceDocumentId ?? null,
        },
        select: confirmationSelect,
      });
      // Two people (or a double click) at the same moment: one row, and the other is told so.
      const row = await saved.catch((error: unknown) => {
        throw isUniqueViolation(error) ? autoErrors.alreadyConfirmed() : error;
      });
      // The reference and note may name the outcome; the audit keeps ids and facts only.
      await this.audit.logIn(
        tx,
        'automation_event.confirmed',
        { type: 'automation_event_confirmation', id: row.id },
        {
          event: event.code,
          recordKind: event.recordKind,
          recordId: body.recordId,
          clientId,
          occurrence: body.occurrence,
          hasReference: body.reference !== undefined,
          hasEvidence: body.evidenceDocumentId !== undefined,
        },
      );
      return viewOf(row);
    });
  }

  list(
    businessId: string,
    tenant: TenantContext,
    userId: string,
    query: { recordId?: string | undefined },
  ): Promise<AutomationConfirmationList> {
    return this.read.inFirm(businessId, async (tx) => {
      const ctx = await this.read.ctx(tx, businessId, tenant, userId);
      // As the runs: the legacy Staff role reads only its assigned clients' confirmations (and
      // any without a client).
      const staffScope: Prisma.AutomationEventConfirmationWhereInput =
        ctx.tenant.kind === 'staff' && ctx.tenant.role === 'STAFF'
          ? { OR: [{ clientId: null }, { client: { assignedUserId: userId } }] }
          : {};
      const rows = await tx.automationEventConfirmation.findMany({
        where: {
          businessId,
          ...(query.recordId ? { recordId: query.recordId } : {}),
          ...staffScope,
        },
        select: confirmationSelect,
        orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
        take: 100,
      });
      return { items: rows.map(viewOf) };
    });
  }
}

/**
 * AU-F32: a vetted integration's evidence for an occurrence a member confirmed, added once beside
 * the manual confirmation (never replacing it). The occurrence key does not change, so the runs
 * keyed by it never repeat; a rule waiting for Integration verified starts now. False when the
 * occurrence was not confirmed or already has evidence.
 */
export async function attachProviderEvidence(
  tx: TxClient,
  businessId: string,
  occurrenceKey: string,
  evidence: { provider: string; reference: string; verifiedAt: Date },
): Promise<boolean> {
  const { count } = await tx.automationEventConfirmation.updateMany({
    where: { businessId, occurrenceKey, providerVerifiedAt: null },
    data: {
      providerVerifiedAt: evidence.verifiedAt,
      providerCode: evidence.provider,
      providerReference: evidence.reference,
    },
  });
  return count === 1;
}
