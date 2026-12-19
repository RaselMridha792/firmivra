// The Tax Returns workspace (R55), part 1: a return by id, Create New Return's body.
import { randomUUID } from 'node:crypto';
import type { CaseModule } from '../world.js';

const PLACEHOLDER = randomUUID();
/**
 * A sealed value in the shape the database accepts (version 1, a 1-byte wrapped key, 33 bytes)
 * that no key opens, whatever KMS_MODE the suite runs with: a found number answers 503.
 */
const UNREADABLE = () => new Uint8Array([1, 1, 0, 1, ...Array<number>(29).fill(0)]);

export const records: CaseModule['records'] = {
  /** Client X's 2024 return, filed (R10's way), so it can be amended. */
  filedTaxReturn: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.taxReturn.create({
        data: {
          businessId,
          clientId: await get('client'),
          taxYear: 2024,
          filingType: 'INDIVIDUAL',
          status: 'FILED',
          filedOn: new Date('2025-04-10T00:00:00Z'),
        },
      });
      return row.id;
    },
  },
  /**
   * Tax Returns F31/F32: client X's business return with its own EIN on file (sealed, unreadable
   * in tests). The database copies the identity from the profile at creation, so it is set after.
   */
  sealedEinTaxReturn: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const row = await tx.taxReturn.create({
        data: { businessId, clientId: await get('client'), taxYear: 2023, filingType: 'BUSINESS' },
      });
      await tx.taxReturn.update({
        where: { id: row.id },
        data: { businessEinEnc: UNREADABLE(), businessEinLast4: '0000' },
      });
      return row.id;
    },
  },
};

const ret = { id: 'taxReturn' };

export const cases: CaseModule['cases'] = {
  'POST /api/v1/business/tax-returns': {
    params: {},
    // An amendment of client X's filed return (no duplicate check), with its people.
    bodyIds: {
      clientId: 'client',
      engagementId: 'engagement',
      preparerUserId: 'adminUser',
      reviewerUserId: 'adminUser',
      amendsReturnId: 'filedTaxReturn',
    },
    body: {
      taxYear: 2024,
      filingType: 'INDIVIDUAL',
      amendReason: 'Fake reason',
      clientId: PLACEHOLDER,
      engagementId: PLACEHOLDER,
      preparerUserId: PLACEHOLDER,
      reviewerUserId: PLACEHOLDER,
      amendsReturnId: PLACEHOLDER,
    },
  },
  'GET /api/v1/business/tax-returns/:id': { params: ret },
  // Tax Returns F31/F32: one view of a business return's own EIN. Another firm's return is 404;
  // the firm's own Owner reaches it, and the sealed test value can't be opened, so 503.
  'POST /api/v1/business/tax-returns/:id/business-ein/reveal': {
    params: { id: 'sealedEinTaxReturn' },
    expect: 503,
  },
  // The fixture's return is an individual one: the firm's own call is 400 (no business identity).
  'PUT /api/v1/business/tax-returns/:id/business-identity': {
    params: ret,
    body: { name: 'Fake Business LLC' },
    expect: 400,
  },
  'PATCH /api/v1/business/tax-returns/:id/details': {
    params: ret,
    bodyIds: {
      preparerUserId: 'adminUser',
      reviewerUserId: 'adminUser',
      engagementId: 'engagement',
    },
    body: { preparerUserId: PLACEHOLDER, reviewerUserId: PLACEHOLDER, engagementId: PLACEHOLDER },
  },
  // Review 2 (TX-F16): Correct Tax Year (the fixture's year is free to move to 2010).
  'POST /api/v1/business/tax-returns/:id/tax-year': {
    params: ret,
    body: { taxYear: 2010, reason: 'Fake: corrected' },
  },
  // Review 2 (File Extension): the event only.
  'POST /api/v1/business/tax-returns/:id/extension': {
    params: ret,
    body: { extensionFiledOn: '2020-04-10', extendedDueOn: '2099-10-15' },
  },
  'POST /api/v1/business/tax-returns/:id/status': {
    params: ret,
    body: { workflowStatus: 'WAITING_ON_CLIENT' },
  },
  'GET /api/v1/business/tax-returns/:id/history': { params: ret },
  'GET /api/v1/business/tax-returns/:id/activity': { params: ret },
  'POST /api/v1/business/tax-returns/:id/archive': { params: ret },
  'POST /api/v1/business/tax-returns/:id/restore': { params: ret },
  'POST /api/v1/business/tax-returns/:id/amend': {
    params: { id: 'filedTaxReturn' },
    body: { reason: 'Fake reason' },
  },
  'POST /api/v1/business/tax-returns/:id/carry-forward': {
    params: ret,
    body: { taxYear: 2030 },
  },
};
