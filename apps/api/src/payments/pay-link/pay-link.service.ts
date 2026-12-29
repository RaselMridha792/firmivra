import { GoneException, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Database, TxClient } from '@firmivra/db';
import { type CheckoutLink, PAY_LINK_ERRORS, PayLinkInvoice } from '@firmivra/types';
import { AuditService } from '../../audit/audit.service.js';
import { hashToken } from '../../begin-online/drafts.js';
import { PortalInfoService } from '../../client-auth/portal-info.controller.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DATABASE } from '../../database/database.module.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { invoiceIssuer, toMyInvoiceDetail } from '../invoices/invoice-view.js';
import { MyInvoicesService } from '../invoices/my-invoices.service.js';
import { PayLinkCookies } from './pay-link-cookies.js';
import { linkedInvoice } from './pay-links.js';

const linkInvalid = () =>
  new GoneException({ code: 'LINK_INVALID', message: PAY_LINK_ERRORS.LINK_INVALID });

interface LiveLink {
  id: string;
  invoiceId: string;
  clientId: string;
  expiresAt: Date;
}

/**
 * An invoice email's View or Pay link (Client Portal Review 3 R10 and N1; contract:
 * packages/types/src/payments/pay-link.ts). The page posts the token once for a sealed HttpOnly
 * cookie on that invoice's routes; every call finds the live link again by its hash at the slug's
 * firm. A link that is unknown, expired or turned off, or whose client is archived or locked out,
 * answers 410 LINK_INVALID, the same for each. It opens that one invoice and its checkout: no
 * portal session, no other record. Audit rows hold ids only.
 */
@Injectable()
export class PayLinkService {
  private readonly secure: boolean;

  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(ENV) env: Env,
    private readonly portal: PortalInfoService,
    private readonly mine: MyInvoicesService,
    private readonly checkout: CheckoutService,
    private readonly cookies: PayLinkCookies,
    private readonly audit: AuditService,
  ) {
    this.secure = env.NODE_ENV === 'production';
  }

  private inFirm<T>(businessId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
    return this.database.withScope({ kind: 'business', businessId }, fn);
  }

  private async find(
    tx: TxClient,
    businessId: string,
    where: { tokenHash: string; invoiceId?: string },
  ): Promise<LiveLink> {
    const link = await tx.invoicePayLink.findFirst({
      where: {
        businessId,
        ...where,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        invoice: linkedInvoice,
      },
      select: {
        id: true,
        invoiceId: true,
        expiresAt: true,
        invoice: { select: { clientId: true } },
      },
    });
    if (!link) throw linkInvalid();
    const { invoice, ...rest } = link;
    return { ...rest, clientId: invoice.clientId };
  }

  private async view(tx: TxClient, businessId: string, link: LiveLink): Promise<PayLinkInvoice> {
    const { row, mine } = await this.mine.mine(
      tx,
      businessId,
      { clientId: link.clientId },
      link.invoiceId,
    );
    const detail = toMyInvoiceDetail(row, mine, await invoiceIssuer(tx, businessId, row));
    return PayLinkInvoice.parse({ ...detail, linkExpiresAt: link.expiresAt.toISOString() });
  }

  /** POST .../pay-link/open. */
  async open(slug: string, token: string, res: Response): Promise<PayLinkInvoice> {
    const firm = await this.portal.activeFirm(slug);
    const tokenHash = hashToken(token);
    const { link, invoice } = await this.inFirm(firm.id, async (tx) => {
      const found = await this.find(tx, firm.id, { tokenHash });
      return { link: found, invoice: await this.view(tx, firm.id, found) };
    });
    await this.cookies.write(
      res,
      firm,
      { invoiceId: link.invoiceId, tokenHash },
      link.expiresAt,
      this.secure,
    );
    await this.audit.log(
      'invoice.pay_link_opened',
      { type: 'invoice', id: link.invoiceId },
      { payLinkId: link.id },
      { businessId: firm.id },
    );
    return invoice;
  }

  /** The live link behind this browser's cookie for the invoice; 410 without one. */
  private async claimed(slug: string, req: Request, invoiceId: string) {
    const firm = await this.portal.activeFirm(slug);
    const claim = await this.cookies.read(req, firm, invoiceId);
    if (!claim) throw linkInvalid();
    return { firm, where: { tokenHash: claim.tokenHash, invoiceId } };
  }

  /** GET .../pay-link/{invoiceId}. */
  async get(slug: string, req: Request, invoiceId: string): Promise<PayLinkInvoice> {
    const { firm, where } = await this.claimed(slug, req, invoiceId);
    const { link, invoice } = await this.inFirm(firm.id, async (tx) => {
      const found = await this.find(tx, firm.id, where);
      return { link: found, invoice: await this.view(tx, firm.id, found) };
    });
    await this.audit.log(
      'my_invoice.viewed',
      { type: 'invoice', id: invoiceId },
      { payLinkId: link.id },
      { businessId: firm.id },
    );
    return invoice;
  }

  /** POST .../pay-link/{invoiceId}/checkout: the portal's Pay Now, back to the link's page. */
  async pay(
    slug: string,
    req: Request,
    invoiceId: string,
    tipCents: number,
  ): Promise<CheckoutLink> {
    const { firm, where } = await this.claimed(slug, req, invoiceId);
    const { clientId } = await this.inFirm(firm.id, (tx) => this.find(tx, firm.id, where));
    return this.checkout.start(firm.id, { clientId }, invoiceId, tipCents);
  }
}
