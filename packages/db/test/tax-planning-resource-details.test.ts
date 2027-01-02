// FIR-100 (migration fir100_kept_names_type_templates_resources): a planning resource's tax year,
// jurisdiction, source, review date and approval. Empty until staff fill them; the approver is the
// firm's own member, kept with the time. Runs as the app role under RLS. Synthetic.
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Prisma } from '../src/generated/prisma/client.js';
import { r39Fixtures } from './r39-fixtures.js';

const { A, B, as, setup, close, outcome } = r39Fixtures(inject('dbUrls'));
type Details = Partial<Prisma.TaxPlanningResourceUncheckedCreateInput>;
const resource = (data: Details = {}) =>
  as(A).taxPlanningResource.create({
    data: {
      businessId: A.id,
      title: 'Retirement limits',
      category: 'Guides',
      kind: 'GUIDE',
      ...data,
    },
  });
const approval = (approvedByUserId = A.owner) => ({ approvedAt: new Date(), approvedByUserId });

beforeAll(() => setup());
afterAll(close);

describe("a planning resource's details", () => {
  it('are all empty until they are filled in', async () => {
    const row = await resource();
    expect(row).toMatchObject({
      taxYear: null,
      jurisdiction: null,
      source: null,
      reviewedOn: null,
      approvedAt: null,
      approvedByUserId: null,
    });
    const details = {
      taxYear: 2026,
      jurisdiction: 'FEDERAL',
      source: 'IRS Publication 560',
      reviewedOn: new Date('2026-12-15'),
      ...approval(),
    };
    const saved = await as(A).taxPlanningResource.update({ where: { id: row.id }, data: details });
    expect(saved).toMatchObject(details);
  });

  it('stay within their limits', async () => {
    for (const data of [
      { taxYear: 2000 },
      { taxYear: 2100 },
      { jurisdiction: 'GA' },
      { source: 'x'.repeat(500) },
    ]) {
      expect(await outcome(resource(data)), JSON.stringify(data)).toBe('ok');
    }
    for (const data of [
      { taxYear: 1999 },
      { taxYear: 2101 },
      { jurisdiction: '' },
      { jurisdiction: 'ga' },
      { jurisdiction: 'Georgia' },
      // The federal level has one spelling, "FEDERAL".
      { jurisdiction: 'US' },
      { jurisdiction: 'federal' },
      { source: 'x'.repeat(501) },
    ]) {
      expect(await outcome(resource(data)), JSON.stringify(data).slice(0, 60)).toMatch(
        /tax_planning_resources_details/,
      );
    }
  });

  it('name the approver and the time together, or neither', async () => {
    const { approvedAt, approvedByUserId } = approval();
    expect(await outcome(resource({ approvedAt }))).toMatch(/tax_planning_resources_details/);
    expect(await outcome(resource({ approvedByUserId }))).toMatch(/tax_planning_resources_details/);
    const row = await resource({ approvedAt, approvedByUserId });
    // Taking the approval back clears both.
    const clear = (data: Details) =>
      as(A).taxPlanningResource.update({ where: { id: row.id }, data });
    expect(await outcome(clear({ approvedAt: null }))).toMatch(/tax_planning_resources_details/);
    expect(await clear({ approvedAt: null, approvedByUserId: null })).toMatchObject({
      approvedAt: null,
      approvedByUserId: null,
    });
  });

  it("refuse another firm's member as the approver", async () => {
    expect(await outcome(resource(approval(B.owner)))).toMatch(/Foreign key/);
  });
});

describe('isolation', () => {
  it("firm B neither sees nor changes firm A's details", async () => {
    const row = await resource({ taxYear: 2026, source: 'Firm A research', ...approval() });
    const b = as(B).taxPlanningResource;
    expect(await b.findMany()).toEqual([]);
    expect((await b.updateMany({ data: { source: 'Changed' } })).count).toBe(0);
    expect(await as(A).taxPlanningResource.findUniqueOrThrow({ where: { id: row.id } })).toEqual(
      row,
    );
  });
});
