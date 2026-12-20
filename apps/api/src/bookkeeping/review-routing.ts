import { ConflictException } from '@nestjs/common';
import type { TxClient } from '@firmivra/db';
import type { ReviewRouting, SetBookkeepingReviewRequest } from '@firmivra/types';
import type { z } from 'zod';
import { notAMember } from '../workspaces/common.js';
import { type BookkeepingActor, isManager } from './bookkeeping.mappers.js';
import { errors } from './bookkeeping.shared.js';

// Bookkeeping Review 3 (Flow-N4, approved by Rasel Dec 17 on team issue #65): each report and
// reconciliation names who reviews it.
// - ASSIGNED: an active member who is not the preparer. They, or an Owner or Admin, approve or
//   send it back.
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
  const [member] = await tx.$queryRaw<{ status: string; role: string }[]>`
    SELECT status::text AS status, role::text AS role FROM memberships
    WHERE business_id = ${businessId}::uuid AND user_id = ${userId}::uuid
    FOR SHARE`;
  return member?.status === 'ACTIVE' ? member.role : null;
}

/** The routing a member may choose, checked: who may choose it and who may review. */
export async function chooseRouting(
  tx: TxClient,
  businessId: string,
  actor: BookkeepingActor,
  body: z.output<typeof SetBookkeepingReviewRequest>,
  preparerUserId: string | null,
): Promise<Routed> {
  if (body.reviewRouting !== 'ASSIGNED') {
    if (!isManager(actor)) throw errors.forbidden();
    return { reviewRouting: body.reviewRouting, reviewerUserId: null };
  }
  const reviewer = body.reviewerUserId!.toLowerCase();
  const role = await activeRole(tx, businessId, reviewer);
  if (!role || !['OWNER', 'ADMIN', 'STAFF'].includes(role)) throw notAMember();
  if (preparerUserId && reviewer === preparerUserId.toLowerCase()) throw reviewerIsPreparer();
  return { reviewRouting: 'ASSIGNED', reviewerUserId: reviewer };
}

/**
 * Sent for review by `preparerUserId`: an assigned reviewer is someone else, and self-review is
 * only for an Owner's or Admin's own work.
 */
export async function checkSubmit(
  tx: TxClient,
  businessId: string,
  row: Routed,
  preparerUserId: string,
): Promise<void> {
  if (row.reviewRouting === 'ASSIGNED') {
    if (row.reviewerUserId?.toLowerCase() === preparerUserId.toLowerCase())
      throw reviewerIsPreparer();
    return;
  }
  if (row.reviewRouting === 'SELF') {
    const role = await activeRole(tx, businessId, preparerUserId);
    if (role !== 'OWNER' && role !== 'ADMIN') {
      throw new ConflictException({
        code: 'REVIEWER_IS_PREPARER',
        message: "Self-review is only for an Owner's or Admin's own work. Choose a reviewer",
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

/** The member as a reviewer reaches the work they review, even on a client not assigned to them. */
export const reviewerReach = (actor: BookkeepingActor): BookkeepingActor =>
  isManager(actor) ? actor : { userId: actor.userId, role: 'ADMIN' };
