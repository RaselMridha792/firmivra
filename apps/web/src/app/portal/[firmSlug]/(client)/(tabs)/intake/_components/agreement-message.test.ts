import { describe, expect, it } from 'vitest';
import { AGREEMENT_NOT_LOADED, agreementMessage } from './agreement-message';

describe('agreementMessage (#74 review)', () => {
  it("shows couldn't be loaded until the agreement loads, then clears it", () => {
    expect(agreementMessage(AGREEMENT_NOT_LOADED, false)).toBe(AGREEMENT_NOT_LOADED);
    expect(agreementMessage(AGREEMENT_NOT_LOADED, true)).toBe('');
  });

  it('keeps any other message once the agreement is loaded', () => {
    expect(agreementMessage('Please type your full name to sign.', true)).toBe(
      'Please type your full name to sign.',
    );
    expect(agreementMessage('', true)).toBe('');
  });
});
