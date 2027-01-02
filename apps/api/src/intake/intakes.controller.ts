import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import {
  ClientId,
  ConfirmUploadRequest,
  CreateIntakeUploadRequest,
  EngagementId,
  IntakeId,
  IntakeKey,
  type IntakeList,
  type IntakeUpload,
  IntakeUploadId,
  type IntakeView,
  type MyIntake,
  type MyIntakeListItem,
  type OkResponse,
  RequestIntakeCorrectionRequest,
  type SavedIntakeStep,
  SaveIntakeStepRequest,
  SendIntakeRequest,
  PortalSubmitIntakeRequest,
  type UploadTicket,
  type AssignedFormPage,
  type AssignedFormRecord,
  type FormFileLink,
  type FormNote,
  type IntakeDashboardSummary,
  type SendDraft,
  type SendIntakeFormResult,
} from '@firmivra/types';
import {
  Access,
  CurrentAuth,
  CurrentTenant,
  FIRM_MANAGERS,
  FIRM_STAFF,
  Roles,
} from '../auth/decorators.js';
import {
  type AuthContext,
  legacyFirmRole,
  requestContext,
  type TenantContext,
} from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { IntakeWorkspaceModule } from '../intake-workspace/intake-workspace.module.js';
import { IntakeWorkspaceService } from '../intake-workspace/intake-workspace.service.js';
import { IntakeRecordService } from '../intake-workspace/intake-record.service.js';
import { IntakeSendService } from '../intake-workspace/intake-send.service.js';
import {
  AssignedFormsQ,
  DraftIdParam,
  NoteBody,
  RemindBody,
  SendBody,
  SendDraftBody,
  UpdateAssignedBody,
} from '../intake-workspace/workspace-input.js';
import { FieldEncryptionModule } from '../field-encryption/field-encryption.service.js';
import { DocumentsModule } from '../storage/documents.controller.js';
import { AgreementsModule } from '../agreements/agreements.controller.js';
import { NotificationsModule } from '../notifications/notifications.controller.js';
import { INTAKE_SIGNING, INTAKE_SIGNING_PROVIDER, type IntakeSigner } from './intake-signing.js';
import { type IntakeUploader, IntakeUploadsService } from './intake-uploads.service.js';
import { type IntakeReach, IntakesService, type PortalClient } from './intakes.service.js';
import { PortalTabRoute, PortalTabsModule } from '../client-portal/portal-tabs.js';
import { IntakeAutomationsModule } from '../intake-workspace/intake-automations.js';
import { IntakeSelfService, MyIntakeFormsController } from './intake-self-service.js';

const idPipe = new ZodValidationPipe(IntakeId);
const clientIdPipe = new ZodValidationPipe(ClientId);
const engagementIdPipe = new ZodValidationPipe(EngagementId);
const uploadIdPipe = new ZodValidationPipe(IntakeUploadId);
const stepPipe = new ZodValidationPipe(IntakeKey);
/** Contract B's body; a portal signature carries no Terms and Privacy acceptance. */
const submitPipe = new ZodValidationPipe(
  PortalSubmitIntakeRequest.refine((b) => b.signature?.acceptLegal == null, {
    path: ['signature', 'acceptLegal'],
    message: 'A portal intake takes no Terms and Privacy acceptance',
  }),
);

function staff(auth: AuthContext, tenant: TenantContext): IntakeReach & { kind: 'staff' } {
  if (tenant.kind !== 'staff') throw new Error('firm routes are for firm members');
  return { kind: 'staff', actor: { userId: auth.userId, role: legacyFirmRole(tenant.role) } };
}

/**
 * Contract B (`api.myIntakes(slug)`, packages/types/src/intake/client.ts): the signed-in
 * client's intake forms at one firm, the client from the session. Every login of the client
 * reads; only the PRIMARY one changes (403 FORBIDDEN otherwise).
 */
@Controller('portal/:firmSlug/me/intakes')
@Roles('CLIENT')
@PortalTabRoute('INTAKE_FORMS')
export class MyIntakesController {
  constructor(
    private readonly intakes: IntakesService,
    private readonly files: IntakeUploadsService,
    @Inject(INTAKE_SIGNING) private readonly signer: IntakeSigner,
  ) {}

  private client(tenant: TenantContext): Promise<PortalClient> {
    if (tenant.kind !== 'client') throw new Error('portal routes are for client logins');
    return this.intakes.clientOf(tenant.businessId, tenant.clientAccountId);
  }

