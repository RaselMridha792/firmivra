// Bookkeeping Review 3, Flow-N11, option B (approved by Rasel Dec 17 on team issue #65): a Custom
// report's definition, and the client's documents attached to a report as evidence. Isolation
// between firms and the rules of migration bookkeeping_report_evidence. Runs as the app role under
// RLS. Synthetic data only.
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
const A = () => db.forBusiness(f.firmA);
let n = 0;

const report = async (status?: 'IN_PROGRESS') => {
  const r = await A().bookkeepingReport.create({
    data: {
      businessId: f.firmA,
      engagementId: eng,
      reportType: 'GENERAL_LEDGER',
      periodLabel: `Evidence period ${++n}`,
    },
  });
  return status ? A().bookkeepingReport.update({ where: { id: r.id }, data: { status } }) : r;
};
const document = (engagementId: string) =>
  runInScope(owner, { kind: 'business', businessId: f.firmA }, (tx) =>
    tx.document.create({
      data: {
        businessId: f.firmA,
        clientId: f.clientA,
        engagementId,
        direction: 'INTERNAL',
        fileName: 'bank-statement.pdf',
        contentType: 'application/pdf',
        sizeBytes: 100,
        sha256: 'f'.repeat(64),
        s3Key: `tenant/${f.firmA}/documents/${Math.random().toString(36).slice(2)}`,
      },
    }),
  );
const attach = (reportId: string, documentId: string, data: Record<string, unknown> = {}) =>
  A().bookkeepingReportEvidence.create({
    data: {
      businessId: f.firmA,
      engagementId: eng,
      reportId,
      documentId,
      note: 'Fake: the statement shows the refund',
      createdByUserId: f.memberA,
      ...data,
    },
  });

beforeAll(async () => {
  f = await createTwoFirms(owner, 'n11ev');
  eng = await createEngagement(owner, f.firmA, f.clientA);
  otherEng = await createEngagement(owner, f.firmA, f.clientA);
  for (const e of [eng, otherEng]) {
    await A().bookkeepingProfile.create({ data: { businessId: f.firmA, engagementId: e } });
  }
});

describe('isolation', () => {
  it("another firm sees no evidence and cannot attach any to firm A's report", async () => {
    const r = await report('IN_PROGRESS');
    const doc = await document(eng);
    await attach(r.id, doc.id);
    const B = db.forBusiness(f.firmB);
    expect(await B.bookkeepingReportEvidence.findMany()).toEqual([]);
    expect(
      await failure(
        B.bookkeepingReportEvidence.create({
          data: {
            businessId: f.firmB,
            engagementId: eng,
            reportId: r.id,
            documentId: doc.id,
            createdByUserId: f.memberB,
          },
        }),
      ),
    ).toMatch(/foreign key|row-level security|report's client/i);
  });
});

describe('custom definition', () => {
  it('is only on a Custom report, and is an object', async () => {
    const custom = await A().bookkeepingReport.create({
      data: {
        businessId: f.firmA,
        engagementId: eng,
        reportType: 'CUSTOM',
        customName: 'Fake: Software spend',
        periodLabel: `Evidence period ${++n}`,
        customDefinition: {
          sections: ['EXPENSES'],
          filters: { accountIds: [], categoryIds: [] },
        },
      },
    });
    expect(custom.customDefinition).toEqual({
      sections: ['EXPENSES'],
      filters: { accountIds: [], categoryIds: [] },
    });
    expect(
      await failure(
        A().bookkeepingReport.update({
          where: { id: custom.id },
          data: { customDefinition: ['EXPENSES'] },
        }),
      ),
    ).toMatch(/check constraint/i);
    const ledger = await report();
    expect(
      await failure(
        A().bookkeepingReport.update({
          where: { id: ledger.id },
          data: { customDefinition: { sections: ['INCOME'] } },
        }),
      ),
    ).toMatch(/check constraint/i);
  });
});

describe('evidence', () => {
  it("is one of the client's own documents, once per report, with a short note", async () => {
    const r = await report('IN_PROGRESS');
    const own = await document(eng);
    await expect(attach(r.id, own.id)).resolves.toMatchObject({ documentId: own.id });
    expect(await failure(attach(r.id, own.id))).toMatch(/unique constraint/i);

    // Another engagement's document: refused by the key, or as the report's client.
    const other = await document(otherEng);
    expect(await failure(attach(r.id, other.id))).toMatch(/foreign key/i);
    expect(await failure(attach(r.id, other.id, { engagementId: otherEng }))).toMatch(
      /report's client/,
    );

    const second = await document(eng);
    for (const note of ['  ', 'x'.repeat(1001)]) {
      expect(await failure(attach(r.id, second.id, { note }))).toMatch(/check constraint/i);
    }
    await expect(attach(r.id, second.id, { note: null })).resolves.toMatchObject({ note: null });
  });

  it('changes only while the report is in progress, and only its note', async () => {
    const doc = await document(eng);
    const notStarted = await report();
    expect(await failure(attach(notStarted.id, doc.id))).toMatch(/only while the report is in/);

    const r = await report('IN_PROGRESS');
    const e = await attach(r.id, doc.id);
    await expect(
      A().bookkeepingReportEvidence.update({ where: { id: e.id }, data: { note: 'Fake: page 2' } }),
    ).resolves.toMatchObject({ note: 'Fake: page 2' });
    const another = await document(eng);
    expect(
      await failure(
        A().bookkeepingReportEvidence.update({
          where: { id: e.id },
          data: { documentId: another.id },
        }),
      ),
    ).toMatch(/only the note/);

    // In review: fixed.
    await A().bookkeepingReport.update({
      where: { id: r.id },
      data: { status: 'IN_REVIEW', generatedAt: new Date(), generatedByUserId: f.memberA },
    });
    expect(await failure(attach(r.id, another.id))).toMatch(/only while the report is in/);
    expect(
      await failure(
        A().bookkeepingReportEvidence.update({ where: { id: e.id }, data: { note: 'Other' } }),
      ),
    ).toMatch(/only while the report is in/);
    expect(await failure(A().bookkeepingReportEvidence.delete({ where: { id: e.id } }))).toMatch(
      /only while the report is in/,
    );

    // Sent back: in progress again, so it can be removed.
    await A().bookkeepingReport.update({ where: { id: r.id }, data: { status: 'IN_PROGRESS' } });
    await A().bookkeepingReportEvidence.delete({ where: { id: e.id } });
    expect(await A().bookkeepingReportEvidence.findMany({ where: { reportId: r.id } })).toEqual([]);
  });

  it('keeps its document: a delete is refused while it is attached', async () => {
    const r = await report('IN_PROGRESS');
    const doc = await document(eng);
    await attach(r.id, doc.id);
    expect(
      await failure(
        runInScope(owner, { kind: 'business', businessId: f.firmA }, (tx) =>
          tx.document.delete({ where: { id: doc.id } }),
        ),
      ),
    ).toMatch(/foreign key/i);
  });

  it('goes with its report when the owner removes the report', async () => {
    const r = await report('IN_PROGRESS');
    const doc = await document(eng);
    await attach(r.id, doc.id);
    await runInScope(owner, { kind: 'business', businessId: f.firmA }, (tx) =>
      tx.bookkeepingReport.delete({ where: { id: r.id } }),
    );
    expect(await A().bookkeepingReportEvidence.findMany({ where: { reportId: r.id } })).toEqual([]);
  });
});
