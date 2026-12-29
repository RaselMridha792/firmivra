import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type { DocumentAccess, DocumentShare, ShareEmailResult } from '@firmivra/types';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { TenantContext } from '../common/request-context.js';
import { DATABASE } from '../database/database.module.js';
import { errorName, Notifier } from '../notifications/notifier.js';
import { notFound } from '../storage/document-records.js';
import { isUniqueViolation, memberNames, memberRef } from '../workspaces/common.js';
import { actorOf, conflict, docReach, invalid, requireActiveMember } from './library.common.js';
import type { CreateShareBody, UpdateShareBody } from './library.input.js';

type Out<S extends z.ZodType> = z.output<S>;

const shareSelect = {
  id: true,
  recipientKind: true,
  clientAccountId: true,
  memberUserId: true,
  canDownload: true,
  canUpload: true,
  canSign: true,
  expiresAt: true,
  grantedByUserId: true,
  createdAt: true,
  clientAccount: { select: { id: true, email: true, user: { select: { name: true } } } },
  member: { select: { userId: true, user: { select: { name: true, email: true } } } },
} satisfies Prisma.DocumentShareSelect;
type ShareRow = Prisma.DocumentShareGetPayload<{ select: typeof shareSelect }>;

const exists = () => conflict('SHARE_EXISTS', 'This person already has access: change it instead');

// Clients Review 3 R13: why a share email went nowhere, in the member's words (as Intake's Resend).
const NO_MAIN_LOGIN =
  'No email was sent: this client has no active main portal login. Invite them to the portal first.';
const NOT_WRITTEN =
  'No email was sent: the portal notice could not be written (a problem on our side). Try again in a moment.';
const RETRYING =
  'The mail service has not accepted the email yet. It is tried again automatically for about 25 minutes; the portal notice is already there.';
const EMAIL_OFF =
  'No email was sent: the client turned off these emails in their portal settings. The portal notice is there.';
const EMAIL_LOG_ONLY =
  'No email was sent: email is not switched on for this site yet (it is only written to the log). The portal notice is there.';
const NO_EMAIL_ADDRESS =
  'No email was sent: the client portal login has no email address. The portal notice is there.';

/**
 * Frame 5, Share Document / Manage Access (R55): grants to the document's own client's portal
 * logins (never for an INTERNAL document) or to members, with download, upload (a new version,
 * never an overwrite), sign and an expiry. Revoked, never deleted; no public or external links.
 */
