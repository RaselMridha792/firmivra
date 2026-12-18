import { randomUUID } from 'node:crypto';
import type { CaseModule, RecordDef } from '../world.js';

const STAMP = new Date('2026-01-01T00:00:00.000Z');
const VERSION = STAMP.toISOString();
const tag = () => randomUUID().slice(0, 8);
const BASE = '/api/v1/business/entities';
const entity = (opts: { stamp?: boolean; archived?: boolean } = {}): RecordDef => ({
  async create({ tx, businessId }) {
    const row = await tx.businessEntity.create({
      data: {
        businessId,
        legalName: `Fake entity ${tag()}`,
        ...(opts.stamp ? { updatedAt: STAMP } : {}),
        ...(opts.archived ? { archivedAt: STAMP } : {}),
      },
    });
    return row.id;
  },
});

export const records: CaseModule['records'] = {
  businessEntity: entity(),
  businessEntityPatch: entity({ stamp: true }),
  businessEntityArchive: entity(),
  businessEntityRestore: entity({ archived: true }),
};

export const cases: CaseModule['cases'] = {
  [`GET ${BASE}`]: { params: {} },
  [`POST ${BASE}`]: {
    params: {},
    body: () => ({ legalName: `Fake created entity ${tag()}`, country: 'US' }),
  },
  [`GET ${BASE}/:id`]: { params: { id: 'businessEntity' } },
  [`PATCH ${BASE}/:id`]: {
    params: { id: 'businessEntityPatch' },
    body: { version: VERSION, legalName: `Fake updated entity ${tag()}` },
  },
  [`POST ${BASE}/:id/archive`]: { params: { id: 'businessEntityArchive' } },
  [`POST ${BASE}/:id/restore`]: { params: { id: 'businessEntityRestore' } },
  [`POST ${BASE}/:id/logo/uploads`]: {
    params: { id: 'businessEntity' },
    body: { variant: 'dark', contentType: 'image/png', sizeBytes: 1, sha256: '0'.repeat(64) },
  },
  [`POST ${BASE}/:id/logo/uploads/confirm`]: {
    params: { id: 'businessEntity' },
    body: { uploadToken: 'not-a-ticket' },
    expect: 410,
  },
  [`DELETE ${BASE}/:id/logo`]: { params: { id: 'businessEntity' } },
};

export const excluded: CaseModule['excluded'] = {
  'GET /api/v1/portal/:firmSlug/entities/:entityId/logo':
    'Public image served only under the owning firm slug; a foreign entity id resolves to no logo.',
};
