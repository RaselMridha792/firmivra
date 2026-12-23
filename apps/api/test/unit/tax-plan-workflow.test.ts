// Tax Planning Review 3 R11 and R12: the transition rules of the review workflow, as plain
// functions (workflow.ts): what a client's request moves to Needs Review, the version an approval
// may be recorded for, and that Needs Review opens for work only through Start Revision.
import { describe, expect, it } from 'vitest';
import {
  approvableVersion,
  approvedCurrent,
  clientRequestMoves,
  workflowOf,
  type WorkflowFacts,
} from '../../src/tax-planning/workflow.js';

const STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'IN_PROGRESS',
  'UNDER_REVIEW',
  'FINALIZED',
  'AWAITING_CLIENT',
  'READY_FOR_REVIEW',
  'CLIENT_APPROVED',
  'IMPLEMENTED',
  'CLOSED',
];

const facts = (over: Partial<WorkflowFacts>): WorkflowFacts => ({
  status: 'IN_PROGRESS',
  canEdit: true,
  canSend: true,
  canStaffApprove: true,
  staffApproved: true,
  assigned: true,
  targetSet: true,
  discussions: 1,
  finalBlockers: [],
  finalizedCurrent: true,
  sentVersion: null,
  approvedVersion: null,
  delivered: false,
  openClientRequests: 0,
  ...over,
});

describe('clientRequestMoves (R12)', () => {
  it('moves a plan waiting on the client for a question, a revision or a meeting request', () => {
    for (const kind of ['QUESTION', 'REVISION', 'MEETING']) {
      expect(STATUSES.filter((s) => clientRequestMoves(s, kind))).toEqual([
        'AWAITING_CLIENT',
        'CLIENT_APPROVED',
      ]);
    }
  });

  it('moves any plan not yet implemented for the information the firm was missing', () => {
    expect(STATUSES.filter((s) => clientRequestMoves(s, 'INFORMATION'))).toEqual([
      'DRAFT',
      'SCHEDULED',
      'IN_PROGRESS',
      'UNDER_REVIEW',
      'FINALIZED',
      'AWAITING_CLIENT',
      'CLIENT_APPROVED',
    ]);
  });
});

describe('approvableVersion (R11)', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));
  const sent = { version: 2, at: at(10) };

  it('is the newest version sent, while the plan is with the client or Needs Review', () => {
    expect(approvableVersion({ status: 'AWAITING_CLIENT', sent, reopenedAt: null })).toBe(2);
    expect(approvableVersion({ status: 'READY_FOR_REVIEW', sent, reopenedAt: at(5) })).toBe(2);
  });

  it('is none in any other status, or when nothing was sent', () => {
    for (const status of STATUSES.filter(
      (s) => s !== 'AWAITING_CLIENT' && s !== 'READY_FOR_REVIEW',
    )) {
      expect(approvableVersion({ status, sent, reopenedAt: null })).toBeNull();
    }
    expect(approvableVersion({ status: 'AWAITING_CLIENT', sent: null, reopenedAt: null })).toBe(
      null,
    );
  });

  it('is none once the plan was opened for work after that send: the revision is not approved', () => {
    expect(approvableVersion({ status: 'READY_FOR_REVIEW', sent, reopenedAt: at(11) })).toBeNull();
  });
});

describe('the review workflow (R11, R12)', () => {
  it('opens a Needs Review plan for work only through Start Revision', () => {
    const view = workflowOf(facts({ status: 'READY_FOR_REVIEW', sentVersion: 1 }));
    expect(view.actions[0]).toBe('START_REVISION');
    expect(view.actions).not.toContain('SEND_TO_CLIENT');
    expect(view.actions).not.toContain('MARK_IMPLEMENTED');
    expect(view.ownerIs).toBe('ASSIGNEE');
    expect(view.waitingOnClient).toBe(false);
  });

  it('names the reviewer as the owner while Under Review, and the client while awaiting them', () => {
    expect(workflowOf(facts({ status: 'UNDER_REVIEW' })).ownerIs).toBe('REVIEWER');
    const awaiting = workflowOf(facts({ status: 'AWAITING_CLIENT', sentVersion: 3 }));
    expect(awaiting.waitingOnClient).toBe(true);
    expect(awaiting.nextAction).toContain('version 3');
    expect(awaiting.actions).toContain('RECORD_APPROVAL');
  });

  it('never offers Implemented or Deliver before the client approved', () => {
    for (const status of STATUSES.filter((s) => s !== 'CLIENT_APPROVED' && s !== 'IMPLEMENTED')) {
      const { actions } = workflowOf(facts({ status, sentVersion: 2, approvedVersion: 1 }));
      expect(actions).not.toContain('MARK_IMPLEMENTED');
      expect(actions).not.toContain('DELIVER');
    }
  });

  it('counts an approval only for the version sent last', () => {
    expect(approvedCurrent({ sentVersion: 3, approvedVersion: 1 })).toBe(false);
    expect(approvedCurrent({ sentVersion: 3, approvedVersion: 3 })).toBe(true);
    const stale = workflowOf(
      facts({ status: 'AWAITING_CLIENT', sentVersion: 3, approvedVersion: 1 }),
    );
    expect(stale.readiness.find((r) => r.key === 'approved')).toMatchObject({ done: false });
  });
});
