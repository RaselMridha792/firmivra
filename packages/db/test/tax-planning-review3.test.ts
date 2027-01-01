// Tax Planning Review 3 (Dec 23, the lead's approval; migration
// tax_planning_goals_sharing_approval_method): a plan's custom goals (R13), a plan file shared with
// the client (R04) and how a manual approval reached the firm (R11-R12). Runs as the app role under
// RLS; the migration's own statement as the owner.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { runInScope } from '../src/client.js';
import {
  connect,
  createEngagement,
  createTwoFirms,
  failure,
  type TwoFirms,
} from './r38-helpers.js';

const { owner, db } = connect(inject('dbUrls'));
let f: TwoFirms;
const A = () => db.forBusiness(f.firmA);
const B = () => db.forBusiness(f.firmB);
const plan = (data: Record<string, unknown> = {}) =>
  A().taxPlan.create({
    data: {
      businessId: f.firmA,
      clientId: f.clientA,
      name: 'Plan (fake)',
      planYear: 2027,
      ...data,
    },
  });
const setGoals = (id: string, customGoals: string[]) =>
  A().taxPlan.update({ where: { id }, data: { customGoals } });
const version = (planId: string, n: number) =>
  A().taxPlanVersion.create({
    data: {
      businessId: f.firmA,
      planId,
      version: n,
      event: 'SENT',
      taxYear: 2027,
      snapshot: { strategies: [] },
    },
  });
const approval = (planId: string, data: Record<string, unknown> = {}) =>
  A().taxPlanApproval.create({
    data: {
      businessId: f.firmA,
      clientId: f.clientA,
      planId,
      version: 1,
      method: 'MANUAL',
      manualMethod: 'EMAIL',
      approvedOn: new Date('2026-11-01'),
      note: 'Approved in writing (fake).',
      recordedByUserId: f.memberA,
      ...data,
    },
  });
async function documentOf(clientId: string) {
  const engagementId = await createEngagement(owner, f.firmA, clientId, 'ANNUAL_TAX');
  return runInScope(
    owner,
    { kind: 'business', businessId: f.firmA },
    async (tx) =>
      (
        await tx.document.create({
          data: {
            businessId: f.firmA,
            clientId,
            engagementId,
            direction: 'FIRM_TO_CLIENT',
            fileName: 'plan notes.pdf',
            contentType: 'application/pdf',
            sizeBytes: 100,
            sha256: 'e'.repeat(64),
            s3Key: `tenant/${f.firmA}/documents/${randomUUID()}`,
          },
        })
      ).id,
  );
}

beforeAll(async () => {
  f = await createTwoFirms(owner, 'tpr3');
});

describe('tax_plans.custom_goals (R13)', () => {
  it('starts empty, and the migration fills it from other_goal', async () => {
    const none = await plan();
    expect(none.customGoals).toEqual([]);
    const p = await plan({ goals: ['OTHER'], otherGoal: 'Buy a boat (fake)' });
    expect(p.customGoals).toEqual([]);
    // The migration's own statement, on rows made before it.
    await runInScope(
      owner,
      { kind: 'business', businessId: f.firmA },
      (tx) =>
        tx.$executeRaw`UPDATE tax_plans SET custom_goals = ARRAY[other_goal]
        WHERE business_id = ${f.firmA}::uuid AND other_goal IS NOT NULL`,
    );
    const rows = await A().taxPlan.findMany({
      where: { id: { in: [none.id, p.id] } },
      select: { id: true, otherGoal: true, customGoals: true },
    });
    expect(rows.find((r) => r.id === p.id)).toMatchObject({
      otherGoal: 'Buy a boat (fake)',
      customGoals: ['Buy a boat (fake)'],
    });
    expect(rows.find((r) => r.id === none.id)?.customGoals).toEqual([]);
  });

  it('takes up to 20 goals of 1 to 200 characters', async () => {
    const p = await plan();
    const twenty = Array.from({ length: 20 }, (_, i) => `Goal ${i + 1} (fake)`);
    await expect(setGoals(p.id, twenty)).resolves.toMatchObject({ customGoals: twenty });
    await expect(setGoals(p.id, ['x', 'y'.repeat(200)])).resolves.toBeTruthy();
    for (const bad of [
      [...twenty, 'Goal 21 (fake)'],
      [''],
      ['Retire early (fake)', '   '],
      ['z'.repeat(201)],
    ]) {
      expect(await failure(setGoals(p.id, bad)), JSON.stringify(bad).slice(0, 60)).toMatch(
        /tax_plans_custom_goals/,
      );
    }
    // A missing goal in the list (only raw SQL can send one).
    expect(
      await failure(
        runInScope(
          owner,
          { kind: 'business', businessId: f.firmA },
          (tx) =>
            tx.$executeRaw`UPDATE tax_plans SET custom_goals = ARRAY['Save more (fake)', NULL]
            WHERE id = ${p.id}::uuid`,
        ),
      ),
    ).toMatch(/tax_plans_custom_goals/);
    // Nothing a refused change wrote.
    const kept = await A().taxPlan.findUniqueOrThrow({ where: { id: p.id } });
    expect(kept.customGoals).toEqual(['x', 'y'.repeat(200)]);
  });

  it('refuses the same goal twice, whatever its case or the spaces around it', async () => {
    const p = await plan();
    for (const bad of [
      ['Buy a home (fake)', 'Buy a home (fake)'],
      ['Buy a home (fake)', 'BUY A HOME (FAKE)'],
      ['Buy a home (fake)', 'Sell the shop (fake)', '  buy a home (fake) '],
    ]) {
      expect(await failure(setGoals(p.id, bad)), JSON.stringify(bad)).toMatch(
        /tax_plans_custom_goals/,
      );
    }
    // Another plan may have the same goal.
    const other = await plan({ name: 'Other plan (fake)' });
    await expect(setGoals(p.id, ['Buy a home (fake)'])).resolves.toBeTruthy();
    await expect(setGoals(other.id, ['Buy a home (fake)'])).resolves.toBeTruthy();
  });

  it('stays as it is on a closed plan, and other_goal keeps its own rule', async () => {
    const p = await plan({ customGoals: ['Retire early (fake)'] });
    // The two columns are independent: custom goals need no OTHER goal, other_goal still does.
    expect(p).toMatchObject({ goals: [], otherGoal: null, customGoals: ['Retire early (fake)'] });
    expect(
      await failure(A().taxPlan.update({ where: { id: p.id }, data: { otherGoal: 'Alone' } })),
    ).toMatch(/tax_plans_shape/);
    await A().taxPlan.update({ where: { id: p.id }, data: { status: 'CLOSED' } });
    expect(await failure(setGoals(p.id, ['Changed (fake)']))).toMatch(/closed plan/);
  });

  it("another firm never reads or changes a plan's goals", async () => {
    const p = await plan({ customGoals: ['Only firm A (fake)'] });
    expect(await B().taxPlan.findMany({ where: { id: p.id } })).toEqual([]);
    const changed = await B().taxPlan.updateMany({
      where: { id: p.id },
      data: { customGoals: ['Firm B was here'] },
    });
    expect(changed.count).toBe(0);
    const kept = await A().taxPlan.findUniqueOrThrow({ where: { id: p.id } });
    expect(kept.customGoals).toEqual(['Only firm A (fake)']);
  });
});

