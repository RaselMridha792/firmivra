import type { Database } from '@firmivra/db';
import { INTAKE_LINK_PATH } from '@firmivra/types';
import { newResumeToken } from '../begin-online/drafts.js';

/** How long a client's secure link works at most (sooner when the form expires sooner). */
export const CLIENT_LINK_DAYS = 30;

/** The link's expiry: the form's own, or CLIENT_LINK_DAYS from now, whichever is sooner. */
export function clientLinkExpiry(formExpiresAt: Date | null, now = Date.now()): Date {
  const cap = new Date(now + CLIENT_LINK_DAYS * 86_400_000);
  return formExpiresAt && formExpiresAt.getTime() < cap.getTime() ? formExpiresAt : cap;
}

/** The form statuses a link is issued for: the client can still fill the form in. */
const FILLABLE = ['SENT', 'IN_PROGRESS', 'NEEDS_CORRECTION'] as const;

/**
 * Intake Forms Review 3, R2-19b/21: the no-login secure link of a client's form sent by email,
 * issued for the email being sent now (the send, a resend, a reminder; Notifier's intake.sent and
 * intake.reminder copies to the client's PRIMARY login). The token goes in that email only: the
 * intake keeps its SHA-256 and expiry (intakes_access_token), so each email's link replaces the
 * older one and the cookies opened from it (IntakeLinkService). Null when the form takes no link:
 * not a client's emailed form (a portal-only one takes none), no longer open, or past its expiry.
 * Never logged.
 */
export async function issueClientLink(
  database: Database,
  businessId: string,
  intakeId: string,
  portalBaseUrl: string,
): Promise<{ link: string; expiresAt: Date } | null> {
  return database.withScope({ kind: 'business', businessId }, async (tx) => {
    // One link at a time: a turn-off or another email waits for this one.
    await tx.$executeRaw`SELECT 1 FROM intakes
      WHERE business_id = ${businessId}::uuid AND id = ${intakeId}::uuid FOR UPDATE`;
    const now = new Date();
    const row = await tx.intake.findFirst({
      where: {
        businessId,
        id: intakeId,
        leadId: null,
        engagementId: { not: null },
        status: { in: [...FILLABLE] },
        AND: [
          // Sent by email (R11's older sends keep no channel and are emailed too); never a form
          // delivered in the portal only.
          { OR: [{ deliveryChannel: 'EMAIL' }, { deliveryChannel: null }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
      },
      select: { expiresAt: true },
    });
    if (!row) return null;
    const firm = await tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { slug: true },
    });
    const { token, hash } = newResumeToken();
    const expiresAt = clientLinkExpiry(row.expiresAt, now.getTime());
    await tx.intake.update({
      where: { id: intakeId },
      data: { accessTokenHash: hash, accessTokenExpiresAt: expiresAt },
    });
    const portal = portalBaseUrl.replace(/\/+$/, '');
    return { link: `${portal}/${firm.slug}/${INTAKE_LINK_PATH}#token=${token}`, expiresAt };
  });
}
