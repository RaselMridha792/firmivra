import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { z as zod, type z } from 'zod';
import {
  ConfirmUploadRequest,
  CreateMyUploadRequest,
  DocumentId,
  DocumentRequestId,
  type DownloadLink,
  ListMyDocumentsQuery,
  type MyDocument,
  type MyDocumentCategoryList,
  type MyDocumentList,
  type MyDocumentRequest,
  type MyDocumentRequestList,
  type MyRequestPacket,
  MyRequestPacketId,
  type MyRequestPacketList,
  NotAvailableRequest,
  type UploadTargets,
  type UploadTicket,
} from '@firmivra/types';
import { CurrentAuth, CurrentTenant, Roles } from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import type { PortalCaller } from './document-records.js';
import { DocumentRequestsService } from './document-requests.service.js';
import { MyDocumentsService } from './my-documents.service.js';
import { MyPacketsService } from './my-packets.service.js';
import { PortalTabRoute, PortalTabsService } from '../client-portal/portal-tabs.js';

const docPipe = new ZodValidationPipe(DocumentId);

/** The portal login from the session (TenantGuard's client account), never from the URL. */
function callerOf(auth: AuthContext, tenant: TenantContext): PortalCaller {
  if (tenant.kind !== 'client') throw new Error('portal routes are for client logins');
  return {
    businessId: tenant.businessId,
    userId: auth.userId,
    clientAccountId: tenant.clientAccountId,
  };
}

/**
 * The signed-in client's documents and document requests at one firm (portal My Documents, the
 * Upload Documents pop-up and Your Next Steps; R5, contract in packages/types/src/documents). The
 * firm comes from the slug and the client from the login; never INTERNAL files and never another
 * client's (404). Household rules (Rasel, q12) in the services.
 */
@Controller('portal/:firmSlug/me')
@Roles('CLIENT')
export class MyDocumentsController {
  constructor(
    private readonly documents: MyDocumentsService,
    private readonly requests: DocumentRequestsService,
    private readonly packetsService: MyPacketsService,
    private readonly tabs: PortalTabsService,
  ) {}

  @Get('documents')
  async list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListMyDocumentsQuery))
    query: z.output<typeof ListMyDocumentsQuery>,
  ): Promise<MyDocumentList> {
    if (query.portalTabId) await this.documentTab(tenant, query.portalTabId);
    return this.documents.list(callerOf(auth, tenant), query);
  }

  /** CP-5d: a custom document tab the signed-in client sees (404 otherwise). */
  private async documentTab(tenant: TenantContext, tabId: string): Promise<void> {
    if (tenant.kind !== 'client')
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    const tab = await this.tabs.customTabOf(tenant.businessId, tenant.clientAccountId, tabId);
    if (tab.module !== 'DOCUMENTS')
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
  }

  // Before documents/:id, which would take "upload-targets" as an id.
  @Get('documents/upload-targets')
  uploadTargets(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<UploadTargets> {
    return this.documents.uploadTargets(callerOf(auth, tenant));
  }

  @Get('documents/:id')
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', docPipe) id: string,
  ): Promise<MyDocument> {
    return this.documents.get(callerOf(auth, tenant), id);
  }

  /**
   * The file's short-lived link. `?view=1` (Client Portal Review 3 R07, View): a PDF or an image
   * opens in the browser tab instead of downloading; any other type still downloads.
   */
  @Get('documents/:id/download')
  download(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', docPipe) id: string,
    @Query('view') view?: string,
  ): Promise<DownloadLink> {
    return this.documents.download(callerOf(auth, tenant), id, view === '1');
  }

  @Post('documents/uploads')
  @HttpCode(200)
  async createUpload(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateMyUploadRequest))
    body: z.output<typeof CreateMyUploadRequest>,
  ): Promise<UploadTicket> {
    // CP-5d: through a custom document tab the client sees, the tab decides; otherwise, with
    // Upload Documents off only a file the firm asked for (a document request) goes up: the
    // firm's switch and this client's own (Client Portal module, Portal Content).
    if (body.portalTabId) await this.documentTab(tenant, body.portalTabId);
    else if (!body.requestId && tenant.kind === 'client') {
      await this.tabs.assertClientOn(tenant.businessId, tenant.clientAccountId, 'DOCUMENTS');
    }
    return this.documents.createUpload(callerOf(auth, tenant), body);
  }

  @Post('documents/uploads/confirm')
  @HttpCode(200)
  confirmUpload(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(ConfirmUploadRequest)) body: z.output<typeof ConfirmUploadRequest>,
  ): Promise<MyDocument> {
    return this.documents.confirmUpload(callerOf(auth, tenant), body.uploadToken);
  }

  @Get('document-categories')
  async categories(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<z.output<typeof MyDocumentCategoryList>> {
    return { items: await this.documents.categories(callerOf(auth, tenant)) };
  }

  @Get('document-requests')
  async myRequests(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<z.output<typeof MyDocumentRequestList>> {
    return { items: await this.requests.mine(callerOf(auth, tenant)) };
  }

  @Post('document-requests/:id/not-available')
  @HttpCode(200)
  notAvailable(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(DocumentRequestId)) id: string,
    @Body(new ZodValidationPipe(NotAvailableRequest)) body: z.output<typeof NotAvailableRequest>,
  ): Promise<MyDocumentRequest> {
    return this.requests.notAvailable(callerOf(auth, tenant), id, body.reason);
  }

  // Request packets (R55, Frame 7): the client's sent requests with their checklists.
  @Get('request-packets')
  @PortalTabRoute('TASKS_REQUESTS')
  async packets(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<MyRequestPacketList> {
    return { items: await this.packetsService.list(callerOf(auth, tenant)) };
  }

  @Get('request-packets/:id')
  @PortalTabRoute('TASKS_REQUESTS')
  packet(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(MyRequestPacketId)) id: string,
  ): Promise<MyRequestPacket> {
    return this.packetsService.get(callerOf(auth, tenant), id);
  }

  @Post('request-packets/:id/submit')
  @PortalTabRoute('TASKS_REQUESTS')
  @HttpCode(200)
  submitPacket(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(MyRequestPacketId)) id: string,
    // Submit for Review takes no body: an empty one, or nothing.
    @Body(new ZodValidationPipe(zod.strictObject({}).optional())) _body: object,
  ): Promise<MyRequestPacket> {
    return this.packetsService.submit(callerOf(auth, tenant), id);
  }
}
