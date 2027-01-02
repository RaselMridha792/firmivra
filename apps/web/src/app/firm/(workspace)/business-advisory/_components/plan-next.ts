import type { AdvisoryPlanRow } from '@firmivra/types';

/**
 * Business Advisory Review 3 BP-01, BP-09: the one thing to do next with a plan, the same on the
 * plan list and on Review & Save.
 */
export type PlanNext =
  | { kind: 'CONTINUE' | 'SUBMIT' | 'APPROVAL' | 'FINALIZE' | 'REVISE' | 'PDF'; label: string }
  /** Someone else is next; the label says who. */
  | { kind: 'WAIT'; label: string };

type Standing = Pick<
  AdvisoryPlanRow,
  | 'status'
  | 'step'
  | 'currentVersion'
  | 'clientApproval'
  | 'clientApprovalRequired'
  | 'approvedVersion'
>;

/** On Review & Save (`atReview`) a draft is submitted. */
export function planNext(
  plan: Standing,
  { canSend, atReview = false }: { canSend: boolean; atReview?: boolean },
): PlanNext {
  switch (plan.status) {
    case 'DRAFT':
      return atReview
        ? { kind: 'SUBMIT', label: 'Submit for Staff Review' }
        : {
            kind: 'CONTINUE',
            label: plan.step >= 5 ? 'Review and submit' : `Continue step ${plan.step} of 5`,
          };
    case 'IN_REVIEW':
      if (plan.clientApprovalRequired && !plan.clientApproval)
        return canSend
          ? { kind: 'APPROVAL', label: 'Send for Client Approval' }
          : { kind: 'WAIT', label: 'Waiting for someone who may send plans' };
      return { kind: 'FINALIZE', label: 'Finalize Plan' };
    case 'AWAITING_CLIENT_APPROVAL':
      return { kind: 'WAIT', label: 'Waiting for the client to approve' };
    case 'CHANGES_REQUESTED':
      return { kind: 'REVISE', label: 'Revise the Plan' };
    default:
      return plan.currentVersion > 0
        ? {
            kind: 'PDF',
            label:
              plan.approvedVersion === plan.currentVersion
                ? 'Download Approved PDF'
                : 'Download PDF',
          }
        : { kind: 'WAIT', label: 'Nothing to do' };
  }
}
