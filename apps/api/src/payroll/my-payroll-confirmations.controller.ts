import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  AnswerPayrollConfirmationRequest,
  type MyPayrollConfirmation,
  type MyPayrollConfirmationList,
  PayrollConfirmationId,
} from '@firmivra/types';
import type { z } from 'zod';
import { portalLogin } from '../appointments/request-actors.js';
import { CurrentTenant, Roles } from '../auth/decorators.js';
import type { TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PayrollConfirmationsService } from './payroll-confirmations.service.js';

/**
 * Payroll Review 3 Flow-N3: the signed-in client's pay periods to confirm, in the portal. The firm
 * comes from the slug and the client from the session (TenantGuard), never from the URL.
 */
@Controller('portal/:firmSlug/me/payroll-confirmations')
@Roles('CLIENT')
export class MyPayrollConfirmationsController {
  constructor(private readonly confirmations: PayrollConfirmationsService) {}

  @Get()
  async list(@CurrentTenant() tenant: TenantContext): Promise<MyPayrollConfirmationList> {
    const me = portalLogin(tenant);
    return { items: await this.confirmations.listMine(me.businessId, me.clientAccountId) };
  }

  /** No Changes, or Submit Changes with what changed. An answer is final. */
  @Post(':id')
  @HttpCode(200)
  answer(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(PayrollConfirmationId)) id: string,
    @Body(new ZodValidationPipe(AnswerPayrollConfirmationRequest))
    body: z.output<typeof AnswerPayrollConfirmationRequest>,
  ): Promise<MyPayrollConfirmation> {
    const me = portalLogin(tenant);
    return this.confirmations.answer(me.businessId, me.clientAccountId, id, body);
  }
}
