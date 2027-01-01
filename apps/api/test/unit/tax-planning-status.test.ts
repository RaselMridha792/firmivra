// Tax Planning Review 3 R10: a plan's status set against its record. The rule is one function, so
// the list, the plan and the status route read the same answer.
import { describe, expect, it } from 'vitest';
import {
  type StatusEvidence,
  type WorkflowFacts,
  statusConflictOf,
  workflowOf,
} from '../../src/tax-planning/workflow.js';

const evidence = (over: Partial<StatusEvidence>): StatusEvidence => ({
  status: 'IN_PROGRESS',
  finalizedVersion: null,
  sentVersion: null,
  approvedVersion: null,
  signedOff: false,
  movedSinceSent: false,
  clientRequested: false,
  ...over,
});
const whole = { finalizedVersion: 1, signedOff: true, sentVersion: 2, approvedVersion: 2 };

const facts = (over: Partial<WorkflowFacts>): WorkflowFacts => ({
  status: 'IN_PROGRESS',
  canEdit: true,
  canSend: true,
  canStaffApprove: true,
  staffApproved: false,
  assigned: true,
  targetSet: true,
  discussions: 1,
  finalBlockers: [],
  finalizedCurrent: false,
  sentVersion: null,
  approvedVersion: null,
  delivered: false,
  openClientRequests: 0,
  ...over,
});

describe('statusConflictOf', () => {
  it('names every step an Implemented plan has no record of', () => {
    const c = statusConflictOf(evidence({ status: 'IMPLEMENTED' }));
    expect(c?.kind).toBe('MISSING_EVIDENCE');
    expect(c?.message).toBe(
      'This plan shows Implemented, but it has no recorded finalized version, staff sign-off, send to the client or client approval.',
    );
    expect(c?.fix).toBe(
      'Use Revise Plan (with the reason) to take it back to In Progress, then record each step.',
    );
  });

  it('names only what is missing', () => {
    const c = statusConflictOf(
      evidence({ status: 'CLIENT_APPROVED', finalizedVersion: 1, signedOff: true, sentVersion: 2 }),
    );
    expect(c?.message).toContain('no recorded client approval.');
    expect(
      statusConflictOf(evidence({ status: 'AWAITING_CLIENT', finalizedVersion: 1 }))?.message,
    ).toContain('no recorded staff sign-off or send to the client.');
    expect(statusConflictOf(evidence({ status: 'FINALIZED' }))?.message).toContain(
      'no recorded finalized version.',
    );
    expect(statusConflictOf(evidence({ status: 'READY_FOR_REVIEW' }))?.fix).toContain(
      'Use Start Revision to take it back',
    );
  });

  it('finds nothing where the record backs the status', () => {
    for (const status of ['AWAITING_CLIENT', 'READY_FOR_REVIEW', 'CLIENT_APPROVED', 'IMPLEMENTED'])
      expect(statusConflictOf(evidence({ status, ...whole }))).toBeNull();
    expect(statusConflictOf(evidence({ status: 'FINALIZED', finalizedVersion: 1 }))).toBeNull();
    for (const status of ['DRAFT', 'SCHEDULED', 'IN_PROGRESS', 'UNDER_REVIEW'])
      expect(statusConflictOf(evidence({ status }))).toBeNull();
    // A sign-off recorded later than the plan's first send is never a conflict of its own.
    expect(
      statusConflictOf(evidence({ status: 'IMPLEMENTED', ...whole, signedOff: false })),
    ).toBeNull();
    // Closed is not judged: it is read-only until Reopen.
    expect(statusConflictOf(evidence({ status: 'CLOSED' }))).toBeNull();
  });

  it("takes the client's request as the record of a Needs Review plan, sent or not (R12)", () => {
    // The client answered the firm on a plan not finalized or sent yet: nothing is missing.
    expect(
      statusConflictOf(evidence({ status: 'READY_FOR_REVIEW', clientRequested: true })),
    ).toBeNull();
    expect(
      statusConflictOf(
        evidence({ status: 'READY_FOR_REVIEW', finalizedVersion: 1, clientRequested: true }),
      ),
    ).toBeNull();
    // Needs Review reached any other way still stands on a finalized and sent version.
    const c = statusConflictOf(evidence({ status: 'READY_FOR_REVIEW' }));
    expect(c?.kind).toBe('MISSING_EVIDENCE');
    expect(c?.message).toBe(
      'This plan shows Needs Review, but it has no recorded finalized version, staff sign-off or send to the client.',
    );
    // The client's request stands for Needs Review only: no other status leans on it.
    for (const status of ['AWAITING_CLIENT', 'CLIENT_APPROVED', 'IMPLEMENTED'])
      expect(statusConflictOf(evidence({ status, clientRequested: true }))?.kind).toBe(
        'MISSING_EVIDENCE',
      );
  });

  it('leaves a Needs Review plan the client asked about its own actions (R12)', () => {
    const conflict = statusConflictOf(
      evidence({ status: 'READY_FOR_REVIEW', clientRequested: true }),
    );
    const view = workflowOf(facts({ status: 'READY_FOR_REVIEW', conflict }));
    expect(view.actions[0]).toBe('START_REVISION');
    expect(view.actions).toContain('REQUEST_INFORMATION');
    expect(view.nextAction).toContain("Answer the client's request");
  });

  it('finds a plan that was sent and left in an earlier status', () => {
    const c = statusConflictOf(
      evidence({ status: 'IN_PROGRESS', finalizedVersion: 1, sentVersion: 2 }),
    );
    expect(c?.kind).toBe('SENT_NOT_MOVED');
    expect(c?.message).toContain('Version 2 was sent to the client for review');
    expect(c?.message).toContain('still shows In Progress');
    // Revised after the send: In Progress is right.
    expect(
      statusConflictOf(
        evidence({
          status: 'IN_PROGRESS',
          finalizedVersion: 1,
          sentVersion: 2,
          movedSinceSent: true,
        }),
      ),
    ).toBeNull();
  });
});

