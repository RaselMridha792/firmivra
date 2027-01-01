import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import {
  CreateEsignRequestBody,
  type DownloadLink,
  EsignDownloadFile,
  type EsignFieldImage,
  EsignFieldImageBody,
  EsignPutFieldsBody,
  EsignPutPagePlanBody,
  EsignPutRecipientsBody,
  type EsignEventList,
  type EsignMergeValues,
  type EsignReadiness,
  EsignRequestId,
  type EsignRequestDetail,
  type EsignRequestList,
  type EsignStatus,
  type EsignSummary,
  ListEsignRequestsQuery,
  type OkResponse,
  EsignResendCopyBody,
  SendEsignRequestBody,
  UpdateEsignRequestBody,
} from '@firmivra/types';
import { CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../../auth/decorators.js';
import type { AuthContext, TenantContext } from '../../common/request-context.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { EsignRoute, esignRoleOf } from '../extras/esign-role.guard.js';
import { EsignCompletionService } from '../completion/completion.service.js';
import { EsignListService } from './list.service.js';
import { EsignPrepareService } from './prepare.service.js';
import { type EsignActor, EsignRequestsService } from './requests.service.js';
import { EsignSendService } from './send.service.js';

const idPipe = new ZodValidationPipe(EsignRequestId);

/** The firm comes from TenantGuard; the Firm Sign role from EsignRoleGuard (@EsignRoute). */
export function actorOf(auth: AuthContext, tenant: TenantContext): EsignActor {
  if (tenant.kind !== 'staff') throw new NotFoundException({ code: 'NOT_FOUND' });
  return { userId: auth.userId, role: esignRoleOf(tenant) };
}

/** GET /esign/status: never MODULE_OFF, so it has no @RequiresModule. */
@Controller('esign')
@Roles(...FIRM_STAFF)
export class EsignStatusController {
  constructor(private readonly requests: EsignRequestsService) {}

  @Get('status')
  status(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<EsignStatus> {
    return this.requests.status(tenant.businessId, actorOf(auth, tenant));
  }
}

/** Firm Sign requests (contract: packages/types/src/esign/schemas.ts, docs/api/esign.yaml). */
@Controller('esign/requests')
@Roles(...FIRM_STAFF)
@EsignRoute()
export class EsignRequestsController {
  constructor(
    private readonly requests: EsignRequestsService,
    private readonly prepare: EsignPrepareService,
    private readonly lists: EsignListService,
    private readonly sender: EsignSendService,
    private readonly completion: EsignCompletionService,
  ) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListEsignRequestsQuery))
    query: z.output<typeof ListEsignRequestsQuery>,
  ): Promise<EsignRequestList> {
    return this.lists.list(tenant.businessId, actorOf(auth, tenant), query);
  }

  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateEsignRequestBody))
    body: z.output<typeof CreateEsignRequestBody>,
  ): Promise<EsignRequestDetail> {
    return this.requests.create(tenant.businessId, actorOf(auth, tenant), body);
  }

  // Fixed paths go above @Get(':id'): declared after it, Nest would route them there and answer
  // 400 for the id.
  @Get('summary')
  summary(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<EsignSummary> {
    return this.lists.summary(tenant.businessId, actorOf(auth, tenant));
  }

  @Get(':id')
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<EsignRequestDetail> {
    return this.requests.get(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(UpdateEsignRequestBody))
    body: z.output<typeof UpdateEsignRequestBody>,
  ): Promise<EsignRequestDetail> {
    return this.requests.update(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Delete(':id')
  discard(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<OkResponse> {
    return this.requests.discard(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Put(':id/page-plan')
  putPagePlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(EsignPutPagePlanBody)) body: z.output<typeof EsignPutPagePlanBody>,
  ): Promise<EsignRequestDetail> {
    return this.requests.putPagePlan(tenant.businessId, actorOf(auth, tenant), id, body.pages);
  }

  @Put(':id/recipients')
  putRecipients(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(EsignPutRecipientsBody))
    body: z.output<typeof EsignPutRecipientsBody>,
  ): Promise<EsignRequestDetail> {
    return this.requests.putRecipients(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Put(':id/fields')
  putFields(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(EsignPutFieldsBody)) body: z.output<typeof EsignPutFieldsBody>,
  ): Promise<EsignRequestDetail> {
    return this.prepare.putFields(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Post(':id/field-images')
  addFieldImage(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(EsignFieldImageBody)) body: z.output<typeof EsignFieldImageBody>,
  ): Promise<EsignFieldImage> {
    return this.prepare.addImage(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  /** A Preparer image's picture, on this site only. */
  @Get(':id/field-images/:sha256/content')
  @Header('Cache-Control', 'no-store')
  @Header('Cross-Origin-Resource-Policy', 'same-origin')
  async fieldImage(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('sha256', new ZodValidationPipe(z.string().regex(/^[0-9a-f]{64}$/))) sha256: string,
  ): Promise<StreamableFile> {
    const png = await this.prepare.image(tenant.businessId, actorOf(auth, tenant), id, sha256);
    return new StreamableFile(png, { type: 'image/png', length: png.byteLength });
  }

  @Get(':id/merge-values')
  mergeValues(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<EsignMergeValues> {
    return this.prepare.mergeValues(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Get(':id/events')
  events(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<EsignEventList> {
    return this.lists.events(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Get(':id/readiness')
  readiness(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<EsignReadiness> {
    return this.prepare.readiness(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Get(':id/download')
  download(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Query('file', new ZodValidationPipe(EsignDownloadFile.default('original')))
    file: EsignDownloadFile,
  ): Promise<DownloadLink> {
    return this.requests.download(tenant.businessId, actorOf(auth, tenant), id, file);
  }

  /**
   * FS-D04: a fresh signed-copy link to one recipient or every external recipient. Only someone
   * who may change the request (write: not a Firm Sign Viewer; Owner, Admin, the sender or the
   * client's assigned member), else 403 or 404 as on every other write.
   */
  @Post(':id/resend-copy')
  @HttpCode(200)
  async resendCopy(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(EsignResendCopyBody)) body: z.output<typeof EsignResendCopyBody>,
  ): Promise<OkResponse> {
    const actor = actorOf(auth, tenant);
    await this.requests.reach(tenant.businessId, actor, id, 'write');
    return this.completion.resendCopy(tenant.businessId, actor, id, body.recipientId);
  }

  /** `confirm: true` is the review screen's explicit confirmation (the pipe checks it). */
  @Post(':id/send')
  @HttpCode(200)
  send(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(SendEsignRequestBody)) _body: SendEsignRequestBody,
  ): Promise<EsignRequestDetail> {
    return this.sender.send(tenant.businessId, actorOf(auth, tenant), id);
  }
}
