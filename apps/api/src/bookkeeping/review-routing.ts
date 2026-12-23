import { ConflictException } from '@nestjs/common';
import type { MembershipRole, TxClient } from '@firmivra/db';
import type { MemberRef, ReviewRouting, SetBookkeepingReviewRequest } from '@firmivra/types';
import type { z } from 'zod';
import { clientNotAssigned, notAMember } from '../workspaces/common.js';
import { type BookkeepingActor, isManager } from './bookkeeping.mappers.js';
import { errors } from './bookkeeping.shared.js';

// Bookkeeping Review 3 (Flow-N4, approved by Rasel Dec 17 on team issue #65): each report and
// reconciliation names who reviews it.
// - ASSIGNED: an active member who is not the preparer and who can open the client's work (an
//   Owner or Admin, or the member the client is assigned to: Rasel's review of #1955, Dec 21).
//   They, or an Owner or Admin, approve or send it back.
// - SELF: the preparer approves their own work.
// - NONE: no review step; sending it for review approves it.
// - null: not chosen yet (rows made before Flow-N4, or a client with no reviewer): an Owner or
//   Admin approves, as before.
// Self-review and no review are for Owner and Admin only: Staff work is always reviewed by
// someone else (Rasel, Dec 17).

export interface Routed {
  reviewRouting: ReviewRouting | null;
  reviewerUserId: string | null;
}

export const reviewerIsPreparer = () =>
  new ConflictException({
    code: 'REVIEWER_IS_PREPARER',
    message: 'Choose a reviewer other than the person who prepared it',
  });

/** A new report or reconciliation: reviewed by the client's reviewer, or not chosen without one. */
export const routingOnCreate = (clientReviewerUserId: string | null): Routed =>
  clientReviewerUserId
    ? { reviewRouting: 'ASSIGNED', reviewerUserId: clientReviewerUserId }
    : { reviewRouting: null, reviewerUserId: null };

/** The member's role when they are active in the firm (FOR SHARE until the change commits). */
async function activeRole(tx: TxClient, businessId: string, userId: string) {
  const [member] = await tx.$queryRaw<{ status: string; role: string; joined: boolean }[]>`
    SELECT status::text AS status, role::text AS role, joined_at IS NOT NULL AS joined
    FROM memberships
    WHERE business_id = ${businessId}::uuid AND user_id = ${userId}::uuid
    FOR SHARE`;
  // Active and joined, the same rule as Choose Reviewer's list (reviewersOf).
  return member?.status === 'ACTIVE' && member.joined ? member.role : null;
}

/**
 * Roles that only view Bookkeeping by default: never a reviewer. One rule for the client's
 * reviewer and for Choose Reviewer (Rasel's review of #1951, Dec 20).
 */
export const NOT_REVIEWERS: readonly string[] = ['READ_ONLY', 'CLIENT_SUPPORT'];

/** Owners and Admins reach every client; every other role reaches only the clients assigned to them. */
const REACH_ALL: readonly string[] = ['OWNER', 'ADMIN'];

/**
 * A reviewer is an active, joined member whose role may review (409 NOT_A_MEMBER otherwise) and
 * who can open the client's work: an Owner or Admin, or the member the client is assigned to
 * (409 CLIENT_NOT_ASSIGNED otherwise). So a reviewer always sees what they approve and finds it
 * in their own lists (Rasel's review of #1955, Dec 21).
 */
export async function checkReviewerMember(
  tx: TxClient,
  businessId: string,
  userId: string,
  clientAssigneeUserId: string | null,
): Promise<void> {
  const role = await activeRole(tx, businessId, userId);
  if (!role || NOT_REVIEWERS.includes(role)) throw notAMember();
  if (!REACH_ALL.includes(role) && clientAssigneeUserId?.toLowerCase() !== userId.toLowerCase())
    throw clientNotAssigned();
}

/** The member the engagement's client is assigned to (null when none). */
export async function clientAssigneeOf(
  tx: TxClient,
  businessId: string,
  engagementId: string,
): Promise<string | null> {
  const e = await tx.engagement.findFirst({
    where: { businessId, id: engagementId },
    select: { client: { select: { assignedUserId: true } } },
  });
  return e?.client.assignedUserId ?? null;
}

