import type { AdvisoryPlanRow } from '@firmivra/types';

/**
 * Business Advisory Review 3 BA-02, BP-10: a plan version's standing with the client, the same on
 * the plan list, the version history and the client's Business Plan tab (and Reports' Client
 * Approval): Approved (the client approved that version in the portal; it stays while a revision
 * is written), Pending (that version is with the client), Changes (they asked for changes to it),
 * or none (the firm only).
 */
export function versionApproval(
  plan: Pick<AdvisoryPlanRow, 'status' | 'approvedVersion' | 'pendingVersion'>,
  versionNo: number,
): 'APPROVED' | 'PENDING' | 'CHANGES' | null {
  if (plan.pendingVersion === versionNo)
    return plan.status === 'CHANGES_REQUESTED' ? 'CHANGES' : 'PENDING';
  return plan.approvedVersion === versionNo ? 'APPROVED' : null;
}
