import type { AdvisoryPlanRow } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { planNext } from './plan-next';

const plan = (over: Partial<AdvisoryPlanRow>) => ({
  status: 'DRAFT' as const,
  step: 1,
  currentVersion: 0,
  clientApproval: null,
  clientApprovalRequired: true,
  approvedVersion: null,
  ...over,
});
const next = (over: Partial<AdvisoryPlanRow>, canSend = true, atReview = false) =>
  planNext(plan(over), { canSend, atReview });

describe('BP-01, BP-09: one next step for each plan', () => {
  it('a draft goes on where its author stopped, and is submitted from Review & Save', () => {
    expect(next({ step: 3 })).toEqual({ kind: 'CONTINUE', label: 'Continue step 3 of 5' });
    expect(next({ step: 5 }).label).toBe('Review and submit');
    expect(next({ step: 5 }, true, true).kind).toBe('SUBMIT');
  });

  it('a plan in review goes to the client, or is finalized when no approval is needed', () => {
    expect(next({ status: 'IN_REVIEW' }).kind).toBe('APPROVAL');
    expect(next({ status: 'IN_REVIEW' }, false).kind).toBe('WAIT');
    expect(next({ status: 'IN_REVIEW', clientApprovalRequired: false }, false).kind).toBe(
      'FINALIZE',
    );
  });

  it('with the client: wait, or revise when they asked for changes', () => {
    expect(next({ status: 'AWAITING_CLIENT_APPROVAL' }).kind).toBe('WAIT');
    expect(next({ status: 'CHANGES_REQUESTED' }).kind).toBe('REVISE');
  });

  it('a finalized plan offers its PDF, named approved only when the client approved it', () => {
    expect(next({ status: 'FINALIZED', currentVersion: 2, approvedVersion: 2 }).label).toBe(
      'Download Approved PDF',
    );
    expect(next({ status: 'SENT', currentVersion: 2, approvedVersion: 1 }).label).toBe(
      'Download PDF',
    );
  });
});
