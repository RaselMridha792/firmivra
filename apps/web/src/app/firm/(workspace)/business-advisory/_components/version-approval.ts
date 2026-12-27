import type { AdvisoryPlanRow } from '@firmivra/types';

/**
 * Business Advisory Review 3 BA-02: a plan version's standing with the client, the same on the plan
 * list, the version history and the client's Business Plan tab (and Reports' Client Approval):
 * Approved (the client approved that version in the portal), Pending (that version is with the
 * client for approval), or neither (finalized by the firm only).
 */
export function versionApproval(
  plan: Pick<AdvisoryPlanRow, 'status' | 'currentVersion' | 'clientApproval'>,
  versionNo: number,
): 'APPROVED' | 'PENDING' | null {
  if (plan.clientApproval?.version === versionNo) return 'APPROVED';
  if (plan.status === 'AWAITING_CLIENT_APPROVAL' && versionNo === plan.currentVersion)
    return 'PENDING';
  return null;
}
