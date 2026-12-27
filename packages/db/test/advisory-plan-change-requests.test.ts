// Business Advisory Review 3 (advisory_plan_change_requests_and_document): the client's change
// requests on a sent plan version (firm-only rows; only the resolution is set, once) and the plan
// document (an object, no EIN).
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { r39Fixtures } from './r39-fixtures.js';

const { A, B, as, setup, close, outcome } = r39Fixtures(inject('dbUrls'));
let ac = '';
let plan = '';
const ask = (data: object = {}) =>
  as(A).advisoryPlanChangeRequest.create({
    data: {
      businessId: A.id,
      planId: plan,
      versionNo: 1,
      requestedByUserId: A.owner,
      comment: 'Please move the hiring goal to Q3.',
      ...data,
    } as never,
  });

beforeAll(async () => {
  await setup('BUSINESS_DEVELOPMENT');
  ac = (await as(A).advisoryClient.create({ data: { businessId: A.id, clientId: A.client } })).id;
  plan = (
    await as(A).advisoryPlan.create({
      data: {
        businessId: A.id,
        advisoryClientId: ac,
        name: '2026 Growth Plan',
        targetYear: 2026,
        createdByUserId: A.owner,
      },
    })
  ).id;
});
afterAll(close);

describe('row-level security', () => {
  it("hides another firm's requests and refuses a request on another firm's plan", async () => {
    expect(await outcome(ask())).toBe('ok');
    expect(await as(B).advisoryPlanChangeRequest.findMany()).toEqual([]);
    const cross = as(B).advisoryPlanChangeRequest.create({
      data: {
        businessId: B.id,
        planId: plan,
        versionNo: 1,
        requestedByUserId: B.owner,
        comment: 'X',
      },
    });
    expect(await outcome(cross)).toMatch(/Foreign key/);
  });
});

describe('change requests', () => {
  it('need a version and a comment; the resolution comes with who and when', async () => {
    expect(await outcome(ask({ versionNo: 0 }))).toMatch(/change_requests_values/);
    expect(await outcome(ask({ comment: '' }))).toMatch(/change_requests_values/);
    expect(await outcome(ask({ status: 'RESOLVED' }))).toMatch(/change_requests_values/);
  });

  it('only the resolution is set, once, and a request is never deleted', async () => {
    const row = await ask();
    const set = (data: object) =>
      outcome(as(A).advisoryPlanChangeRequest.update({ where: { id: row.id }, data }));
    expect(await set({ comment: 'changed' })).toMatch(/PLAN_CHANGE_REQUEST_FROZEN/);
    expect(await set({ status: 'RESOLVED' })).toMatch(/change_requests_values/);
    const done = { status: 'RESOLVED', resolvedAt: new Date(), resolvedByUserId: A.owner };
    expect(await set(done)).toBe('ok');
    expect(await set({ status: 'OPEN', resolvedAt: null, resolvedByUserId: null })).toMatch(
      /PLAN_CHANGE_REQUEST_FROZEN/,
    );
    expect(
      await outcome(as(A).advisoryPlanChangeRequest.delete({ where: { id: row.id } })),
    ).toMatch(/permission denied/);
  });
});

describe('plan document', () => {
  it('is an object, never carries an EIN, and the new status can be set', async () => {
    const set = (data: object) =>
      outcome(as(A).advisoryPlan.update({ where: { id: plan }, data: data as never }));
    expect(await set({ document: { pages: [{ sections: ['executive-summary'] }] } })).toBe('ok');
    expect(await set({ document: ['not', 'an', 'object'] })).toMatch(/advisory_plans_document/);
    expect(await set({ document: { registration: { ein: '12-3456789' } } })).toMatch(
      /advisory_plans_document/,
    );
    expect(await set({ status: 'CHANGES_REQUESTED' })).toBe('ok');
  });
});
