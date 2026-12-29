// Bookkeeping (R38 Bookkeeping API): bookkeeping clients and their connections, accounts, periods
// with their close steps, reconciliations and reports. Each world has its own records on client
// X's Bookkeeping engagement (the `workspace` record).
import { createHash, randomUUID } from 'node:crypto';
import type { CaseModule, RecordDef } from '../world.js';

/** A body id the suite replaces with the case's record (bodyIds). */
const ISO_PLACEHOLDER = randomUUID();

const BASE = '/api/v1/business/bookkeeping';

/** Each period needs its own dates: a client has one period per start and end. */
let month = 0;
const nextMonth = () => {
  month += 1;
  const m = String((month % 12) + 1).padStart(2, '0');
  const y = 2030 + Math.floor(month / 12);
  const last = new Date(Date.UTC(y, Number(m), 0)).getUTCDate();
  return {
    periodStart: new Date(`${y}-${m}-01T00:00:00.000Z`),
    periodEnd: new Date(`${y}-${m}-${last}T00:00:00.000Z`),
    label: `Fake period ${month}`,
  };
};

type PeriodState = 'IN_PROGRESS' | 'READY_FOR_REVIEW' | 'APPROVED';

const period = (state: PeriodState, stepsDone: boolean): RecordDef => ({
  clientPrivate: true,
  async create({ tx, businessId, owner, get }) {
    const stamp = new Date('2030-01-01T00:00:00.000Z');
    await get('bookkeepingClient');
    const row = await tx.bookkeepingPeriod.create({
      data: {
        businessId,
        engagementId: await get('workspace'),
        status: state,
        ...nextMonth(),
        ...(state === 'IN_PROGRESS' ? {} : { readyForReviewAt: stamp, readyForReviewBy: owner.id }),
        ...(state === 'APPROVED' ? { approvedAt: stamp, approvedBy: owner.id } : {}),
      },
    });
    await tx.bookkeepingCloseItem.create({
      data: {
        businessId,
        periodId: row.id,
        itemKey: 'categorization',
        label: 'Fake categorization',
        required: true,
        position: 0,
        ...(stepsDone ? { completedAt: stamp, completedByUserId: owner.id } : {}),
      },
    });
    return row.id;
  },
});

const account = (name: string): RecordDef => ({
  clientPrivate: true,
  async create({ tx, businessId, get }) {
    await get('bookkeepingClient');
    return (
      await tx.bookkeepingAccount.create({
        data: {
          businessId,
          engagementId: await get('workspace'),
          name: `${name} ${randomUUID().slice(0, 6)}`,
          type: 'BANK',
          mask: '1234',
        },
      })
    ).id;
  },
});

const reconciliation = (state: 'IN_PROGRESS' | 'READY_FOR_REVIEW'): RecordDef => ({
  clientPrivate: true,
  async create({ tx, businessId, get }) {
    await get('bookkeepingClient');
    const accountRow = await tx.bookkeepingAccount.create({
      data: {
        businessId,
        engagementId: await get('workspace'),
        name: `Fake recon account ${randomUUID().slice(0, 6)}`,
        type: 'BANK',
      },
    });
    const row = await tx.bookkeepingReconciliation.create({
      data: {
        businessId,
        periodId: await get('bookkeepingPeriod'),
        accountId: accountRow.id,
        statementStart: new Date('2030-01-01T00:00:00.000Z'),
        statementEnd: new Date('2030-01-31T00:00:00.000Z'),
        beginningBalanceCents: 1000,
        endingBalanceCents: 5000,
        clearedBalanceCents: 5000,
        differenceCents: 0,
        // Review 2 (R01c): an approvable reconciliation has its statement.
        statementDocumentId: await get('workspaceDocument'),
        status: state,
        ...(state === 'READY_FOR_REVIEW' ? { readyForReviewAt: new Date() } : {}),
      },
    });
    return row.id;
  },
});

type ReportState = 'NOT_STARTED' | 'IN_PROGRESS' | 'IN_REVIEW' | 'APPROVED';
let reports = 0;

