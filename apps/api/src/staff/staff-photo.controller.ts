import { Body, Controller, Delete, HttpCode, Param, Post } from '@nestjs/common';
import type { StaffPhoto, UploadPutTicket } from '@firmivra/types';
import type { z } from 'zod';
import {
  Access,
  CurrentAuth,
  CurrentTenant,
  FIRM_MANAGERS,
  FIRM_STAFF,
  Roles,
} from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ConfirmStaffPhotoBody, StaffIdParam, StaffPhotoUploadBody } from './staff-input.js';
import { StaffPhotoService } from './staff-photo.service.js';
import { staffActorOf } from './staff.common.js';

type Out<S extends z.ZodType> = z.output<S>;
const idPipe = new ZodValidationPipe(StaffIdParam);
const ticketPipe = new ZodValidationPipe(StaffPhotoUploadBody);
const confirmPipe = new ZodValidationPipe(ConfirmStaffPhotoBody);

/**
 * Staff Review 3 R05, My Profile: every member of the firm changes their own photo. The member is
 * the signed-in one, never from the URL or the body.
 */
@Controller('business/me/photo')
@Access('DASHBOARD', 'VIEW')
@Roles(...FIRM_STAFF)
export class MyPhotoController {
  constructor(private readonly photos: StaffPhotoService) {}

  @Post('uploads')
  ticket(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(ticketPipe) body: Out<typeof StaffPhotoUploadBody>,
  ): Promise<UploadPutTicket> {
    return this.photos.ticket(staffActorOf(auth, tenant), { own: true }, body);
  }

  @Post('uploads/confirm')
  @HttpCode(200)
  confirm(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(confirmPipe) body: Out<typeof ConfirmStaffPhotoBody>,
  ): Promise<StaffPhoto> {
    return this.photos.confirm(staffActorOf(auth, tenant), { own: true }, body);
  }

  @Delete()
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<StaffPhoto> {
    return this.photos.remove(staffActorOf(auth, tenant), { own: true });
  }
}

/**
 * Staff Review 3 R05, Edit Staff: someone else's photo, for the roles that edit staff (Owner and
 * Admin with Staff Management edit) and only on an account they may edit.
 */
@Controller('business/staff')
@Access('STAFF_MANAGEMENT', 'EDIT')
@Roles(...FIRM_MANAGERS)
export class StaffPhotoController {
  constructor(private readonly photos: StaffPhotoService) {}

  @Post(':id/photo/uploads')
  ticket(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(ticketPipe) body: Out<typeof StaffPhotoUploadBody>,
  ): Promise<UploadPutTicket> {
    return this.photos.ticket(staffActorOf(auth, tenant), { own: false, membershipId: id }, body);
  }

  @Post(':id/photo/uploads/confirm')
  @HttpCode(200)
  confirm(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(confirmPipe) body: Out<typeof ConfirmStaffPhotoBody>,
  ): Promise<StaffPhoto> {
    return this.photos.confirm(staffActorOf(auth, tenant), { own: false, membershipId: id }, body);
  }

  @Delete(':id/photo')
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<StaffPhoto> {
    return this.photos.remove(staffActorOf(auth, tenant), { own: false, membershipId: id });
  }
}
