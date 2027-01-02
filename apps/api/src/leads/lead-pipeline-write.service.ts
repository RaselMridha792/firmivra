import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  CreateLeadRequest,
  LeadBulkRequest,
  LeadBulkResult,
  LeadPipelineStatus,
  LeadProfile,
  UpdateLeadRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { stopSequences } from './lead-sequence-stop.js';
import { routeNewLead } from './lead-routing.service.js';
import { addressChanged } from '../communications/communications.common.js';
import { CommunicationsService } from '../communications/communications.service.js';
import { legacyFirmRole, type TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { conflict, notFound } from './leads.service.js';
import {
  CLOSED_STATUSES,
  CONTACT_TO_DB,
  invalid,
  loadProfile,
  lockLead,
  type PipelineActor,
  reach,
  requireActiveMember,
  requireCapability,
  visibleLead,
  requireFirmAdmin,
} from './pipeline.shared.js';
import { addSteps, syncNextAction } from './lead-follow-ups.js';
import { applySequence } from './lead-sequence-apply.js';
import { auditChanges } from '../audit/audit-changes.js';

/** A lead's lists, changed by name in its audit row (their own rows hold the items). */
const LIST_FIELDS = ['serviceIds', 'tags', 'otherContacts'] as const;

type Create = z.output<typeof CreateLeadRequest>;
type Update = z.output<typeof UpdateLeadRequest>;
type Bulk = z.output<typeof LeadBulkRequest>;

const NOT_QUALIFIED_REASON = 'Marked not qualified';

/** R2 8: a date of birth from 1900 (leads_date_of_birth) to today. */
function birthDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined || value === null) return value;
  if (value < '1900-01-01') throw invalid('Enter a date of birth from 1900 on');
  if (value > new Date().toISOString().slice(0, 10)) {
    throw invalid("The date of birth can't be in the future");
  }
  return new Date(`${value}T00:00:00Z`);
}

/**
 * R2 9: replaces a lead's other contact details (phones, emails, addresses, websites and other
 * details) with `list`, in its order.
 */
async function setOtherContacts(
  tx: TxClient,
  businessId: string,
  leadId: string,
  list: Create['otherContacts'],
): Promise<void> {
  await tx.leadContactPoint.deleteMany({ where: { businessId, leadId } });
  if (list.length === 0) return;
  await tx.leadContactPoint.createMany({
    data: list.map((c, position) => ({
      businessId,
      leadId,
      kind: c.kind,
      value: c.kind === 'EMAIL' ? c.value.toLowerCase() : c.value,
      label: c.label ?? null,
      position,
    })),
  });
}