describe('tax_plan_documents.shared_with_client (R04)', () => {
  it('is off until staff share the file, and only in its own firm', async () => {
    const p = await plan();
    const row = await A().taxPlanDocument.create({
      data: { businessId: f.firmA, planId: p.id, documentId: await documentOf(f.clientA) },
    });
    expect(row.sharedWithClient).toBe(false);
    const shared = await A().taxPlanDocument.update({
      where: { id: row.id },
      data: { sharedWithClient: true },
    });
    expect(shared.sharedWithClient).toBe(true);
    const another = await A().taxPlanDocument.create({
      data: {
        businessId: f.firmA,
        planId: p.id,
        documentId: await documentOf(f.clientA),
        sharedWithClient: true,
      },
    });
    expect(another.sharedWithClient).toBe(true);
    expect(await B().taxPlanDocument.findMany()).toEqual([]);
    const changed = await B().taxPlanDocument.updateMany({
      where: { id: row.id },
      data: { sharedWithClient: false },
    });
    expect(changed.count).toBe(0);
  });
});

describe('tax_plan_approvals.manual_method (R11-R12)', () => {
  it('goes with a manual approval, and only with it', async () => {
    const p = await plan();
    const methods = ['EMAIL', 'PHONE', 'IN_PERSON', 'SIGNED_DOCUMENT', 'OTHER'] as const;
    for (const [i, manualMethod] of methods.entries()) {
      await version(p.id, i + 1);
      await expect(approval(p.id, { version: i + 1, manualMethod })).resolves.toMatchObject({
        method: 'MANUAL',
        manualMethod,
      });
    }
    await version(p.id, 6);
    // A manual approval without its method, with it left out or null.
    expect(await failure(approval(p.id, { version: 6, manualMethod: null }))).toMatch(
      /tax_plan_approvals_manual_method/,
    );
    expect(await failure(approval(p.id, { version: 6, manualMethod: undefined }))).toMatch(
      /tax_plan_approvals_manual_method/,
    );
    // A portal approval has none.
    const portal = { version: 6, method: 'PORTAL', note: null, recordedByUserId: null };
    expect(await failure(approval(p.id, { ...portal, manualMethod: 'EMAIL' }))).toMatch(
      /tax_plan_approvals_manual_method/,
    );
    await expect(approval(p.id, { ...portal, manualMethod: null })).resolves.toMatchObject({
      method: 'PORTAL',
      manualMethod: null,
    });
    // Not one of the five.
    expect(await failure(approval(p.id, { version: 6, manualMethod: 'FAX' }))).not.toBe('');
    // Still insert-only for the app, and another firm sees none.
    expect(
      await failure(
        A().taxPlanApproval.updateMany({
          where: { planId: p.id },
          data: { manualMethod: 'OTHER' },
        }),
      ),
    ).toMatch(/permission denied/);
    expect(await B().taxPlanApproval.findMany()).toEqual([]);
  });
});
