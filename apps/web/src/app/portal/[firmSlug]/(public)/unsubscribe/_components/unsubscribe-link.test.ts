import { describe, expect, it } from 'vitest';
import { linkFits, unsubscribeToken } from './unsubscribe-link';

const TOKEN =
  '0199c0f0-0000-7000-8000-000000000001.1b4e28ba-2fa1-41d2-883f-0016d3cca4271b4e28ba-2fa1-41d2-883f-0016d3cca427';

describe('R3-R05 unsubscribe link', () => {
  it('reads the token from the fragment only when it is a real token', () => {
    expect(unsubscribeToken(`#token=${TOKEN}`)).toBe(TOKEN);
    expect(unsubscribeToken(`token=${TOKEN}`)).toBe(TOKEN);
    expect(unsubscribeToken('')).toBeNull();
    expect(unsubscribeToken('#token=')).toBeNull();
    expect(unsubscribeToken('#token=../../admin')).toBeNull();
    expect(unsubscribeToken('#other=1')).toBeNull();
  });

  it('opens a link only on its own firm’s portal', () => {
    const info = { expiresAt: '2027-01-27T00:00:00.000Z', firmSlug: 'lvp' };
    expect(linkFits(info, 'lvp')).toBe(true);
    expect(linkFits(info, 'other-firm')).toBe(false);
  });
});
