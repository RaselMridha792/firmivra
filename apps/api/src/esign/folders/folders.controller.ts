import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  CreateEsignFolderBody,
  type EsignFolder,
  type EsignFolderList,
  EsignRequestId,
  ListEsignFoldersQuery,
  MoveToEsignFolderBody,
  type OkResponse,
  RenameEsignFolderBody,
} from '@firmivra/types';
import { CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../../auth/decorators.js';
import type { AuthContext, TenantContext } from '../../common/request-context.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { EsignRoute } from '../extras/esign-role.guard.js';
import { actorOf } from '../requests/requests.controller.js';
import { templateIdPipe } from '../templates/templates.controller.js';
import { EsignFoldersService } from './folders.service.js';

const idPipe = new ZodValidationPipe(EsignRequestId);

/** FS-R35: Firm Sign's folders for templates, drafts and signed files (packages/types esign/folders). */
@Controller('esign')
@Roles(...FIRM_STAFF)
@EsignRoute()
export class EsignFoldersController {
  constructor(private readonly folders: EsignFoldersService) {}

  @Get('folders')
  list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListEsignFoldersQuery))
    query: z.output<typeof ListEsignFoldersQuery>,
  ): Promise<EsignFolderList> {
    return this.folders.list(tenant.businessId, actorOf(auth, tenant), query);
  }

  @Post('folders')
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateEsignFolderBody))
    body: z.output<typeof CreateEsignFolderBody>,
  ): Promise<EsignFolder> {
    return this.folders.create(tenant.businessId, actorOf(auth, tenant), body);
  }

  @Patch('folders/:folderId')
  rename(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('folderId', idPipe) id: string,
    @Body(new ZodValidationPipe(RenameEsignFolderBody))
    body: z.output<typeof RenameEsignFolderBody>,
  ): Promise<EsignFolder> {
    return this.folders.rename(tenant.businessId, actorOf(auth, tenant), id, body.name);
  }

  @Delete('folders/:folderId')
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('folderId', idPipe) id: string,
  ): Promise<OkResponse> {
    return this.folders.remove(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Put('templates/:templateId/folder')
  moveTemplate(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('templateId', templateIdPipe) id: string,
    @Body(new ZodValidationPipe(MoveToEsignFolderBody))
    body: z.output<typeof MoveToEsignFolderBody>,
  ): Promise<OkResponse> {
    return this.folders.moveTemplate(tenant.businessId, actorOf(auth, tenant), id, body.folderId);
  }

  @Put('requests/:id/folder')
  moveRequest(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(MoveToEsignFolderBody))
    body: z.output<typeof MoveToEsignFolderBody>,
  ): Promise<OkResponse> {
    return this.folders.moveRequest(tenant.businessId, actorOf(auth, tenant), id, body.folderId);
  }
}
