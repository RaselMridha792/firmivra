import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type { z } from 'zod';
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
  UpdateLinkBody,
} from './template-links.input.js';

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
        await this.exists(tx, businessId, 'messageTemplate', b.templateId);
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
      if (!(await repo.findFirst({ where: { id, businessId } }))) throw notFound();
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

  /** No-login check of an unsubscribe token: never names a client, never changes a row. */
  unsubscribeInfo(token: string): Promise<{ expiresAt: string }> {
    const { businessId, hash } = this.parseToken(token);
    return this.inFirm(businessId, async (tx) => {
      const row = await tx.announcementUnsubscribeToken.findFirst({
        where: { tokenHash: hash, usedAt: null, expiresAt: { gt: new Date() } },
        select: { expiresAt: true },
      });
      if (!row) throw notFound();
      return { expiresAt: row.expiresAt.toISOString() };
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

  private parseToken(token: string): { businessId: string; hash: string } {
    const dot = token.indexOf('.');
    if (dot <= 0 || dot === token.length - 1) throw notFound();
    return { businessId: token.slice(0, dot), hash: hashUnsubscribeToken(token) };
  }
}
