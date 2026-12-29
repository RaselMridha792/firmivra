import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Database, TxClient } from '@firmivra/db';
import {
  type ActionMessage,
  type BulkConvertLeadsRequest,
  type BulkConvertLeadsResult,
  type ConvertLeadRequest,
  type ConvertLeadResponse,
  ConvertLeadToClientRequest,
  type ConvertLeadToClientResult,
  conversionReceipt,
  ConversionReceiptItem,
  type DownloadLink,
  type LeadConversionReceipt,
  type LeadSource,
} from '@firmivra/types';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { stopSequences } from './lead-sequence-stop.js';
import {
  appointmentClash,
  carryLeadAppointments,
  carryLeadCampaigns,
  carryLeadTimeline,
  isClientClash,
} from './lead-carry-history.js';
import { lockClientEmails } from '../client-auth/client-records.js';
import {
  type InvitationActor,
  PortalInvitationsService,
} from '../client-invitations/portal-invitations.service.js';
import { feedScheduleFromIntake } from '../compliance/schedule-from-intake.js';
import type { ClientsActor } from '../clients/clients.service.js';
import { requireEmailTemplate } from '../templates/template-use.js';
import { DATABASE } from '../database/database.module.js';
import { storageUnavailable } from '../storage/document-records.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../storage/document-storage.js';
import { conflict, handled, LeadsService, notFound, OPEN } from './leads.service.js';
import { legacyFirmRole } from '../common/request-context.js';
import {
  invalid,
  loadProfile,
  lockLead,
  type PipelineActor,
  reach,
  requireActiveMember,
  SOURCE_LABELS,
  visibleLead,
} from './pipeline.shared.js';

type ConvertBody = z.output<typeof ConvertLeadRequest>;
type ToClientBody = z.output<typeof ConvertLeadToClientRequest>;
type BulkBody = z.output<typeof BulkConvertLeadsRequest>;

