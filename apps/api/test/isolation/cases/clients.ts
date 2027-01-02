// Clients, their profile and tax years, and sign-ups waiting for the firm.
import { randomUUID } from 'node:crypto';
import type { CaseModule } from '../world.js';

/** Replaced by each case's real ids (bodyIds). */
const PLACEHOLDER = randomUUID();
/** Templates Review 3 M02: the firm's own words for the email of an approval or a decline. */
const WORDS = () => ({
  templateId: PLACEHOLDER,
  subject: 'Fake subject',
  text: 'Fake words',
});
/**
 * A sealed value in the shape the database accepts (version 1, a 1-byte wrapped key, 33 bytes)
 * that no key opens, whatever KMS_MODE the suite runs with: a found number answers 503.
 */
const UNREADABLE = () => new Uint8Array([1, 1, 0, 1, ...Array<number>(29).fill(0)]);

export const records: CaseModule['records'] = {
  /** Client X: a client with a portal login. Each world has its own. */
  client: {
    clientPrivate: true,
    async create({ tx, businessId, person, setClient, set }) {
      const login = await person('client-x', 'CLIENT');
      const client = await tx.client.create({
        data: { businessId, displayName: 'Fake Client X', email: login.email },
      });
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: login.id,
          clientId: client.id,
          email: login.email,
          status: 'ACTIVE',
        },
      });
      setClient(login);
      set('clientUser', login.id);
      return client.id;
    },
  },
  /** A sign-up the firm can approve: both contacts verified, no client yet. */
  pendingClientAccount: {
    async create({ tx, businessId, person }) {
      const login = await person('pending', 'CLIENT');
      const now = new Date();
      const account = await tx.clientAccount.create({
        data: {
          businessId,
          userId: login.id,
          email: login.email,
          emailVerifiedAt: now,
          phoneVerifiedAt: now,
        },
      });
      return account.id;
    },
  },
  /** A client record approve can link the sign-up to: the same email, no login yet. */
  linkableClient: {
    async create({ tx, businessId, get }) {
      const account = await tx.clientAccount.findUniqueOrThrow({
        where: { id: await get('pendingClientAccount') },
      });
      const client = await tx.client.create({
        data: { businessId, displayName: 'Fake linkable client', email: account.email },
      });
      return client.id;
    },
  },
  /** G9: another client of the firm, linked to client X. */
  linkedClient: {
    async create({ tx, businessId }) {
      const client = await tx.client.create({
        data: { businessId, displayName: 'Fake linked client', accountType: 'BUSINESS' },
      });
      return client.id;
    },
  },
  /** G9: client X's link to the linked client. */
  clientLink: {
    clientPrivate: true,
    async create({ tx, businessId, get }) {
      const link = await tx.clientLink.create({
        data: {
          businessId,
          clientId: await get('client'),
          linkedClientId: await get('linkedClient'),
          role: 'OWNER',
        },
      });
      return link.id;
    },
  },
  /** Tax Returns F31/F32: a client with an SSN on file (sealed, unreadable in tests). */
  sealedTaxIdClient: {
    async create({ tx, businessId }) {
      const client = await tx.client.create({
        data: { businessId, displayName: 'Fake sealed SSN client' },
      });
      await tx.clientProfile.create({
        data: { businessId, clientId: client.id, ssnEnc: UNREADABLE(), ssnLast4: '0000' },
      });
      return client.id;
    },
  },
  /** G9: a client not yet linked to client X (what Add Link names in its body). */
  linkTarget: {
    async create({ tx, businessId }) {
      const client = await tx.client.create({
        data: { businessId, displayName: 'Fake link target' },
      });
      return client.id;
    },
  },
};

