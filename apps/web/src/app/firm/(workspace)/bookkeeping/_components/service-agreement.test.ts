import type { BookkeepingAgreementDelivery, BookkeepingServiceAgreement } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { deliverySteps, signatureState } from './service-agreement';

const agreement = (
  currentVersion: number,
  signedVersion: number | null,
): BookkeepingServiceAgreement => ({
  agreementId: '0199c0f0-b904-7000-8000-000000000001',
  scope: 'SERVICE',
  title: 'Bookkeeping Service Agreement',
  currentVersion,
  effectiveDate: null,
  archived: false,
  signed:
    signedVersion === null
      ? null
      : {
          version: signedVersion,
          signedAt: '2026-09-03T15:00:00.000Z',
          signerName: 'Fake Signer',
          via: 'PORTAL',
        },
});

const delivery = (
  change: Partial<BookkeepingAgreementDelivery> = {},
  docs: Partial<BookkeepingAgreementDelivery['documents']> = {},
): BookkeepingAgreementDelivery => ({
  termsId: '0199c0f0-b900-7000-8000-000000000001',
  termsVersion: 1,
  termsStatus: 'DRAFT',
  sentAt: null,
  ...change,
  documents: {
    agreement: null,
    signedAgreement: null,
    esignRequest: null,
    signedAt: null,
    ...docs,
  },
});
const esign = (
  status: NonNullable<BookkeepingAgreementDelivery['documents']['esignRequest']>['status'],
) => ({
  esignRequest: { id: '0199c0f0-b905-7000-8000-000000000001', title: 'Terms', status },
});
const done = (d: BookkeepingAgreementDelivery) =>
  Object.fromEntries(deliverySteps(d).steps.map((s) => [s.key, s.done]));

describe('signatureState (Flow-N5)', () => {
  it('says not signed, signed, or signed an older version', () => {
    expect(signatureState(agreement(1, null))).toEqual({ label: 'Not signed', tone: 'warning' });
    expect(signatureState(agreement(2, 2))).toEqual({ label: 'Signed', tone: 'success' });
    expect(signatureState(agreement(2, 1))).toEqual({
      label: 'Signed version 1; version 2 is current',
      tone: 'warning',
    });
  });
});

describe('deliverySteps (Flow-N6)', () => {
  it('a draft is prepared only', () => {
    expect(done(delivery())).toEqual({ prepared: true, sent: false, signed: false });
  });

  it('sent, then signed with the uploaded signed copy (no Viewed step without e-signature)', () => {
    const sentAt = '2026-09-04T10:00:00.000Z';
    expect(done(delivery({ termsStatus: 'SENT', sentAt }))).toEqual({
      prepared: true,
      sent: true,
      signed: false,
    });
    const signed = deliverySteps(
      delivery(
        { termsStatus: 'ACTIVE', sentAt },
        {
          signedAgreement: { id: '0199c0f0-b901-7000-8000-000000000001', name: 'Signed.pdf' },
          signedAt: sentAt,
        },
      ),
    );
    expect(signed.steps.map((s) => s.key)).toEqual(['prepared', 'sent', 'signed']);
    expect(signed.steps.every((s) => s.done)).toBe(true);
    expect(signed.steps.find((s) => s.key === 'sent')?.at).toBe(sentAt);
  });

  it('follows the e-signature request: viewed, completed, or a problem', () => {
    expect(done(delivery({}, esign('NEEDS_APPROVAL')))).toEqual({
      prepared: true,
      sent: false,
      viewed: false,
      signed: false,
    });
    expect(done(delivery({ termsStatus: 'SENT' }, esign('VIEWED')))).toEqual({
      prepared: true,
      sent: true,
      viewed: true,
      signed: false,
    });
    expect(done(delivery({ termsStatus: 'SENT' }, esign('COMPLETED')))).toMatchObject({
      viewed: true,
      signed: true,
    });
    expect(deliverySteps(delivery({ termsStatus: 'SENT' }, esign('DECLINED'))).problem).toBe(
      'The client declined the e-signature request.',
    );
    expect(deliverySteps(delivery({ termsStatus: 'SENT' }, esign('SENT'))).problem).toBeNull();
  });
});