/** One lead's idempotency key in a bulk conversion: the same each retry, its own per lead. */
function keyFor(bulkKey: string, leadId: string): string {
  const h = createHash('sha256').update(`${bulkKey}:${leadId}`).digest('hex');
  const variant = (8 + (parseInt(h[16]!, 16) & 3)).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Why one lead of a bulk conversion was left, in words for the screen. */
const SKIP_REASONS: Record<string, string> = {
  DUPLICATE_EMAIL: 'A client already has this email: convert it on its own to choose that client',
  ALREADY_CONVERTED: 'Already a client',
  NOT_FOUND: 'Not found, archived, or not one of yours',
  FORBIDDEN: 'Not permitted',
  CLIENT_ARCHIVED: 'Its client is archived',
  SLOT_TAKEN: "One of its appointments meets the client's: convert it on its own",
};
/** What a CONVERTED activity keeps so a retry with the same key gets the first answer. */
interface Stored {
  result: Omit<ConvertLeadToClientResult, 'inviteSent'> & { inviteSent: boolean };
}

/**
 * Converting a lead (R11 step 4): makes the client (or uses one the member reaches), an ACTIVE
 * engagement for the lead's service, gives the intake its engagement and carries each upload over
 * as a document with the same S3 key, all in one transaction; the portal invitation goes out
 * after it commits. Also the firm's download links for a lead's uploads.
 */
@Injectable()
export class LeadConvertService {
  private readonly logger = new Logger(LeadConvertService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    private readonly audit: AuditService,
    private readonly leads: LeadsService,
    private readonly invitations: PortalInvitationsService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  async convert(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: ConvertBody,
  ): Promise<ConvertLeadResponse> {
    if (actor.role === 'STAFF' && body.assignedUserId && body.assignedUserId !== actor.userId) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'This action is not permitted' });
    }
    const assignedUserId = actor.role === 'STAFF' ? actor.userId : (body.assignedUserId ?? null);
    const result = await this.converting(() =>
      this.inFirm(businessId, async (tx) => {
        const lead = await this.leads.lock(tx, businessId, id);
        if (!OPEN.includes(lead.status as (typeof OPEN)[number])) throw handled();
        // Checked whether the client is new or existing: an unknown, deactivated or other firm's
        // user is 404, never the engagement's assignee.
        if (assignedUserId) await this.activeMember(tx, businessId, assignedUserId);
        const clientId = body.clientId
          ? await this.existingClient(tx, businessId, actor, body.clientId)
          : await this.newClient(tx, businessId, lead, body, assignedUserId);
        const service = await tx.service.findUniqueOrThrow({
          where: { businessId_id: { businessId, id: lead.serviceId } },
          select: { name: true, billingInterval: true },
        });
        const engagement = await tx.engagement.create({
          data: {
            businessId,
            clientId,
            serviceId: lead.serviceId,
            title: body.title ?? (lead.taxYear ? `${service.name} ${lead.taxYear}` : service.name),
            taxYear: lead.taxYear,
            status: 'ACTIVE',
            billingInterval: service.billingInterval,
            assignedUserId,
            updatedByUserId: actor.userId,
          },
          select: { id: true },
        });
        await tx.lead.update({
          where: { id },
          data: {
            status: 'CONVERTED',
            clientId,
            engagementId: engagement.id,
            reviewedByUserId: actor.userId,
            reviewedAt: new Date(),
          },
        });
        // R2 19: the lead's sequences stop; their unfinished steps stay on the lead.
        await stopSequences(tx, businessId, [id], 'Converted');
        const intake = await tx.intake.findFirst({
          where: { businessId, leadId: id },
          orderBy: { createdAt: 'asc' },
          select: { id: true },
        });
        if (intake) {
          await tx.intake.update({
            where: { id: intake.id },
            data: { engagementId: engagement.id },
          });
          // Compliance Review 3 (D01): the client's schedule from the form they already sent.
          await feedScheduleFromIntake(tx, this.audit, { businessId, intakeId: intake.id });
        }
        const carried = await this.carryUploads(tx, businessId, id, {
          clientId,
          engagementId: engagement.id,
          intakeId: intake?.id ?? null,
          taxYear: lead.taxYear,
        });
        // P4-1: the lead's own appointments take the client, and its history goes to the client's
        // Activity in summary.
        await carryLeadAppointments(tx, businessId, id, clientId);
        await carryLeadTimeline(tx, businessId, id, clientId, {
          appointments: true,
          communications: true,
          notes: true,
        });
        // Leads Review Two 17: the lead's campaign goes with it to the client.
        const campaign = await carryLeadCampaigns(tx, businessId, id, clientId);
        return {
          clientId,
          engagementId: engagement.id,
          carried,
          campaign,
          detail: await this.leads.detail(tx, businessId, id),
        };
      }),
    );
    // The new client's and the engagement's own trails start here too (as R10's and R12's creates).
    if (!body.clientId) {
      await this.audit.log(
        'client.created',
        { type: 'client', id: result.clientId },
        { from: 'lead', leadId: id },
      );
    }
    await this.audit.log(
      'engagement.created',
      { type: 'engagement', id: result.engagementId },
      { clientId: result.clientId, from: 'lead', leadId: id },
    );
    await this.audit.log(
      'lead.converted',
      { type: 'lead', id },
      {
        clientId: result.clientId,
        engagementId: result.engagementId,
        newClient: !body.clientId,
        documents: result.carried,
        campaign: result.campaign,
      },
    );
    // Only a new client is invited: an existing one already has (or was offered) a login.
    const inviteSent =
      body.sendPortalInvite && !body.clientId
        ? await this.invite(businessId, actor, result.clientId)
        : false;
    return {
      lead: result.detail,
      clientId: result.clientId,
      engagementId: result.engagementId,
      inviteSent,
    };
  }

  /**
   * Convert Lead to Client (R57, five steps in one call): the client (or `clientId`), one ACTIVE
   * engagement per service, the chosen history carried over, the lead kept as CONVERTED and linked.
   * One transaction; the portal invitation goes out after it commits. Retry-safe: the key is kept
   * in the CONVERTED activity's metadata, and a repeat with it returns the first result (with
   * `inviteSent` false: an invitation is never sent twice).
   */
  /**
   * Convert to Client from the bulk bar: each lead as the five steps would with what its record
   * holds, one transaction each, so one that cannot convert never stops the others.
   */
  async convertMany(
    businessId: string,
    actor: PipelineActor,
    body: BulkBody,
  ): Promise<BulkConvertLeadsResult> {
    const clientsActor: ClientsActor = { userId: actor.userId, role: legacyFirmRole(actor.role) };
    // A chosen staff member is checked first: someone not active here is 404, before any lead.
    const chosen = body.primaryStaffUserId;
    if (chosen) await this.inFirm(businessId, (tx) => requireActiveMember(tx, businessId, chosen));
    const out: BulkConvertLeadsResult = { converted: [], skipped: [] };
    for (const leadId of [...new Set(body.ids)]) {
      const profile = await this.inFirm(businessId, (tx) =>
        loadProfile(tx, businessId, actor, leadId),
      ).catch(() => null);
      if (!profile) {
        out.skipped.push({ leadId, name: '', reason: SKIP_REASONS['NOT_FOUND']! });
        continue;
      }
      const name = `${profile.firstName} ${profile.lastName}`.trim();
      const skip = (reason: string) => out.skipped.push({ leadId, name, reason });
      if (!profile.phone) {
        skip('No phone number: convert it on its own');
        continue;
      }
      if (!profile.services.length) {
        skip('No service of interest: convert it on its own');
        continue;
      }
      const parsed = ConvertLeadToClientRequest.safeParse({
        idempotencyKey: keyFor(body.idempotencyKey, leadId),
        accountType: profile.businessName ? 'BUSINESS' : 'INDIVIDUAL',
        fullName: name,
        businessName: profile.businessName ?? null,
        email: profile.email,
        phone: profile.phone,
        address: profile.address ?? null,
        serviceIds: profile.services.map((s) => s.id),
        primaryStaffUserId:
          clientsActor.role === 'STAFF'
            ? actor.userId
            : (body.primaryStaffUserId ?? profile.assignedTo?.userId ?? actor.userId),
        sendPortalInvite: body.sendPortalInvite,
      });
      if (!parsed.success) {
        skip('Its details need checking: convert it on its own');
        continue;
      }
      try {
        const done = await this.convertToClient(businessId, clientsActor, leadId, parsed.data);
        out.converted.push({ leadId, name, clientId: done.clientId });
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        const code = (e.getResponse() as { code?: string }).code ?? '';
        skip(SKIP_REASONS[code] ?? 'It could not be converted: convert it on its own');
      }
    }
    await this.audit.log(
      'leads.bulk_converted',
      { type: 'lead' },
      { converted: out.converted.length, skipped: out.skipped.length },
    );
    return out;
  }

  /**
   * Red-N2: the conversion receipt, read back from the lead's CONVERTED activity (a conversion
   * from before the receipt existed is rebuilt from its counts). 404 until the lead is converted,
   * and for a lead the member cannot reach.
   */
  async conversion(
    businessId: string,
    actor: PipelineActor,
    id: string,
  ): Promise<LeadConversionReceipt> {
    return this.inFirm(businessId, async (tx) => {
      const lead = await tx.lead.findFirst({
        where: { AND: [visibleLead(businessId), reach(actor), { id, status: 'CONVERTED' }] },
        select: {
          firstName: true,
          lastName: true,
          number: true,
          clientId: true,
        },
      });
      const client = lead?.clientId
        ? await tx.client.findFirst({
            where: { businessId, id: lead.clientId },
            select: { id: true, displayName: true, clientNumber: true },
          })
        : null;
      if (!lead || !client) throw notFound();
      const activity = await tx.leadActivity.findFirst({
        where: { businessId, leadId: id, kind: 'CONVERTED' },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        select: { occurredAt: true, metadata: true },
      });
      if (!activity) throw notFound();
      const stored = (activity.metadata as unknown as Partial<Stored> | null)?.result;
      // Rasel's #1943 review: the stored receipt is checked before it goes out; one that does not
      // parse (or an older conversion with none) is rebuilt from the counts.
      const parsed = z.array(ConversionReceiptItem).safeParse(stored?.receipt);
      const items = parsed.success
        ? parsed.data
        : conversionReceipt({
            carry: null,
            newClient: null,
            counts: {
              campaigns: stored?.carried?.campaigns ?? 0,
              notes: stored?.carried?.notes ?? 0,
              communications: stored?.carried?.communications ?? 0,
              appointments: stored?.carried?.appointments ?? 0,
              tasks: stored?.carried?.tasks ?? 0,
              documents: stored?.carried?.documents ?? 0,
              intakeForms: stored?.carried?.intakeForms ?? 0,
              tags: null,
              followUps: null,
            },
          });
      return {
        leadId: id,
        leadName: `${lead.firstName} ${lead.lastName}`.trim(),
        leadNumber: `LD-${lead.number}`,
        clientId: client.id,
        clientName: client.displayName,
        clientNumber: `CL-${client.clientNumber}`,
        convertedAt: activity.occurredAt.toISOString(),
        items,
      };
    });
  }

  async convertToClient(
    businessId: string,
    actor: ClientsActor,
    id: string,
    body: ToClientBody,
  ): Promise<ConvertLeadToClientResult> {
    if (actor.role === 'STAFF' && body.primaryStaffUserId !== actor.userId) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'This action is not permitted' });
    }
    if (body.address && body.address.length > 200) throw invalid('Use at most 200 characters');
    const serviceIds = [...new Set(body.serviceIds)];
    const email = body.email.toLowerCase();
    const result = await this.converting(() =>
      this.inFirm(businessId, async (tx) => {
        const lead = await lockLead(tx, businessId, actor, id);
        if (lead.archivedAt) throw notFound();
        if (lead.status === 'CONVERTED') {
          const first = await tx.leadActivity.findFirst({
            where: {
              businessId,
              leadId: id,
              kind: 'CONVERTED',
              metadata: { path: ['idempotencyKey'], equals: body.idempotencyKey },
            },
            select: { metadata: true },
          });
          if (!first) throw conflict('ALREADY_CONVERTED', 'This lead is already a client');
          const m = first.metadata as unknown as Stored;
          return { replay: true as const, out: { ...m.result, inviteSent: false } };
        }
        // Templates Review 3 M04: checked before anything is made, so a bad template converts nobody.
        if (body.message) {
          await requireEmailTemplate(tx, businessId, body.message.templateId);
        }
        const services = await tx.service.findMany({
          where: { businessId, archivedAt: null, id: { in: serviceIds } },
          select: { id: true, name: true, billingInterval: true },
        });
        if (services.length !== serviceIds.length) throw notFound();
        await requireActiveMember(tx, businessId, body.primaryStaffUserId);
        for (const userId of body.additionalStaffUserIds) {
          await requireActiveMember(tx, businessId, userId);
        }
        // leads_rules: the lead's engagement is for the lead's own service, which never changes.
        if (!serviceIds.includes(lead.serviceId)) {
          throw conflict(
            'LEAD_SERVICE_REQUIRED',
            "The lead's own service must be one of the services",
          );
        }
        const carry = body.carryOver;
        const clientId = body.clientId
          ? await this.existingClient(tx, businessId, actor, body.clientId)
          : await this.createClient(tx, businessId, actor, lead, body, email);
        const engagementIds: string[] = [];
        const engagementOf = new Map<string, string>();
        for (const serviceId of serviceIds) {
          const service = services.find((s) => s.id === serviceId)!;
          const year = serviceId === lead.serviceId ? lead.taxYear : null;
          const engagement = await tx.engagement.create({
            data: {
              businessId,
              clientId,
              serviceId,
              title: year ? `${service.name} ${year}` : service.name,
              taxYear: year,
              status: 'ACTIVE',
              billingInterval: service.billingInterval,
              assignedUserId: body.primaryStaffUserId,
              updatedByUserId: actor.userId,
            },
            select: { id: true },
          });
          engagementIds.push(engagement.id);
          engagementOf.set(serviceId, engagement.id);
        }
        await tx.lead.update({
          where: { id },
          data: {
            status: 'CONVERTED',
            clientId,
            engagementId: engagementOf.get(lead.serviceId)!,
            reviewedByUserId: actor.userId,
            reviewedAt: new Date(),
            nextActionType: null,
            nextActionAt: null,
            nextActionNote: null,
            updatedByUserId: actor.userId,
          },
        });
        // R2 19: the lead's sequences stop; their unfinished steps stay on the lead.
        await stopSequences(tx, businessId, [id], 'Converted');
        // Automations Review 3 R01: the lead's tags the client didn't have, for a tag-change row.
        let addedTagIds: string[] = [];
        let tagCount = 0;
        if (carry.tags) {
          const tags = await tx.leadTag.findMany({
            where: { businessId, leadId: id, tag: { archivedAt: null } },
            select: { tagId: true },
          });
          tagCount = tags.length;
          const had = new Set(
            (
              await tx.clientTag.findMany({
                where: { businessId, clientId, tagId: { in: tags.map((t) => t.tagId) } },
                select: { tagId: true },
              })
            ).map((t) => t.tagId),
          );
          addedTagIds = tags.map((t) => t.tagId).filter((t) => !had.has(t));
          await tx.clientTag.createMany({
            data: tags.map((t) => ({
              businessId,
              clientId,
              tagId: t.tagId,
              addedByUserId: actor.userId,
            })),
            skipDuplicates: true,
          });
        }
        // Leads Review Two 17: the lead's source campaign and its campaign audiences follow the
        // choices of "Source / campaign attribution" and "Communication history".
        const campaign = await carryLeadCampaigns(tx, businessId, id, clientId, {
          attribution: carry.attribution,
          communications: carry.communications,
        });
        const carried = {
          campaigns: campaign.enrolments,
          notes: 0,
          // P4-1: the lead's calls, emails and texts, as entries of the client's Activity timeline
          // (its message threads stay on the lead and show in the client's Messages).
          communications: 0,
          appointments: 0,
          tasks: 0,
          documents: 0,
          intakeForms: 0,
        };
        if (carry.appointments) {
          // P4-1: the lead's own appointments take the client (the lead stays on each).
          carried.appointments = await carryLeadAppointments(tx, businessId, id, clientId);
        }
        // P4-1: the lead's history in summary on the client's Activity, as the form chose it. Its
        // notes go as the client's own notes (above), which the Activity shows already.
        const timeline = await carryLeadTimeline(tx, businessId, id, clientId, {
          appointments: carry.appointments,
          communications: carry.communications,
          notes: false,
        });
        carried.communications = timeline.communications;
        if (carry.tasks) {
          // Leads R2 2: the lead's tasks become the client's (a task is a client's or a lead's).
          const moved = await tx.task.updateMany({
            where: { businessId, leadId: id, status: { in: ['OPEN', 'DONE'] } },
            data: { clientId, leadId: null },
          });
          carried.tasks = moved.count;
        }
        if (carry.notes) {
          const notes = await tx.leadActivity.findMany({
            where: { businessId, leadId: id, kind: 'NOTE' },
            orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
            select: { body: true, actorUserId: true, occurredAt: true },
          });
          for (const n of notes) {
            await tx.note.create({
              data: {
                businessId,
                clientId,
                body: n.body ?? '',
                authorUserId: n.actorUserId ?? actor.userId,
                createdAt: n.occurredAt,
              },
            });
          }
          carried.notes = notes.length;
        }
        const intakes = await tx.intake.findMany({
          where: { businessId, leadId: id },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true, form: { select: { serviceId: true } } },
        });
        // An intake joins the engagement of its form's service, else the first one.
        let firstIntake: { id: string; engagementId: string } | null = null;
        if (carry.intakeForms) {
          for (const i of intakes) {
            const engagementId = engagementOf.get(i.form.serviceId) ?? engagementIds[0]!;
            await tx.intake.update({ where: { id: i.id }, data: { engagementId } });
            await feedScheduleFromIntake(tx, this.audit, { businessId, intakeId: i.id });
            firstIntake ??= { id: i.id, engagementId };
          }
          carried.intakeForms = intakes.length;
        }
        if (carry.documents) {
          carried.documents = await this.carryUploads(tx, businessId, id, {
            clientId,
            engagementId: firstIntake?.engagementId ?? engagementIds[0]!,
            intakeId: firstIntake?.id ?? null,
            taxYear: lead.taxYear,
          });
        }
        // Red-N2: what came of each kind of history, kept with the CONVERTED activity.
        const followUps = await tx.leadFollowUp.count({
          where: { businessId, leadId: id, doneAt: null },
        });
        const receipt = conversionReceipt({
          carry,
          newClient: !body.clientId,
          counts: { ...carried, tags: tagCount, followUps },
        });
        const out = { clientId, engagementIds, inviteSent: false, carried, receipt };
        await tx.leadActivity.create({
          data: {
            businessId,
            leadId: id,
            kind: 'CONVERTED',
            actorUserId: actor.userId,
            metadata: { idempotencyKey: body.idempotencyKey, result: out },
          },
        });
        return {
          replay: false as const,
          out,
          campaign,
          addedTagIds,
          newClient: !body.clientId,
        };
      }),
    );
    if (result.replay) return result.out;
    const { out } = result;
    if (result.newClient) {
      await this.audit.log(
        'client.created',
        { type: 'client', id: out.clientId },
        { from: 'lead', leadId: id },
      );
    }
    for (const engagementId of out.engagementIds) {
      await this.audit.log(
        'engagement.created',
        { type: 'engagement', id: engagementId },
        { clientId: out.clientId, from: 'lead', leadId: id },
      );
    }
    // As Clients' own tag change records it, so a rule on tag changes sees the carried tags.
    if (result.addedTagIds.length > 0) {
      await this.audit.log(
        'client.tags_set',
        { type: 'client', id: out.clientId },
        {
          added: result.addedTagIds.length,
          removed: 0,
          addedTagIds: result.addedTagIds,
          removedTagIds: [],
          from: 'lead',
        },
      );
    }
    await this.audit.log(
      'lead.converted',
      { type: 'lead', id },
      {
        clientId: out.clientId,
        engagementIds: out.engagementIds,
        newClient: result.newClient,
        carried: out.carried,
        campaign: result.campaign,
      },
    );
    const inviteSent =
      body.sendPortalInvite && result.newClient
        ? await this.invite(businessId, actor, out.clientId, body.message)
        : false;
    return { ...out, inviteSent };
  }

  /**
   * P4-1: a conversion whose lead's appointment meets one the client got meanwhile (the database
   * refuses the client's double booking) is 409, as the check before the move answers.
   */
  private async converting<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (isClientClash(e)) throw appointmentClash();
      throw e;
    }
  }

  /** The client from the Convert form's own fields (the member may have changed the lead's). */
  private async createClient(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    lead: { source: string; sourceDetail?: string | null },
    body: ToClientBody,
    email: string,
  ): Promise<string> {
    await lockClientEmails(tx, businessId);
    const taken = await tx.client.findFirst({ where: { businessId, email }, select: { id: true } });
    if (taken) {
      throw new ConflictException({
        code: 'DUPLICATE_EMAIL',
        message: 'Another client has this email',
        // Only the people who reach every client are told which one.
        ...(actor.role === 'STAFF' ? {} : { details: { clientId: taken.id } }),
      });
    }
    const contact = body.carryOver.contactInfo;
    const business = body.accountType === 'BUSINESS' && body.businessName;
    const space = body.fullName.lastIndexOf(' ');
    const client = await tx.client.create({
      data: {
        businessId,
        accountType: body.accountType,
        displayName: business || body.fullName,
        email,
        phone: contact ? body.phone : null,
        assignedUserId: body.primaryStaffUserId,
        source: body.carryOver.attribution ? lead.source : null,
        sourceDetail: body.carryOver.attribution ? (lead.sourceDetail ?? null) : null,
        updatedByUserId: actor.userId,
      },
      select: { id: true },
    });
    await tx.clientProfile.create({
      data: {
        businessId,
        clientId: client.id,
        firstName: space > 0 ? body.fullName.slice(0, space) : body.fullName,
        lastName: space > 0 ? body.fullName.slice(space + 1) : null,
        businessName: body.businessName ?? null,
        addressLine1: contact ? (body.address ?? null) : null,
        // Leads Review 3 (Original 17/26): the lead's source and campaign, where the client page
        // shows where a client came from ("Referral: Back Taxes Campaign").
        referralSource:
          body.carryOver.attribution && lead.source
            ? [SOURCE_LABELS[lead.source as LeadSource] ?? null, lead.sourceDetail?.trim()]
                .filter(Boolean)
                .join(': ')
                .slice(0, 200)
            : null,
      },
    });
    return client.id;
  }

  /** A 5-minute link to one CLEAN upload of a lead the firm sees. */
  async downloadUpload(businessId: string, id: string, uploadId: string): Promise<DownloadLink> {
    const file = await this.database.forBusiness(businessId).leadUpload.findFirst({
      // Any lead the firm sees (Leads R2 4: files on a Contacted or Qualified lead too), never a draft.
      where: { businessId, id: uploadId, lead: { id, status: { notIn: ['DRAFT', 'EXPIRED'] } } },
      select: {
        id: true,
        s3Key: true,
        fileName: true,
        contentType: true,
        sizeBytes: true,
        sha256: true,
        scanStatus: true,
      },
    });
    if (!file) throw notFound();
    const unavailable = () => conflict('FILE_NOT_AVAILABLE', 'This file is not available');
    if (file.scanStatus !== 'CLEAN') throw unavailable();
    const stored = await this.s3('HEAD', () => this.storage.head(file.s3Key, { checksum: true }));
    if (
      stored?.sizeBytes !== file.sizeBytes ||
      stored.sha256 !== file.sha256 ||
      stored.contentEncoding !== null
    ) {
      this.logger.warn(`Lead upload ${file.id}: the stored file is not the confirmed one`); // ids only
      throw unavailable();
    }
    const url = await this.s3('presign GET', () =>
      this.storage.presignDownload({
        key: file.s3Key,
        fileName: file.fileName,
        contentType: file.contentType,
      }),
    );
    const expiresAt = new Date(Date.now() + 300_000).toISOString();
    await this.audit.log(
      'lead_upload.download_link_issued',
      { type: 'lead_upload', id: file.id },
      { leadId: id, expiresAt },
    );
    return { url, expiresAt };
  }

  /**
   * A storage call: a failure (no store, a timeout, S3 busy) is 503 SERVICE_UNAVAILABLE with
   * Retry-After, as for documents. The log names the operation and the error's name only.
   */
  private async s3<T>(operation: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const name = error instanceof Error ? error.name : typeof error;
      this.logger.warn(`Storage ${operation} failed: ${name}; 503`);
      throw storageUnavailable();
    }
  }

  private async activeMember(tx: TxClient, businessId: string, userId: string): Promise<void> {
    const member = await tx.membership.findFirst({
      where: { businessId, userId, status: 'ACTIVE' },
      select: { userId: true },
    });
    if (!member) throw notFound();
  }

  /** A client the member reaches (Staff: their own), not archived. */
  private async existingClient(
    tx: TxClient,
    businessId: string,
    actor: ClientsActor,
    clientId: string,
  ): Promise<string> {
    const client = await tx.client.findFirst({
      where: {
        businessId,
        id: clientId,
        ...(actor.role === 'STAFF' ? { assignedUserId: actor.userId } : {}),
      },
      select: { id: true, archivedAt: true },
    });
    if (!client) throw notFound();
    if (client.archivedAt) throw conflict('CLIENT_ARCHIVED', 'Restore the client first');
    return client.id;
  }

  /** The new client from the lead's contact, as R10's create makes one (empty profile). */
  private async newClient(
    tx: TxClient,
    businessId: string,
    lead: { firstName: string; lastName: string; email: string; phone: string | null },
    body: ConvertBody,
    assignedUserId: string | null,
  ): Promise<string> {
    await lockClientEmails(tx, businessId);
    const taken = await tx.client.findFirst({
      where: { businessId, email: lead.email },
      select: { id: true },
    });
    if (taken) throw conflict('DUPLICATE_EMAIL', 'Another client has this email');
    const client = await tx.client.create({
      data: {
        businessId,
        accountType: body.accountType ?? 'INDIVIDUAL',
        displayName: `${lead.firstName} ${lead.lastName}`,
        email: lead.email,
        phone: lead.phone,
        assignedUserId,
      },
      select: { id: true },
    });
    await tx.clientProfile.create({ data: { businessId, clientId: client.id } });
    return client.id;
  }

  /**
   * Each upload becomes a document of the new engagement with the same S3 key and scan result: the
   * lead's own (Begin Online) file as the client's (CLIENT_TO_FIRM, in its intake slot), a file
   * staff added (Leads R2 4) firm-only (INTERNAL), to be shared on purpose (documents_rules).
   */
  private async carryUploads(
    tx: TxClient,
    businessId: string,
    leadId: string,
    to: { clientId: string; engagementId: string; intakeId: string | null; taxYear: number | null },
  ): Promise<number> {
    const uploads = await tx.leadUpload.findMany({
      where: { businessId, leadId },
      select: {
        id: true,
        slot: true,
        fileName: true,
        contentType: true,
        sizeBytes: true,
        sha256: true,
        s3Key: true,
        scanStatus: true,
        scannedAt: true,
        uploadedByUserId: true,
        intakeId: true,
      },
    });
    // Item n: a file the lead added through a sent intake's link stays with that intake when the
    // intake came across (it now has an engagement); otherwise it is the client's file only.
    const linkIntakes = [...new Set(uploads.flatMap((u) => (u.intakeId ? [u.intakeId] : [])))];
    const engagementOf = new Map(
      (
        await tx.intake.findMany({
          where: { businessId, id: { in: linkIntakes } },
          select: { id: true, engagementId: true },
        })
      ).map((i) => [i.id, i.engagementId]),
    );
    for (const u of uploads) {
      const staff = u.uploadedByUserId !== null;
      const linkEngagement = u.intakeId ? (engagementOf.get(u.intakeId) ?? null) : null;
      const ownIntake = linkEngagement ? u.intakeId : null;
      const intakeId = staff ? null : u.intakeId ? ownIntake : to.intakeId;
      await tx.document.create({
        data: {
          businessId,
          clientId: to.clientId,
          engagementId: linkEngagement ?? to.engagementId,
          leadUploadId: u.id,
          intakeId,
          intakeSlot: intakeId ? u.slot : null,
          direction: staff ? 'INTERNAL' : 'CLIENT_TO_FIRM',
          fileName: u.fileName,
          contentType: u.contentType,
          sizeBytes: u.sizeBytes,
          sha256: u.sha256,
          s3Key: u.s3Key,
          scanStatus: u.scanStatus,
          scannedAt: u.scannedAt,
          taxYear: to.taxYear,
        },
      });
    }
    return uploads.length;
  }

  /**
   * The portal invitation, sent as Clients > Portal Access sends it (Leads Review 3, Original 17):
   * a seven-day link with its own record, so the client's Portal Access card and Sign-ups >
   * Invitations show it. A failed email, or a client that cannot be invited (no email, a login
   * already waiting), never undoes the conversion.
   */
  private async invite(
    businessId: string,
    actor: InvitationActor,
    clientId: string,
    message?: ActionMessage,
  ): Promise<boolean> {
    try {
      const view = await this.invitations.send(businessId, actor, clientId, message);
      return view.invitation?.delivered === true;
    } catch (error) {
      if (!(error instanceof ConflictException) && !(error instanceof NotFoundException)) {
        throw error;
      }
      this.logger.warn(`Lead conversion in ${businessId}: the portal invitation was not sent`);
      return false;
    }
  }
}
