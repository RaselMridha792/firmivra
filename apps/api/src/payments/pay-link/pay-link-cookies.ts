import type { Request, Response } from 'express';
import { z } from 'zod';
import { type PoolSecrets, Sealer } from '../../auth/sealed.js';

/**
 * An opened View or Pay link's cookie: HttpOnly, on that one invoice's link routes only, so two
 * invoices open in two tabs never mix. crossSiteGuard counts `fv_pl_` cookies as session cookies.
 */
export function payLinkCookie(firmSlug: string, invoiceId: string) {
  const slug = firmSlug.toLowerCase();
  return { name: `fv_pl_${slug}`, path: `/api/v1/portal/${slug}/pay-link/${invoiceId}` } as const;
}

/** How long the cookie lasts (Stripe's checkout is 1 hour); the email's link sets it again. */
export const PAY_LINK_COOKIE_SECONDS = 6 * 60 * 60;

/** What the cookie binds: the firm, the invoice and the link's token hash. */
const PayLinkClaim = z.object({
  pool: z.literal('CLIENT'),
  businessId: z.uuid(),
  invoiceId: z.uuid(),
  tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PayLinkClaim = z.infer<typeof PayLinkClaim>;

type FirmRef = { id: string; slug: string };

/** The cookie's value: sealed by the API (JWE with an expiry), never a bare id or the token. */
export class PayLinkCookies extends Sealer<PayLinkClaim> {
  constructor(secrets: PoolSecrets) {
    super('fv-pay-link-v1', PayLinkClaim, secrets);
  }

  /** This browser's claim on the invoice at the firm, or null. */
  async read(req: Request, firm: FirmRef, invoiceId: string): Promise<PayLinkClaim | null> {
    const value = (req.cookies as Record<string, unknown> | undefined)?.[
      payLinkCookie(firm.slug, invoiceId).name
    ];
    if (typeof value !== 'string' || value.length > 2048) return null;
    const claim = (await this.open(value, 'CLIENT'))?.value;
    return claim?.businessId === firm.id && claim.invoiceId === invoiceId ? claim : null;
  }

  async write(
    res: Response,
    firm: FirmRef,
    claim: Omit<PayLinkClaim, 'pool' | 'businessId'>,
    linkExpiresAt: Date,
    secure: boolean,
  ): Promise<void> {
    const until = Math.min(Date.now() + PAY_LINK_COOKIE_SECONDS * 1000, linkExpiresAt.getTime());
    const value = await this.sealUntil(
      { pool: 'CLIENT', businessId: firm.id, ...claim },
      Math.floor(until / 1000),
    );
    const { name, path } = payLinkCookie(firm.slug, claim.invoiceId);
    res.cookie(name, value, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path,
      maxAge: Math.max(0, until - Date.now()),
    });
  }
}
