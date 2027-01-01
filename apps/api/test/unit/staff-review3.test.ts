// Staff Management Review 3 (R01, R04): the invitation states and a draft's saved sections.
import { describe, expect, it } from 'vitest';
import { STAFF_INVITATION_STATE_LABELS, staffInvitationState } from '@firmivra/types';
import { draftSections } from '../../src/staff/staff-records.service.js';

describe('staffInvitationState', () => {
  const invite = (sentAt: string | null) => ({ sentAt });

  it('keeps not sent, sent and active apart', () => {
    expect(staffInvitationState({ status: 'INVITED', invite: invite(null) })).toBe('NOT_SENT');
    expect(staffInvitationState({ status: 'INVITED', invite: null })).toBe('NOT_SENT');
    expect(staffInvitationState({ status: 'INVITED' })).toBe('NOT_SENT');
    expect(
      staffInvitationState({ status: 'INVITED', invite: invite('2026-12-22T08:00:00.000Z') }),
    ).toBe('SENT');
    expect(staffInvitationState({ status: 'ACTIVE', invite: null })).toBe('ACTIVE');
  });

  it('leaves Locked and Inactive to their own words', () => {
    expect(staffInvitationState({ status: 'LOCKED' })).toBeNull();
    expect(staffInvitationState({ status: 'DEACTIVATED', invite: invite(null) })).toBeNull();
  });

  it('labels each state as the screens write it', () => {
    expect(STAFF_INVITATION_STATE_LABELS).toEqual({
      NOT_SENT: 'Invitation not sent',
      SENT: 'Invitation sent',
      ACTIVE: 'Active',
    });
  });
});

describe('draftSections', () => {
  it('names only the sections that hold something, in step order', () => {
    expect(draftSections({})).toEqual([]);
    expect(draftSections(null)).toEqual([]);
    expect(
      draftSections({
        details: { office: 'Main' },
        account: { firstName: 'Fake' },
        permissions: [],
        access: { recoveryEmail: null },
      }),
    ).toEqual(['account', 'details']);
    expect(
      draftSections({
        permissions: [{ module: 'CLIENTS', capability: 'VIEW', granted: true }],
        access: { requirePasswordChange: false },
      }),
    ).toEqual(['permissions', 'access']);
  });

  it('counts pay only when a sealed value is kept', () => {
    expect(draftSections({ sealedPay: 'AQID' })).toEqual(['compensation']);
    expect(draftSections({ sealedPay: '' })).toEqual([]);
  });
});
