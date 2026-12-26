// R55, Clients Review 2 (FC-02): the Sign-ups Waiting tab's empty-state help follows the firm's
// approval mode: Manual Review waits for staff; Automatic Approval approves a verified sign-up
// with no email or phone match at once, and a possible match waits.
import { describe, expect, it } from 'vitest';
import { matchedOnText, stillOpen, waitingHelp } from './sign-up-parts';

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
