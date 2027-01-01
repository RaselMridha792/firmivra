import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import {
  type FirmLegalOverview,
  type FirmSettings,
  type FirmSetup,
  type LegalDocument,
  LegalKind,
  LegalVersionNumber,
  PublishLegalDocumentRequest,
  SetupStep,
  UpdateFirmSettingsRequest,
} from '@firmivra/types';
import {
  AllowBusinessStatuses,
  CurrentAuth,
  CurrentTenant,
  FIRM_MANAGERS,
  Roles,
} from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { actorOf } from '../workspaces/common.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { FieldEncryptionModule } from '../field-encryption/field-encryption.service.js';
import { PortalInfoModule } from '../client-auth/portal-info.controller.js';
import {
  BRANDING_PROVIDERS,
  BrandingController,
  PortalBrandingController,
} from './branding.controller.js';
import {
  FirmLogoController,
  LOGO_PROVIDERS,
  PortalBusinessEntityLogoController,
  PortalLogoController,
} from './logo.controller.js';
import { LogoService } from './logo.service.js';
import { FirmBillingController } from './firm-billing.controller.js';
import { FirmBillingService } from './firm-billing.service.js';
import { ProfileChangesController } from './profile-changes.controller.js';
import { ProfileChangesService } from './profile-changes.service.js';
import { SettingsOverviewController } from './settings-overview.controller.js';
import { SettingsOverviewService } from './settings-overview.service.js';
import { SettingsService } from './settings.service.js';
import { SettingPoliciesController } from './setting-policies.controller.js';
import { SettingPoliciesService } from './setting-policies.service.js';
import {
  SupportMessagesController,
  SupportMessagesService,
} from './support-messages.controller.js';

const kindPipe = new ZodValidationPipe(LegalKind);
/** A version in the path: plain digits ("2", not "02" or "2e0"). */
const versionPipe = new ZodValidationPipe(
  z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/)
    .transform(Number)
    .pipe(LegalVersionNumber),
);

/**
 * The firm's settings, the setup wizard and its own Terms and Privacy (docs/api/settings.yaml).
 * Owner and Admin, also while the firm is Pending Setup; the firm comes from TenantGuard.
 */
@Controller('business')
@Roles(...FIRM_MANAGERS)
@AllowBusinessStatuses('PENDING_SETUP', 'ACTIVE')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('settings')
  get(@CurrentTenant() tenant: TenantContext): Promise<FirmSettings> {
    return this.settings.get(tenant.businessId);
  }

  @Patch('settings')
  update(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdateFirmSettingsRequest))
    body: z.output<typeof UpdateFirmSettingsRequest>,
  ): Promise<FirmSettings> {
    return this.settings.update(tenant.businessId, body);
  }

  @Get('setup')
  getSetup(@CurrentTenant() tenant: TenantContext): Promise<FirmSetup> {
    return this.settings.getSetup(tenant.businessId);
  }

  @Put('setup/steps/:step')
  completeStep(
    @CurrentTenant() tenant: TenantContext,
    @Param('step', new ZodValidationPipe(SetupStep)) step: SetupStep,
  ): Promise<FirmSetup> {
    return this.settings.completeStep(tenant.businessId, step);
  }

  @Post('setup/complete')
  @HttpCode(200)
  finishSetup(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<FirmSetup> {
    return this.settings.finishSetup(tenant.businessId, actorOf(auth, tenant));
  }

  @Get('legal/:kind')
  getLegal(
    @CurrentTenant() tenant: TenantContext,
    @Param('kind', kindPipe) kind: LegalKind,
  ): Promise<FirmLegalOverview> {
    return this.settings.getLegal(tenant.businessId, kind);
  }

  @Get('legal/:kind/versions/:version')
  getLegalVersion(
    @CurrentTenant() tenant: TenantContext,
    @Param('kind', kindPipe) kind: LegalKind,
    @Param('version', versionPipe) version: number,
  ): Promise<LegalDocument> {
    return this.settings.getLegalVersion(tenant.businessId, kind, version);
  }

  @Post('legal/:kind/versions')
  publishLegal(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('kind', kindPipe) kind: LegalKind,
    @Body(new ZodValidationPipe(PublishLegalDocumentRequest))
    body: z.output<typeof PublishLegalDocumentRequest>,
  ): Promise<LegalDocument> {
    return this.settings.publishLegal(tenant.businessId, kind, body.body, auth.userId);
  }
}

@Module({
  // TemplatesModule: the first Finish installs the starter templates (TP-F18).
  imports: [FieldEncryptionModule, PortalInfoModule, TemplatesModule],
  controllers: [
    SettingsController,
    SettingsOverviewController,
    FirmLogoController,
    PortalLogoController,
    PortalBusinessEntityLogoController,
    BrandingController,
    PortalBrandingController,
    ProfileChangesController,
    FirmBillingController,
    SupportMessagesController,
    SettingPoliciesController,
  ],
  providers: [
    SupportMessagesService,
    SettingsService,
    SettingPoliciesService,
    SettingsOverviewService,
    ProfileChangesService,
    FirmBillingService,
    ...LOGO_PROVIDERS,
    ...BRANDING_PROVIDERS,
  ],
  exports: [LogoService],
})
export class SettingsModule {}
