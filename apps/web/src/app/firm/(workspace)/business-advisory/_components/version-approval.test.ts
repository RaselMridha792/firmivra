import { describe, expect, it } from 'vitest';
import { versionApproval } from './version-approval';

// Business Advisory Review 3 BA-02: one rule for the plan list, the version history and the
// client's Business Plan tab: the version the client approved, the one with them for approval,
// and the ones only the firm finalized.
const plan = (
  status: string,
  currentVersion: number,
  approvedVersion: number | null = null,
): Parameters<typeof versionApproval>[0] => ({
  status: status as never,
  currentVersion,
  clientApproval: approvedVersion
    ? {
        version: approvedVersion,
        approvedAt: '2026-12-01T10:00:00.000Z',
        approvedBy: 'Fake Client',
      }
    : null,
});

describe('versionApproval', () => {
  it('marks the version the client approved, and only that one', () => {
    const p = plan('SENT', 2, 2);
    expect(versionApproval(p, 2)).toBe('APPROVED');
    expect(versionApproval(p, 1)).toBeNull();
    // An earlier approved version stays approved after a later one is finalized.
    expect(versionApproval(plan('FINALIZED', 3, 2), 2)).toBe('APPROVED');
    expect(versionApproval(plan('FINALIZED', 3, 2), 3)).toBeNull();
  });

  it('marks the current version pending while it is with the client for approval', () => {
    const p = plan('AWAITING_CLIENT_APPROVAL', 2);
    expect(versionApproval(p, 2)).toBe('PENDING');
    expect(versionApproval(p, 1)).toBeNull();
    // A plan sent for approval before its first version shows it as pending too.
    expect(versionApproval(plan('AWAITING_CLIENT_APPROVAL', 0), 0)).toBe('PENDING');
  });

  it('marks neither for a version only the firm finalized', () => {
    expect(versionApproval(plan('FINALIZED', 1), 1)).toBeNull();
    expect(versionApproval(plan('DRAFT', 0), 0)).toBeNull();
  });
});
