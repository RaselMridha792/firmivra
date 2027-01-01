// Document requests: the firm asks a client for a file; the client answers in the portal.
import { randomUUID } from 'node:crypto';
import type { CaseModule } from '../world.js';

export const records: CaseModule['records'] = {
  /** Templates M14: the active Document Request template a request's instructions came from. */
  tplRequestWords: {
    async create({ tx, businessId, owner }) {
      const row = await tx.messageTemplate.create({
        data: {
          businessId,
          kind: 'DOCUMENT_REQUEST',
          name: `Fake request words ${randomUUID().slice(0, 8)}`,
          body: '<p>Fake words</p>',
          status: 'ACTIVE',
          ownerUserId: owner.id,
        },
      });
      return row.id;
    },
  },
  /** An open request to client X on their annual return. */
  documentRequest: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const row = await tx.documentRequest.create({
        data: {
          businessId,
          clientId: await get('client'),
          engagementId: await get('engagement'),
          title: 'Fake W-2',
          requestedByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
};

const request = { params: { id: 'documentRequest' } };

export const cases: CaseModule['cases'] = {
  'GET /api/v1/business/clients/:clientId/document-requests': { params: { clientId: 'client' } },
  'POST /api/v1/business/clients/:clientId/document-requests': {
    params: { clientId: 'client' },
    // The request's serviceId is the client's engagement, as for uploads; TR-2: made from a tax
    // return, the client's return.
    bodyIds: {
      serviceId: 'engagement',
      categoryId: 'documentCategory',
      taxReturnId: 'taxReturn',
      messageTemplateId: 'tplRequestWords',
    },
    body: { title: 'Fake 1099' },
  },
  // Found, but nothing was uploaded for it yet, so there is nothing to accept or reject.
  'POST /api/v1/business/document-requests/:id/accept': { ...request, body: {}, expect: 409 },
  'POST /api/v1/business/document-requests/:id/reject': {
    ...request,
    body: { reason: 'Fake: the page is cut off' },
    expect: 409,
  },
  'POST /api/v1/business/document-requests/:id/cancel': { ...request, body: {} },
  'POST /api/v1/portal/:firmSlug/me/document-requests/:id/not-available': {
    ...request,
    body: { reason: 'Fake: I never got one' },
  },
};
