import { OutboundExclusion } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { cannotReceive, unfilledIn } from './invoice-message-text';

describe('the invoice message’s words (Templates M07)', () => {
  it('says why this client cannot receive it, for every reason', () => {
    expect(cannotReceive('NO_PORTAL_ACCESS', 'EMAIL')).toBe(
      'This client has no portal login yet. Invite them first.',
    );
    expect(cannotReceive('PROVIDER_UNAVAILABLE', 'PORTAL')).toBe(
      'Portal messages are turned off in Messages Settings.',
    );
    for (const reason of OutboundExclusion.options)
      for (const channel of ['EMAIL', 'PORTAL'] as const)
        expect(cannotReceive(reason, channel)).toMatch(/\.$/);
  });

  it('finds the template’s fields still in the subject, until they are replaced', () => {
    expect(unfilledIn('Your [Tax Year] invoice', ['Tax Year', 'Filing Status'])).toEqual([
      'Tax Year',
    ]);
    expect(unfilledIn('Your [tax year] invoice', ['Tax Year'])).toEqual(['Tax Year']);
    expect(unfilledIn('Your 2026 invoice', ['Tax Year'])).toEqual([]);
  });
});