describe('workflowOf with a conflict', () => {
  it('offers an unbacked Implemented plan the way back, never Deliver', () => {
    const conflict = statusConflictOf(evidence({ status: 'IMPLEMENTED' }))!;
    const plain = workflowOf(facts({ status: 'IMPLEMENTED', staffApproved: true }));
    expect(plain.actions).toContain('DELIVER');
    expect(plain.nextAction).toBe('Deliver the approved plan to the client.');
    const view = workflowOf(facts({ status: 'IMPLEMENTED', staffApproved: true, conflict }));
    expect(view.actions).toEqual(['REVISE', 'CLOSE', 'DUPLICATE']);
    expect(view.nextAction).toBe(conflict.fix);
    expect(view.waitingOnClient).toBe(false);
  });

  it('keeps an unbacked Awaiting plan from waiting on the client', () => {
    const conflict = statusConflictOf(evidence({ status: 'AWAITING_CLIENT' }))!;
    const view = workflowOf(facts({ status: 'AWAITING_CLIENT', conflict }));
    expect(view.actions).toEqual(['REVISE', 'CLOSE', 'DUPLICATE']);
    expect(view.waitingOnClient).toBe(false);
    expect(view.ownerIs).toBe('ASSIGNEE');
  });

  it('adds the step that records a send the status missed, for those who may change the plan', () => {
    const conflict = statusConflictOf(
      evidence({ status: 'IN_PROGRESS', finalizedVersion: 1, sentVersion: 2 }),
    )!;
    const view = workflowOf(facts({ sentVersion: 2, conflict }));
    expect(view.actions[0]).toBe('CONFIRM_SENT');
    expect(view.actions).toContain('FINALIZE');
    expect(workflowOf(facts({ sentVersion: 2, conflict, canEdit: false })).actions).toEqual([]);
  });

  it('changes nothing without one', () => {
    const f = facts({
      status: 'CLIENT_APPROVED',
      staffApproved: true,
      sentVersion: 2,
      approvedVersion: 2,
    });
    expect(workflowOf({ ...f, conflict: null })).toEqual(workflowOf(f));
  });
});
