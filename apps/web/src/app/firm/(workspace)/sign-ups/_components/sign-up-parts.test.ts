// R55, Clients Review 2 (FC-02): the Sign-ups Waiting tab's empty-state help follows the firm's
// approval mode: Manual Review waits for staff; Automatic Approval approves a verified sign-up
// with no email or phone match at once, and a possible match waits.
import { describe, expect, it } from 'vitest';
import type { SignUpCandidate } from '@firmivra/types';
import {
  comparisonRows,
  matchedOnText,
  nextStepText,
  stillOpen,
  waitingHelp,
} from './sign-up-parts';

describe('waitingHelp', () => {
  it('Manual Review: every verified request waits for review', () => {
    expect(waitingHelp('MANUAL')).toMatch(/^Manual Review is on: .*waits here for your review\.$/);
  });

  it('Automatic Approval: no match is approved at once; a possible match waits', () => {
    const text = waitingHelp('AUTOMATIC');
    expect(text).toMatch(/^Automatic Approval is on: /);
    expect(text).toContain('matches no client of your firm by email or phone is approved at once');
    expect(text).toContain('A possible match waits here for your review.');
  });

  it('before the mode loads, it claims neither mode', () => {
    expect(waitingHelp(undefined)).not.toMatch(/Manual Review|Automatic Approval/);
  });
});

// Client Portal Review 3 R04: a possible match says what it shares, a business contact included.
describe('matchedOnText', () => {
  it('names the record email and phone as before', () => {
    expect(matchedOnText(['email'])).toBe('email');
    expect(matchedOnText(['email', 'phone'])).toBe('email and phone number');
  });

  it("names a Business client's contact person's email or phone", () => {
    expect(matchedOnText(['contact_email'])).toBe('business contact email');
    expect(matchedOnText(['phone', 'contact_phone'])).toBe(
      'phone number and business contact phone number',
    );
  });
});

// Client Portal Review 3 R04: a match a member resolved or overrode no longer holds a request back.
describe('stillOpen', () => {
  const c = (resolution: 'OPEN' | 'NOT_A_MATCH' | 'OVERRIDDEN', ...on: ('email' | 'phone')[]) =>
    stillOpen({ resolution, matchedOn: on });

  it('a phone match holds the request back until it is resolved or overridden', () => {
    expect(c('OPEN', 'phone')).toBe(true);
    expect(c('NOT_A_MATCH', 'phone')).toBe(false);
    expect(c('OVERRIDDEN', 'phone')).toBe(false);
  });

  it('an email match always does', () => {
    expect(c('OVERRIDDEN', 'email', 'phone')).toBe(true);
  });
});

// Clients Review 3 R23: the request beside each matching record, and the next step in words.
describe('comparisonRows', () => {
  const request = { name: 'Lee Roe', email: 'lee@example.com', phone: '+14045550199' };
  const candidate = (over: Partial<SignUpCandidate>): SignUpCandidate => ({
    clientId: '00000000-0000-4000-a000-000000000405',
    clientNumber: 'CL-10005',
    displayName: 'Lee Roe',
    matchedOn: ['phone'],
    resolution: 'OPEN',
    hasPortalLogin: false,
    checks: null,
    actions: [],
    existing: {
      email: 'lee.roe@example.com',
      phone: '(404) 555-0199',
      contactEmail: null,
      contactPhone: null,
      masked: false,
    },
    ...over,
  });

  it('puts the name, email and phone side by side, with Same on what matched', () => {
    expect(comparisonRows(request, candidate({}))).toEqual([
      { label: 'Name', request: 'Lee Roe', record: 'Lee Roe', same: false },
      { label: 'Email', request: 'lee@example.com', record: 'lee.roe@example.com', same: false },
      { label: 'Phone', request: '+14045550199', record: '(404) 555-0199', same: true },
    ]);
  });

  it("adds the business contact's email or phone only when it is what matched", () => {
    const rows = comparisonRows(
      request,
      candidate({
        matchedOn: ['contact_email'],
        existing: {
          email: 'office@example.com',
          phone: null,
          contactEmail: 'lee@example.com',
          contactPhone: null,
          masked: false,
        },
      }),
    );
    expect(rows.map((r) => [r.label, r.record, r.same])).toEqual([
      ['Name', 'Lee Roe', false],
      ['Email', 'office@example.com', false],
      ['Phone', null, false],
      ['Business contact email', 'lee@example.com', true],
    ]);
  });

  it('a record the person may not open shows its name and what matched, no values', () => {
    expect(
      comparisonRows(request, candidate({ existing: null })).map((r) => [r.record, r.same]),
    ).toEqual([
      ['Lee Roe', false],
      [null, false],
      [null, true],
    ]);
  });
});

describe('nextStepText', () => {
  const c = (resolution: SignUpCandidate['resolution'], ...on: SignUpCandidate['matchedOn']) =>
    ({ resolution, matchedOn: on }) as SignUpCandidate;

  it('an email match: check and restore or link, never a second client', () => {
    expect(nextStepText([c('OPEN', 'email')], ['DECLINE', 'KEEP_PENDING'])).toMatch(
      /^Next step: this email is already on a client record.*Restore Access or Link Existing Record\.$/,
    );
  });

  it('a phone match: link if it is the same person, else a separate account or Not a Match', () => {
    expect(nextStepText([c('OPEN', 'phone')], ['NOT_A_MATCH', 'APPROVE_SEPARATE'])).toContain(
      'choose Approve as Separate Account or Not a Match',
    );
    expect(nextStepText([c('VERIFIED', 'phone')], ['DECLINE'])).not.toContain('Separate');
  });
});