/**
 * The members who may review, by name: Choose Reviewer's list (the same rule as above). For one
 * client (`clientAssigneeUserId` given) it leaves out members who can't open that client's work.
 */
export async function reviewersOf(
  tx: TxClient,
  businessId: string,
  clientAssigneeUserId?: string | null,
): Promise<MemberRef[]> {
  const rows = await tx.membership.findMany({
    where: {
      businessId,
      status: 'ACTIVE',
      joinedAt: { not: null },
      role: { notIn: NOT_REVIEWERS as MembershipRole[] },
      ...(clientAssigneeUserId !== undefined
        ? {
            OR: [
              { role: { in: REACH_ALL as MembershipRole[] } },
              ...(clientAssigneeUserId ? [{ userId: clientAssigneeUserId.toLowerCase() }] : []),
            ],
          }
        : {}),
    },
    select: { userId: true, user: { select: { name: true } } },
  });
  return rows
    .map((m) => ({ userId: m.userId, name: m.user.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The routing a member may choose, checked: who may choose it and who may review. */
export async function chooseRouting(
  tx: TxClient,
  businessId: string,
  actor: BookkeepingActor,
  body: z.output<typeof SetBookkeepingReviewRequest>,
  preparerUserId: string | null,
  engagementId: string,
): Promise<Routed> {
  if (body.reviewRouting !== 'ASSIGNED') {
    if (!isManager(actor)) throw errors.forbidden();
    return { reviewRouting: body.reviewRouting, reviewerUserId: null };
  }
  const reviewer = body.reviewerUserId!.toLowerCase();
  await checkReviewerMember(
    tx,
    businessId,
    reviewer,
    await clientAssigneeOf(tx, businessId, engagementId),
  );
  if (preparerUserId && reviewer === preparerUserId.toLowerCase()) throw reviewerIsPreparer();
  return { reviewRouting: 'ASSIGNED', reviewerUserId: reviewer };
}

/**
 * Sent for review by `preparerUserId` (a report's sender is `senderUserId`): an assigned reviewer
 * is someone else, and self-review or no review is only for an Owner's or Admin's own work.
 */
export async function checkSubmit(
  tx: TxClient,
  businessId: string,
  row: Routed,
  engagementId: string,
  preparerUserId: string,
  senderUserId: string = preparerUserId,
): Promise<void> {
  if (row.reviewRouting === 'ASSIGNED' && row.reviewerUserId) {
    if (row.reviewerUserId.toLowerCase() === preparerUserId.toLowerCase())
      throw reviewerIsPreparer();
    // The client may have moved to someone else since the reviewer was chosen: they must still
    // be able to open the work they approve.
    await checkReviewerMember(
      tx,
      businessId,
      row.reviewerUserId,
      await clientAssigneeOf(tx, businessId, engagementId),
    );
    return;
  }
  if (row.reviewRouting !== 'SELF' && row.reviewRouting !== 'NONE') return;
  // Self-review and no review alike: Staff work is never approved without someone else looking
  // (Rasel's review of #1955, Dec 21).
  const people = new Set([preparerUserId.toLowerCase(), senderUserId.toLowerCase()]);
  for (const userId of people) {
    const role = await activeRole(tx, businessId, userId);
    if (role !== 'OWNER' && role !== 'ADMIN') {
      throw new ConflictException({
        code: 'REVIEWER_IS_PREPARER',
        message:
          row.reviewRouting === 'SELF'
            ? "Self-review is only for an Owner's or Admin's own work. Choose a reviewer"
            : "Going without review is only for an Owner's or Admin's own work. Choose a reviewer",
      });
    }
  }
}

/** Approving or sending back: the assigned reviewer, or an Owner or Admin. */
export function checkReviewer(actor: BookkeepingActor, row: Routed): void {
  if (isManager(actor)) return;
  if (
    row.reviewRouting === 'ASSIGNED' &&
    row.reviewerUserId?.toLowerCase() === actor.userId.toLowerCase()
  )
    return;
  throw errors.forbidden();
}
