import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { DownloadLink, EsignAttachment, EsignAttachmentList } from '@firmivra/types';
import type { Database } from '@firmivra/db';
import { AuditService } from '../../audit/audit.service.js';
import { GET_URL_SECONDS } from '../../storage/document-storage.js';
import { ESIGN_STORE, type EsignStore } from '../engine/engine.types.js';
import { InjectDatabase } from '../requests/esign-prisma.js';
import { type EsignActor, EsignRequestsService } from '../requests/requests.service.js';

/** A signer's files count once they finished: until then they may still change them. */
const FINISHED = { status: 'SIGNED' } as const;

/**
 * The files signers added to a request's ATTACHMENT fields, for whoever may read the request. Only
 * a CLEAN file is listed or downloaded; the others are only counted.
 */
@Injectable()
export class EsignAttachmentsService {
  constructor(
    @InjectDatabase() private readonly database: Database,
    @Inject(EsignRequestsService) private readonly requests: EsignRequestsService,
    @Inject(ESIGN_STORE) private readonly store: Pick<EsignStore, 'presignDownload'>,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(businessId: string, actor: EsignActor, id: string): Promise<EsignAttachmentList> {
    await this.requests.reach(businessId, actor, id, 'read');
    const rows = await this.database.forBusiness(businessId).esignAttachment.findMany({
      where: { requestId: id, recipient: FINISHED },
      include: { recipient: { select: { name: true } }, field: { select: { label: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const clean = rows.filter((a) => a.scanStatus === 'CLEAN');
    const checking = rows.filter((a) => a.scanStatus === 'PENDING').length;
    return {
      items: clean.map((a) => ({
        id: a.id,
        recipientId: a.recipientId,
        recipientName: a.recipient.name,
        fieldLabel: a.field.label,
        fileName: a.fileName,
        contentType: a.contentType as EsignAttachment['contentType'],
        sizeBytes: a.sizeBytes,
        createdAt: a.createdAt.toISOString(),
      })),
      checking,
      blocked: rows.length - clean.length - checking,
    };
  }

  /** A 5-minute link that saves the file; 404 unless it is listed. */
  async download(
    businessId: string,
    actor: EsignActor,
    id: string,
    attachmentId: string,
  ): Promise<DownloadLink> {
    await this.requests.reach(businessId, actor, id, 'read');
    const file = await this.database.forBusiness(businessId).esignAttachment.findFirst({
      where: { id: attachmentId, requestId: id, scanStatus: 'CLEAN', recipient: FINISHED },
    });
    if (!file) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const { s3Key: key, fileName, contentType } = file;
    const url = await this.store.presignDownload(businessId, { key, fileName, contentType });
    await this.audit.log(
      'esign.attachment_downloaded',
      { type: 'esign_request', id },
      { userId: actor.userId, attachmentId },
    );
    return { url, expiresAt: new Date(Date.now() + GET_URL_SECONDS * 1000).toISOString() };
  }
}
