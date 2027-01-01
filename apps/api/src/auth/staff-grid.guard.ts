import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { capabilityOfMethod } from '@firmivra/types';
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { accessFor } from './decorators.js';

/**
 * Intake Forms Review 3 (R2-24c): on a controller that uses this guard, the permission grid
 * decides every route for Staff too. `@Roles(...FIRM_STAFF)` lets a Staff member in without the
 * grid (RolesGuard); here they also need the route's cell (`@Access`, else the method's
 * capability): their own change first (Staff Management), then their custom role's or their
 * role's grid with the firm's changes. That is what GET /business/dashboard/permissions shows
 * them. Owner, Admin and the grid roles are decided by RolesGuard alone, exactly as before.
 */
@Injectable()
export class StaffGridGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly grants: PermissionGrantsService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const tenant = req.tenant;
    if (tenant?.kind !== 'staff' || tenant.role !== 'STAFF') return true;
    const access = accessFor(this.reflector, ctx);
    const capability = access?.capability ?? capabilityOfMethod(req.method);
    if (!access || !capability) return true;
    const own = req.auth
      ? await this.grants.memberCell(tenant.businessId, req.auth.userId, access.module, capability)
      : undefined;
    if (own ?? (await this.grants.canTenant(tenant, access.module, capability))) return true;
    throw new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'You do not have access to this action',
    });
  }
}
