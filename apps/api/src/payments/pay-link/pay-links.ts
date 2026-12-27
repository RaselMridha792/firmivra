import type { Database, Prisma, TxClient } from '@firmivra/db';
import { PAY_LINK_DAYS, PAY_LINK_PATH } from '@firmivra/types';
import { newResumeToken } from '../../begin-online/drafts.js';

/**
 * The invoices a link opens: sent ones (never a draft), of a client that is not archived and whose
 * portal is not locked. Checked when the link is made and every time it is used.
 */
export const linkedInvoice = {
  status: { not: 'DRAFT' },
  client: { archivedAt: null, portalLock: { is: null } },
} satisfies Prisma.InvoiceWhereInput;

/**
 * Client Portal Review 3 R10: a new View or Pay link for the invoice email being written now, or
 * null when the invoice takes none (`linkedInvoice`). Each email gets its own: only the token's
 * hash is kept, so an earlier email's link can't be sent again and keeps working until it expires
 * or is turned off. The token goes in the email only, never in the outbox or a log.
 */
export async function issuePayLink(
  database: Database,
  businessId: string,
  invoiceId: string,
  portalBaseUrl: string,
): Promise<{ link: string; expiresAt: Date } | null> {
  return database.withScope({ kind: 'business', businessId }, async (tx) => {
    const invoice = await tx.invoice.findFirst({
      where: { businessId, id: invoiceId, ...linkedInvoice },
      select: { id: true },
    });
    if (!invoice) return null;
    const firm = await tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { slug: true },
    });
    const { token, hash } = newResumeToken();
    const { expiresAt } = await tx.invoicePayLink.create({
      data: {
        businessId,
        invoiceId,
        tokenHash: hash,
        expiresAt: new Date(Date.now() + PAY_LINK_DAYS * 86_400_000),
      },
      select: { expiresAt: true },
    });
    const portal = portalBaseUrl.replace(/\/+$/, '');
    return {
      link: `${portal}/${firm.slug}/${PAY_LINK_PATH}#token=${token}`,
      expiresAt,
    };
  });
}

/** Turns off the links that still work, of one invoice or all of a client's; how many. */
export async function revokePayLinks(
  tx: TxClient,
  businessId: string,
  of: { invoiceId: string } | { clientId: string },
  revokedByUserId: string | null = null,
): Promise<number> {
  const now = new Date();
  const { count } = await tx.invoicePayLink.updateMany({
    where: {
      businessId,
      revokedAt: null,
      expiresAt: { gt: now },
      ...('invoiceId' in of ? { invoiceId: of.invoiceId } : { invoice: { clientId: of.clientId } }),
    },
    data: { revokedAt: now, revokedByUserId },
  });
  return count;
}
