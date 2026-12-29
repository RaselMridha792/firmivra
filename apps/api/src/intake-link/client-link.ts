import type { Database, Prisma, TxClient } from '@firmivra/db';
import { INTAKE_LINK_PATH, type IntakeStatus } from '@firmivra/types';
import { newResumeToken } from '../begin-online/drafts.js';
import { revokePayLinks } from '../payments/pay-link/pay-links.js';

/** How long a client's secure link works at most (sooner when the form expires sooner). */
export const CLIENT_LINK_DAYS = 30;

/** The link's expiry: the form's own, or CLIENT_LINK_DAYS from now, whichever is sooner. */
export function clientLinkExpiry(formExpiresAt: Date | null, now = Date.now()): Date {
  const cap = new Date(now + CLIENT_LINK_DAYS * 86_400_000);
  return formExpiresAt && formExpiresAt.getTime() < cap.getTime() ? formExpiresAt : cap;
}

/**
 * The statuses a client's secure link opens the form in: only while the client can still act on
 * it. A submitted, completed, expired or archived form is never opened through the link.
 */
export const CLIENT_LINK_STATUSES = [
  'SENT',
  'IN_PROGRESS',
  'NEEDS_CORRECTION',
] as const satisfies readonly IntakeStatus[];
/** The statuses a lead's link never opens the form in (it reads back once sent). */
export const LEAD_LINK_CLOSED = [
  'DRAFT',
  'ARCHIVED',
  'EXPIRED',
] as const satisfies readonly IntakeStatus[];

/** Whether a form's secure link opens it in this status (IntakeLinkService and the record agree). */
export function linkOpensIn(status: IntakeStatus, lead: boolean): boolean {
  return lead
    ? !(LEAD_LINK_CLOSED as readonly IntakeStatus[]).includes(status)
    : (CLIENT_LINK_STATUSES as readonly IntakeStatus[]).includes(status);
}

/**
 * The one login a client's link is for and acts as: the client's oldest ACTIVE PRIMARY portal
 * login, never while the portal is locked. Only that login's email carries the link (any other
 * PRIMARY login gets the portal button), so each send issues one link and no recipient's email
 * replaces another's.
 */
export async function clientLinkLogin(
  tx: TxClient,
  businessId: string,
  clientId: string,
): Promise<{ id: string; userId: string; name: string | null } | null> {
  const locked = await tx.clientPortalLock.findFirst({
    where: { businessId, clientId },
    select: { id: true },
  });
  if (locked) return null;
  const login = await tx.clientAccount.findFirst({
    where: { businessId, clientId, status: 'ACTIVE', portalRole: 'PRIMARY' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, userId: true, user: { select: { name: true } } },
  });
  return login ? { id: login.id, userId: login.userId, name: login.user.name } : null;
}

/** The client forms that take a secure link: a client's, sent by email, open and not expired. */
const takesLink = (now: Date) =>
  ({
    leadId: null,
    engagementId: { not: null },
    status: { in: [...CLIENT_LINK_STATUSES] },
    AND: [
      // Sent by email (R11's older sends keep no channel and are emailed too); never a form
      // delivered in the portal only.
      { OR: [{ deliveryChannel: 'EMAIL' }, { deliveryChannel: null }] },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    ],
  }) satisfies Prisma.IntakeWhereInput;

/** A link written into an email, kept on the form only once that email went (`storeClientLink`). */
export interface PendingClientLink {
  link: string;
  expiresAt: Date;
  hash: string;
  /** A scheduled reminder only renews a link that is on (a Turn off sticks). */
  renewOnly: boolean;
}

/**
 * Intake Forms Review 3, R2-19b/21: a new no-login secure link for the email being written now to
 * `recipientUserId` (Notifier's intake.sent and intake.reminder copies). Null when the form takes
 * no link (not a client's emailed form, no longer open, past its expiry), when the recipient is
 * not the login the link is for (clientLinkLogin), or, for a scheduled reminder (`renewOnly`),
 * when the link is off. Nothing is written here: the token goes in the email, and the form keeps
 * its hash only once the email went, so a failed send leaves the previous link working. Never
 * logged.
 */
export async function prepareClientLink(
  database: Database,
  businessId: string,
  intakeId: string,
  recipientUserId: string,
  portalBaseUrl: string,
  renewOnly: boolean,
): Promise<PendingClientLink | null> {
  return database.withScope({ kind: 'business', businessId }, async (tx) => {
    const now = new Date();
    const row = await tx.intake.findFirst({
      where: {
        businessId,
        id: intakeId,
        ...takesLink(now),
        ...(renewOnly ? { accessTokenHash: { not: null } } : {}),
      },
      select: { expiresAt: true, engagement: { select: { clientId: true } } },
    });
    if (!row?.engagement) return null;
    const login = await clientLinkLogin(tx, businessId, row.engagement.clientId);
    if (login?.userId !== recipientUserId) return null;
    const firm = await tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { slug: true },
    });
    const { token, hash } = newResumeToken();
    const portal = portalBaseUrl.replace(/\/+$/, '');
    return {
      link: `${portal}/${firm.slug}/${INTAKE_LINK_PATH}#token=${token}`,
      expiresAt: clientLinkExpiry(row.expiresAt, now.getTime()),
      hash,
      renewOnly,
    };
  });
}

/**
 * Keeps a sent email's link on its form: the hash and expiry, replacing the older link (and the
 * browsers that opened it). Only while the form still takes a link (and, for a renewal, its link
 * is still on: a Turn off meanwhile wins). Whether it was kept.
 */
export async function storeClientLink(
  database: Database,
  businessId: string,
  intakeId: string,
  pending: PendingClientLink,
): Promise<boolean> {
  return database.withScope({ kind: 'business', businessId }, async (tx) => {
    const now = new Date();
    const { count } = await tx.intake.updateMany({
      where: {
        businessId,
        id: intakeId,
        ...takesLink(now),
        ...(pending.renewOnly ? { accessTokenHash: { not: null } } : {}),
        // Never past the form's expiry, as it is now.
        OR: [{ expiresAt: null }, { expiresAt: { gte: pending.expiresAt } }],
      },
      data: { accessTokenHash: pending.hash, accessTokenExpiresAt: pending.expiresAt },
    });
    return count > 0;
  });
}

/** Ends a client form's secure link (submitted, completed, archived): a new email gives a new one. */
export async function endClientLink(
  tx: TxClient,
  businessId: string,
  intakeId: string,
): Promise<void> {
  await tx.intake.updateMany({
    where: { businessId, id: intakeId, leadId: null, accessTokenHash: { not: null } },
    data: { accessTokenHash: null, accessTokenExpiresAt: null },
  });
}

/**
 * Ends every secure link of a client's forms and invoices (Client Portal Review 3 R10): one of the
 * client's portal logins was turned off, removed or changed its email, so a link emailed earlier
 * never opens them for anyone else.
 */
export async function endClientLinks(
  tx: TxClient,
  businessId: string,
  clientId: string,
): Promise<void> {
  await tx.intake.updateMany({
    where: { businessId, leadId: null, accessTokenHash: { not: null }, engagement: { clientId } },
    data: { accessTokenHash: null, accessTokenExpiresAt: null },
  });
  await revokePayLinks(tx, businessId, { clientId });
}
