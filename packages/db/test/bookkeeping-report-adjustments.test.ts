// Bookkeeping Review 3, Flow-N1 and Flow-N10 (approved by Rasel Dec 17 on team issue #65): a
// report's preparer note and its balanced draft adjustments, kept apart from the source.
// Isolation between firms and the rules of migration bookkeeping_report_adjustments. Runs as the
// app role under RLS. Synthetic data only.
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
let eng: string;
let otherEng: string;
let rent: string;
let supplies: string;
let otherCat: string;
const A = () => db.forBusiness(f.firmA);
let n = 0;

const report = async (status?: 'IN_PROGRESS') => {
  const r = await A().bookkeepingReport.create({
    data: {
      businessId: f.firmA,
      engagementId: eng,
      reportType: 'PROFIT_LOSS',
      periodLabel: `Adjusted period ${++n}`,
    },
  });
  return status ? A().bookkeepingReport.update({ where: { id: r.id }, data: { status } }) : r;
};
const adjust = (reportId: string, data: Record<string, unknown> = {}) =>
  A().bookkeepingReportAdjustment.create({
    data: {
      businessId: f.firmA,
      engagementId: eng,
      reportId,
      debitCategoryId: rent,
      creditCategoryId: supplies,
      amountCents: 12_500n,
      reason: 'Fake: rent was booked as supplies',
      createdByUserId: f.memberA,
      ...data,
    },
  });
const voidIt = (id: string) =>
  A().bookkeepingReportAdjustment.update({
    where: { id },
    data: { voidedAt: new Date(), voidedByUserId: f.memberA },
  });
const document = (businessId: string, clientId: string, engagementId: string) =>
  runInScope(owner, { kind: 'business', businessId }, (tx) =>
    tx.document.create({
      data: {
        businessId,
        clientId,
        engagementId,
        direction: 'INTERNAL',
        fileName: 'evidence.pdf',
        contentType: 'application/pdf',
        sizeBytes: 100,
        sha256: 'e'.repeat(64),
        s3Key: `tenant/${businessId}/documents/${Math.random().toString(36).slice(2)}`,
      },
    }),
  );

beforeAll(async () => {
  f = await createTwoFirms(owner, 'n10adj');
  eng = await createEngagement(owner, f.firmA, f.clientA);
  otherEng = await createEngagement(owner, f.firmA, f.clientA);
  for (const e of [eng, otherEng]) {
    await A().bookkeepingProfile.create({ data: { businessId: f.firmA, engagementId: e } });
  }
  const cat = (engagementId: string, name: string) =>
    A().bookkeepingCategory.create({
      data: { businessId: f.firmA, engagementId, name, type: 'EXPENSE' },
    });
  rent = (await cat(eng, 'Rent')).id;
  supplies = (await cat(eng, 'Office Supplies')).id;
  otherCat = (await cat(otherEng, 'Rent')).id;
});

