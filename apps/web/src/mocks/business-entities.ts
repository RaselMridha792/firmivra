import {
  ApiRequestError,
  CreateBusinessEntityRequest as CreateBusinessEntityRequestSchema,
  UpdateBusinessEntityRequest as UpdateBusinessEntityRequestSchema,
  BusinessEntityList,
  type BusinessEntitiesClient,
  type BusinessEntity,
  type BusinessEntityLogoUploadRequest,
  type CreateBusinessEntityRequest,
  type UpdateBusinessEntityRequest,
  type UploadTicket,
  parseInput,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { mockUploadTicket } from './upload-ticket';

const uuid = (n: number) => `0199c0e0-0e00-7000-8000-${String(n).padStart(12, '0')}`;
const stamp = () => new Date().toISOString();
const STORAGE_KEY = 'firmivra-mock:business-entities';

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function example(n: number, legalName: string, isDefault = false): BusinessEntity {
  return {
    id: uuid(n),
    legalName,
    isDefault,
    hasLogo: false,
    hasLightLogo: false,
    archivedAt: null,
    createdAt: stamp(),
    updatedAt: stamp(),
    version: stamp(),
    addressLine1: null,
    addressLine2: null,
    city: null,
    state: null,
    postalCode: null,
    country: 'US',
  };
}

/** Local editor data for the mock Services & Pricing workspace. */
export function createBusinessEntitiesMock(): BusinessEntitiesClient {
  const saved = (() => {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return null;
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== 'object' || value === null) return null;
      const items = BusinessEntityList.safeParse({ items: Reflect.get(value, 'items') });
      const next = Reflect.get(value, 'next');
      return items.success && Number.isSafeInteger(next) && next >= 3
        ? { items: items.data.items, next }
        : null;
    } catch {
      return null;
    }
  })();
  const items: BusinessEntity[] = saved?.items ?? [
    example(1, 'Firmivra Accounting LLC', true),
    example(2, 'Firmivra Advisory LLC'),
  ];
  let next = saved?.next ?? 3;
  let nextUpload = 1;
  const uploads = new Map<string, { entityId: string; variant: 'dark' | 'light' }>();
  const persist = () => {
    try {
      storage()?.setItem(STORAGE_KEY, JSON.stringify({ items, next }));
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }
  };
  const find = (id: string) => {
    const row = items.find((item) => item.id === id);
    if (!row) throw new ApiRequestError(404, 'NOT_FOUND', 'Entity not found');
    return row;
  };
  const freshVersion = (row: BusinessEntity) => {
    row.updatedAt = stamp();
    row.version = row.updatedAt;
  };
  return {
    async list(includeArchived = false) {
      await mockDelay();
      return {
        items: structuredClone(items.filter((item) => includeArchived || !item.archivedAt)),
      };
    },
    async create(body: CreateBusinessEntityRequest) {
      await mockDelay();
      const input = parseInput(CreateBusinessEntityRequestSchema, body);
      if (input.isDefault) for (const item of items) item.isDefault = false;
      const row = example(next++, input.legalName, input.isDefault ?? false);
      Object.assign(row, input);
      items.push(row);
      persist();
      return structuredClone(row);
    },
    async update(id: string, body: UpdateBusinessEntityRequest) {
      await mockDelay();
      const row = find(id);
      if (row.version !== body.version)
        throw new ApiRequestError(
          409,
          'ENTITY_CHANGED',
          'This entity changed. Reload it and try again.',
        );
      const input = parseInput(UpdateBusinessEntityRequestSchema, body);
      if (input.isDefault)
        for (const item of items) item.isDefault = item.id === id ? item.isDefault : false;
      Object.assign(row, input);
      freshVersion(row);
      persist();
      return structuredClone(row);
    },
    async archive(id: string) {
      await mockDelay();
      const row = find(id);
      row.archivedAt = stamp();
      row.isDefault = false;
      freshVersion(row);
      persist();
      return structuredClone(row);
    },
    async restore(id: string) {
      await mockDelay();
      const row = find(id);
      row.archivedAt = null;
      freshVersion(row);
      persist();
      return structuredClone(row);
    },
    async logoUpload(id: string, body: BusinessEntityLogoUploadRequest): Promise<UploadTicket> {
      await mockDelay();
      find(id);
      const uploadToken = `mock-entity-logo-${nextUpload++}`;
      uploads.set(uploadToken, { entityId: id, variant: body.variant ?? 'dark' });
      return mockUploadTicket({
        uploadToken,
        url: `mock:entity-logo/${id}`,
        sizeBytes: body.sizeBytes,
        headers: {},
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      });
    },
    async confirmLogoUpload(id: string, body: { uploadToken: string }) {
      await mockDelay();
      const row = find(id);
      const upload = uploads.get(body.uploadToken);
      if (!upload || upload.entityId !== id)
        throw new ApiRequestError(
          410,
          'UPLOAD_EXPIRED',
          'This upload has expired. Please try again.',
        );
      uploads.delete(body.uploadToken);
      if (upload.variant === 'light') row.hasLightLogo = true;
      else row.hasLogo = true;
      freshVersion(row);
      persist();
      return structuredClone(row);
    },
    async removeLogo(id: string, variant: 'dark' | 'light' = 'dark') {
      await mockDelay();
      const row = find(id);
      if (variant === 'light') row.hasLightLogo = false;
      else row.hasLogo = false;
      freshVersion(row);
      persist();
      return structuredClone(row);
    },
  };
}
