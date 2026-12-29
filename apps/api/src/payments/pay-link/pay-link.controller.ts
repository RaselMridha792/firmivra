import { Body, Controller, Get, HttpCode, Module, Param, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import {
  type CheckoutLink,
  InvoiceId,
  OpenPayLinkRequest,
  PayInvoiceRequest,
  type PayLinkInvoice,
} from '@firmivra/types';
import { Public } from '../../auth/decorators.js';
import { poolSecrets } from '../../auth/sealed.js';
import { PortalInfoModule } from '../../client-auth/portal-info.controller.js';
import { networkOf } from '../../common/network.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { CheckoutModule } from '../checkout/checkout.controller.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { PayLinkCookies } from './pay-link-cookies.js';
import { PayLinkService } from './pay-link.service.js';

/** An opening viewer's network (networkOf: /24 or /48), as the intake link counts. */
const byNetwork = (req: Record<string, unknown>) =>
  networkOf(typeof req['ip'] === 'string' ? req['ip'] : undefined);
const THROTTLE = {
  open: { default: { limit: 10, ttl: 60_000, getTracker: byNetwork } },
  pay: { default: { limit: 10, ttl: 60_000 } },
};
const invoicePipe = new ZodValidationPipe(InvoiceId);

/**
 * An invoice email's View or Pay link on the firm's portal, signed out (Client Portal Review 3
 * R10). The firm comes from the slug and the invoice from the token (`open`), then this browser's
 * HttpOnly cookie for that invoice. Writes are JSON from the portal's own origin (crossSiteGuard).
 */
@Controller('portal/:firmSlug/pay-link')
export class PayLinkController {
  constructor(private readonly links: PayLinkService) {}

  /** `open(token)` */
  @Post('open')
  @Public()
  @HttpCode(200)
  @Throttle(THROTTLE.open)
  open(
    @Param('firmSlug') slug: string,
    @Body(new ZodValidationPipe(OpenPayLinkRequest)) body: z.output<typeof OpenPayLinkRequest>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PayLinkInvoice> {
    return this.links.open(slug, body.token, res);
  }

  /** `get(invoiceId)` */
  @Get(':invoiceId')
  @Public()
  get(
    @Param('firmSlug') slug: string,
    @Param('invoiceId', invoicePipe) invoiceId: string,
    @Req() req: Request,
  ): Promise<PayLinkInvoice> {
    return this.links.get(slug, req, invoiceId);
  }

  /** `pay(invoiceId, body)` */
  @Post(':invoiceId/checkout')
  @Public()
  @HttpCode(200)
  @Throttle(THROTTLE.pay)
  pay(
    @Param('firmSlug') slug: string,
    @Param('invoiceId', invoicePipe) invoiceId: string,
    @Body(new ZodValidationPipe(PayInvoiceRequest)) body: PayInvoiceRequest,
    @Req() req: Request,
  ): Promise<CheckoutLink> {
    return this.links.pay(slug, req, invoiceId, body.tipCents ?? 0);
  }
}

@Module({
  imports: [InvoicesModule, CheckoutModule, PortalInfoModule],
  controllers: [PayLinkController],
  providers: [
    PayLinkService,
    {
      provide: PayLinkCookies,
      inject: [ENV],
      useFactory: (env: Env) => new PayLinkCookies(poolSecrets(env)),
    },
  ],
})
export class PayLinkModule {}
