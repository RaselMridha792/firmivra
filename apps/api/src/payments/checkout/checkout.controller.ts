import { Body, Controller, HttpCode, Module, Param, Post } from '@nestjs/common';
import { type CheckoutLink, InvoiceId, PayInvoiceRequest } from '@firmivra/types';
import { CurrentTenant, Roles } from '../../auth/decorators.js';
import type { TenantContext } from '../../common/request-context.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { portalLogin } from '../invoices/my-invoices.controller.js';
import { CheckoutService } from './checkout.service.js';
import { PortalTabRoute, PortalTabsModule } from '../../client-portal/portal-tabs.js';

/** Pay Now on the portal (R7). The client comes from the session; the body has no fields. */
@Controller('portal/:firmSlug/me/invoices')
@Roles('CLIENT')
@PortalTabRoute('INVOICES_PAYMENTS')
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Post(':id/checkout')
  @HttpCode(200)
  pay(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(InvoiceId)) id: string,
    @Body(new ZodValidationPipe(PayInvoiceRequest)) body: PayInvoiceRequest,
  ): Promise<CheckoutLink> {
    const me = portalLogin(tenant);
    return this.checkout.start(me.businessId, me.clientAccountId, id, body.tipCents ?? 0);
  }
}

@Module({
  imports: [InvoicesModule, PortalTabsModule],
  controllers: [CheckoutController],
  providers: [CheckoutService],
  exports: [CheckoutService],
})
export class CheckoutModule {}
