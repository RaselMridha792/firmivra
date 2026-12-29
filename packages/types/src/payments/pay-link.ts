import { z } from 'zod';
import { ResumeToken } from '../begin-online/schemas.js';
import { type ApiRequest, parseInput } from '../client.js';
import { FirmSlug } from '../schemas.js';
import { CheckoutLink, InvoiceId, MyInvoiceDetail, PayInvoiceRequest } from './schemas.js';

// The invoice email's View or Pay link (Client Portal Review 3 R10, N1): one invoice, no portal
// sign-in. The email links to `{portal}/{firmSlug}/pay#token=...` (only the token's SHA-256 is
// kept, 30 days at most, and the firm can turn it off). The page trades the token for an HttpOnly
// cookie on that invoice's routes, shows the invoice and, while something is due, pays it through
// Stripe's checkout. It opens no portal session and nothing else of the client's.

/** The link page's path on the portal: `/{firmSlug}/pay#token=...`. */
export const PAY_LINK_PATH = 'pay';
/** How long an emailed link works (the database's own cap too). */
export const PAY_LINK_DAYS = 30;

/** POST /portal/{firmSlug}/pay-link/open: the token from the link's fragment. */
export const OpenPayLinkRequest = z.strictObject({ token: ResumeToken });
export type OpenPayLinkRequest = z.input<typeof OpenPayLinkRequest>;

/**
 * The one invoice a link opens, as its client sees it, without what needs a sign-in: its service
 * record and attached documents are left out.
 */
export const PayLinkInvoice = MyInvoiceDetail.omit({
  service: true,
  attachments: true,
  requirePaymentBeforeDue: true,
}).extend({
  /** When this link stops working. */
  linkExpiresAt: z.iso.datetime({ offset: true }),
});
export type PayLinkInvoice = z.infer<typeof PayLinkInvoice>;

/**
 * POST /business/invoices/{id}/pay-links/revoke (Owner and Admin): how many emailed links that
 * still worked were turned off.
 */
export const RevokedPayLinks = z.object({ revoked: z.number().int().nonnegative() });
export type RevokedPayLinks = z.infer<typeof RevokedPayLinks>;

/** What the link's own error says (410): unknown, expired, turned off, or its cookie is gone. */
export const PAY_LINK_ERRORS = {
  LINK_INVALID: 'This payment link has expired or is no longer valid.',
} as const;

/**
 * `api.payLink(firmSlug)`: an invoice email's View or Pay link (no sign-in). `open(token)` with the
 * link's #token; `get` and `pay` use the cookie it sets for that invoice. 410 LINK_INVALID once the
 * link has expired, was turned off or is unknown. `pay` answers as the portal's Pay Now does, and
 * Stripe sends the client back to `/{firmSlug}/pay?invoice=...&checkout=success|canceled`.
 */
export function createPayLinkClient(request: ApiRequest, firmSlug: string) {
  const base = `/portal/${parseInput(FirmSlug, firmSlug)}/pay-link`;
  const one = (id: string) => `${base}/${parseInput(InvoiceId, id)}`;
  return {
    open: async (token: string): Promise<PayLinkInvoice> =>
      request(PayLinkInvoice, `${base}/open`, {
        method: 'POST',
        body: parseInput(OpenPayLinkRequest, { token }),
      }),
    get: async (invoiceId: string): Promise<PayLinkInvoice> =>
      request(PayLinkInvoice, one(invoiceId)),
    pay: async (invoiceId: string, body: PayInvoiceRequest = {}): Promise<CheckoutLink> =>
      request(CheckoutLink, `${one(invoiceId)}/checkout`, {
        method: 'POST',
        body: parseInput(PayInvoiceRequest, body),
      }),
  };
}

export type PayLinkClient = ReturnType<typeof createPayLinkClient>;
