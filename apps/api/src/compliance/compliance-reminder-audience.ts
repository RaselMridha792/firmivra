import { createHash } from 'node:crypto';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type { ReminderBlock, ReminderClientBlock, ReminderRecipient } from '@firmivra/types';
import { OPEN_STATUSES } from './compliance.shared.js';

// Compliance Review 3: what Send Reminder Now and the scheduled reminders have in common: who a
// deadline's reminder reaches, how, and the record of each send.

/** Every reminder goes to the bell and by email. */
export const CHANNELS = ['IN_APP', 'EMAIL'] as const;
export type Channel = (typeof CHANNELS)[number];

export const STAFF_EVENT = 'compliance-deadline.reminder' as const;
export const CLIENT_EVENT = 'compliance-deadline.client-reminder' as const;
export const PAST_DUE_EVENT = 'compliance-deadline.past-due' as const;
export const CREATED_EVENT = 'compliance-deadline.created' as const;

export interface Target extends ReminderRecipient {
  to: 'STAFF' | 'CLIENT';
  /** The login the bell item is written for. */
  userId: string;
}
export interface Audience {
  clientId: string;
  blocked: ReminderBlock | null;
  staff: Target | null;
  client: Target | null;
  clientBlocked: ReminderClientBlock | null;
}

/** A fixed id made from its parts (a name-based uuid): writing the same record twice adds one row. */
export function nameId(parts: readonly (string | number)[]): string {
  const h = createHash('sha256').update(parts.join(':')).digest('hex');
  const variant = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Who a reminder of one deadline would reach now, or why it cannot go out: the assigned member and
 * the client's main portal login, when the client can see the deadline. Null when `where` finds no
 * deadline.
 */
export async function reminderAudience(
  tx: TxClient,
  businessId: string,
  where: Prisma.ComplianceDeadlineWhereInput,
): Promise<Audience | null> {
  const d = await tx.complianceDeadline.findFirst({
    where,
    select: {
      clientId: true,
      status: true,
      archivedAt: true,
      clientVisible: true,
      client: { select: { assignedUserId: true } },
      assignedMember: {
        select: {
          userId: true,
          role: true,
          status: true,
          user: { select: { name: true, email: true } },
        },
      },
    },
  });
  if (!d) return null;
  const m = d.assignedMember;
  // The bell's own rule: an Owner or Admin, or the member the client is assigned to.
  const reachable =
    m?.status === 'ACTIVE' &&
    (m.role === 'OWNER' || m.role === 'ADMIN' || d.client.assignedUserId === m.userId);
  const blocked: ReminderBlock | null = d.archivedAt
    ? 'ARCHIVED'
    : !(OPEN_STATUSES as readonly string[]).includes(d.status)
      ? 'CLOSED'
      : !m
        ? 'NO_ASSIGNEE'
        : !reachable
          ? 'ASSIGNEE_UNAVAILABLE'
          : null;
  const login = d.clientVisible
    ? await tx.clientAccount.findFirst({
        where: { businessId, clientId: d.clientId, portalRole: 'PRIMARY', status: 'ACTIVE' },
        select: { id: true, userId: true, email: true, user: { select: { name: true } } },
      })
    : null;
  return {
    clientId: d.clientId,
    blocked,
    staff:
      m && reachable
        ? {
            to: 'STAFF',
            id: m.userId,
            userId: m.userId,
            name: m.user.name,
            email: m.user.email,
            channels: [...CHANNELS],
          }
        : null,
    client: login && {
      to: 'CLIENT',
      id: login.id,
      userId: login.userId,
      name: login.user.name,
      email: login.email,
      channels: [...CHANNELS],
    },
    clientBlocked: !d.clientVisible ? 'NOT_VISIBLE' : login ? null : 'NO_LOGIN',
  };
}

/** The firm's active Owners and Admins: who a past due deadline is escalated to. */
export async function managerTargets(tx: TxClient, businessId: string): Promise<Target[]> {
  const rows = await tx.membership.findMany({
    where: { businessId, status: 'ACTIVE', role: { in: ['OWNER', 'ADMIN'] } },
    select: { userId: true, user: { select: { name: true, email: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map((m) => ({
    to: 'STAFF',
    id: m.userId,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    channels: [...CHANNELS],
  }));
}

/**
 * The outbox statuses of an email the mail service took (Clients Review 3 R01): SENT becomes
 * DELIVERED or BOUNCED when the provider's event arrives, often before it is read here.
 */
const TAKEN: readonly string[] = ['SENT', 'DELIVERED', 'BOUNCED'];

/** One send's bell item for one login, with its email in the outbox (`taken`: it went out). */
export async function reminderItem(
  database: Database,
  businessId: string,
  key: string,
  userId: string,
) {
  const row = await database.forBusiness(businessId).notification.findFirst({
    where: { businessId, recipientUserId: userId, eventKey: key },
    select: {
      id: true,
      deliveries: {
        where: { channel: 'EMAIL' },
        select: { id: true, status: true, attempts: true },
      },
    },
  });
  const delivery = row?.deliveries[0];
  return (
    row && {
      id: row.id,
      delivery: delivery ? { ...delivery, taken: TAKEN.includes(delivery.status) } : null,
    }
  );
}
