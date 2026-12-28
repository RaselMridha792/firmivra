import { describe, expect, it } from 'vitest';
import { ESIGN_EMAIL_PURPOSES, EsignDeliveryReport } from '../../src/esign/index.js';

// FS-014: the per-recipient delivery contract.
const ID = '0199b6a1-0000-7000-8000-0000000000d1';
const AT = '2026-12-27T10:00:00.000Z';
const row = {
  recipientId: ID,
  name: 'Fake Signer',
  delivery: 'EMAIL',
  emails: [
    {
      id: ID,
      purpose: 'esign.request',
      status: 'FAILED',
      attempts: 5,
      createdAt: AT,
      sentAt: null,
    },
  ],
  emailOpenedAt: null,
  openedAt: null,
  viewedAt: null,
  canRetry: true,
};

describe('EsignDeliveryReport', () => {
  it('accepts a recipient with a failed invitation', () => {
    expect(
      EsignDeliveryReport.parse({ readReceipts: true, recipients: [row] }).recipients[0]?.canRetry,
    ).toBe(true);
  });

  it('refuses an unknown email status, a negative try count and a bad date', () => {
    const email = row.emails[0]!;
    for (const bad of [{ status: 'BOUNCED' }, { attempts: -1 }, { createdAt: 'yesterday' }]) {
      const emails = [{ ...email, ...bad }];
      expect(
        EsignDeliveryReport.safeParse({ readReceipts: true, recipients: [{ ...row, emails }] })
          .success,
      ).toBe(false);
    }
  });

  it('has words for every recipient email the outbox sends', () => {
    for (const key of ['esign.request', 'esign.reminder', 'esign.expiring', 'esign.code']) {
      expect(ESIGN_EMAIL_PURPOSES[key]).toBeTruthy();
    }
  });
});
