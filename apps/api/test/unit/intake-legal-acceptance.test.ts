// Appointments Review 4 (R10): a lead's unsigned submit (the service's client agreement is off)
// still keeps the lead's acceptance of the firm's current Terms and Privacy.
import type { TxClient } from '@firmivra/db';
import { describe, expect, it } from 'vitest';
import type { AuditService } from '../../src/audit/audit.service.js';
import { IntakeSignaturesService } from '../../src/agreements/intake-signatures.service.js';
import { requestContext, type RequestStore } from '../../src/common/request-context.js';

const firm = 'firm-1';
const submissionId = 'submission-1';
const store: RequestStore = { requestId: 'req-1', ip: '203.0.113.5', userAgent: 'R10 browser/1.0' };

/** A transaction holding the firm's latest Terms and Privacy (either may be missing). */
function fakeTx(docs: { TERMS?: number; PRIVACY?: number }) {
  const rows: Record<string, unknown>[] = [];
  const tx = {
    firmLegalDocument: {
      findFirst: ({ where }: { where: { businessId: string; kind: 'TERMS' | 'PRIVACY' } }) => {
        const version = where.businessId === firm ? docs[where.kind] : undefined;
        return Promise.resolve(version ? { id: `${where.kind}-${version}`, version } : null);
      },
    },
    intakeLegalAcceptance: {
      createMany: ({ data }: { data: Record<string, unknown>[] }) => {
        rows.push(...data);
        return Promise.resolve({ count: data.length });
      },
    },
  };
  return { tx: tx as unknown as TxClient, rows };
}

const service = new IntakeSignaturesService({} as AuditService);
const accept = (tx: TxClient, accepted: { termsVersion: number; privacyVersion: number } | null) =>
  requestContext.run(store, () =>
    service.acceptLegal(tx, { businessId: firm, submissionId, accepted }),
  );

describe('IntakeSignaturesService.acceptLegal', () => {
  it('a firm with Terms and Privacy: missing is 400 and nothing is written', async () => {
    const { tx, rows } = fakeTx({ TERMS: 2, PRIVACY: 1 });
    await expect(accept(tx, null)).rejects.toMatchObject({
      status: 400,
      response: { code: 'VALIDATION_FAILED' },
    });
    expect(rows).toEqual([]);
  });

  it('older versions are 409 TERMS_OUTDATED and nothing is written', async () => {
    const { tx, rows } = fakeTx({ TERMS: 2, PRIVACY: 1 });
    for (const stale of [
      { termsVersion: 1, privacyVersion: 1 },
      { termsVersion: 2, privacyVersion: 2 },
    ]) {
      await expect(accept(tx, stale)).rejects.toMatchObject({
        status: 409,
        response: { code: 'TERMS_OUTDATED' },
      });
    }
    expect(rows).toEqual([]);
  });

  it('the current versions write one row each, with the IP and browser', async () => {
    const { tx, rows } = fakeTx({ TERMS: 2, PRIVACY: 1 });
    await accept(tx, { termsVersion: 2, privacyVersion: 1 });
    expect(rows).toEqual([
      {
        businessId: firm,
        submissionId,
        legalDocumentId: 'TERMS-2',
        ip: '203.0.113.5',
        userAgent: 'R10 browser/1.0',
      },
      {
        businessId: firm,
        submissionId,
        legalDocumentId: 'PRIVACY-1',
        ip: '203.0.113.5',
        userAgent: 'R10 browser/1.0',
      },
    ]);
  });

  it('a firm without both published asks for nothing, and refuses an acceptance sent anyway', async () => {
    for (const docs of [{}, { TERMS: 1 }, { PRIVACY: 1 }]) {
      const { tx, rows } = fakeTx(docs);
      await expect(accept(tx, null)).resolves.toBeUndefined();
      await expect(accept(tx, { termsVersion: 1, privacyVersion: 1 })).rejects.toMatchObject({
        status: 400,
        response: { code: 'VALIDATION_FAILED' },
      });
      expect(rows).toEqual([]);
    }
  });
});
