import { describe, expect, it } from 'vitest';
import { versionApproval } from './version-approval';

const plan = (
  status: Parameters<typeof versionApproval>[0]['status'],
  approvedVersion: number | null,
  pendingVersion: number | null,
) => ({ status, approvedVersion, pendingVersion });

describe('versionApproval (BA-02, BP-10)', () => {
  it('the approved version stays approved while a revision is written or waits', () => {
    expect(versionApproval(plan('FINALIZED', 2, null), 2)).toBe('APPROVED');
    expect(versionApproval(plan('DRAFT', 2, null), 2)).toBe('APPROVED');
    const waiting = plan('AWAITING_CLIENT_APPROVAL', 2, 3);
    expect([versionApproval(waiting, 2), versionApproval(waiting, 3)]).toEqual([
      'APPROVED',
      'PENDING',
    ]);
  });

  it('a version the client sent back says so', () => {
    expect(versionApproval(plan('CHANGES_REQUESTED', null, 1), 1)).toBe('CHANGES');
  });

  it('a version of the firm only has no standing', () => {
    expect(versionApproval(plan('FINALIZED', null, null), 1)).toBeNull();
  });
});
