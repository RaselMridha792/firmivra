import { randomUUID } from 'node:crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { type CheckoutLink, INVOICE_ERRORS, INVOICE_LIMITS, PAY_LINK_PATH } from '@firmivra/types';
import { AuditService } from '../../audit/audit.service.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DATABASE } from '../../database/database.module.js';
import {
  ACH_MIN_CENTS,
  achAccepted,
  cardsAccepted,
  conflict,
  tipOffered,
} from '../invoices/invoice-view.js';
import { type InvoiceViewer, MyInvoicesService } from '../invoices/my-invoices.service.js';
import { STRIPE_GATEWAY, type StripeGateway } from '../stripe/stripe-gateway.js';
import {
  CHECKOUT_LIMITS,
  expireCheckout,
  lockInvoice,
  oneAtATime,
  openCheckouts,
  paymentInProgress,
  providerUnavailable,
  SESSION_MS,
  stripeCall,
  withStripeHold,
} from './checkout-sessions.js';

/** An open session with less left than this is replaced, so the client never lands on a dead page. */
const REUSE_MIN_MS = 10 * 60_000;

/**
 * Pay Now (docs/api/invoices.yaml, "Pay Now (checkout)"). The amount is the balance due from the
 * database; the session runs on the firm's own connected account; one open checkout per invoice.
 * It marks nothing paid: only the webhook does. `who`: the signed-in login, or the client behind an
 * invoice email's link (R10), who comes back from Stripe to the link's page, not a sign-in.
 */
