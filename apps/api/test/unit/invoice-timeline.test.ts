// Invoices Review 3 R07: the timeline never shows a whole address, and an email copy reads
// Queued, Sent, Failed or Not emailed.
import { describe, expect, it } from 'vitest';
import { emailOutcome, maskAddress } from '../../src/payments/invoices/invoice-timeline.js';

describe('maskAddress', () => {
  it('keeps the first letter and the domain', () => {
    expect(maskAddress('jamie.sample@example.test')).toBe('j•••@example.test');
    expect(maskAddress('a@b.test')).toBe('a•••@b.test');
  });

  it('gives nothing away for a value that is not an address', () => {
    expect(maskAddress('not-an-address')).toBe('•••');
    expect(maskAddress('@example.test')).toBe('•••');
  });
});

describe('emailOutcome', () => {
  it('reads the outbox status as Queued, Sent, Failed or Not emailed', () => {
    expect(emailOutcome('QUEUED')).toBe('QUEUED');
    expect(emailOutcome('SENT')).toBe('SENT');
    expect(emailOutcome('FAILED')).toBe('FAILED');
    expect(emailOutcome('SKIPPED')).toBe('NOT_EMAILED');
  });

  it('never says delivered', () => {
    for (const status of ['QUEUED', 'SENT', 'FAILED', 'SKIPPED', 'DELIVERED'])
      expect(emailOutcome(status)).not.toBe('DELIVERED');
  });
});
