import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import {
  type FirmSettingPolicyItem,
  type FirmSettingPolicyList,
  ResetFirmSettingPolicyRequest,
  SetFirmSettingPolicyRequest,
} from '@firmivra/types';
import type { z } from 'zod';
import { CurrentAuth, CurrentTenant, FIRM_MANAGERS, Roles } from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { SettingPoliciesService } from './setting-policies.service.js';

/**
 * SA-SYS-F8: the firm's own value and lock for each governed setting (the settings catalog in
 * packages/types). Owner and Admin; the firm comes from TenantGuard, the key from the body.
 */
@Controller('business/setting-policies')
@Roles(...FIRM_MANAGERS)
export class SettingPoliciesController {
  constructor(private readonly policies: SettingPoliciesService) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
  ): Promise<FirmSettingPolicyList> {
    return this.policies.list(tenant.businessId, auth.userId);
  }

  @Put()
  set(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(SetFirmSettingPolicyRequest))
    body: z.output<typeof SetFirmSettingPolicyRequest>,
  ): Promise<FirmSettingPolicyItem> {
    return this.policies.set(tenant.businessId, auth.userId, body);
  }

  @Post('reset')
  @HttpCode(200)
  reset(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Body(new ZodValidationPipe(ResetFirmSettingPolicyRequest))
    body: z.output<typeof ResetFirmSettingPolicyRequest>,
  ): Promise<FirmSettingPolicyItem> {
    return this.policies.reset(tenant.businessId, auth.userId, body);
  }
}