const report = (state: ReportState): RecordDef => ({
  clientPrivate: true,
  async create({ tx, businessId, owner, get }) {
    reports += 1;
    await get('bookkeepingClient');
    const stamp = new Date('2030-01-01T00:00:00.000Z');
    const row = await tx.bookkeepingReport.create({
      data: {
        businessId,
        engagementId: await get('workspace'),
        reportType: 'PROFIT_LOSS',
        periodLabel: `Fake report period ${reports}`,
        dueOn: new Date('2031-01-10T00:00:00.000Z'),
        status: state,
        ...(state === 'NOT_STARTED' ? {} : { generatedAt: stamp, generatedByUserId: owner.id }),
        ...(state === 'APPROVED' ? { reviewedAt: stamp, reviewedByUserId: owner.id } : {}),
      },
    });
    return row.id;
  },
});

export const records: CaseModule['records'] = {
  /** Client X is a bookkeeping client (monthly, on track, nothing connected). */
  bookkeepingClient: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.bookkeepingProfile.create({
        data: { businessId, engagementId: await get('workspace'), status: 'ON_TRACK' },
      });
      return row.id;
    },
  },
  /** A client that is not on bookkeeping yet, for adding. */
  /** SH9: a Bookkeeping service of Services & Pricing, chosen as a new client's plan. */
  bookkeepingCatalogService: {
    async create({ tx, businessId }) {
      return (
        await tx.service.create({
          data: {
            businessId,
            kind: 'BOOKKEEPING',
            name: `Fake bookkeeping plan ${randomUUID().slice(0, 8)}`,
          },
        })
      ).id;
    },
  },
  bookkeepingNewClient: {
    async create({ tx, businessId }) {
      return (
        await tx.client.create({
          data: {
            businessId,
            displayName: `Fake new bookkeeping client ${randomUUID().slice(0, 8)}`,
          },
        })
      ).id;
    },
  },
  /** A live QuickBooks connection of client X. */
  bookkeepingConnection: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      await get('bookkeepingClient');
      return (
        await tx.bookkeepingConnection.create({
          data: {
            businessId,
            engagementId: await get('workspace'),
            provider: 'quickbooks',
            providerCompanyId: `FAKE-${randomUUID().slice(0, 8)}`,
          },
        })
      ).id;
    },
  },
  /** An expired Xero connection of client X, for reconnecting. */
  bookkeepingConnectionExpired: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      await get('bookkeepingClient');
      return (
        await tx.bookkeepingConnection.create({
          data: {
            businessId,
            engagementId: await get('workspace'),
            provider: 'xero',
            providerCompanyId: `FAKE-${randomUUID().slice(0, 8)}`,
            status: 'EXPIRED',
          },
        })
      ).id;
    },
  },
  bookkeepingAccount: account('Fake checking'),
  bookkeepingPeriod: period('IN_PROGRESS', false),
  bookkeepingPeriodReady: period('READY_FOR_REVIEW', false),
  bookkeepingPeriodApproved: period('APPROVED', true),
  /** An optional step of the in-progress period. */
  bookkeepingCloseItem: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      return (
        await tx.bookkeepingCloseItem.create({
          data: {
            businessId,
            periodId: await get('bookkeepingPeriod'),
            itemKey: 'extra_step',
            label: 'Fake extra step',
            required: false,
            position: 99,
          },
        })
      ).id;
    },
  },
  bookkeepingReconciliation: reconciliation('IN_PROGRESS'),
  bookkeepingReconciliationReady: reconciliation('READY_FOR_REVIEW'),
  /** BK-R01: a reconciliation whose account has ledger lines, and one of its lines. */
  bookkeepingLedgerReconciliation: reconciliation('IN_PROGRESS'),
  bookkeepingReconLine: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const recon = await tx.bookkeepingReconciliation.findFirstOrThrow({
        where: { businessId, id: await get('bookkeepingLedgerReconciliation') },
        select: { accountId: true },
      });
      return (
        await tx.bookkeepingTransaction.create({
          data: {
            businessId,
            engagementId: await get('workspace'),
            accountId: recon.accountId,
            transactionDate: new Date('2030-01-15T00:00:00.000Z'),
            description: 'Fake reconciliation line',
            amountCents: 4000,
            direction: 'CREDIT',
            source: 'MANUAL',
          },
        })
      ).id;
    },
  },
  /** BK-T01 engines: a category of client X's, and a line of theirs to change. */
  bookkeepingTxnCategory: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      return (
        await tx.bookkeepingCategory.create({
          data: {
            businessId,
            engagementId: await get('workspace'),
            name: 'Fake office supplies',
            type: 'EXPENSE',
          },
        })
      ).id;
    },
  },
  /** A file of client X's on their Bookkeeping workspace, as a line's receipt. */
  bookkeepingReceipt: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const tag = randomUUID();
      return (
        await tx.document.create({
          data: {
            businessId,
            clientId: await get('client'),
            engagementId: await get('workspace'),
            direction: 'CLIENT_TO_FIRM',
            fileName: 'fake-receipt.pdf',
            contentType: 'application/pdf',
            sizeBytes: 100,
            sha256: createHash('sha256').update(tag).digest('hex'),
            s3Key: `tenant/${businessId}/iso/${tag}/fake-receipt.pdf`,
          },
        })
      ).id;
    },
  },
  /** Review 3 (Flow-N10): a second category of client X's, for a draft adjustment. */
  bookkeepingDraftCategory: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      return (
        await tx.bookkeepingCategory.create({
          data: {
            businessId,
            engagementId: await get('workspace'),
            name: 'Fake adjusted rent',
            type: 'EXPENSE',
          },
        })
      ).id;
    },
  },
  /** Review 3 (Flow-N10): a draft adjustment on client X's report in progress. */
  bookkeepingAdjustment: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const engagementId = await get('workspace');
      return (
        await tx.bookkeepingReportAdjustment.create({
          data: {
            businessId,
            engagementId,
            reportId: await get('bookkeepingReportStarted'),
            debitCategoryId: await get('bookkeepingTxnCategory'),
            creditCategoryId: await get('bookkeepingDraftCategory'),
            amountCents: 1_000n,
            reason: 'Fake reclass',
            createdByUserId: owner.id,
          },
        })
      ).id;
    },
  },
  /** Review 3 (Flow-N1): one of client X's files attached to their report in progress. */
  bookkeepingEvidence: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const tag = randomUUID();
      const engagementId = await get('workspace');
      const doc = await tx.document.create({
        data: {
          businessId,
          clientId: await get('client'),
          engagementId,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'fake-evidence.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: createHash('sha256').update(tag).digest('hex'),
          s3Key: `tenant/${businessId}/iso/${tag}/fake-evidence.pdf`,
        },
      });
      return (
        await tx.bookkeepingReportEvidence.create({
          data: {
            businessId,
            engagementId,
            reportId: await get('bookkeepingReportStarted'),
            documentId: doc.id,
            createdByUserId: owner.id,
          },
        })
      ).id;
    },
  },
  bookkeepingReport: report('NOT_STARTED'),
  bookkeepingReportStarted: report('IN_PROGRESS'),
  /** Review 3 (Flow-N11): client X's Custom report, not set up yet. */
  bookkeepingCustomReport: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      reports += 1;
      await get('bookkeepingClient');
      return (
        await tx.bookkeepingReport.create({
          data: {
            businessId,
            engagementId: await get('workspace'),
            reportType: 'CUSTOM',
            customName: `Fake custom report ${reports}`,
            periodLabel: `Fake report period ${reports}`,
          },
        })
      ).id;
    },
  },
  bookkeepingReportReview: report('IN_REVIEW'),
  bookkeepingReportApproved: report('APPROVED'),
  /** A report published for client X on their Bookkeeping workspace, to deliver against. */
  bookkeepingPublishedReport: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.engagementReport.create({
        data: {
          businessId,
          engagementId: await get('workspace'),
          kind: 'REPORT',
          title: 'Fake published report',
        },
      });
      await tx.engagementReport.update({
        where: { id: row.id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });
      return row.id;
    },
  },
};

