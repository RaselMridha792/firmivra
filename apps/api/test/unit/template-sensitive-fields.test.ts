// R3-R09: Staff are not offered the sensitive merge fields, so they may not add one to a template;
// one an Owner or Admin already put there may stay while Staff edit the rest.
import { describe, expect, it } from 'vitest';
import type { ClientsActor } from '../../src/clients/clients.service.js';
import { BUILT_IN_FIELDS } from '../../src/templates/merge-fields.js';
import { checkSensitiveFields, visibleTo } from '../../src/templates/templates.common.js';

const actor = (role: 'OWNER' | 'ADMIN' | 'STAFF') =>
  ({ userId: 'user-1', role }) as unknown as ClientsActor;
const code = (run: () => void) => {
  try {
    run();
    return null;
  } catch (e) {
    return (e as { getResponse(): { code: string } }).getResponse().code;
  }
};
const sensitive = BUILT_IN_FIELDS.filter((f) => f.sensitive).map((f) => f.key);

describe('checkSensitiveFields', () => {
  it('covers the money and tax fields only', () => {
    expect(sensitive).toEqual(
      expect.arrayContaining(['Balance Due', 'Payment Link', 'Payment Status', 'Filing Status']),
    );
    expect(sensitive).not.toContain('Client First Name');
  });

  it('refuses Staff adding any of them, in any case and any part', () => {
    for (const field of sensitive) {
      expect(code(() => checkSensitiveFields(actor('STAFF'), [`<p>[${field}]</p>`]))).toBe(
        'SENSITIVE_FIELD_NOT_ALLOWED',
      );
    }
    expect(
      code(() =>
        checkSensitiveFields(actor('STAFF'), [`Due [${sensitive[0]!.toLowerCase()}]`, null]),
      ),
    ).toBe('SENSITIVE_FIELD_NOT_ALLOWED');
  });

  it('lets Owner and Admin add them, and Staff use the ordinary fields', () => {
    for (const role of ['OWNER', 'ADMIN'] as const) {
      expect(code(() => checkSensitiveFields(actor(role), [`[${sensitive[0]}]`]))).toBeNull();
    }
    expect(
      code(() => checkSensitiveFields(actor('STAFF'), ['Hello [Client First Name], [Firm Name]'])),
    ).toBeNull();
  });

  it('keeps one already there, but not a second one', () => {
    const before = [`<p>[${sensitive[0]}]</p>`];
    expect(
      code(() => checkSensitiveFields(actor('STAFF'), [`<p>Now: [${sensitive[0]}]</p>`], before)),
    ).toBeNull();
    expect(
      code(() =>
        checkSensitiveFields(actor('STAFF'), [`[${sensitive[0]}] [${sensitive[1]}]`], before),
      ),
    ).toBe('SENSITIVE_FIELD_NOT_ALLOWED');
  });
});

describe('visibleTo', () => {
  it('Owner and Admin see every template; Staff their own, the team’s and those shared with them', () => {
    expect(visibleTo(actor('OWNER'))).toEqual({});
    expect(visibleTo(actor('ADMIN'))).toEqual({});
    expect(visibleTo(actor('STAFF'))).toEqual({
      OR: [
        { ownerUserId: 'user-1' },
        { access: 'TEAM' },
        { access: 'SELECTED', shares: { some: { userId: 'user-1' } } },
      ],
    });
  });
});
