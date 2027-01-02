// Tax Planning (R55): plans with their strategies, documents and versions, the strategy library,
// opportunities, the screening run, the calculator and its scenarios, and the resources. A write
// case runs in a fresh world, so one record serves them all.
import { createHash, randomUUID } from 'node:crypto';
import type { CaseModule } from '../world.js';

const BASE = '/api/v1/business/tax-planning';
const tag = () => randomUUID().slice(0, 8);
/** A fixed update time, so a change can send the version (etag) without reading it. */
const STAMP = new Date('2026-01-01T00:00:00.000Z');
const ETAG = STAMP.toISOString();
const PLACEHOLDER = randomUUID();

const calculation = (clientId: string) => ({
  clientId,
  taxYear: 2026,
  filingStatus: 'SINGLE',
  baseline: { wagesCents: 10_000_000 },
  strategy: { retirementContributionCents: 1_000_000 },
});

export const records: CaseModule['records'] = {
  taxStrategy: {
    async create({ tx, businessId }) {
      const row = await tx.taxPlanningStrategy.create({
        data: { businessId, name: `Fake strategy ${tag()}`, category: 'DEDUCTIONS' },
      });
      return row.id;
    },
  },
  taxPlan: {
    async create({ tx, businessId, owner, get }) {
      const row = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake plan ${tag()}`,
          planYear: 2026,
          filingStatus: 'SINGLE',
          createdByUserId: owner.id,
          updatedAt: STAMP,
        },
      });
      // Finalized once, so the versions can be read and the plan can be sent. C27: a send checks
      // the plan's content against this version, so it is the plan's own (its name, nothing else).
      await tx.taxPlanVersion.create({
        data: {
          businessId,
          planId: row.id,
          version: 1,
          event: 'FINALIZED',
          taxYear: 2026,
          snapshot: {
            planName: row.name,
            strategies: [],
            inputs: [],
            projectedSavingsCents: null,
            disclaimer: 'Fake',
          },
          createdByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
  /**
   * P4-8: a plan sent to client X for review (version 1 SENT, Awaiting Client): what the portal's
   * Tax Plans lists and opens.
   */
  taxPlanSent: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const row = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake sent plan ${tag()}`,
          planYear: 2026,
          filingStatus: 'SINGLE',
          status: 'AWAITING_CLIENT',
          createdByUserId: owner.id,
        },
      });
      await tx.taxPlanVersion.create({
        data: {
          businessId,
          planId: row.id,
          version: 1,
          event: 'SENT',
          taxYear: 2026,
          snapshot: {
            planName: row.name,
            strategies: [],
            inputs: [],
            projectedSavingsCents: null,
            disclaimer: 'Fake',
          },
          createdByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
  /**
   * Review 3 R04: a plan sent to client X with one file shared: the firm's own clean `document`,
   * linked to the plan, shared, and named in the sent version's snapshot. The portal opens it.
   */
  taxPlanSentWithFile: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const documentId = await get('document');
      const row = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake sent plan with a file ${tag()}`,
          planYear: 2026,
          filingStatus: 'SINGLE',
          status: 'AWAITING_CLIENT',
          createdByUserId: owner.id,
        },
      });
      await tx.taxPlanDocument.create({
        data: { businessId, planId: row.id, documentId, sharedWithClient: true },
      });
      await tx.taxPlanVersion.create({
        data: {
          businessId,
          planId: row.id,
          version: 1,
          event: 'SENT',
          taxYear: 2026,
          snapshot: {
            planName: row.name,
            strategies: [],
            inputs: [],
            projectedSavingsCents: null,
            disclaimer: 'Fake',
            sharedDocuments: [{ documentId, fileName: 'fake.pdf', category: null }],
          },
          createdByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
  /** Review 3 R12: what the firm asked of client X on the sent plan, for the portal's answer. */
  taxPlanFirmRequest: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const row = await tx.taxPlanRequest.create({
        data: {
          businessId,
          clientId: await get('client'),
          planId: await get('taxPlanSent'),
          direction: 'FIRM_TO_CLIENT',
          kind: 'INFORMATION',
          body: `Fake information request ${tag()}`,
          requestedByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
  /** A file client X uploaded themselves, which they may give with their answer (R12). */
  taxPlanClientUpload: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const clientId = await get('client');
      const file = randomUUID();
      const row = await tx.document.create({
        data: {
          businessId,
          clientId,
          engagementId: await get('engagement'),
          direction: 'CLIENT_TO_FIRM',
          fileName: 'fake.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: createHash('sha256').update(file).digest('hex'),
          s3Key: `tenant/${businessId}/iso/${file}/fake.pdf`,
          uploadedByUserId: await get('clientUser'),
        },
      });
      return row.id;
    },
  },
  /** A file of the plan that has a newer, clean version: the record is the older one. */
  taxPlanOlderFile: {
    async create({ tx, businessId, get }) {
      const clientId = await get('client');
      const engagementId = await get('engagement');
      const version = async (replacesId: string | null) => {
        const file = randomUUID();
        const row = await tx.document.create({
          data: {
            businessId,
            clientId,
            engagementId,
            direction: 'FIRM_TO_CLIENT',
            fileName: 'fake.pdf',
            contentType: 'application/pdf',
            sizeBytes: 100,
            sha256: createHash('sha256').update(file).digest('hex'),
            s3Key: `tenant/${businessId}/iso/${file}/fake.pdf`,
            replacesId,
          },
        });
        await tx.document.update({
          where: { id: row.id },
          data: { scanStatus: 'CLEAN', scannedAt: new Date() },
        });
        return row.id;
      };
      const older = await version(null);
      await tx.taxPlanDocument.create({
        data: { businessId, planId: await get('taxPlan'), documentId: older },
      });
      await version(older);
      return older;
    },
  },
  /** The newer version of `taxPlanOlderFile`. */
  taxPlanNewerFile: {
    async create({ tx, businessId, get }) {
      const row = await tx.document.findFirstOrThrow({
        where: { businessId, replacesId: await get('taxPlanOlderFile') },
      });
      return row.id;
    },
  },
  // Review 2 workflow: a client's question on the plan.
  taxPlanRequest: {
    async create({ tx, businessId, get }) {
      const row = await tx.taxPlanRequest.create({
        data: {
          businessId,
          clientId: await get('client'),
          planId: await get('taxPlan'),
          direction: 'CLIENT_TO_FIRM',
          kind: 'QUESTION',
          body: `Fake question ${tag()}`,
        },
      });
      return row.id;
    },
  },
  /** A plan in progress, which Send for Internal Review takes (the record plan is a Draft). */
  taxPlanInProgress: {
    async create({ tx, businessId, owner, get }) {
      const row = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake plan in progress ${tag()}`,
          planYear: 2026,
          status: 'IN_PROGRESS',
          createdByUserId: owner.id,
          updatedAt: STAMP,
        },
      });
      return row.id;
    },
  },
  planStrategy: {
    async create({ tx, businessId, get }) {
      const row = await tx.taxPlanStrategy.create({
        data: {
          businessId,
          planId: await get('taxPlan'),
          customName: `Fake custom strategy ${tag()}`,
          customCategory: 'BUSINESS',
          displayName: 'Fake custom strategy',
        },
      });
      return row.id;
    },
  },
  /** The id of a document linked to the plan (the path names the document). */
  taxPlanDocument: {
    async create({ tx, businessId, get }) {
      const documentId = await get('document');
      await tx.taxPlanDocument.create({
        data: { businessId, planId: await get('taxPlan'), documentId },
      });
      return documentId;
    },
  },
  taxOpportunity: {
    async create({ tx, businessId, get }) {
      const row = await tx.taxOpportunity.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake opportunity ${tag()}`,
          category: 'RETIREMENT',
          taxYear: 2026,
          source: 'MANUAL',
          documentsNeeded: [{ label: 'Fake statement', received: false }],
          updatedAt: STAMP,
        },
      });
      return row.id;
    },
  },
  /**
   * Review 3 (R02): a plan whose document layout (the working copy) holds a picture,
   * `taxPlanPicture`. No file store in tests, so the picture is found, then 503.
   */
  taxPlanWithPicture: {
    async create({ tx, businessId, owner, get, set }) {
      const row = await tx.taxPlan.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake plan with a picture ${tag()}`,
          planYear: 2026,
          filingStatus: 'SINGLE',
          createdByUserId: owner.id,
        },
      });
      const pictureId = randomUUID();
      await tx.taxPlanLayout.create({
        data: {
          businessId,
          planId: row.id,
          content: {
            v: 1,
            logo: 'left',
            margins: 'normal',
            texts: {},
            boxes: [],
            pictures: [
              { id: pictureId, type: 'image/png', page: 1, x: 72, y: 72, width: 72, height: 72 },
            ],
          },
          updatedByUserId: owner.id,
        },
      });
      set('taxPlanPicture', pictureId);
      return row.id;
    },
  },
  /** The picture in `taxPlanWithPicture`'s layout, made with it (above). */
  taxPlanPicture: {
    async create({ get }) {
      await get('taxPlanWithPicture');
      return get('taxPlanPicture');
    },
  },
  taxScenario: {
    async create({ tx, businessId, owner, get }) {
      const row = await tx.taxSavingsScenario.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: `Fake scenario ${tag()}`,
          taxYear: 2026,
          filingStatus: 'SINGLE',
          createdByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
};

export const cases: CaseModule['cases'] = {
  // ---------- P4-8: the portal's Tax Plans, client X's own sent plan ----------
  'GET /api/v1/portal/:firmSlug/me/tax-plans/:id': { params: { id: 'taxPlanSent' } },
  // Review 3 R04: a file the firm shared with the sent plan. No file store in tests: found, then
  // 503. Another firm's or another client's plan, or a file not shared on it, is 404.
  'GET /api/v1/portal/:firmSlug/me/tax-plans/:id/documents/:documentId/download': {
    params: { id: 'taxPlanSentWithFile', documentId: 'document' },
    expect: 503,
  },
  'POST /api/v1/portal/:firmSlug/me/tax-plans/:id/requests': {
    params: { id: 'taxPlanSent' },
    body: { kind: 'QUESTION', body: 'Fake question' },
  },
  'POST /api/v1/portal/:firmSlug/me/tax-plans/:id/approve': {
    params: { id: 'taxPlanSent' },
    body: { version: 1 },
  },
  'POST /api/v1/portal/:firmSlug/me/tax-plans/:id/requests/:requestId/answer': {
    params: { id: 'taxPlanSent', requestId: 'taxPlanFirmRequest' },
    bodyIds: { documentId: 'taxPlanClientUpload' },
    body: { response: 'Fake answer', documentId: PLACEHOLDER },
  },

  [`POST ${BASE}/plans`]: {
    params: {},
    bodyIds: { clientId: 'client', assignedUserId: 'adminUser' },
    body: () => ({
      clientId: PLACEHOLDER,
      assignedUserId: PLACEHOLDER,
      planYear: 2026,
      name: `Fake new plan ${tag()}`,
    }),
  },
  [`GET ${BASE}/plans/:id`]: { params: { id: 'taxPlan' } },
  [`PATCH ${BASE}/plans/:id`]: {
    params: { id: 'taxPlan' },
    bodyIds: { assignedUserId: 'adminUser' },
    body: { etag: ETAG, name: 'Fake renamed plan', assignedUserId: PLACEHOLDER },
  },
  [`PUT ${BASE}/plans/:id/inputs`]: {
    params: { id: 'taxPlan' },
    body: {
      etag: ETAG,
      inputs: [
        { key: 'agi', kind: 'PROJECTED', taxYear: 2026, amountCents: 1_000, source: 'Fake' },
      ],
    },
  },
  [`POST ${BASE}/plans/:id/strategies`]: {
    params: { id: 'taxPlan' },
    bodyIds: { strategyId: 'taxStrategy' },
    body: { kind: 'LIBRARY', strategyId: PLACEHOLDER },
  },
  [`PUT ${BASE}/plans/:id/strategies/order`]: {
    params: { id: 'taxPlan' },
    bodyIds: { ids: 'planStrategy' },
    body: { etag: ETAG, ids: [PLACEHOLDER] },
  },
  [`PATCH ${BASE}/plans/:id/strategies/:strategyId`]: {
    params: { id: 'taxPlan', strategyId: 'planStrategy' },
    body: { etag: ETAG, selected: false },
  },
  [`POST ${BASE}/plans/:id/recalculate`]: { params: { id: 'taxPlan' } },
  [`POST ${BASE}/plans/:id/documents`]: {
    params: { id: 'taxPlan' },
    bodyIds: {
      documentId: 'taxPlanNewerFile',
      planStrategyId: 'planStrategy',
      replacesDocumentId: 'taxPlanOlderFile',
    },
    body: {
      documentId: PLACEHOLDER,
      planStrategyId: PLACEHOLDER,
      replacesDocumentId: PLACEHOLDER,
    },
  },
  [`DELETE ${BASE}/plans/:id/documents/:documentId`]: {
    params: { id: 'taxPlan', documentId: 'taxPlanDocument' },
  },
  // Review 3 R04: sharing a plan file with the client, and the Client Plan.
  [`PATCH ${BASE}/plans/:id/documents/:documentId`]: {
    params: { id: 'taxPlan', documentId: 'taxPlanDocument' },
    body: { sharedWithClient: true },
  },
  [`GET ${BASE}/plans/:id/client-view`]: { params: { id: 'taxPlan' } },
  [`POST ${BASE}/plans/:id/status`]: {
    params: { id: 'taxPlan' },
    body: { etag: ETAG, status: 'IN_PROGRESS' },
  },
  // Found, but a plan with no strategy selected cannot be finalized (409).
  [`POST ${BASE}/plans/:id/finalize`]: {
    params: { id: 'taxPlan' },
    body: { etag: ETAG },
    expect: 409,
  },
  [`POST ${BASE}/plans/:id/send`]: {
    params: { id: 'taxPlan' },
    body: { channel: 'PORTAL_MESSAGE' },
    expect: 409,
  },
  // C27 (Review 2): reopen and revise with a reason, and the plan's history.
  [`POST ${BASE}/plans/:id/reopen`]: {
    params: { id: 'taxPlan' },
    body: { etag: ETAG, reason: 'Fake reason' },
    // The record plan is neither closed nor finalized: reached, then refused for its status.
    expect: 409,
  },
  [`POST ${BASE}/plans/:id/revise`]: {
    params: { id: 'taxPlan' },
    body: { etag: ETAG, reason: 'Fake reason' },
    // The record plan is neither closed nor finalized: reached, then refused for its status.
    expect: 409,
  },
  // Review 2 workflow: internal review, the client's approval, requests, Duplicate Plan.
  [`POST ${BASE}/plans/:id/review`]: {
    // A plan in progress, so firm P's own reviewer succeeds; another firm's is refused (409
    // NOT_A_MEMBER) exactly like an unknown id, before the plan's status is looked at.
    params: { id: 'taxPlanInProgress' },
    bodyIds: { reviewerUserId: 'adminUser' },
    body: { etag: ETAG, reviewerUserId: PLACEHOLDER },
  },
  [`POST ${BASE}/plans/:id/approvals`]: {
    params: { id: 'taxPlan' },
    bodyIds: { documentId: 'document' },
    body: {
      etag: ETAG,
      manualMethod: 'EMAIL',
      approvedOn: '2026-01-02',
      note: 'Fake approval note',
      documentId: PLACEHOLDER,
    },
    // Not sent for the client's review: reached, then refused for its status.
    expect: 409,
  },
  [`POST ${BASE}/plans/:id/staff-approvals`]: {
    params: { id: 'taxPlan' },
    body: { version: 1, etag: ETAG },
    expect: 409,
  },
  [`POST ${BASE}/plans/:id/requests`]: {
    params: { id: 'taxPlan' },
    body: { direction: 'CLIENT_TO_FIRM', kind: 'QUESTION', body: 'Fake question' },
  },
  [`PATCH ${BASE}/plans/:id/requests/:requestId`]: {
    params: { id: 'taxPlan', requestId: 'taxPlanRequest' },
    bodyIds: { documentId: 'document' },
    // Answered, not closed, so the case can run again on the same request.
    body: { status: 'ANSWERED', response: 'Fake answer', documentId: PLACEHOLDER },
  },
  [`POST ${BASE}/plans/:id/duplicate`]: { params: { id: 'taxPlan' }, body: {} },
  [`GET ${BASE}/plans/:id/events`]: { params: { id: 'taxPlan' } },
  [`POST ${BASE}/plans/:id/archive`]: { params: { id: 'taxPlan' } },
  [`POST ${BASE}/plans/:id/restore`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/versions`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/versions/:version`]: { params: { id: 'taxPlan' } },
  // Review 3 (R01): the plan's PDF, as it is now and of a kept version.
  [`GET ${BASE}/plans/:id/pdf`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/versions/:version/pdf`]: { params: { id: 'taxPlan' } },
  // Review 3 (R02): the plan's document view and Word file, as it is now and of a kept version.
  [`GET ${BASE}/plans/:id/document`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/versions/:version/document`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/docx`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/versions/:version/docx`]: { params: { id: 'taxPlan' } },
  // Review 3 (R02): the document's saved layout (the working copy and a kept version's), and
  // its pictures: a ticket, the confirm (a token that is not one: 410) and a placed picture (no
  // file store in tests: found, then 503).
  [`GET ${BASE}/plans/:id/layout`]: { params: { id: 'taxPlan' } },
  [`GET ${BASE}/plans/:id/versions/:version/layout`]: { params: { id: 'taxPlan' } },
  [`PUT ${BASE}/plans/:id/layout`]: {
    params: { id: 'taxPlan' },
    body: {
      etag: null,
      layout: { logo: 'center', margins: 'wide', texts: {}, boxes: [], pictures: [] },
    },
  },
  [`POST ${BASE}/plans/:id/layout/pictures/upload`]: {
    params: { id: 'taxPlan' },
    body: { contentType: 'image/png', sizeBytes: 1, sha256: '0'.repeat(64) },
  },
  [`POST ${BASE}/plans/:id/layout/pictures`]: {
    params: { id: 'taxPlan' },
    body: { uploadToken: 'not-a-ticket' },
    expect: 410,
  },
  [`GET ${BASE}/plans/:id/layout/pictures/:pictureId`]: {
    params: { id: 'taxPlanWithPicture', pictureId: 'taxPlanPicture' },
    expect: 503,
  },

  [`GET ${BASE}/strategies/:id`]: { params: { id: 'taxStrategy' } },
  [`PATCH ${BASE}/strategies/:id`]: {
    params: { id: 'taxStrategy' },
    body: { description: 'Fake description' },
  },
  [`POST ${BASE}/strategies/:id/archive`]: { params: { id: 'taxStrategy' } },
  [`POST ${BASE}/strategies/:id/restore`]: { params: { id: 'taxStrategy' } },

  [`POST ${BASE}/opportunities`]: {
    params: {},
    bodyIds: { clientId: 'client', strategyId: 'taxStrategy' },
    body: () => ({
      clientId: PLACEHOLDER,
      strategyId: PLACEHOLDER,
      name: `Fake new opportunity ${tag()}`,
      category: 'DEDUCTIONS',
      taxYear: 2026,
    }),
  },
  [`GET ${BASE}/opportunities/:id`]: { params: { id: 'taxOpportunity' } },
  // The action's own ids (userId, planId, appointmentId) belong to one action each: see
  // NOT_RECORDS in body-ids.ts and the cross-firm checks in tax-planning.e2e.test.ts.
  [`POST ${BASE}/opportunities/:id/actions`]: {
    params: { id: 'taxOpportunity' },
    body: { action: 'ADD_NOTE', note: 'Fake note' },
  },
  // C10 (Review 2): editing an opportunity's reasoning.
  [`PATCH ${BASE}/opportunities/:id`]: {
    params: { id: 'taxOpportunity' },
    body: { whyExplanation: 'Fake edited reasoning' },
  },
  [`GET ${BASE}/opportunities/:id/events`]: { params: { id: 'taxOpportunity' } },
  [`POST ${BASE}/screening/run`]: {
    params: {},
    bodyIds: { clientId: 'client' },
    body: { clientId: PLACEHOLDER, taxYear: 2026 },
  },

  [`POST ${BASE}/calculator/calculate`]: {
    params: {},
    bodyIds: { clientId: 'client' },
    body: () => calculation(PLACEHOLDER),
  },
  [`POST ${BASE}/calculator/scenarios`]: {
    params: {},
    bodyIds: { planId: 'taxPlan', 'calculation.clientId': 'client' },
    body: () => ({ planId: PLACEHOLDER, calculation: calculation(PLACEHOLDER) }),
  },
  [`GET ${BASE}/calculator/scenarios/:id`]: { params: { id: 'taxScenario' } },

  [`POST ${BASE}/resources/:key/send`]: {
    params: {},
    bodyIds: { clientId: 'client' },
    body: { clientId: PLACEHOLDER, channel: 'EMAIL' },
  },
};