@Injectable()
export class CheckoutService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    @Inject(STRIPE_GATEWAY) private readonly stripe: StripeGateway | null,
    @Inject(ENV) private readonly env: Env,
    private readonly mine: MyInvoicesService,
    private readonly audit: AuditService,
  ) {}

  async start(
    businessId: string,
    who: InvoiceViewer,
    invoiceId: string,
    tipCents = 0,
  ): Promise<CheckoutLink> {
    return oneAtATime(businessId, invoiceId, () => this.run(businessId, who, invoiceId, tipCents));
  }

  private async run(
    businessId: string,
    who: InvoiceViewer,
    invoiceId: string,
    tipCents: number,
  ): Promise<CheckoutLink> {
    const created: { session?: { accountId: string; id: string } } = {};
    return this.database
      .withScope(
        { kind: 'business', businessId },
        async (tx) => {
          // The client's own invoice first (404 otherwise), so no one else's row is ever locked.
          await this.mine.mine(tx, businessId, who, invoiceId);
          await lockInvoice(tx, businessId, invoiceId);
          const { row, mine } = await this.mine.mine(tx, businessId, who, invoiceId);
          if (row.status !== 'OPEN' || mine.balanceDueCents <= 0) {
            throw conflict('NOT_PAYABLE', INVOICE_ERRORS.NOT_PAYABLE);
          }
          if (mine.paymentProcessing) throw paymentInProgress();
          const account = await tx.stripeAccount.findUnique({ where: { businessId } });
          // PAY-3: and the firm takes cards (Settings > Payments), as `canPay` says.
          if (!account?.chargesEnabled || !(await cardsAccepted(tx, businessId))) {
            throw conflict('PAYMENTS_NOT_SET_UP', INVOICE_ERRORS.PAYMENTS_NOT_SET_UP);
          }
          const amountCents = mine.balanceDueCents;
          // Q22 (I-N05, R1-4): a tip only where the invoice allows one and Tipping is on now,
          // checked again under the row lock; at most the balance, and the total within limits.
          if (tipCents > 0) {
            if (!(await tipOffered(tx, businessId, row.allowTip))) {
              throw conflict('TIP_NOT_OFFERED', INVOICE_ERRORS.TIP_NOT_OFFERED);
            }
            if (tipCents > amountCents || amountCents + tipCents > INVOICE_LIMITS.maxCents) {
              throw new BadRequestException({
                code: 'VALIDATION_FAILED',
                message: 'The request is not valid',
                details: [{ path: 'tipCents', message: 'The tip can be at most the balance due' }],
              });
            }
          }
          // Q23 (IP-041): bank payments too, only where the firm takes them and Stripe can (USD, at
          // least its smallest bank payment). Stripe ACH off: cards only, as before.
          const bankDebit =
            row.currency === 'usd' &&
            amountCents + tipCents >= ACH_MIN_CENTS &&
            (await achAccepted(tx, businessId, account.achPaymentsActive));
          if (!this.stripe) throw providerUnavailable();
          const stripe = this.stripe;
          const firm = await tx.business.findUniqueOrThrow({
            where: { id: businessId },
            select: { slug: true },
          });
          const portal = `${this.env.PORTAL_BASE_URL.replace(/\/+$/, '')}/${firm.slug}`;
          const back = `${portal}/${typeof who === 'string' ? 'invoices' : PAY_LINK_PATH}`;
          const successUrl = `${back}?checkout=success&invoice=${invoiceId}`;
          return withStripeHold(async () => {
            // One open checkout per invoice: the same amount and tip with time left is answered
            // again (a changed tip makes a new one).
            let reuse: { id: string; url: string; expiresAt: Date } | null = null;
            for (const open of await openCheckouts(tx, stripe, this.audit, businessId, invoiceId)) {
              const fits =
                !reuse &&
                open.session.url !== null &&
                open.amountCents === amountCents &&
                open.tipCents === tipCents &&
                open.accountId === account.accountId &&
                // R10: one started in the portal never sends a link's client to a sign-in.
                open.session.successUrl === successUrl &&
                open.session.expiresAt.getTime() - Date.now() >= REUSE_MIN_MS;
              if (fits) {
                reuse = { id: open.id, url: open.session.url!, expiresAt: open.session.expiresAt };
              } else await expireCheckout(tx, stripe, this.audit, businessId, invoiceId, open);
            }
            if (reuse) {
              await this.audit.logIn(
                tx,
                'invoice.checkout_started',
                { type: 'invoice', id: invoiceId },
                {
                  paymentId: reuse.id,
                  amountCents,
                  tipCents,
                  currency: row.currency,
                  reused: true,
                },
                { businessId },
              );
              return { url: reuse.url, expiresAt: reuse.expiresAt.toISOString() };
            }

            const paymentId = randomUUID();
            const session = await stripeCall('checkout.sessions.create', paymentId, () =>
              stripe.createCheckoutSession(
                {
                  accountId: account.accountId,
                  invoiceId,
                  paymentId,
                  description: `Invoice ${row.number}`,
                  amountCents,
                  tipCents,
                  bankDebit,
                  currency: row.currency,
                  successUrl,
                  cancelUrl: `${back}?checkout=canceled&invoice=${invoiceId}`,
                  expiresAt: new Date(Date.now() + SESSION_MS),
                },
                paymentId,
              ),
            );
            created.session = { accountId: account.accountId, id: session.id };
            if (!session.url) throw providerUnavailable();
            await tx.payment.create({
              data: {
                id: paymentId,
                businessId,
                invoiceId,
                amountCents,
                // Set once, at insert (the database refuses a later change).
                tipCents,
                currency: row.currency,
                processorRef: session.id,
                accountId: account.accountId,
              },
            });
            await this.audit.logIn(
              tx,
              'invoice.checkout_started',
              { type: 'invoice', id: invoiceId },
              { paymentId, amountCents, tipCents, currency: row.currency },
              // A link's client has no session, so the firm is named here.
              { businessId },
            );
            return { url: session.url, expiresAt: session.expiresAt.toISOString() };
          });
        },
        CHECKOUT_LIMITS,
      )
      .catch(async (error: unknown) => {
        // The session exists at Stripe but nothing here points to it (the transaction ran out of
        // time or failed): end it, so no one can pay through a checkout no row knows.
        const orphan = created.session;
        if (orphan && this.stripe) {
          const { accountId, id: sessionId } = orphan;
          await stripeCall('checkout.sessions.expire', invoiceId, () =>
            this.stripe!.expireCheckoutSession(accountId, sessionId),
          ).catch(() => undefined);
          throw providerUnavailable();
        }
        throw error;
      });
  }
}