  private async uploader(auth: AuthContext, tenant: TenantContext): Promise<IntakeUploader> {
    const who = await this.client(tenant);
    if (tenant.kind !== 'client') throw new Error('unreachable');
    return {
      businessId: tenant.businessId,
      userId: auth.userId,
      clientAccountId: tenant.clientAccountId,
      clientId: who.clientId,
      primary: who.primary,
    };
  }

  /** `list()`. */
  @Get()
  async list(@CurrentTenant() tenant: TenantContext): Promise<{ items: MyIntakeListItem[] }> {
    return { items: await this.intakes.listMine(tenant.businessId, await this.client(tenant)) };
  }

  /** `get(id)`. */
  @Get(':id')
  async get(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<MyIntake> {
    return this.intakes.getMine(tenant.businessId, await this.client(tenant), id);
  }

  /** `saveStep(id, step, body)`. */
  @Put(':id/steps/:stepKey')
  async saveStep(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('stepKey', stepPipe) stepKey: string,
    @Body(new ZodValidationPipe(SaveIntakeStepRequest))
    body: z.output<typeof SaveIntakeStepRequest>,
  ): Promise<SavedIntakeStep> {
    const who = await this.client(tenant);
    return this.intakes.saveStep(tenant.businessId, who, id, stepKey, body.answers);
  }

  /** `submit(id, body)`. */
  @Post(':id/submit')
  @HttpCode(200)
  async submit(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(submitPipe) body: z.output<typeof PortalSubmitIntakeRequest>,
  ): Promise<MyIntake> {
    const who = await this.uploader(auth, tenant);
    const store = requestContext.getStore();
    return this.intakes.submit(
      tenant.businessId,
      { kind: 'client', clientId: who.clientId, primary: who.primary },
      id,
      { userId: auth.userId, clientAccountId: who.clientAccountId },
      body,
      this.signer,
      { ip: store?.ip ?? null, userAgent: store?.userAgent ?? null },
    );
  }

  /** `createUpload(id, body)`. */
  @Post(':id/uploads')
  @HttpCode(200)
  async createUpload(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(CreateIntakeUploadRequest))
    body: z.output<typeof CreateIntakeUploadRequest>,
  ): Promise<UploadTicket> {
    return this.files.createUpload(await this.uploader(auth, tenant), id, body);
  }

  /** `confirmUpload(id, body)`. */
  @Post(':id/uploads/confirm')
  @HttpCode(200)
  async confirmUpload(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(ConfirmUploadRequest)) body: z.output<typeof ConfirmUploadRequest>,
  ): Promise<IntakeUpload> {
    return this.files.confirmUpload(await this.uploader(auth, tenant), id, body.uploadToken);
  }

  /** `removeUpload(id, uploadId)`. */
  @Delete(':id/uploads/:uploadId')
  async removeUpload(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('uploadId', uploadIdPipe) uploadId: string,
  ): Promise<OkResponse> {
    return this.files.removeUpload(await this.uploader(auth, tenant), id, uploadId);
  }
}

/** A client's intakes, and sending one for an engagement (firm). */
@Controller('business')
@Access('INTAKE_FORMS')
@Roles(...FIRM_STAFF)
export class ClientIntakesController {
  constructor(private readonly intakes: IntakesService) {}

  @Get('clients/:id/intakes')
  async list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientIdPipe) clientId: string,
  ): Promise<IntakeList> {
    return { items: await this.intakes.list(tenant.businessId, staff(auth, tenant), clientId) };
  }

  @Post('engagements/:id/intakes')
  send(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', engagementIdPipe) engagementId: string,
    @Body(new ZodValidationPipe(SendIntakeRequest)) body: z.output<typeof SendIntakeRequest>,
  ): Promise<IntakeView> {
    return this.intakes.start(tenant.businessId, staff(auth, tenant), engagementId, {
      ...(body.dueOn ? { dueOn: body.dueOn } : {}),
      userId: auth.userId,
    });
  }
}

/** One intake, as the firm reviews it. */
@Controller('business/intakes')
@Access('INTAKE_FORMS')
@Roles(...FIRM_STAFF)
export class IntakesController {
  constructor(
    private readonly intakes: IntakesService,
    private readonly workspace: IntakeWorkspaceService,
    private readonly sender: IntakeSendService,
    private readonly records: IntakeRecordService,
  ) {}

  // The Intake Forms workspace: static routes come before ':id'.
  @Get('summary')
  summary(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<IntakeDashboardSummary> {
    return this.workspace.summary(tenant, auth.userId);
  }

  @Get()
  assigned(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(AssignedFormsQ)) q: z.output<typeof AssignedFormsQ>,
  ): Promise<AssignedFormPage> {
    return this.workspace.list(tenant, auth.userId, q);
  }

