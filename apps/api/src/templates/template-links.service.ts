import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type { z } from 'zod';
import {
  SERVICE_TEMPLATE_KINDS,
  type MessageTemplateKind,
  type ServiceTemplateKind,
  type ServiceTemplateLinkList,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import type { ClientsActor } from '../clients/clients.service.js';
import { DATABASE } from '../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation, notFound } from '../workspaces/common.js';
import type {
  CreateAudienceGroupBody,
  CreateDraftApprovalBody,
  CreateEsignLinkBody,
  CreateOptOutBody,
  CreatePackageLinkBody,
  CreateServiceLinkBody,
  CreateWorkflowLinkBody,
  LinkKind,
  ServiceLinksQuery,
  UpdateLinkBody,
} from './template-links.input.js';
import { visibleTo } from './templates.common.js';

type CreateBody =
  | z.output<typeof CreateEsignLinkBody>
  | z.output<typeof CreateAudienceGroupBody>
  | z.output<typeof CreateOptOutBody>
  | z.output<typeof CreateWorkflowLinkBody>
  | z.output<typeof CreateServiceLinkBody>
  | z.output<typeof CreatePackageLinkBody>
  | z.output<typeof CreateDraftApprovalBody>;

const TABLE = {
  esign: 'esignTemplateLink',
  'audience-groups': 'communicationAudienceGroup',
  'opt-outs': 'communicationOptOut',
  workflows: 'templateWorkflowLink',
  services: 'serviceTemplateLink',
  'draft-approvals': 'bookkeepingDraftApproval',
} as const;

const ACTION = {
  esign: 'message_template.esign_link',
  'audience-groups': 'message_template.audience_group',
  'opt-outs': 'message_template.opt_out',
  workflows: 'message_template.workflow_link',
  services: 'message_template.service_link',
  'draft-approvals': 'message_template.draft_approval',
} as const;

/** SHA-256 of the raw unsubscribe link token; only the hash is stored. */
export function hashUnsubscribeToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Make a no-login unsubscribe token bound to one firm; the prefix selects the tenant scope. */
export function makeUnsubscribeToken(businessId: string): string {
  return `${businessId}.${randomUUID()}${randomUUID()}`;
}

/** R3-R05 (#75 approval): an unsubscribe link works for 30 days. */
export const UNSUBSCRIBE_TOKEN_DAYS = 30;
/** R3-R05: the channels an announcement reaches a client on. */
const ANNOUNCED = ['PORTAL', 'EMAIL'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Templates Review 3 DB items: tenant-scoped links for agreement -> Firm Sign, announcement
 * audiences and opt-outs, structure -> workflow, service/package -> template and bookkeeping
 * draft approvals. Every access runs through the firm scope, so another firm's id is 404.
 */
@Injectable()
export class TemplateLinksService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
  ) {}

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private async write<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    try {
      return await this.inFirm(businessId, fn);
    } catch (e) {
      if (isUniqueViolation(e) || isForeignKeyViolation(e)) {
        throw new BadRequestException({
          code: 'INVALID_LINK',
          message: 'That link cannot be saved',
        });
      }
      throw e;
    }
  }

  /** The composite FK is (business_id, id), so a foreign id never resolves. */
  private async exists(
    tx: TxClient,
    businessId: string,
    model:
      | 'messageTemplate'
      | 'esignTemplate'
      | 'client'
      | 'service'
      | 'servicePackage'
      | 'bookkeepingReport',
    id: string,
  ): Promise<void> {
    const repo = tx[model] as unknown as {
      findFirst: (args: { where: { id: string; businessId: string } }) => Promise<unknown>;
    };
    if (!(await repo.findFirst({ where: { id, businessId } }))) throw notFound();
  }

  list(businessId: string, kind: LinkKind): Promise<unknown[]> {
    return this.inFirm(businessId, (tx) => {
      const repo = tx[TABLE[kind]] as unknown as {
        findMany: (a: object) => Promise<unknown[]>;
      };
      return repo.findMany({
        where: { businessId },
        orderBy: [{ createdAt: 'desc' }],
        take: 200,
      });
    });
  }

  /**
   * R3-M18: the templates mapped to a service or a package (or all the firm's), with each
   * template's name where the caller may see it. A template archived since stays listed.
   */
  serviceLinks(
    businessId: string,
    actor: ClientsActor,
    q: z.output<typeof ServiceLinksQuery>,
  ): Promise<ServiceTemplateLinkList> {
    return this.inFirm(businessId, async (tx) => {
      if (q.serviceId) await this.exists(tx, businessId, 'service', q.serviceId);
      if (q.packageId) await this.exists(tx, businessId, 'servicePackage', q.packageId);
      const rows = await tx.serviceTemplateLink.findMany({
        where: {
          businessId,
          ...(q.serviceId ? { serviceId: q.serviceId } : {}),
          ...(q.packageId ? { packageId: q.packageId } : {}),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 200,
      });
      const seen = await tx.messageTemplate.findMany({
        where: { businessId, id: { in: rows.map((r) => r.templateId) }, ...visibleTo(actor) },
        select: { id: true, name: true, kind: true, status: true },
      });
      const byId = new Map(seen.map(({ id, ...t }) => [id, t]));
      return rows.map((r) => ({
        id: r.id,
        serviceId: r.serviceId,
        packageId: r.packageId,
        kind: r.kind,
        templateId: r.templateId,
        template: byId.get(r.templateId) ?? null,
        createdAt: r.createdAt.toISOString(),
      }));
    });
  }

  /** R3-M18: only an active template, of a kind that fits what it is mapped as. */
  private async fits(
    tx: TxClient,
    businessId: string,
    templateId: string,
    kind: ServiceTemplateKind,
  ): Promise<void> {
    const t = await tx.messageTemplate.findFirst({
      where: { id: templateId, businessId },
      select: { kind: true, status: true },
    });
    if (!t) throw notFound();
    if (t.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'TEMPLATE_NOT_ACTIVE',
        message: 'Activate this template before mapping it',
      });
    }
    const kinds: readonly MessageTemplateKind[] = SERVICE_TEMPLATE_KINDS[kind];
    if (!kinds.includes(t.kind)) {
      throw new BadRequestException({
        code: 'TEMPLATE_KIND_MISMATCH',
        message: 'This kind of template does not fit here',
      });
    }
  }

  async create(
    businessId: string,
    actor: ClientsActor,
    kind: LinkKind,
    body: CreateBody,
  ): Promise<{ id: string }> {
    const row = await this.write(businessId, async (tx) => {
      if (kind === 'esign') {
        const b = body as z.output<typeof CreateEsignLinkBody>;
        await this.exists(tx, businessId, 'messageTemplate', b.templateId);
        await this.exists(tx, businessId, 'esignTemplate', b.esignTemplateId);
        // R3-R02: an agreement opens one Firm Sign template, so saving replaces its link: a new
        // choice or mapping takes effect, and removing it brings no older one back.
        await tx.esignTemplateLink.deleteMany({ where: { businessId, templateId: b.templateId } });
        return tx.esignTemplateLink.create({
          data: { businessId, ...b },
          select: { id: true },
        });
      }
      if (kind === 'audience-groups') {
        const b = body as z.output<typeof CreateAudienceGroupBody>;
        const me = await tx.membership.findFirst({
          where: { businessId, userId: actor.userId },
          select: { id: true },
        });
        return tx.communicationAudienceGroup.create({
          data: {
            businessId,
            name: b.name,
            criteria: b.criteria as Prisma.InputJsonValue,
            createdBy: me?.id ?? null,
          },
          select: { id: true },
        });
      }
      if (kind === 'opt-outs') {
        const b = body as z.output<typeof CreateOptOutBody>;
        await this.exists(tx, businessId, 'client', b.clientId);
        return tx.communicationOptOut.create({
          data: { businessId, ...b },
          select: { id: true },
        });
      }
      if (kind === 'workflows') {
        const b = body as z.output<typeof CreateWorkflowLinkBody>;
        await this.exists(tx, businessId, 'messageTemplate', b.templateId);
        return tx.templateWorkflowLink.create({
          data: { businessId, ...b },
          select: { id: true },
        });
      }
      if (kind === 'services') {
        const b = body as
          z.output<typeof CreateServiceLinkBody> | z.output<typeof CreatePackageLinkBody>;
        await this.fits(tx, businessId, b.templateId, b.kind);
        if ('serviceId' in b) await this.exists(tx, businessId, 'service', b.serviceId);
        if ('packageId' in b) await this.exists(tx, businessId, 'servicePackage', b.packageId);
        return tx.serviceTemplateLink.create({
          data: { businessId, ...b },
          select: { id: true },
        });
      }
      const b = body as z.output<typeof CreateDraftApprovalBody>;
      await this.exists(tx, businessId, 'bookkeepingReport', b.reportId);
      const me = await tx.membership.findFirst({
        where: { businessId, userId: actor.userId },
        select: { id: true },
      });
      if (!me) throw notFound();
      return tx.bookkeepingDraftApproval.create({
        data: {
          businessId,
          reportId: b.reportId,
          approvedBy: me.id,
          approvedAt: new Date(),
        },
        select: { id: true },
      });
    });
    await this.audit.log(`${ACTION[kind]}.created`, { type: ACTION[kind], id: row.id }, {});
    return { id: row.id };
  }

  async update(
    businessId: string,
    kind: LinkKind,
    id: string,
    body: z.output<typeof UpdateLinkBody>,
  ): Promise<{ id: string }> {
    const row = await this.write(businessId, async (tx) => {
      const repo = tx[TABLE[kind]] as unknown as {
        findFirst: (a: { where: { id: string; businessId: string } }) => Promise<unknown>;
        update: (a: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => Promise<{ id: string }>;
      };
      const cur = await repo.findFirst({ where: { id, businessId } });
      if (!cur) throw notFound();
      if (kind === 'services' && body.kind) {
        await this.fits(tx, businessId, (cur as { templateId: string }).templateId, body.kind);
      }
      return repo.update({ where: { id }, data: body });
    });
    await this.audit.log(`${ACTION[kind]}.updated`, { type: ACTION[kind], id: row.id }, {});
    return { id: row.id };
  }

  async remove(businessId: string, kind: LinkKind, id: string): Promise<void> {
    await this.inFirm(businessId, async (tx) => {
      const repo = tx[TABLE[kind]] as unknown as {
        findFirst: (a: { where: { id: string; businessId: string } }) => Promise<unknown>;
        delete: (a: { where: { id: string } }) => Promise<unknown>;
      };
      if (!(await repo.findFirst({ where: { id, businessId } }))) throw notFound();
      await repo.delete({ where: { id } });
    });
    await this.audit.log(`${ACTION[kind]}.deleted`, { type: ACTION[kind], id }, {});
  }

  /**
   * R3-R05: a new no-login unsubscribe token for one client of the firm, for an announcement
   * email's link. Only its SHA-256 hash is stored; the raw token is returned once.
   */
  async issueUnsubscribeToken(
    businessId: string,
    clientId: string,
  ): Promise<{ token: string; expiresAt: string }> {
    const token = makeUnsubscribeToken(businessId);
    const expiresAt = new Date(Date.now() + UNSUBSCRIBE_TOKEN_DAYS * 24 * 60 * 60 * 1000);
    await this.inFirm(businessId, async (tx) => {
      await this.exists(tx, businessId, 'client', clientId);
      await tx.announcementUnsubscribeToken.create({
        data: {
          businessId,
          tokenHash: hashUnsubscribeToken(token),
          recipientId: clientId,
          expiresAt,
        },
      });
    });
    return { token, expiresAt: expiresAt.toISOString() };
  }

  /**
   * No-login check of an unsubscribe token: never names a client, never changes a row. The
   * firm's slug lets the page refuse a link opened on another firm's portal address.
   */
  unsubscribeInfo(token: string): Promise<{ expiresAt: string; firmSlug: string }> {
    const { businessId, hash } = this.parseToken(token);
    return this.inFirm(businessId, async (tx) => {
      const row = await tx.announcementUnsubscribeToken.findFirst({
        where: { tokenHash: hash, usedAt: null, expiresAt: { gt: new Date() } },
        select: { expiresAt: true },
      });
      if (!row) throw notFound();
      const firm = await tx.business.findUniqueOrThrow({
        where: { id: businessId },
        select: { slug: true },
      });
      return { expiresAt: row.expiresAt.toISOString(), firmSlug: firm.slug };
    });
  }

  /** Confirming the link is the only action that opts out; opening the page does nothing. */
  async confirmUnsubscribe(token: string): Promise<{ ok: true }> {
    const { businessId, hash } = this.parseToken(token);
    await this.inFirm(businessId, async (tx) => {
      const row = await tx.announcementUnsubscribeToken.findFirst({
        where: { tokenHash: hash, usedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, recipientId: true, businessId: true },
      });
      if (!row) throw notFound();
      await tx.announcementUnsubscribeToken.update({
        where: { id: row.id },
        data: { usedAt: new Date() },
      });
      await tx.communicationOptOut.upsert({
        where: {
          businessId_clientId_channel_category: {
            businessId: row.businessId,
            clientId: row.recipientId,
            channel: 'EMAIL',
            category: 'ANNOUNCEMENT',
          },
        },
        create: {
          businessId: row.businessId,
          clientId: row.recipientId,
          channel: 'EMAIL',
          category: 'ANNOUNCEMENT',
          source: 'LINK',
        },
        update: { source: 'LINK' },
      });
    });
    await this.audit.log(
      'message_template.announcement_unsubscribed',
      { type: 'announcement_unsubscribe_token', id: hash },
      { channel: 'EMAIL' },
    );
    return { ok: true };
  }

  /** The client record of the caller's own portal login, or 404 while it has none. */
  private async myClient(tx: TxClient, businessId: string, accountId: string): Promise<string> {
    const account = await tx.clientAccount.findFirst({
      where: { businessId, id: accountId, status: 'ACTIVE' },
      select: { clientId: true },
    });
    if (!account?.clientId) throw notFound();
    return account.clientId;
  }

  /**
   * R3-R05 (My Profile): whether the portal client gets the firm's announcements. They are off
   * when the client opted out of them in the portal or by email (here, at sign-up or by a link).
   */
  async myAnnouncementPreferences(
    businessId: string,
    accountId: string,
  ): Promise<{ announcements: boolean }> {
    return this.inFirm(businessId, async (tx) => {
      const clientId = await this.myClient(tx, businessId, accountId);
      const off = await tx.communicationOptOut.count({
        where: { businessId, clientId, category: 'ANNOUNCEMENT', channel: { in: [...ANNOUNCED] } },
      });
      return { announcements: off === 0 };
    });
  }

  /**
   * Off: opt-outs from announcements in the portal and by email (source SETTINGS). On: those
   * opt-outs are removed, whatever recorded them. Essential notices are never affected.
   */
  async setMyAnnouncementPreferences(
    businessId: string,
    accountId: string,
    announcements: boolean,
  ): Promise<{ announcements: boolean }> {
    const clientId = await this.inFirm(businessId, async (tx) => {
      const id = await this.myClient(tx, businessId, accountId);
      if (announcements)
        await tx.communicationOptOut.deleteMany({
          where: {
            businessId,
            clientId: id,
            category: 'ANNOUNCEMENT',
            channel: { in: [...ANNOUNCED] },
          },
        });
      else
        for (const channel of ANNOUNCED)
          await tx.communicationOptOut.upsert({
            where: {
              businessId_clientId_channel_category: {
                businessId,
                clientId: id,
                channel,
                category: 'ANNOUNCEMENT',
              },
            },
            create: {
              businessId,
              clientId: id,
              channel,
              category: 'ANNOUNCEMENT',
              source: 'SETTINGS',
            },
            update: { source: 'SETTINGS' },
          });
      return id;
    });
    await this.audit.log(
      'client.announcement_preferences_updated',
      { type: 'client', id: clientId },
      { announcements },
    );
    return { announcements };
  }

  private parseToken(token: string): { businessId: string; hash: string } {
    const dot = token.indexOf('.');
    // A malformed firm id is the same 404 as an unknown token, never a database error.
    if (dot <= 0 || dot === token.length - 1 || !UUID.test(token.slice(0, dot))) throw notFound();
    return { businessId: token.slice(0, dot), hash: hashUnsubscribeToken(token) };
  }
}
