import { Controller, Get, Param } from '@nestjs/common';
import {
  type DownloadLink,
  EsignAttachmentId,
  type EsignAttachmentList,
  EsignRequestId,
} from '@firmivra/types';
import { CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../../auth/decorators.js';
import type { AuthContext, TenantContext } from '../../common/request-context.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { EsignRoute } from '../extras/esign-role.guard.js';
import { actorOf } from '../requests/requests.controller.js';
import { EsignAttachmentsService } from './attachments.service.js';

/** The files a request's signers added (packages/types esign/attachments). */
@Controller('esign/requests')
@Roles(...FIRM_STAFF)
@EsignRoute()
export class EsignAttachmentsController {
  constructor(private readonly attachments: EsignAttachmentsService) {}

  @Get(':id/attachments')
  list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(EsignRequestId)) id: string,
  ): Promise<EsignAttachmentList> {
    return this.attachments.list(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Get(':id/attachments/:attachmentId/download')
  download(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(EsignRequestId)) id: string,
    @Param('attachmentId', new ZodValidationPipe(EsignAttachmentId)) attachmentId: string,
  ): Promise<DownloadLink> {
    return this.attachments.download(tenant.businessId, actorOf(auth, tenant), id, attachmentId);
  }
}
