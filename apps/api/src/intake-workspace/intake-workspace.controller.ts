import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SaveIntakeShareRequest } from '@firmivra/types';
import type {
  IntakeShare,
  IntakeFormDetail,
  IntakeFormLibrarySummary,
  IntakeRecordsCheck,
  IntakeFormList,
  IntakeSettings,
  IntakeSettingsChangeList,
  OkResponse,
  PublicLink,
} from '@firmivra/types';
import type { z } from 'zod';
import { Access, CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../auth/decorators.js';
import { StaffGridGuard } from '../auth/staff-grid.guard.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { IntakeBuilderService } from './intake-builder.service.js';
import { IntakeLibraryService } from './intake-library.service.js';
import { IntakeRecordsCheckService } from './intake-records-check.service.js';
import { IntakeSettingsService } from './intake-settings.service.js';
import {
  DuplicateFormBody,
  FormIdParam,
  FormsQ,
  ResetSettingsBody,
  SaveExistingFormBody,
  SaveFormBody,
  UpdateSettingsBody,
} from './workspace-input.js';

type Out<S extends z.ZodType> = z.output<S>;
const formIdPipe = new ZodValidationPipe(FormIdParam);

/**
 * The form library (Form Templates) and the builder. Static routes before ':id'.
 *
 * Intake Forms Review 3 (R2-24c): each action works by its own Intake Forms permission, for every
 * role (Staff too, StaffGridGuard), so a member given Create can create without Manage: Create
 * makes and copies forms, Edit saves and publishes them, Delete archives and restores them, and
 * Manage is the tab's own settings (sharing, the Records check). Owner and Admin have them all.
 */
@Controller('business/intake-forms')
@Access('INTAKE_FORMS')
@Roles(...FIRM_STAFF)
@UseGuards(StaffGridGuard)
export class IntakeFormsController {
  constructor(
    private readonly library: IntakeLibraryService,
    private readonly builder: IntakeBuilderService,
    private readonly recordsCheck: IntakeRecordsCheckService,
  ) {}

  /** Review Two 18c: the Records check (read-only; Manage on Intake Forms). */
  @Get('records-check')
  @Access('INTAKE_FORMS', 'MANAGE')
  records(@CurrentTenant() tenant: TenantContext): Promise<IntakeRecordsCheck> {
    return this.recordsCheck.check(tenant);
  }

  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(FormsQ)) q: Out<typeof FormsQ>,
  ): Promise<IntakeFormList> {
    return this.library.list(tenant, q);
  }

  @Get('summary')
  summary(@CurrentTenant() tenant: TenantContext): Promise<IntakeFormLibrarySummary> {
    return this.library.summary(tenant);
  }

  @Post()
  @Access('INTAKE_FORMS', 'CREATE')
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(SaveFormBody)) body: Out<typeof SaveFormBody>,
  ): Promise<IntakeFormDetail> {
    return this.builder.create(tenant, auth.userId, body);
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<IntakeFormDetail> {
    return this.library.detail(tenant, id);
  }

  /** A main form's link and embed code (its Begin Online page); 404 for any other form. */
  @Get(':id/public-link')
  publicLink(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<PublicLink> {
    return this.library.publicLink(tenant, id);
  }

  @Put(':id')
  @Access('INTAKE_FORMS', 'EDIT')
  save(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
    @Body(new ZodValidationPipe(SaveExistingFormBody)) body: Out<typeof SaveExistingFormBody>,
  ): Promise<IntakeFormDetail> {
    return this.builder.save(tenant, auth.userId, id, body);
  }

  /** INTAKE-ACCESS-02: the form's share link, website button and Publish in client portal. */
  @Get(':id/share')
  share(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<IntakeShare> {
    return this.library.share(tenant, id);
  }

  /** Sharing on or off, and Publish in client portal (409 NOT_SHAREABLE); Manage. */
  @Put(':id/share')
  @Access('INTAKE_FORMS', 'MANAGE')
  saveShare(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
    @Body(new ZodValidationPipe(SaveIntakeShareRequest))
    body: z.output<typeof SaveIntakeShareRequest>,
  ): Promise<IntakeShare> {
    return this.library.saveShare(tenant, id, body);
  }

  /** Intake Review 2 P4-16: Make a New Link; the old one stops at once. */
  @Post(':id/share/rotate')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'MANAGE')
  rotateShare(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<IntakeShare> {
    return this.library.rotateShare(tenant, id);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'EDIT')
  publish(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<IntakeFormDetail> {
    return this.builder.publish(tenant, id);
  }

  @Post(':id/duplicate')
  @Access('INTAKE_FORMS', 'CREATE')
  duplicate(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
    @Body(new ZodValidationPipe(DuplicateFormBody)) body: Out<typeof DuplicateFormBody>,
  ): Promise<IntakeFormDetail> {
    return this.builder.duplicate(tenant, auth.userId, id, body.asTemplate, body.formId);
  }

  /** Delete on Intake Forms ("Remove or archive records"). */
  @Post(':id/archive')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'DELETE')
  archive(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<IntakeFormDetail> {
    return this.builder.archive(tenant, id);
  }

  /** Intake Review 2 24c-i: an archived form or template back in the library, as a draft. */
  @Post(':id/restore')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'DELETE')
  restore(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', formIdPipe) id: string,
  ): Promise<IntakeFormDetail> {
    return this.builder.restore(tenant, auth.userId, id);
  }
}

/** The firm's Intake Forms settings: everyone who views the tab reads them; Manage changes them. */
@Controller('business/intake-settings')
@Access('INTAKE_FORMS')
@Roles(...FIRM_STAFF)
@UseGuards(StaffGridGuard)
export class IntakeSettingsController {
  constructor(private readonly settings: IntakeSettingsService) {}

  @Get()
  get(@CurrentTenant() tenant: TenantContext): Promise<IntakeSettings> {
    return this.settings.get(tenant);
  }

  @Get('changes')
  changes(@CurrentTenant() tenant: TenantContext): Promise<IntakeSettingsChangeList> {
    return this.settings.changes(tenant);
  }

  @Put()
  @Access('INTAKE_FORMS', 'MANAGE')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdateSettingsBody)) body: Out<typeof UpdateSettingsBody>,
  ): Promise<IntakeSettings> {
    return this.settings.update(tenant, auth.userId, body);
  }

  @Post('reset')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'MANAGE')
  reset(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(ResetSettingsBody)) body: Out<typeof ResetSettingsBody>,
  ): Promise<IntakeSettings> {
    return this.settings.reset(tenant, auth.userId, body);
  }

  @Post('test-reminder')
  @HttpCode(200)
  @Access('INTAKE_FORMS', 'MANAGE')
  testReminder(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
  ): Promise<OkResponse> {
    return this.settings.testReminder(tenant, auth.userId);
  }
}