/** Add New Lead, Edit and the bulk bar (R57). Every change is one transaction and one audit row per lead. */
@Injectable()
export class LeadPipelineWriteService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly comms: CommunicationsService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  async create(
    businessId: string,
    actor: PipelineActor,
    body: Create,
    tenant: TenantContext,
  ): Promise<LeadProfile> {
    // A campaign is a Communications campaign (L7): checked before the lead exists.
    if (body.campaignId)
      await this.comms.addLeadsToAudience(tenant, actor.userId, body.campaignId, [], true);
    const serviceIds = [...new Set(body.serviceIds)];
    // leads.service_id is required: a lead needs a first service until the column is optional.
    if (serviceIds.length === 0) throw invalid('Choose at least one service');
    // L8: the next action and any more steps ("+ Add Follow-Up").
    const steps = [...(body.nextAction ? [body.nextAction] : []), ...(body.followUps ?? [])];
    if (CLOSED_STATUSES.includes(body.stage) && (steps.length || body.sequence)) {
      throw invalid('A closed lead has no follow-up');
    }
    const staff = legacyFirmRole(actor.role) === 'STAFF';
    if (staff && body.assignedUserId && body.assignedUserId !== actor.userId) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'This action is not permitted' });
    }
    const assignedUserId = body.assignedUserId ?? (staff ? actor.userId : null);
    const email = body.email.toLowerCase();
    const profile = await this.inFirm(businessId, async (tx) => {
      await this.requireServices(tx, businessId, serviceIds);
      if (assignedUserId) await requireActiveMember(tx, businessId, assignedUserId);
      if (!body.allowDuplicate)
        await this.rejectDuplicate(tx, businessId, email, body.phone ?? null);
      const lead = await tx.lead.create({
        data: {
          businessId,
          serviceId: serviceIds[0]!,
          status: body.stage,
          submittedAt: new Date(),
          firstName: body.firstName,
          lastName: body.lastName,
          businessName: body.businessName ?? null,
          email,
          phone: body.phone ?? null,
          source: body.source,
          sourceDetail: body.sourceDetail ?? null,
          priority: body.priority,
          assignedUserId,
          preferredContactMethods: [...new Set(body.preferredContact.map((c) => CONTACT_TO_DB[c]))],
          declineReason: body.stage === 'DECLINED' ? NOT_QUALIFIED_REASON : null,
          updatedByUserId: actor.userId,
        },
        select: { id: true },
      });
      await tx.leadService.createMany({
        data: serviceIds.map((serviceId) => ({ businessId, leadId: lead.id, serviceId })),
      });
      await setOtherContacts(tx, businessId, lead.id, body.otherContacts);
      // R2 17: a lead added without an owner goes where the firm's rules send it.
      if (!assignedUserId) {
        await routeNewLead(tx, this.audit, businessId, lead.id, {
          source: body.source,
          serviceIds,
          priority: body.priority,
        });
      }
      if (steps.length) {
        await addSteps(tx, businessId, lead.id, actor.userId, steps);
        await syncNextAction(tx, businessId, lead.id, actor.userId);
      }
      // R2 19: the sequence as previewed in the dialog, in this transaction. A step with no owner
      // goes to the lead's owner as it is now (chosen, the Staff member, or routed).
      if (body.sequence) {
        const owner = await tx.lead.findFirst({
          where: { businessId, id: lead.id },
          select: { assignedUserId: true },
        });
        await applySequence(tx, this.audit, businessId, actor.userId, lead.id, {
          ...body.sequence,
          steps: body.sequence.steps.map((st) => ({
            ...st,
            assignedUserId: st.assignedUserId ?? owner?.assignedUserId ?? null,
          })),
        });
      }
      // R2 7: audited in the same transaction, so an error always means nothing was saved.
      await this.audit.logIn(
        tx,
        'lead.created',
        { type: 'lead', id: lead.id },
        { source: body.source },
      );
      return loadProfile(tx, businessId, actor, lead.id, { unrestricted: true });
    });
    if (!body.campaignId) return profile;
    // Into the campaign's audience (checked above), then the profile as it is now.
    await this.addToCampaign(businessId, actor, tenant, [profile.id], body.campaignId);
    return this.inFirm(businessId, (tx) =>
      loadProfile(tx, businessId, actor, profile.id, { unrestricted: true }),
    );
  }

  async update(
    businessId: string,
    actor: PipelineActor,
    id: string,
    body: Update,
    tenant: TenantContext,
  ): Promise<LeadProfile> {
    if (body.campaignId === null)
      throw invalid(
        'Remove a lead from a campaign in Communications, Recipients',
        'FIELD_UNAVAILABLE',
      );
    if (body.campaignId)
      await this.comms.addLeadsToAudience(tenant, actor.userId, body.campaignId, [], true);
    const dateOfBirth = birthDate(body.dateOfBirth);
    if (body.address && body.address.length > 200)
      throw invalid('Use at most 200 characters for the address');
    if (body.serviceIds?.length === 0) throw invalid('Choose at least one service');
    const profile = await this.inFirm(businessId, async (tx) => {
      const lead = await lockLead(tx, businessId, actor, id);
      if (lead.archivedAt) throw notFound();
      if (body.version && body.version !== lead.updatedAt.toISOString()) {
        throw conflict('SAVE_CONFLICT', 'Someone saved this lead after you opened it');
      }
      // Prisma leaves a field that is undefined as it is; null clears it.
      const data: Prisma.LeadUncheckedUpdateInput = {
        updatedByUserId: actor.userId,
        firstName: body.firstName,
        lastName: body.lastName,
        businessName: body.businessName,
        email: body.email?.toLowerCase(),
        phone: body.phone,
        dateOfBirth,
        bestTimeToContact: body.bestTimeToContact,
        source: body.source,
        sourceDetail: body.sourceDetail,
        priority: body.priority,
        preferredContactMethods: body.preferredContact && [
          ...new Set(body.preferredContact.map((c) => CONTACT_TO_DB[c])),
        ],
        // One free-text address replaces the whole stored address (line 1, line 2, city, state, ZIP).
        ...(body.address === undefined
          ? {}
          : {
              addressLine1: body.address,
              addressLine2: null,
              city: null,
              state: null,
              postalCode: null,
            }),
      };
      if (body.assignedUserId !== undefined && body.assignedUserId !== lead.assignedUserId) {
        if (body.assignedUserId) await requireActiveMember(tx, businessId, body.assignedUserId);
        data.assignedUserId = body.assignedUserId;
        // A manual assignment wins over the rule that gave the lead its owner (R2 17).
        data.assignedByRuleId = null;
      }
      if (body.stage && body.stage !== lead.status) {
        if (lead.status === 'CONVERTED')
          throw conflict('ALREADY_CONVERTED', 'This lead is already a client');
        data.status = body.stage;
        if (CLOSED_STATUSES.includes(body.stage)) {
          Object.assign(data, { nextActionType: null, nextActionAt: null, nextActionNote: null });
          // R2 19: a closed lead's sequences stop (their unfinished steps stay).
          await stopSequences(
            tx,
            businessId,
            [id],
            body.stage === 'DECLINED' ? 'Not Qualified' : 'Lost',
          );
        }
        if (body.stage === 'DECLINED')
          data.declineReason = lead.declineReason ?? NOT_QUALIFIED_REASON;
      }
      await tx.lead.update({ where: { id }, data });
      // Communications Review 3 R09: a new address is tried again even if the old one bounced.
      // Follow-up of the lead's Dec 16 review: the cleared bounce is audited.
      for (const [channel, moved] of [
        ['EMAIL', !!data.email && data.email !== lead.email],
        ['SMS', !!body.phone && body.phone !== lead.phone],
      ] as const)
        if (moved && (await addressChanged(tx, businessId, { leadId: id }, channel, actor.userId)))
          await this.audit.logIn(
            tx,
            'communication_consent.bounce_cleared',
            { type: 'lead', id },
            { channel, reason: 'address_changed' },
          );
      if (body.serviceIds)
        await this.setServices(tx, businessId, id, lead.serviceId, [...new Set(body.serviceIds)]);
      if (body.tags) await this.setTags(tx, businessId, actor, [id], body.tags, true);
      if (body.otherContacts) await setOtherContacts(tx, businessId, id, body.otherContacts);
      // R2 7: audited in the same transaction, so a save either succeeds whole or reports a real
      // failure; a committed change never comes back as an error.
      await this.audit.logIn(
        tx,
        'lead.updated',
        { type: 'lead', id },
        // Audit Log Review 2, R03: each changed field's old and new value (notes as "changed");
        // services, tags and other contacts by name.
        {
          ...auditChanges(lead, data, { fields: Object.keys(data) }),
          ...(LIST_FIELDS.some((k) => body[k] !== undefined)
            ? { listsChanged: LIST_FIELDS.filter((k) => body[k] !== undefined) }
            : {}),
        },
      );
      return loadProfile(tx, businessId, actor, id, { unrestricted: true });
    });
    return profile;
  }

  async bulk(
    businessId: string,
    actor: PipelineActor,
    body: Bulk,
    tenant: TenantContext,
  ): Promise<LeadBulkResult> {
    requireCapability(
      actor,
      {
        ASSIGN: 'EDIT',
        STAGE: 'EDIT',
        CAMPAIGN: 'MANAGE',
        TAGS: 'MANAGE',
        ARCHIVE: 'DELETE',
        RESTORE: 'DELETE',
      }[body.action] as 'EDIT',
    );
    // Delete (the archive) and its undo, Restore: Firm Admin only (L11). Nothing else changes.
    if (body.action === 'ARCHIVE' || body.action === 'RESTORE') requireFirmAdmin(actor);
    const ids = [...new Set(body.ids)];
    if (body.action === 'CAMPAIGN')
      return this.addToCampaign(businessId, actor, tenant, ids, body.campaignId);
    const changed = await this.inFirm(businessId, async (tx) => {
      // A converted lead, an archived one and another member's lead are skipped, not errors.
      const rows = await tx.lead.findMany({
        where: {
          AND: [
            visibleLead(businessId),
            reach(actor),
            {
              id: { in: ids },
              // Restore takes the archived ones (L10); every other action the open ones.
              archivedAt: body.action === 'RESTORE' ? { not: null } : null,
              status: { not: 'CONVERTED' },
            },
          ],
        },
        select: { id: true, status: true, assignedUserId: true },
      });
      const base = { updatedByUserId: actor.userId };
      const todo = await (async (): Promise<string[]> => {
        switch (body.action) {
          case 'ASSIGN': {
            if (body.assignedUserId) await requireActiveMember(tx, businessId, body.assignedUserId);
            const todo = rows
              .filter((r) => r.assignedUserId !== body.assignedUserId)
              .map((r) => r.id);
            await tx.lead.updateMany({
              where: { businessId, id: { in: todo } },
              data: { ...base, assignedUserId: body.assignedUserId, assignedByRuleId: null },
            });
            return todo;
          }
          case 'STAGE': {
            const todo = rows.filter((r) => r.status !== body.stage).map((r) => r.id);
            const closed = CLOSED_STATUSES.includes(body.stage as LeadPipelineStatus);
            await tx.lead.updateMany({
              where: { businessId, id: { in: todo } },
              data: {
                ...base,
                status: body.stage,
                ...(closed
                  ? { nextActionType: null, nextActionAt: null, nextActionNote: null }
                  : {}),
                ...(body.stage === 'DECLINED' ? { declineReason: NOT_QUALIFIED_REASON } : {}),
              },
            });
            if (closed) {
              await stopSequences(
                tx,
                businessId,
                todo,
                body.stage === 'DECLINED' ? 'Not Qualified' : 'Lost',
              );
            }
            return todo;
          }
          case 'TAGS': {
            const todo = rows.map((r) => r.id);
            await this.setTags(tx, businessId, actor, todo, body.add, false);
            await tx.lead.updateMany({ where: { businessId, id: { in: todo } }, data: base });
            return todo;
          }
          case 'ARCHIVE': {
            const todo = rows.map((r) => r.id);
            await tx.lead.updateMany({
              where: { businessId, id: { in: todo } },
              data: { ...base, archivedAt: new Date(), archivedByUserId: actor.userId },
            });
            return todo;
          }
          // Back with the status, details and history it had: only the archive mark goes.
          case 'RESTORE': {
            const todo = rows.map((r) => r.id);
            await tx.lead.updateMany({
              where: { businessId, id: { in: todo } },
              data: { ...base, archivedAt: null, archivedByUserId: null },
            });
            return todo;
          }
        }
      })();
      // In the same transaction (R2 7): the changes and their audit rows commit together. A new
      // stage or assignee is named on its row, as an edit of one lead names it.
      const moved =
        body.action === 'STAGE'
          ? { status: body.stage }
          : body.action === 'ASSIGN'
            ? { assignedUserId: body.assignedUserId }
            : null;
      for (const id of todo) {
        const before = rows.find((r) => r.id === id);
        await this.audit.logIn(
          tx,
          `lead.bulk_${body.action.toLowerCase()}`,
          { type: 'lead', id },
          moved && before ? auditChanges(before, moved) : undefined,
        );
      }
      return todo;
    });
    return { changed: changed.length, skipped: ids.length - changed.length };
  }

  /**
   * Add to Campaign (L7): the selected open leads this member reaches join the Communications
   * campaign's audience. Nothing is sent or scheduled; Communications keeps its own rules (a
   * campaign that has gone out is 409). Each lead logs "Added to a campaign".
   */
  async addToCampaign(
    businessId: string,
    actor: PipelineActor,
    tenant: TenantContext,
    ids: string[],
    campaignId: string,
  ): Promise<LeadBulkResult> {
    const rows = await this.database.forBusiness(businessId).lead.findMany({
      where: {
        AND: [
          visibleLead(businessId),
          reach(actor),
          { id: { in: ids }, archivedAt: null, status: { not: 'CONVERTED' } },
        ],
      },
      select: { id: true },
    });
    const added = await this.comms.addLeadsToAudience(
      tenant,
      actor.userId,
      campaignId,
      rows.map((r) => r.id),
      rows.length === 0,
    );
    if (added.ids.length > 0) {
      await this.inFirm(businessId, (tx) =>
        tx.leadActivity.createMany({
          data: added.ids.map((leadId) => ({
            businessId,
            leadId,
            kind: 'CAMPAIGN' as const,
            actorUserId: actor.userId,
            summary: added.name,
          })),
        }),
      );
    }
    for (const id of added.ids) {
      await this.audit.log('lead.campaign_added', { type: 'lead', id }, { campaignId });
    }
    return { changed: added.ids.length, skipped: ids.length - added.ids.length };
  }

  /** A live service of this firm for each id: 404 for anything else (another firm's included). */
  private async requireServices(tx: TxClient, businessId: string, ids: string[]): Promise<void> {
    const found = await tx.service.count({
      where: { businessId, archivedAt: null, id: { in: ids } },
    });
    if (found !== ids.length) throw notFound();
  }

  private async rejectDuplicate(
    tx: TxClient,
    businessId: string,
    email: string,
    phone: string | null,
  ) {
    const match = (extra: object) => ({ OR: [{ email }, ...(phone ? [{ phone }] : [])], ...extra });
    const [leads, clients] = await Promise.all([
      tx.lead.count({ where: { AND: [visibleLead(businessId), match({})] } }),
      tx.client.count({ where: { businessId, ...match({}) } }),
    ]);
    if (leads + clients > 0) {
      throw new ConflictException({
        code: 'POSSIBLE_DUPLICATE',
        message: 'A lead or client with this email or phone already exists',
        details: { leads, clients },
      });
    }
  }

  /** The services shown for the lead: exactly these (the lead's own first service stays as it is). */
  private async setServices(
    tx: TxClient,
    businessId: string,
    leadId: string,
    firstServiceId: string,
    ids: string[],
  ): Promise<void> {
    await this.requireServices(tx, businessId, ids);
    // The lead's first service never changes (leads_rules) and its engagement is for it.
    if (!ids.includes(firstServiceId)) throw invalid("The lead's first service cannot be removed");
    await tx.leadService.deleteMany({ where: { businessId, leadId, serviceId: { notIn: ids } } });
    await tx.leadService.createMany({
      data: ids.map((serviceId) => ({ businessId, leadId, serviceId })),
      skipDuplicates: true,
    });
  }

  /**
   * Tags by name from the firm's catalog. A tag that does not exist yet is made only by an Owner or
   * Admin (staff apply existing ones: 400 UNKNOWN_TAG). `replace` makes the leads' tags exactly
   * these; otherwise the names are added. Each tag newly put on a lead is logged on it.
   */
  private async setTags(
    tx: TxClient,
    businessId: string,
    actor: PipelineActor,
    leadIds: string[],
    names: string[],
    replace: boolean,
  ): Promise<void> {
    const tags: { id: string; name: string }[] = [];
    for (const name of new Map(names.map((n) => [n.toLowerCase(), n])).values()) {
      let tag = await tx.tag.findFirst({
        where: { businessId, archivedAt: null, name: { equals: name, mode: 'insensitive' } },
        select: { id: true, name: true },
      });
      if (!tag) {
        if (legacyFirmRole(actor.role) === 'STAFF')
          throw invalid(`The tag "${name}" does not exist`, 'UNKNOWN_TAG');
        tag = await tx.tag.create({
          data: { businessId, name, createdByUserId: actor.userId },
          select: { id: true, name: true },
        });
      }
      tags.push(tag);
    }
    if (replace) {
      await tx.leadTag.deleteMany({
        where: { businessId, leadId: { in: leadIds }, tagId: { notIn: tags.map((t) => t.id) } },
      });
    }
    const had = await tx.leadTag.findMany({
      where: { businessId, leadId: { in: leadIds }, tagId: { in: tags.map((t) => t.id) } },
      select: { leadId: true, tagId: true },
    });
    const fresh = leadIds.flatMap((leadId) =>
      tags
        .filter((t) => !had.some((h) => h.leadId === leadId && h.tagId === t.id))
        .map((t) => ({ leadId, tag: t })),
    );
    await tx.leadTag.createMany({
      data: fresh.map((f) => ({
        businessId,
        leadId: f.leadId,
        tagId: f.tag.id,
        addedByUserId: actor.userId,
      })),
    });
    await tx.leadActivity.createMany({
      data: fresh.map((f) => ({
        businessId,
        leadId: f.leadId,
        kind: 'TAG_ADDED' as const,
        actorUserId: actor.userId,
        summary: f.tag.name,
      })),
    });
  }
}
