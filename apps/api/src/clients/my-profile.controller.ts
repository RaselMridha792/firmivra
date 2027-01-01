import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import {
  type MyProfile,
  type OkResponse,
  RequestEmailChangeRequest,
  RequestNameChangeRequest,
  UpdateMyProfileRequest,
  VerifyEmailChangeRequest,
} from '@firmivra/types';
import { CurrentTenant, Roles } from '../auth/decorators.js';
import type { TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { EmailChangeService } from './email-change.service.js';
import { MyProfileService } from './my-profile.service.js';

/** The client's account from the session (TenantGuard), never from the URL. */
function accountOf(tenant: TenantContext): string {
  if (tenant.kind !== 'client') throw new Error('portal routes are for client logins');
  return tenant.clientAccountId;
}

/**
 * The signed-in client's My Profile at one firm (R10 step 4). Name and date of birth are locked;
 * spouse and authorized logins read it without the date of birth and change nothing.
 */
@Controller('portal/:firmSlug/me/profile')
@Roles('CLIENT')
export class MyProfileController {
  constructor(
    private readonly profiles: MyProfileService,
    private readonly emails: EmailChangeService,
  ) {}

  @Get()
  get(@CurrentTenant() tenant: TenantContext): Promise<MyProfile> {
    return this.profiles.get(tenant.businessId, accountOf(tenant));
  }

  /** PATCH, as the contract client sends it (partial: only the fields given change). */
  @Patch()
  update(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdateMyProfileRequest))
    body: z.output<typeof UpdateMyProfileRequest>,
  ): Promise<MyProfile> {
    return this.profiles.update(tenant.businessId, accountOf(tenant), body);
  }

  /** Client Portal Review 3 R15: the client turns off their own portal login (see the service). */
  @Post('cancel')
  @HttpCode(200)
  cancel(@CurrentTenant() tenant: TenantContext): Promise<OkResponse> {
    return this.profiles.cancelPortal(tenant.businessId, accountOf(tenant));
  }

  /** R15: a code to the new sign-in email (the primary and other logins alike: their own). */
  @Post('email-change')
  @HttpCode(200)
  // It checks the current password: 5 tries in 15 minutes from one address, like staff password change.
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  requestEmailChange(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(RequestEmailChangeRequest))
    body: z.output<typeof RequestEmailChangeRequest>,
  ): Promise<OkResponse> {
    return this.emails.request(
      tenant.businessId,
      accountOf(tenant),
      body.email,
      body.currentPassword,
    );
  }

  /** R15: the code from the new address; answers the profile with the new email. */
  @Post('email-change/verify')
  @HttpCode(200)
  async verifyEmailChange(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(VerifyEmailChangeRequest))
    body: z.output<typeof VerifyEmailChangeRequest>,
  ): Promise<MyProfile> {
    await this.emails.verify(tenant.businessId, accountOf(tenant), body.email, body.code);
    return this.profiles.get(tenant.businessId, accountOf(tenant));
  }

  @Post('name-change')
  @HttpCode(200)
  requestNameChange(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(RequestNameChangeRequest))
    body: z.output<typeof RequestNameChangeRequest>,
  ): Promise<OkResponse> {
    return this.profiles.requestNameChange(tenant.businessId, accountOf(tenant), body);
  }
}