export const cases: CaseModule['cases'] = {
  'POST /api/v1/business/clients': {
    params: {},
    bodyIds: { assignedUserId: 'staffUser' },
    body: { displayName: 'Fake new client' },
  },
  // R1: the bulk change names clients and an assignee in its body (firm Q naming firm P's is 404).
  'POST /api/v1/business/clients/bulk': {
    params: {},
    bodyIds: { clientIds: 'client', assignedUserId: 'staffUser' },
    body: { action: 'ASSIGN', clientIds: [PLACEHOLDER], assignedUserId: PLACEHOLDER },
  },
  'POST /api/v1/business/clients/archive-preview': {
    params: {},
    bodyIds: { clientIds: 'client' },
    body: { clientIds: [PLACEHOLDER] },
  },
  // Export Selected: another firm's client refuses the export (404), nothing is made. No file
  // store in tests: a found client's export can't be written, so the firm's own get 503.
  'POST /api/v1/business/clients/export': {
    params: {},
    bodyIds: { clientIds: 'client' },
    body: { clientIds: [PLACEHOLDER] },
    expect: 503,
  },
  'GET /api/v1/business/clients/:id': { params: { id: 'client' } },
  // Clients Review 2 N8-12: the client's Overview summaries.
  'GET /api/v1/business/clients/:id/summary': { params: { id: 'client' } },
  'GET /api/v1/business/clients/:id/tax-years': { params: { id: 'client' } },
  'GET /api/v1/business/clients/:id/tags': { params: { id: 'client' } },
  // MSG-F16: the client's Activity timeline.
  'GET /api/v1/business/clients/:id/timeline': { params: { id: 'client' } },
  // E4: the client's services and the module record that opens each.
  'GET /api/v1/business/clients/:id/services': { params: { id: 'client' } },
  // PRT-1 part 2: the client's local office, and changing it (Owner and Admin).
  // Clients Review 2 (G9): linked profiles; firm Q naming firm P's clients or link is 404.
  'GET /api/v1/business/clients/:id/links': { params: { id: 'client' } },
  'POST /api/v1/business/clients/:id/links': {
    params: { id: 'client' },
    bodyIds: { linkedClientId: 'linkTarget' },
    body: { linkedClientId: PLACEHOLDER, role: 'SPOUSE' },
  },
  'PATCH /api/v1/business/clients/:id/links/:linkId': {
    params: { id: 'client', linkId: 'clientLink' },
    body: { role: 'PARTNER' },
  },
  'DELETE /api/v1/business/clients/:id/links/:linkId': {
    params: { id: 'client', linkId: 'clientLink' },
  },
  'GET /api/v1/business/clients/:id/office': { params: { id: 'client' } },
  'PUT /api/v1/business/clients/:id/office': {
    params: { id: 'client' },
    bodyIds: { officeId: 'firmOffice' },
    body: { officeId: PLACEHOLDER },
  },
  'PUT /api/v1/business/clients/:id/tags': {
    params: { id: 'client' },
    body: { tags: ['Fake tag'] },
  },
  'GET /api/v1/business/clients/:id/tax-years/:year/history': { params: { id: 'client' } },
  'PATCH /api/v1/business/clients/:id': {
    params: { id: 'client' },
    bodyIds: { assignedUserId: 'staffUser' },
    body: { displayName: 'Fake renamed client' },
  },
  // Tax Returns F31/F32: one view of the full SSN. Another firm's client is 404; the firm's own
  // Owner reaches it, and the sealed test value can't be opened, so 503.
  'POST /api/v1/business/clients/:id/tax-ids/reveal': {
    params: { id: 'sealedTaxIdClient' },
    body: { field: 'ssn' },
    expect: 503,
  },
  'POST /api/v1/business/clients/:id/archive': { params: { id: 'client' } },
  'POST /api/v1/business/clients/:id/restore': { params: { id: 'client' } },
  // Clients Review 3 R17: one client's stage.
  'POST /api/v1/business/clients/:id/status': {
    params: { id: 'client' },
    body: { status: 'ACTIVE' },
  },
  'PUT /api/v1/business/clients/:id/profile': {
    params: { id: 'client' },
    body: { preferredName: 'Fake' },
  },
  'PUT /api/v1/business/clients/:id/tax-years/:year': {
    params: { id: 'client' },
    bodyIds: { taxStatusId: 'taxStatus' },
  },
  'GET /api/v1/client-sign-ups/:clientAccountId': {
    params: { clientAccountId: 'pendingClientAccount' },
  },
  // Every Sign-ups write names the version it read and its own key: a fresh key per call.
  'POST /api/v1/client-sign-ups/:clientAccountId/approve': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ version: 1, idempotencyKey: randomUUID(), message: WORDS() }),
    bodyIds: { clientId: 'linkableClient', 'message.templateId': 'tplActive' },
  },
  'POST /api/v1/client-sign-ups/:clientAccountId/decline': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ version: 1, idempotencyKey: randomUUID(), message: WORDS() }),
    bodyIds: { 'message.templateId': 'tplActive' },
  },
  // Resolve Existing Account (D2): another firm's request or record is never reached. With no
  // checks recorded and no phone match in the fixtures, the firm's own call answers 409
  // (CHECKS_REQUIRED, NOT_A_CANDIDATE): reached, and refused for the right reason.
  'POST /api/v1/client-sign-ups/:clientAccountId/checks': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: {
      contactRef: 'CLIENT_EMAIL',
      callOutcome: 'REACHED',
      identityResult: 'VERIFIED',
      permissionScope: 'BOTH',
    },
    bodyIds: { candidateClientId: 'linkableClient' },
  },
  'POST /api/v1/client-sign-ups/:clientAccountId/link': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ version: 1, idempotencyKey: randomUUID() }),
    bodyIds: { candidateClientId: 'linkableClient' },
    expect: 409,
  },
  'POST /api/v1/client-sign-ups/:clientAccountId/restore-access': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ version: 1, idempotencyKey: randomUUID() }),
    bodyIds: { candidateClientId: 'linkableClient' },
    expect: 409,
  },
  'POST /api/v1/client-sign-ups/:clientAccountId/not-a-match': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ version: 1, idempotencyKey: randomUUID(), reason: 'Fake reason' }),
    expect: 409,
  },
  // R04: another firm's request is never reached; the firm's own has no open match to override
  // (409): reached, and refused for that reason.
  'POST /api/v1/client-sign-ups/:clientAccountId/override-match': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({
      version: 1,
      idempotencyKey: randomUUID(),
      reason: 'Fake reason',
      evidence: 'Fake evidence',
    }),
    expect: 409,
  },
  'POST /api/v1/client-sign-ups/:clientAccountId/keep-pending': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ idempotencyKey: randomUUID() }),
  },
  // Q44 D2.13: another firm's request is never reached; the firm's own pending request has no
  // approval email to send again (409 NOTHING_TO_RETRY): reached, and refused for that reason.
  'POST /api/v1/client-sign-ups/:clientAccountId/retry-email': {
    params: { clientAccountId: 'pendingClientAccount' },
    body: () => ({ idempotencyKey: randomUUID() }),
    expect: 409,
  },
};