describe('isolation', () => {
  it("another firm sees no adjustment and cannot add one to firm A's report", async () => {
    const r = await report('IN_PROGRESS');
    await adjust(r.id);
    const B = db.forBusiness(f.firmB);
    expect(await B.bookkeepingReportAdjustment.findMany()).toEqual([]);
    expect(
      await failure(
        B.bookkeepingReportAdjustment.create({
          data: {
            businessId: f.firmB,
            engagementId: eng,
            reportId: r.id,
            debitCategoryId: rent,
            creditCategoryId: supplies,
            amountCents: 100n,
            reason: 'x',
            createdByUserId: f.memberB,
          },
        }),
      ),
    ).toMatch(/foreign key|row-level security|report's client/i);
  });
});

describe('preparer note', () => {
  it("is the preparer's own note, at most 2,000 characters", async () => {
    const r = await report();
    const noted = await A().bookkeepingReport.update({
      where: { id: r.id },
      data: { preparerNote: 'Fake: December rent was entered twice.' },
    });
    expect(noted).toMatchObject({
      preparerNote: 'Fake: December rent was entered twice.',
      reviewNote: null,
    });
    expect(
      await failure(
        A().bookkeepingReport.update({
          where: { id: r.id },
          data: { preparerNote: 'x'.repeat(2001) },
        }),
      ),
    ).toMatch(/check constraint/i);
  });
});

describe('adjustments', () => {
  it("are balanced: a positive amount between two of the same client's categories, with a reason", async () => {
    const r = await report('IN_PROGRESS');
    const a = await adjust(r.id);
    expect(a).toMatchObject({ amountCents: 12_500n, voidedAt: null, voidedByUserId: null });
    for (const data of [
      { amountCents: 0n },
      { amountCents: -5n },
      { creditCategoryId: rent },
      { reason: '  ' },
      { reason: 'x'.repeat(1001) },
    ]) {
      expect(await failure(adjust(r.id, data))).toMatch(/check constraint/i);
    }
    // Another client's category, or another client's engagement, is refused.
    expect(await failure(adjust(r.id, { debitCategoryId: otherCat }))).toMatch(/foreign key/i);
    expect(
      await failure(
        adjust(r.id, {
          engagementId: otherEng,
          debitCategoryId: otherCat,
          creditCategoryId: otherCat,
        }),
      ),
    ).toMatch(/check constraint|client/i);
  });

  it("keep evidence from the client's own documents only", async () => {
    const r = await report('IN_PROGRESS');
    const own = await document(f.firmA, f.clientA, eng);
    await expect(adjust(r.id, { documentId: own.id })).resolves.toMatchObject({
      documentId: own.id,
    });
    const other = await document(f.firmA, f.clientA, otherEng);
    expect(await failure(adjust(r.id, { documentId: other.id }))).toMatch(/foreign key/i);
  });

  it('are added and voided only while the report is in progress, and never change otherwise', async () => {
    const notStarted = await report();
    expect(await failure(adjust(notStarted.id))).toMatch(/only while it is in progress/);

    const r = await report('IN_PROGRESS');
    const a = await adjust(r.id);
    const b = await adjust(r.id, { amountCents: 300n });
    expect(
      await failure(
        A().bookkeepingReportAdjustment.update({ where: { id: a.id }, data: { amountCents: 1n } }),
      ),
    ).toMatch(/never changes/);
    expect(
      await failure(
        A().bookkeepingReportAdjustment.update({ where: { id: a.id }, data: { reason: 'Other' } }),
      ),
    ).toMatch(/never changes/);
    expect(
      await failure(
        A().bookkeepingReportAdjustment.update({
          where: { id: a.id },
          data: { voidedAt: new Date() },
        }),
      ),
    ).toMatch(/check constraint/i);
    const voided = await voidIt(a.id);
    expect(voided.voidedAt).not.toBeNull();
    expect(voided.voidedByUserId).toBe(f.memberA);
    expect(
      await failure(
        A().bookkeepingReportAdjustment.update({
          where: { id: a.id },
          data: { voidedAt: null, voidedByUserId: null },
        }),
      ),
    ).toMatch(/stays voided/);

    // In review: fixed.
    await A().bookkeepingReport.update({
      where: { id: r.id },
      data: { status: 'IN_REVIEW', generatedAt: new Date(), generatedByUserId: f.memberA },
    });
    expect(await failure(adjust(r.id))).toMatch(/only while it is in progress/);
    expect(await failure(voidIt(b.id))).toMatch(/only while it is in progress/);
    // Sent back: in progress again, so it can change.
    await A().bookkeepingReport.update({ where: { id: r.id }, data: { status: 'IN_PROGRESS' } });
    await expect(voidIt(b.id)).resolves.toMatchObject({ voidedByUserId: f.memberA });
  });

  it('are never deleted by the app', async () => {
    const r = await report('IN_PROGRESS');
    const a = await adjust(r.id);
    expect(await failure(A().bookkeepingReportAdjustment.delete({ where: { id: a.id } }))).toMatch(
      /permission denied/i,
    );
  });
});