  @Post('send')
  @HttpCode(200)
  sendForm(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(SendBody)) body: z.output<typeof SendBody>,
  ): Promise<SendIntakeFormResult> {
    return this.sender.send(tenant, auth.userId, body);
  }

  @Get('send-drafts')
  sendDrafts(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<{ items: SendDraft[] }> {
    return this.sender.drafts(tenant, auth.userId);
  }

  @Post('send-drafts')
  createSendDraft(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(SendDraftBody)) body: z.output<typeof SendDraftBody>,
  ): Promise<SendDraft> {
    return this.sender.saveDraft(tenant, auth.userId, body);
  }

  @Put('send-drafts/:draftId')
  saveSendDraft(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('draftId', new ZodValidationPipe(DraftIdParam)) draftId: string,
    @Body(new ZodValidationPipe(SendDraftBody)) body: z.output<typeof SendDraftBody>,
  ): Promise<SendDraft> {
    return this.sender.saveDraft(tenant, auth.userId, body, draftId);
  }

  @Get(':id')
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<IntakeView> {
    return this.intakes.get(tenant.businessId, staff(auth, tenant), id);
  }

  @Post(':id/review')
  @HttpCode(200)
  review(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<IntakeView> {
    return this.intakes.move(tenant.businessId, staff(auth, tenant), id, 'UNDER_REVIEW');
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<IntakeView> {
    return this.intakes.move(tenant.businessId, staff(auth, tenant), id, 'COMPLETED');
  }

  /** Clients Review Two N8-17: completed, and its client New → Active. */
  @Post(':id/accept')
  @HttpCode(200)
  accept(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<IntakeView> {
    return this.intakes.accept(tenant.businessId, staff(auth, tenant), id);
  }

  @Post(':id/request-correction')
  @Roles(...FIRM_MANAGERS)
  @HttpCode(200)
  requestCorrection(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(RequestIntakeCorrectionRequest))
    body: z.output<typeof RequestIntakeCorrectionRequest>,
  ): Promise<IntakeView> {
    return this.intakes.reopen(tenant.businessId, staff(auth, tenant), id, body.note);
  }

  @Post(':id/unlock')
  @Roles(...FIRM_MANAGERS)
  @HttpCode(200)
  unlock(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<IntakeView> {
    return this.intakes.reopen(tenant.businessId, staff(auth, tenant), id, null);
  }
  // One assigned form (the Intake Forms workspace's detail and row More menu).
  @Get(':id/record')
  record(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<AssignedFormRecord> {
    return this.records.record(tenant, auth.userId, id);
  }

  @Post(':id/notes')
  addNote(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(NoteBody)) body: z.output<typeof NoteBody>,
  ): Promise<FormNote> {
    return this.records.addNote(tenant, auth.userId, id, body.text);
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(UpdateAssignedBody)) body: z.output<typeof UpdateAssignedBody>,
  ): Promise<AssignedFormRecord> {
    return this.records.update(tenant, auth.userId, id, body);
  }

  @Post(':id/resend')
  @HttpCode(200)
  resend(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<AssignedFormRecord> {
    return this.records.resend(tenant, auth.userId, id);
  }

  @Post(':id/remind')
  @HttpCode(200)
  remind(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(RemindBody)) body: z.output<typeof RemindBody>,
  ): Promise<AssignedFormRecord> {
    return this.records.remind(tenant, auth.userId, id, body.message);
  }

  /** Intake Forms Review 3, R2-19b/21: the emailed secure link stops opening the form. */
  @Post(':id/secure-link/turn-off')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'EDIT')
  turnOffSecureLink(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<AssignedFormRecord> {
    return this.records.turnOffLink(tenant, auth.userId, id);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<AssignedFormRecord> {
    return this.records.archive(tenant, auth.userId, id);
  }

  // Intake Forms Review 3 (R2-24c): an archived form back, as the same record.
  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<AssignedFormRecord> {
    return this.records.restore(tenant, auth.userId, id);
  }

  @Get(':id/pdf')
  pdf(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<FormFileLink> {
    return this.records.pdf(tenant, auth.userId, id);
  }
}

@Module({
  imports: [
    FieldEncryptionModule,
    DocumentsModule,
    AgreementsModule,
    NotificationsModule,
    IntakeWorkspaceModule,
    PortalTabsModule,
    IntakeAutomationsModule,
  ],
  controllers: [
    MyIntakesController,
    MyIntakeFormsController,
    ClientIntakesController,
    IntakesController,
  ],
  providers: [IntakesService, IntakeUploadsService, IntakeSelfService, INTAKE_SIGNING_PROVIDER],
  exports: [IntakesService, INTAKE_SIGNING],
})
export class IntakesModule {}
