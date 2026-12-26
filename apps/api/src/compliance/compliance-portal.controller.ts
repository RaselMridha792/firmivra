import { Body, Controller, Get, Put } from '@nestjs/common';
import type { z } from 'zod';
import { type ClientFiscalYear, UpdateClientFiscalYearRequest } from '@firmivra/types';
import { CurrentTenant, Roles } from '../auth/decorators.js';
import type { TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { clientAccountOf } from '../workspaces/common.js';
import { ComplianceFiscalYearService } from './compliance-fiscal-year.service.js';

/**
 * Compliance Review 3, D02 on the client portal: the signed-in client's fiscal year-end and
 * prior-year liability tax year. The client comes from the session, never the URL; the main login
 * changes them and a spouse login reads them.
 */
@Controller('portal/:firmSlug/me/compliance/fiscal-year')
@Roles('CLIENT')
export class MyFiscalYearController {
  constructor(private readonly fiscalYears: ComplianceFiscalYearService) {}

  @Get()
  get(@CurrentTenant() tenant: TenantContext): Promise<ClientFiscalYear> {
    return this.fiscalYears.getMine(tenant.businessId, clientAccountOf(tenant));
  }

  @Put()
  update(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdateClientFiscalYearRequest))
    body: z.output<typeof UpdateClientFiscalYearRequest>,
  ): Promise<ClientFiscalYear> {
    return this.fiscalYears.updateMine(tenant.businessId, clientAccountOf(tenant), body);
  }
}
