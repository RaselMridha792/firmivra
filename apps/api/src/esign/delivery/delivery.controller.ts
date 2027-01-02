import { Controller, Get, Param } from '@nestjs/common';
import { type EsignDeliveryReport, EsignRequestId } from '@firmivra/types';
import { CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../../auth/decorators.js';
import type { AuthContext, TenantContext } from '../../common/request-context.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { EsignRoute } from '../extras/esign-role.guard.js';
import { actorOf } from '../requests/requests.controller.js';
import { EsignDeliveryService } from './delivery.service.js';

/** FS-014: a request's per-recipient delivery (packages/types esign/delivery). */
@Controller('esign/requests')
@Roles(...FIRM_STAFF)
@EsignRoute()
export class EsignDeliveryController {
  constructor(private readonly delivery: EsignDeliveryService) {}

  @Get(':id/delivery')
  report(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(EsignRequestId)) id: string,
  ): Promise<EsignDeliveryReport> {
    return this.delivery.report(tenant.businessId, actorOf(auth, tenant), id);
  }
}
