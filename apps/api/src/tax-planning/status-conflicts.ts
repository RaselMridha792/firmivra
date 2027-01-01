import type { TxClient } from '@firmivra/db';
import { type StatusConflict, statusConflictOf } from './workflow.js';

/**
 * Tax Planning Review 3 R10: each plan's status set against its record (its finalized and sent
 * versions, the client's approval, the staff sign-off and its history). One rule for the plan, the
 * Tax Planning lists (Reports, Clients) and the client's Services tab, so none of them reads the
 * status at its word. `tx` is the firm's own scope; `plans` are plans the caller already reached.
 */
export async function loadStatusConflicts(
  tx: TxClient,
  businessId: string,
  plans: readonly { id: string; status: string }[],
): Promise<Map<string, StatusConflict>> {
  const out = new Map<string, StatusConflict>();
  const ids = plans.filter((p) => p.status !== 'CLOSED').map((p) => p.id);
  if (ids.length === 0) return out;
  const [versions, approvals, signOffs] = await Promise.all([
    tx.taxPlanVersion.groupBy({
      by: ['planId', 'event'],
      where: { businessId, planId: { in: ids }, event: { in: ['FINALIZED', 'SENT'] } },
      _max: { version: true, createdAt: true },
    }),
    tx.taxPlanApproval.groupBy({
      by: ['planId'],
      where: { businessId, planId: { in: ids } },
      _max: { version: true },
    }),
    tx.taxPlanStaffApproval.findMany({
      where: { businessId, planId: { in: ids } },
      select: { planId: true, version: true },
    }),
  ]);
  const newest = (planId: string, event: 'FINALIZED' | 'SENT') =>
    versions.find((v) => v.planId === planId && v.event === event)?._max;
  // The status changes after each plan's newest send (a send's own entry is not one).
  const sentAt = ids.flatMap((id) => {
    const at = newest(id, 'SENT')?.createdAt;
    return at ? [{ id, at }] : [];
  });
  const moves =
    sentAt.length === 0
      ? []
      : await tx.taxPlanEvent.groupBy({
          by: ['planId'],
          where: {
            businessId,
            planId: { in: sentAt.map((s) => s.id) },
            toStatus: { not: null },
            kind: { not: 'SEND' },
          },
          _max: { createdAt: true },
        });
  // R12: a Needs Review plan's last status change, to tell the client's request from the rest.
  const inReview = plans.filter((p) => p.status === 'READY_FOR_REVIEW').map((p) => p.id);
  const lastMoves =
    inReview.length === 0
      ? []
      : await tx.taxPlanEvent.findMany({
          where: { businessId, planId: { in: inReview }, toStatus: { not: null } },
          orderBy: [{ planId: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
          distinct: ['planId'],
          select: { planId: true, kind: true, toStatus: true },
        });
  for (const plan of plans) {
    if (plan.status === 'CLOSED') continue;
    const finalizedVersion = newest(plan.id, 'FINALIZED')?.version ?? null;
    const sent = sentAt.find((s) => s.id === plan.id);
    const moved = moves.find((m) => m.planId === plan.id)?._max.createdAt;
    const conflict = statusConflictOf({
      status: plan.status,
      finalizedVersion,
      sentVersion: newest(plan.id, 'SENT')?.version ?? null,
      approvedVersion: approvals.find((a) => a.planId === plan.id)?._max.version ?? null,
      signedOff: signOffs.some((s) => s.planId === plan.id && s.version === finalizedVersion),
      movedSinceSent: !!sent && !!moved && moved > sent.at,
      clientRequested: lastMoves.some(
        (m) =>
          m.planId === plan.id && m.kind === 'CLIENT_REQUEST' && m.toStatus === 'READY_FOR_REVIEW',
      ),
    });
    if (conflict) out.set(plan.id, conflict);
  }
  return out;
}
