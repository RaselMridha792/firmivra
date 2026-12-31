import { describe, expect, it } from 'vitest';
import { clientFormIssues, statesForZip, zipStateCheck, zipStateWarning } from '../../src/index.js';

// Clients Review 2 (G10; P4-6 moved it here so the web forms and the API share it): the ZIP prefix
// table, a soft warning on a mismatch, and "can't verify" kept apart from an invalid ZIP.
// Synthetic addresses only.
describe('statesForZip', () => {
  it('names the state for a prefix, edge prefixes included', () => {
    expect(statesForZip('30043')).toEqual(['GA']);
    expect(statesForZip('39901')).toEqual(['GA']);
    expect(statesForZip('10001')).toEqual(['NY']);
    expect(statesForZip('00501')).toEqual(['NY']);
    expect(statesForZip('05501')).toEqual(['MA']);
    expect(statesForZip('20101')).toEqual(['VA']);
    expect(statesForZip('20001')).toEqual(['DC']);
    expect(statesForZip('73301')).toEqual(['TX']);
    expect(statesForZip('88510')).toEqual(['TX']);
    expect(statesForZip('96910')).toEqual(['GU', 'MP', 'AS']);
    expect(statesForZip('99501')).toEqual(['AK']);
  });

  it("is null for a prefix it doesn't know", () => {
    expect(statesForZip('00012')).toBeNull();
    expect(statesForZip('42801')).toBeNull();
    expect(statesForZip('abc12')).toBeNull();
  });
});

describe('zipStateWarning', () => {
  it('says nothing for a match, an unfinished ZIP or no state', () => {
    expect(zipStateWarning('30043', 'GA')).toBeUndefined();
    expect(zipStateWarning('30043-1234', 'ga')).toBeUndefined();
    expect(zipStateWarning('300', 'GA')).toBeUndefined();
    expect(zipStateWarning('30043', '')).toBeUndefined();
  });

  it('names the state the ZIP belongs to on a mismatch', () => {
    expect(zipStateWarning('10001', 'GA')).toBe(
      'ZIP code 10001 is usually in NY, not GA. Check the state and ZIP code.',
    );
  });

  it("says it can't verify a prefix no US ZIP code has, 00000 among them", () => {
    expect(zipStateWarning('42801', 'KY')).toBe(
      "We can't verify ZIP code 42801: no US ZIP code starts with 428. Check the ZIP code.",
    );
    expect(zipStateWarning('00000', 'GA')).toBe(
      "We can't verify ZIP code 00000: no US ZIP code starts with 000. Check the ZIP code.",
    );
  });
});

describe('zipStateCheck (R03: the API refuses it)', () => {
  it('names the kind of problem beside its words', () => {
    expect(zipStateCheck('30043', 'GA')).toBeUndefined();
    expect(zipStateCheck('10001', 'ga')).toEqual({
      code: 'ZIP_STATE_MISMATCH',
      message: 'ZIP code 10001 is usually in NY, not GA. Check the state and ZIP code.',
    });
    expect(zipStateCheck('42801', 'KY')?.code).toBe('ZIP_UNVERIFIED');
    expect(zipStateCheck('abc', 'GA')).toBeUndefined();
  });
});

describe('clientFormIssues (Clients Review 3 R03: Add, Edit and its unsaved-changes Save)', () => {
  const form = (state: string, postalCode: string) =>
    clientFormIssues({
      accountType: 'INDIVIDUAL',
      email: 'zip@example.test',
      phone: '(404) 555-0100',
      profile: { address: { line1: '1 Fake St', city: 'Atlanta', state, postalCode } },
    });

  it('refuses a ZIP of another state and one no US ZIP code has, on the ZIP field', () => {
    expect(form('GA', '10001')).toEqual([
      {
        path: ['profile', 'address', 'postalCode'],
        message: 'ZIP code 10001 is usually in NY, not GA. Check the state and ZIP code.',
      },
    ]);
    expect(form('GA', '00000')).toEqual([
      {
        path: ['profile', 'address', 'postalCode'],
        message:
          "We can't verify ZIP code 00000: no US ZIP code starts with 000. Check the ZIP code.",
      },
    ]);
  });

  it('leaves an address this edit does not change alone, so a phone or name still saves', () => {
    const saved = { line1: '1 Fake St', city: 'Atlanta', state: 'GA', postalCode: '10001' };
    const edit = (address: typeof saved) =>
      clientFormIssues({
        accountType: 'INDIVIDUAL',
        email: 'zip@example.test',
        phone: '(404) 555-0100',
        profile: { address: { ...address, unchanged: true } },
      });
    expect(edit(saved)).toEqual([]);
    // What the record must hold is still asked for.
    expect(edit({ ...saved, postalCode: '' }).map((i) => i.path.at(-1))).toEqual(['postalCode']);
  });

  it('takes a matching ZIP with its leading zeros or ZIP+4', () => {
    expect(form('GA', '30301')).toEqual([]);
    expect(form('GA', '30301-1234')).toEqual([]);
    expect(form('NY', '00501')).toEqual([]);
    expect(form('MA', '01001')).toEqual([]);
  });

  it('keeps the 5-digit rule first: one problem per field', () => {
    expect(form('GA', '3030')).toEqual([
      { path: ['profile', 'address', 'postalCode'], message: 'Enter a 5-digit ZIP code' },
    ]);
  });
});