const client = { id: 'bookkeepingClient' };
const line = { id: 'bookkeepingClient', txnId: 'bookkeepingReconLine' };
const connection = { id: 'bookkeepingConnection' };
const periodId = { id: 'bookkeepingPeriod' };
const recon = { id: 'bookkeepingReconciliation' };
const reportId = { id: 'bookkeepingReport' };

export const cases: CaseModule['cases'] = {
  // ---------- Bookkeeping clients ----------
  [`POST ${BASE}/clients`]: {
    params: {},
    bodyIds: {
      clientId: 'bookkeepingNewClient',
      catalogServiceId: 'bookkeepingCatalogService',
      assignedUserId: 'adminUser',
      reviewerUserId: 'adminUser',
    },
    body: { cadence: 'QUARTERLY' },
  },
  [`GET ${BASE}/clients/:id`]: { params: client },
  // BK-T01: the read side of the ledger.
  [`GET ${BASE}/clients/:id/transactions`]: { params: client },
  // Review 3 (Flow-N11): the read-only records the Refund and Settlement reports are made of.
  [`GET ${BASE}/clients/:id/refunds`]: { params: client },
  [`GET ${BASE}/clients/:id/settlements`]: { params: client },
  [`GET ${BASE}/clients/:id/categories`]: { params: client },
  // BK-T01 engines on one of client X's lines (4,000 cents, a credit).
  [`PATCH ${BASE}/clients/:id/transactions/:txnId/category`]: {
    params: line,
    bodyIds: { categoryId: 'bookkeepingTxnCategory' },
    body: {},
  },
  [`PUT ${BASE}/clients/:id/transactions/:txnId/split`]: {
    params: line,
    bodyIds: { 'parts.categoryId': 'bookkeepingTxnCategory' },
    body: {
      parts: [
        { categoryId: '', amountCents: 1_500 },
        { categoryId: '', amountCents: 2_500 },
      ],
    },
  },
  [`GET ${BASE}/clients/:id/transactions/:txnId/transfer-candidates`]: { params: line },
  // Found, but a line is not its own other side.
  [`POST ${BASE}/clients/:id/transactions/:txnId/transfer`]: {
    params: line,
    bodyIds: { pairId: 'bookkeepingReconLine' },
    body: {},
    expect: 409,
  },
  [`POST ${BASE}/clients/:id/transactions/:txnId/exclude`]: {
    params: line,
    body: { reason: 'Fake duplicate' },
  },
  [`POST ${BASE}/clients/:id/transactions/:txnId/include`]: { params: line, body: {} },
  [`PUT ${BASE}/clients/:id/transactions/:txnId/receipt`]: {
    params: line,
    bodyIds: { documentId: 'bookkeepingReceipt' },
    body: {},
  },
  [`POST ${BASE}/clients/:id/transactions/bulk`]: {
    params: client,
    bodyIds: { ids: 'bookkeepingReconLine', categoryId: 'bookkeepingTxnCategory' },
    body: { action: 'CATEGORIZE' },
  },
  [`PATCH ${BASE}/clients/:id`]: {
    params: client,
    bodyIds: { reviewerUserId: 'adminUser' },
    body: { alerts: { staleSync: false } },
  },
  [`POST ${BASE}/clients/:id/status`]: {
    params: client,
    body: { status: 'OVERDUE', reason: 'Fake reason' },
  },
  [`POST ${BASE}/clients/:id/pause`]: { params: client, body: { reason: 'Fake pause reason' } },
  // Not paused: found, then refused with a 409.
  [`POST ${BASE}/clients/:id/resume`]: { params: client, expect: 409 },
  [`POST ${BASE}/clients/:id/archive`]: { params: client },
  // Not archived: found, then refused with a 409.
  [`POST ${BASE}/clients/:id/restore`]: { params: client, expect: 409 },
  [`POST ${BASE}/clients/:id/assign`]: { params: client, bodyIds: { assignedUserId: 'adminUser' } },
  // Nothing connected: found, then refused with a 409.
  [`POST ${BASE}/clients/:id/sync`]: { params: client, expect: 409 },
  [`GET ${BASE}/clients/:id/activities`]: { params: client },
  [`POST ${BASE}/clients/:id/activities`]: {
    params: client,
    body: { kind: 'CONTACT', summary: 'Fake call with the client' },
  },

  // ---------- Connections and accounts ----------
  [`GET ${BASE}/clients/:id/connections`]: { params: client },
  [`POST ${BASE}/clients/:id/connections`]: {
    params: client,
    body: { provider: 'zoho_books', providerCompany: 'FAKE-ZOHO-1', companyName: 'Fake Co' },
  },
  [`PATCH ${BASE}/connections/:id`]: {
    params: connection,
    body: { companyName: 'Fake renamed Co' },
  },
  [`POST ${BASE}/connections/:id/disconnect`]: { params: connection },
  [`POST ${BASE}/connections/:id/reconnect`]: { params: { id: 'bookkeepingConnectionExpired' } },
  [`GET ${BASE}/connections/:id/syncs`]: { params: connection },
  [`GET ${BASE}/clients/:id/accounts`]: { params: client },
  [`POST ${BASE}/clients/:id/accounts`]: {
    params: client,
    body: { name: 'Fake new account', type: 'CREDIT_CARD', mask: '4321' },
  },
  [`PATCH ${BASE}/accounts/:id`]: {
    params: { id: 'bookkeepingAccount' },
    body: { name: 'Fake renamed account' },
  },

  // ---------- Periods and the close ----------
  [`GET ${BASE}/clients/:id/periods`]: { params: client },
  [`POST ${BASE}/clients/:id/periods`]: {
    params: client,
    body: { kind: 'MONTH', periodStart: '2035-03-01', periodEnd: '2035-03-31' },
  },
  // M11: the firm's own template, but an email one: found, then refused with a 409.
  [`POST ${BASE}/clients/:id/workflows`]: {
    params: client,
    bodyIds: { templateId: 'tpl' },
    body: { workflow: 'MONTHLY_CLOSE', steps: ['Fake step'], periodStart: '2036-03-01' },
    expect: 409,
  },
  [`GET ${BASE}/periods/:id`]: { params: periodId },
  [`PATCH ${BASE}/periods/:id`]: {
    params: periodId,
    body: { incomeCents: 10_000, expensesCents: 4_000 },
  },
  [`POST ${BASE}/periods/:id/start`]: { params: periodId, expect: 409 },
  [`POST ${BASE}/periods/:id/ready`]: { params: periodId },
  [`POST ${BASE}/periods/:id/send-back`]: {
    params: { id: 'bookkeepingPeriodReady' },
    body: { reason: 'Fake send-back reason' },
  },
  [`POST ${BASE}/periods/:id/approve`]: { params: { id: 'bookkeepingPeriodReady' } },
  [`POST ${BASE}/periods/:id/close`]: { params: { id: 'bookkeepingPeriodApproved' } },
  [`POST ${BASE}/periods/:id/reopen`]: {
    params: { id: 'bookkeepingPeriodApproved' },
    body: { reason: 'Fake reopen reason' },
  },
  [`PATCH ${BASE}/periods/:id/close-items/:itemId`]: {
    params: { id: 'bookkeepingPeriod', itemId: 'bookkeepingCloseItem' },
    body: { completed: true },
  },

  // ---------- Reconciliations ----------
  [`GET ${BASE}/periods/:id/reconciliations`]: { params: periodId },
  [`POST ${BASE}/periods/:id/reconciliations`]: {
    params: periodId,
    bodyIds: { accountId: 'bookkeepingAccount', statementDocumentId: 'workspaceDocument' },
    body: {
      statementStart: '2030-01-01',
      statementEnd: '2030-01-31',
      beginningBalanceCents: 1_000,
      endingBalanceCents: 5_000,
    },
  },
  [`GET ${BASE}/reconciliations/:id`]: { params: recon },
  [`PATCH ${BASE}/reconciliations/:id`]: {
    params: recon,
    bodyIds: { statementDocumentId: 'workspaceDocument' },
    body: { clearedBalanceCents: 4_000 },
  },
  // BK-R01: the lines a reconciliation clears.
  [`GET ${BASE}/reconciliations/:id/items`]: { params: recon },
  [`POST ${BASE}/reconciliations/:id/items`]: {
    params: { id: 'bookkeepingLedgerReconciliation' },
    bodyIds: { transactionIds: 'bookkeepingReconLine' },
    body: { cleared: true },
  },
  // Flow-N12: read the attached statement and propose its figures (nothing is saved). No file
  // store in tests: a found reconciliation's statement can't be fetched, so the firm's own get 503.
  [`POST ${BASE}/reconciliations/:id/statement/read`]: { params: recon, body: {}, expect: 503 },
  [`POST ${BASE}/reconciliations/:id/ready`]: { params: recon },
  // Review 3 (Flow-N4): another firm's member is never the reviewer.
  [`PUT ${BASE}/reconciliations/:id/review`]: {
    params: recon,
    body: { reviewRouting: 'ASSIGNED' },
    bodyIds: { reviewerUserId: 'adminUser' },
  },
  [`POST ${BASE}/reconciliations/:id/approve`]: {
    params: { id: 'bookkeepingReconciliationReady' },
  },
  [`POST ${BASE}/reconciliations/:id/reopen`]: {
    params: { id: 'bookkeepingReconciliationReady' },
    body: { reason: 'Fake reopen reason' },
  },

  // ---------- Reports ----------
  [`GET ${BASE}/clients/:id/reports`]: { params: client },
  [`POST ${BASE}/clients/:id/reports`]: {
    params: client,
    // Review 3 (Flow-N3): with the reviewer chosen at setup.
    bodyIds: { periodId: 'bookkeepingPeriod', reviewerUserId: 'adminUser' },
    body: {
      reportType: 'BALANCE_SHEET',
      periodLabel: 'Fake 2035 period',
      reviewRouting: 'ASSIGNED',
    },
  },
  [`GET ${BASE}/reports/:id`]: { params: reportId },
  // BK-RPT part 1: the figures, versions and a version's CSV (none generated yet: 404).
  [`GET ${BASE}/reports/:id/preview`]: { params: reportId },
  // Found, but the record has no period to cover.
  [`POST ${BASE}/reports/:id/generate`]: { params: reportId, body: {}, expect: 409 },
  [`GET ${BASE}/reports/:id/versions`]: { params: reportId },
  [`GET ${BASE}/reports/:id/versions/:version/csv`]: { params: reportId, expect: 404 },
  [`GET ${BASE}/reports/:id/versions/:version/xlsx`]: { params: reportId, expect: 404 },
  [`GET ${BASE}/reports/:id/versions/:version/pdf`]: { params: reportId, expect: 404 },
  [`PATCH ${BASE}/reports/:id`]: { params: reportId, body: { basis: 'CASH' } },
  [`POST ${BASE}/reports/:id/start`]: { params: reportId },
  [`POST ${BASE}/reports/:id/submit-review`]: { params: { id: 'bookkeepingReportStarted' } },
  // Review 3 (Flow-N1/N10): the report's draft. The fixture report has no period, so adding an
  // adjustment is 409 NOT_ADJUSTABLE for the firm's own people (and 404 for anyone else).
  [`GET ${BASE}/reports/:id/draft`]: { params: reportId },
  [`POST ${BASE}/reports/:id/adjustments`]: {
    params: { id: 'bookkeepingReportStarted' },
    body: { amountCents: 1000, reason: 'Fake reclass' },
    bodyIds: {
      debitCategoryId: 'bookkeepingTxnCategory',
      creditCategoryId: 'bookkeepingDraftCategory',
      documentId: 'bookkeepingReceipt',
    },
    expect: 409,
  },
  // Review 3 (Flow-N11): a Custom report's definition, filtered to client X's account and category.
  [`PUT ${BASE}/reports/:id/definition`]: {
    params: { id: 'bookkeepingCustomReport' },
    body: {
      name: 'Fake custom title',
      sections: ['INCOME', 'BY_ACCOUNT'],
      filters: { accountIds: [ISO_PLACEHOLDER], categoryIds: [ISO_PLACEHOLDER] },
    },
    bodyIds: {
      'filters.accountIds': 'bookkeepingAccount',
      'filters.categoryIds': 'bookkeepingTxnCategory',
    },
  },
  [`POST ${BASE}/reports/:id/adjustments/:adjustmentId/void`]: {
    params: { id: 'bookkeepingReportStarted', adjustmentId: 'bookkeepingAdjustment' },
  },
  [`POST ${BASE}/reports/:id/evidence`]: {
    params: { id: 'bookkeepingReportStarted' },
    bodyIds: { documentId: 'bookkeepingReceipt' },
  },
  [`DELETE ${BASE}/reports/:id/evidence/:evidenceId`]: {
    params: { id: 'bookkeepingReportStarted', evidenceId: 'bookkeepingEvidence' },
  },
  [`PUT ${BASE}/reports/:id/review`]: {
    params: reportId,
    body: { reviewRouting: 'ASSIGNED' },
    bodyIds: { reviewerUserId: 'adminUser' },
  },
  [`POST ${BASE}/reports/:id/send-back`]: {
    params: { id: 'bookkeepingReportReview' },
    body: { note: 'Fake reason' },
  },
  [`POST ${BASE}/reports/:id/approve`]: { params: { id: 'bookkeepingReportReview' } },
  [`POST ${BASE}/reports/:id/deliver`]: {
    params: { id: 'bookkeepingReportApproved' },
    bodyIds: { engagementReportId: 'bookkeepingPublishedReport' },
  },
};
