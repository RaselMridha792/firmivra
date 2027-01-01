import { describe, expect, it } from 'vitest';
import {
  canSeeFullTaxId,
  ClientRecord,
  createClientsClient,
  createRequest,
  createTaxReturnWorkspaceClient,
  formatTaxId,
  FIRM_ROLES,
  RevealedTaxId,
  RevealTaxIdRequest,
  TAX_ID_FULL_VIEW_ROLES,
} from '../../src/index.js';

// Tax Returns F31/F32 (Octavia's answer, Dec 16): the Owner, an Admin and a Tax Preparer may see a
// full SSN or EIN, one view at a time; every other role sees the last 4. Synthetic numbers only.

function fakeFetch(body: unknown) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      body: init.body === undefined ? undefined : JSON.parse(init.body as string),
    });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const id = '0199b6a0-0000-7000-8000-000000000001';

describe('who may see a full SSN or EIN', () => {
  it('the Owner, an Admin and a Tax Preparer; no other role', () => {
    expect([...TAX_ID_FULL_VIEW_ROLES]).toEqual(['OWNER', 'ADMIN', 'TAX_PREPARER']);
    expect(FIRM_ROLES.filter(canSeeFullTaxId)).toEqual(['OWNER', 'ADMIN', 'TAX_PREPARER']);
    for (const role of ['CLIENT', 'SUPER_ADMIN', '', null, undefined]) {
      expect(canSeeFullTaxId(role)).toBe(false);
    }
  });
});

describe('formatTaxId', () => {
  it('writes an SSN as 3-2-4 and an EIN as 2-7', () => {
    expect(formatTaxId('ssn', '900001234')).toBe('900-00-1234');
    expect(formatTaxId('ein', '900001234')).toBe('90-0001234');
  });

  it('leaves anything but 9 digits as it is', () => {
    expect(formatTaxId('ssn', '1234')).toBe('1234');
    expect(formatTaxId('ein', '90-0001234')).toBe('90-0001234');
  });
});

describe('the reveal contract', () => {
  it('asks for an SSN or an EIN only, and answers 9 digits', () => {
    expect(RevealTaxIdRequest.safeParse({ field: 'ssn' }).success).toBe(true);
    expect(RevealTaxIdRequest.safeParse({ field: 'itin' }).success).toBe(false);
    expect(RevealTaxIdRequest.safeParse({ field: 'ssn', extra: 1 }).success).toBe(false);
    expect(RevealedTaxId.safeParse({ field: 'ein', value: '900001234' }).success).toBe(true);
    expect(RevealedTaxId.safeParse({ field: 'ein', value: '90-0001234' }).success).toBe(false);
  });

  it('a record from an older API, without the flag, still parses (not allowed)', () => {
    const shape = ClientRecord.shape.taxIdFullViewAllowed;
    expect(shape.parse(undefined)).toBeUndefined();
    expect(shape.parse(true)).toBe(true);
  });

  it("calls the client's and the return's reveal routes", async () => {
    const { fn, calls } = fakeFetch({ field: 'ssn', value: '900001234' });
    const request = createRequest({ baseUrl: '/api/v1', fetch: fn });
    await expect(createClientsClient(request).revealTaxId(id, { field: 'ssn' })).resolves.toEqual({
      field: 'ssn',
      value: '900001234',
    });
    const ein = fakeFetch({ field: 'ein', value: '900005678' });
    await createTaxReturnWorkspaceClient(
      createRequest({ baseUrl: '/api/v1', fetch: ein.fn }),
    ).revealBusinessEin(id);
    expect([...calls, ...ein.calls]).toEqual([
      {
        url: `/api/v1/business/clients/${id}/tax-ids/reveal`,
        method: 'POST',
        body: { field: 'ssn' },
      },
      { url: `/api/v1/business/tax-returns/${id}/business-ein/reveal`, method: 'POST', body: {} },
    ]);
    await expect(
      createClientsClient(request).revealTaxId(id, { field: 'itin' as 'ssn' }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(calls).toHaveLength(1);
  });
});