@Injectable()
export class DocumentSharesService {
  private readonly logger = new Logger(DocumentSharesService.name);

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly audit: AuditService,
    private readonly notifier: Notifier,
  ) {}

  private inFirm<T>(tenant: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId: tenant.businessId }, fn);
  }

  private async document(tx: TxClient, tenant: TenantContext, userId: string, id: string) {
    const doc = await tx.document.findFirst({
      where: { AND: [{ businessId: tenant.businessId, id }, docReach(actorOf(userId, tenant))] },
      select: {
        id: true,
        clientId: true,
        fileName: true,
        versionNo: true,
        direction: true,
        trashedAt: true,
        archivedAt: true,
        supersededAt: true,
        scanStatus: true,
        uploadedByUserId: true,
      },
    });
    if (!doc) throw notFound();
    return doc;
  }

  private toShare(r: ShareRow, names: Map<string, string>): DocumentShare {
    const recipient =
      r.recipientKind === 'CLIENT'
        ? {
            kind: 'CLIENT' as const,
            id: r.clientAccount!.id,
            name: r.clientAccount!.user.name,
            email: r.clientAccount!.email,
          }
        : {
            kind: 'MEMBER' as const,
            id: r.member!.userId,
            name: r.member!.user.name,
            email: r.member!.user.email,
          };
    return {
      id: r.id,
      recipient,
      canDownload: r.canDownload,
      canUpload: r.canUpload,
      canSign: r.canSign,
      expiresAt: r.expiresAt?.toISOString() ?? null,
      grantedBy: memberRef(names, r.grantedByUserId),
      createdAt: r.createdAt.toISOString(),
    };
  }

  /** GET /business/documents/{id}/access: live grants and the client's portal logins. */
  async access(tenant: TenantContext, userId: string, id: string): Promise<DocumentAccess> {
    const businessId = tenant.businessId;
    return this.inFirm(tenant, async (tx) => {
      const doc = await this.document(tx, tenant, userId, id);
      const [shares, logins, client, granted] = await Promise.all([
        tx.documentShare.findMany({
          where: { businessId, documentId: id, revokedAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: shareSelect,
        }),
        tx.clientAccount.findMany({
          where: { businessId, clientId: doc.clientId, status: 'ACTIVE' },
          orderBy: [{ portalRole: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            email: true,
            portalRole: true,
            userId: true,
            user: { select: { name: true } },
          },
        }),
        tx.client.findFirst({
          where: { businessId, id: doc.clientId },
          select: {
            assignedMember: { select: { status: true, user: { select: { name: true } } } },
          },
        }),
        // R20: a login with any grant on the firm's file (live, revoked or ended): the grant
        // decides its access, so it is not listed as seeing the file without one.
        tx.documentShare.findMany({
          where: { businessId, documentId: id, clientAccountId: { not: null } },
          select: { clientAccountId: true },
        }),
      ]);
      const hasGrant = new Set(granted.map((g) => g.clientAccountId));
      // R08: access that needs no grant, as the portal and the firm's own rules give it.
      const inherited: DocumentAccess['inherited'] = [
        { name: 'Owners and Admins', reason: 'Their role sees every client file' },
      ];
      const assigned = client?.assignedMember;
      if (assigned?.status === 'ACTIVE')
        inherited.push({ name: assigned.user.name, reason: 'Assigned to this client' });
      if (doc.direction !== 'INTERNAL') {
        for (const l of logins) {
          if (doc.direction === 'FIRM_TO_CLIENT' && hasGrant.has(l.id)) continue;
          if (l.portalRole === 'PRIMARY' || l.portalRole === 'SPOUSE') {
            inherited.push({
              name: l.user.name,
              reason:
                doc.direction === 'FIRM_TO_CLIENT'
                  ? 'Household login: sees files shared with the client'
                  : "Household login: sees the household's uploads",
            });
          } else if (doc.direction === 'CLIENT_TO_FIRM' && l.userId === doc.uploadedByUserId) {
            inherited.push({ name: l.user.name, reason: 'Uploaded this file' });
          }
        }
      }
      const names = await memberNames(
        tx,
        businessId,
        shares.map((s) => s.grantedByUserId),
      );
      return {
        document: {
          id: doc.id,
          fileName: doc.fileName,
          versionNo: doc.versionNo,
          direction: doc.direction,
        },
        shares: shares.map((s) => this.toShare(s, names)),
        clientLogins: logins.map((l) => ({
          id: l.id,
          name: l.user.name,
          email: l.email,
          primary: l.portalRole === 'PRIMARY',
        })),
        inherited,
      };
    });
  }

  private future(expiresAt: string | null | undefined) {
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
      throw invalid('Choose an expiry in the future', 'expiresAt');
    }
  }

  /** POST /business/documents/{id}/shares. */
  async share(
    tenant: TenantContext,
    userId: string,
    id: string,
    body: Out<typeof CreateShareBody>,
  ): Promise<DocumentShare> {
    const businessId = tenant.businessId;
    this.future(body.expiresAt);
    const share = await this.inFirm(tenant, async (tx) => {
      const doc = await this.document(tx, tenant, userId, id);
      if (doc.trashedAt) throw conflict('INVALID_STATUS', 'Restore the document from Trash first');
      if (body.recipient.kind === 'CLIENT') {
        if (doc.direction === 'INTERNAL') {
          throw conflict(
            'INTERNAL_DOCUMENT',
            'An internal document is never shared with the client',
          );
        }
        const login = await tx.clientAccount.findFirst({
          where: {
            businessId,
            id: body.recipient.clientAccountId,
            clientId: doc.clientId,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (!login) throw notFound();
      } else {
        await requireActiveMember(tx, businessId, body.recipient.userId);
      }
      const row = await tx.documentShare
        .create({
          data: {
            businessId,
            documentId: id,
            recipientKind: body.recipient.kind,
            clientAccountId:
              body.recipient.kind === 'CLIENT' ? body.recipient.clientAccountId : null,
            memberUserId: body.recipient.kind === 'MEMBER' ? body.recipient.userId : null,
            canDownload: body.canDownload,
            canUpload: body.canUpload,
            canSign: body.canSign,
            expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
            grantedByUserId: userId,
          },
          select: shareSelect,
        })
        .catch((e: unknown) => {
          if (isUniqueViolation(e)) throw exists();
          throw e;
        });
      await this.audit.logIn(
        tx,
        'document.shared',
        { type: 'document', id },
        { shareId: row.id, recipientKind: body.recipient.kind },
        { businessId },
      );
      return this.toShare(row, await memberNames(tx, businessId, [userId]));
    });
    if (body.notify && body.recipient.kind === 'CLIENT') {
      try {
        await this.notifier.notify({
          businessId,
          event: 'document.shared',
          recordId: id,
          actorUserId: userId,
        });
      } catch (error) {
        this.logger.warn(`document.shared for document ${id} not written (${errorName(error)})`);
      }
    }
    return share;
  }

  private async liveShare(tx: TxClient, businessId: string, id: string, shareId: string) {
    await tx.$executeRaw`SELECT 1 FROM document_shares WHERE business_id = ${businessId}::uuid AND id = ${shareId}::uuid FOR UPDATE`;
    const s = await tx.documentShare.findFirst({
      where: { businessId, id: shareId, documentId: id },
      select: { id: true, revokedAt: true },
    });
    if (!s) throw notFound();
    return s;
  }

  /** PATCH /business/documents/{id}/shares/{shareId}: permissions and expiry. */
  async update(
    tenant: TenantContext,
    userId: string,
    id: string,
    shareId: string,
    body: Out<typeof UpdateShareBody>,
  ): Promise<DocumentShare> {
    const businessId = tenant.businessId;
    this.future(body.expiresAt);
    const fields = Object.keys(body).filter(
      (k) => (body as Record<string, unknown>)[k] !== undefined,
    );
    return this.inFirm(tenant, async (tx) => {
      await this.document(tx, tenant, userId, id);
      const s = await this.liveShare(tx, businessId, id, shareId);
      if (s.revokedAt)
        throw conflict('INVALID_STATUS', 'This access was revoked: share again instead');
      const row = await tx.documentShare.update({
        where: { id: shareId },
        data: {
          ...(body.canDownload !== undefined ? { canDownload: body.canDownload } : {}),
          ...(body.canUpload !== undefined ? { canUpload: body.canUpload } : {}),
          ...(body.canSign !== undefined ? { canSign: body.canSign } : {}),
          ...(body.expiresAt !== undefined
            ? { expiresAt: body.expiresAt ? new Date(body.expiresAt) : null }
            : {}),
        },
        select: shareSelect,
      });
      await this.audit.logIn(
        tx,
        'document.share_changed',
        { type: 'document', id },
        { shareId, fields: fields.sort() },
        { businessId },
      );
      return this.toShare(row, await memberNames(tx, businessId, [row.grantedByUserId]));
    });
  }

  /**
   * POST .../shares/{shareId}/resend (Clients Review 3 R13): the share email again for a client's
   * live grant, without changing the grant or the file. It goes as the first one did (the
   * `document.shared` notice: a portal notice and its email, to the client's ACTIVE PRIMARY
   * login), and the answer says what became of it, read back from that notice's outbox row.
   * Audited with the status and its code only (no address).
   */
  async resend(
    tenant: TenantContext,
    userId: string,
    id: string,
    shareId: string,
  ): Promise<ShareEmailResult> {
    const businessId = tenant.businessId;
    const to = await this.inFirm(tenant, async (tx) => {
      const doc = await this.document(tx, tenant, userId, id);
      const s = await tx.documentShare.findFirst({
        where: { businessId, id: shareId, documentId: id },
        select: { recipientKind: true, revokedAt: true, expiresAt: true },
      });
      if (!s) throw notFound();
      if (s.revokedAt) {
        throw conflict('INVALID_STATUS', 'This access was revoked: share again instead');
      }
      if (s.expiresAt && s.expiresAt.getTime() <= Date.now()) {
        throw conflict('INVALID_STATUS', 'This access has expired: change its expiry first');
      }
      if (s.recipientKind !== 'CLIENT') {
        throw conflict('INVALID_STATUS', "Only a client's access has a share email");
      }
      if (doc.trashedAt || doc.archivedAt || doc.supersededAt) {
        throw conflict('INVALID_STATUS', 'This file is no longer shown to the client');
      }
      if (doc.direction === 'INTERNAL') {
        throw conflict('INTERNAL_DOCUMENT', 'An internal document is never shared with the client');
      }
      if (doc.scanStatus !== 'CLEAN') {
        throw conflict(
          'FILE_NOT_READY',
          'The file is still being checked or was blocked: send the email once it is ready',
        );
      }
      return tx.clientAccount.findFirst({
        where: { businessId, clientId: doc.clientId, status: 'ACTIVE', portalRole: 'PRIMARY' },
        select: { email: true },
      });
    });
    const eventKey = `share-resend:${shareId}:${randomUUID()}`;
    let outcome: Omit<ShareEmailResult, 'shareId' | 'to' | 'at'> & { code: string };
    if (!to) {
      outcome = { status: 'FAILED', code: 'NO_PORTAL_LOGIN', reason: NO_MAIN_LOGIN };
    } else {
      let failed: boolean;
      try {
        failed = Boolean(
          (
            await this.notifier.notify({
              businessId,
              event: 'document.shared',
              recordId: id,
              actorUserId: userId,
              eventKey,
              channels: { inApp: true, email: true, sms: false },
            })
          ).failed,
        );
      } catch (error) {
        this.logger.warn(`document.shared resend for document ${id} failed (${errorName(error)})`);
        failed = true;
      }
      outcome = await this.resendOutcome(businessId, id, eventKey, failed);
    }
    await this.audit.log(
      'document.share_resent',
      { type: 'document', id },
      // R01: the key finds this email's delivered or bounced event for the access history.
      { shareId, status: outcome.status, code: outcome.code, ...(to ? { eventKey } : {}) },
    );
    return {
      shareId,
      status: outcome.status,
      to: to?.email ?? null,
      reason: outcome.reason,
      at: new Date().toISOString(),
    };
  }

  /** What became of one resend (`eventKey`): its portal notice and that notice's email row. */
  private async resendOutcome(
    businessId: string,
    id: string,
    eventKey: string,
    failed: boolean,
  ): Promise<Omit<ShareEmailResult, 'shareId' | 'to' | 'at'> & { code: string }> {
    const db = this.database.forBusiness(businessId);
    const notices = await db.notification.findMany({
      where: { businessId, entityId: id, eventKey },
      select: { id: true },
    });
    if (notices.length === 0) {
      return failed
        ? { status: 'FAILED', code: 'WRITE_FAILED', reason: NOT_WRITTEN }
        : { status: 'FAILED', code: 'NO_PORTAL_LOGIN', reason: NO_MAIN_LOGIN };
    }
    const email = await db.notificationDelivery.findFirst({
      where: { businessId, channel: 'EMAIL', notificationId: { in: notices.map((n) => n.id) } },
      orderBy: { createdAt: 'desc' },
      select: { status: true, lastError: true },
    });
    // R01: DELIVERED and BOUNCED come later from the provider's events; the email was accepted.
    if (email?.status === 'SENT' || email?.status === 'DELIVERED' || email?.status === 'BOUNCED') {
      return { status: 'SENT', code: 'SENT', reason: null };
    }
    if (email?.status === 'QUEUED' || email?.status === 'FAILED') {
      return { status: 'RETRYING', code: 'EMAIL_RETRYING', reason: RETRYING };
    }
    if (email?.status === 'SKIPPED' && email.lastError === 'PREFERENCE_OFF') {
      return { status: 'SKIPPED', code: 'EMAIL_OFF', reason: EMAIL_OFF };
    }
    if (email?.status === 'SKIPPED' && email.lastError === 'LOG_ONLY') {
      return { status: 'SKIPPED', code: 'EMAIL_LOG_ONLY', reason: EMAIL_LOG_ONLY };
    }
    return { status: 'SKIPPED', code: 'NO_EMAIL_ADDRESS', reason: NO_EMAIL_ADDRESS };
  }

  /** POST .../shares/{shareId}/revoke. Repeating is harmless. */
  async revoke(
    tenant: TenantContext,
    userId: string,
    id: string,
    shareId: string,
  ): Promise<{ ok: true }> {
    const businessId = tenant.businessId;
    await this.inFirm(tenant, async (tx) => {
      await this.document(tx, tenant, userId, id);
      const s = await this.liveShare(tx, businessId, id, shareId);
      if (s.revokedAt) return;
      await tx.documentShare.update({
        where: { id: shareId },
        data: { revokedAt: new Date(), revokedByUserId: userId },
      });
      await this.audit.logIn(
        tx,
        'document.share_revoked',
        { type: 'document', id },
        { shareId },
        { businessId },
      );
    });
    return { ok: true };
  }
}
