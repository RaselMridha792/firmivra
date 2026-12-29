import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFUND_POLICY } from '../app/firm/(legal)/_components/refund-policy';
import { COMPANY, LEGAL_PATHS } from './company';

describe('legal links (FIR-70 H14)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('serves Terms, Privacy and Refund on the firm workspace host', () => {
    vi.stubEnv('APP_BASE_URL', 'https://app.example.test');
    expect(LEGAL_PATHS).toEqual({ privacy: '/privacy', terms: '/terms', refund: '/refund' });
    expect(COMPANY.termsUrl).toBe('https://app.example.test/terms');
    expect(COMPANY.privacyUrl).toBe('https://app.example.test/privacy');
    expect(COMPANY.refundUrl).toBe('https://app.example.test/refund');
  });

  it('keeps the draft Refund Policy marked as a draft, with unique section ids', () => {
    expect(REFUND_POLICY.effective).toBe('Draft, not yet in effect');
    const ids = REFUND_POLICY.sections.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(REFUND_POLICY.sections.at(-1)?.blocks).toContainEqual({ kind: 'contact' });
  });
});
