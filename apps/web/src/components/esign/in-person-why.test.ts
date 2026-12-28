import type { EsignRecipient, EsignRequestDetail } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { inPersonWhy } from './in-person-why';

// FS-C06 / FS-D01: why in-person signing can't start now. Synthetic names only.
type Signer = Pick<EsignRecipient, 'name' | 'status' | 'delivery'>;
const signer = (
  name: string,
  status: Signer['status'],
  delivery: Signer['delivery'] = 'IN_PERSON',
) => ({ id: name, kind: 'SIGNER', name, status, delivery }) as unknown as EsignRecipient;
const request = (
  status: EsignRequestDetail['status'],
  recipients: EsignRecipient[],
  allowed = true,
) =>
  ({
    status,
    recipients,
    allowedActions: allowed ? ['START_IN_PERSON'] : [],
  }) as unknown as EsignRequestDetail;

describe('inPersonWhy', () => {
  it('is null when someone can sign in person now, or no one signs in person', () => {
    expect(inPersonWhy(request('SENT', [signer('Fake Taylor', 'SENT')]))).toBeNull();
    expect(inPersonWhy(request('SENT', [signer('Fake Jamie', 'SENT', 'EMAIL')], false))).toBeNull();
  });

  it('says why before sending, before approval and once closed', () => {
    const one = [signer('Fake Taylor', 'WAITING')];
    expect(inPersonWhy(request('DRAFT', one, false))).toMatch(/^Send this request first/);
    expect(inPersonWhy(request('NEEDS_APPROVAL', one, false))).toMatch(/needs approval first/);
    expect(inPersonWhy(request('COMPLETED', one, false))).toBe('Everyone has signed this request.');
    expect(inPersonWhy(request('VOIDED', one, false))).toBe('This request was voided.');
    expect(inPersonWhy(request('EXPIRED', one, false))).toBe('This request expired.');
    expect(inPersonWhy(request('DECLINED', one, false))).toMatch(/declined/);
  });

  it('says who must wait, who finished, and when the caller may not start it', () => {
    const waiting = [signer('Fake Taylor', 'WAITING'), signer('Fake Morgan', 'WAITING')];
    expect(inPersonWhy(request('PARTIALLY_SIGNED', waiting))).toBe(
      'Fake Taylor and Fake Morgan sign in person after the earlier signers finish.',
    );
    expect(inPersonWhy(request('SENT', [signer('Fake Taylor', 'WAITING')]))).toBe(
      'Fake Taylor signs in person after the earlier signers finish.',
    );
    expect(inPersonWhy(request('PARTIALLY_SIGNED', [signer('Fake Taylor', 'SIGNED')]))).toBe(
      'Everyone signing in person has finished.',
    );
    expect(inPersonWhy(request('SENT', [signer('Fake Taylor', 'SENT')], false))).toMatch(
      /^Only staff who can change this request/,
    );
  });
});
