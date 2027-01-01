import { Controller, Get, Param, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  InvoiceId,
  type InvoicePdfLink,
  ListMyInvoicesQuery,
  type MyInvoiceDetail,
  type MyInvoiceList,
  PaymentId,
} from '@firmivra/types';
import { CurrentTenant, Roles } from '../../auth/decorators.js';
import type { TenantContext } from '../../common/request-context.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { MyInvoicesService } from './my-invoices.service.js';
import { PortalTabRoute } from '../../client-portal/portal-tabs.js';

export function portalLogin(tenant: TenantContext) {
  if (tenant.kind !== 'client') throw new Error('portal routes are for clients');
  return tenant;
}

/**
 * The signed-in client's invoices at one firm (portal Receipts & Invoices, R7). The firm comes
 * from the slug and the client from the session (TenantGuard), never from the URL.
 */
@Controller('portal/:firmSlug/me/invoices')
@Roles('CLIENT')
@PortalTabRoute('INVOICES_PAYMENTS')
export class MyInvoicesController {
  constructor(private readonly mine: MyInvoicesService) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListMyInvoicesQuery)) q: z.output<typeof ListMyInvoicesQuery>,
  ): Promise<MyInvoiceList> {
    const me = portalLogin(tenant);
    return this.mine.list(me.businessId, me.clientAccountId, q);
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(InvoiceId)) id: string,
  ): Promise<MyInvoiceDetail> {
    const me = portalLogin(tenant);
    return this.mine.get(me.businessId, me.clientAccountId, id);
  }

  /** Client Portal Review 3 R10: Download PDF, behind a 5-minute link (the firm's IP-F09 PDF). */
  @Get(':id/pdf')
  pdf(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(InvoiceId)) id: string,
  ): Promise<InvoicePdfLink> {
    const me = portalLogin(tenant);
    return this.mine.pdf(me.businessId, me.clientAccountId, id);
  }

  /**
   * Invoices Review 3 R09: Download Receipt for one payment (a card payment that went through or
   * one the firm recorded), behind a 5-minute link, apart from the invoice's PDF.
   */
  @Get(':id/receipts/:paymentId/pdf')
  receiptPdf(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(InvoiceId)) id: string,
    @Param('paymentId', new ZodValidationPipe(PaymentId)) paymentId: string,
  ): Promise<InvoicePdfLink> {
    const me = portalLogin(tenant);
    return this.mine.receiptPdf(me.businessId, me.clientAccountId, id, paymentId);
  }
}
