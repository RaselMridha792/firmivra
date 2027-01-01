import { describe, expect, it } from 'vitest';
import {
  createAdminIntegrationsClient,
  createRequest,
  INTEGRATION_REQUEST_STATUS_LABELS,
  integrationRequestReference,
  isIntegrationRequestNoticeStatus,
  IntegrationRequestStatus,
  ListAdminIntegrationRequestsQuery,
  UpdateAdminIntegrationRequest,
} from '../../src/index.js';

// Integrations Review 3 (R07, B02, O13): the Super Admin's Integration Requests contract.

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

const client = (fn: typeof fetch) =>
  createAdminIntegrationsClient(createRequest({ baseUrl: '/api/v1', fetch: fn }));
const id = '01a1e79c-4d2b-7c10-8a11-000000000001';

describe('integration requests contract', () => {
  it('gives the reference the firm quotes, and a label for every status', () => {
    expect(integrationRequestReference(id)).toBe('IR-01A1E79C');
    for (const status of IntegrationRequestStatus.options)
      expect(INTEGRATION_REQUEST_STATUS_LABELS[status]).toBeTruthy();
  });

  it('tells the firm only on Under Review, Available or Declined (R07, O13)', () => {
    const told = IntegrationRequestStatus.options.filter(isIntegrationRequestNoticeStatus);
    expect(told).toHaveLength(3);
    expect(told).toEqual(expect.arrayContaining(['REVIEWING', 'AVAILABLE', 'DECLINED']));
  });

  it('checks the list filters', () => {
    expect(ListAdminIntegrationRequestsQuery.parse({})).toMatchObject({ page: 1, pageSize: 25 });
    expect(ListAdminIntegrationRequestsQuery.safeParse({ status: 'DONE' }).success).toBe(false);
    expect(ListAdminIntegrationRequestsQuery.safeParse({ firm: 'acme' }).success).toBe(false);
    expect(ListAdminIntegrationRequestsQuery.safeParse({ pageSize: '101' }).success).toBe(false);
    expect(ListAdminIntegrationRequestsQuery.safeParse({ other: 'x' }).success).toBe(false);
  });

  it('needs a status or a note, clears the note with null, and takes nothing else', () => {
    expect(UpdateAdminIntegrationRequest.safeParse({}).success).toBe(false);
    expect(UpdateAdminIntegrationRequest.parse({ status: 'PLANNED' })).toEqual({
      status: 'PLANNED',
    });
    expect(UpdateAdminIntegrationRequest.parse({ internalNote: null })).toEqual({
      internalNote: null,
    });
    expect(
      UpdateAdminIntegrationRequest.safeParse({ internalNote: 'x'.repeat(2001) }).success,
    ).toBe(false);
    expect(UpdateAdminIntegrationRequest.safeParse({ status: 'NEW', businessId: id }).success).toBe(
      false,
    );
  });

  it('calls the admin routes', async () => {
    const { fn, calls } = fakeFetch({ items: [], total: 0, page: 1, pageSize: 25 });
    await client(fn).listRequests({ status: 'REVIEWING', search: 'IR-01A1E79C' });
    expect(calls[0]?.url).toContain('/api/v1/admin/integrations/requests?');
    expect(calls[0]?.url).toContain('status=REVIEWING');
    await client(fn)
      .getRequest(id)
      .catch(() => undefined);
    expect(calls[1]?.url).toBe(`/api/v1/admin/integrations/requests/${id}`);
    await client(fn)
      .updateRequest(id, { status: 'AVAILABLE' })
      .catch(() => undefined);
    expect(calls[2]).toMatchObject({ method: 'PATCH', body: { status: 'AVAILABLE' } });
  });
});
