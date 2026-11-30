import type {
  AdminWebsiteClient,
  CreateEmbedOriginRequest,
  PlatformEmbedOriginItem,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';

let originsStore: PlatformEmbedOriginItem[] | undefined;

function getStore(): PlatformEmbedOriginItem[] {
  if (!originsStore) {
    originsStore = [
      {
        id: '01937000-0001-7000-8000-000000000001',
        origin: 'https://lvpaccounting.com',
        firmSlug: 'lvp',
        firmName: 'LVP Accounting & Taxes',
        allowedWidgets: ['booking', 'intake'],
        status: 'ACTIVE',
        notes: 'Main WordPress portal embed',
        createdAt: '2026-11-20T12:00:00.000Z',
        updatedAt: '2026-11-20T12:00:00.000Z',
      },
      {
        id: '01937000-0002-7000-8000-000000000002',
        origin: 'https://taxpros-associates.com',
        firmSlug: 'taxpros',
        firmName: 'TaxPros Associates',
        allowedWidgets: ['booking'],
        status: 'ACTIVE',
        notes: 'Partner booking page',
        createdAt: '2026-11-22T12:00:00.000Z',
        updatedAt: '2026-11-22T12:00:00.000Z',
      },
    ];
  }
  return originsStore;
}

export function createAdminWebsiteMock(): AdminWebsiteClient {
  return {
    origins: async (): Promise<PlatformEmbedOriginItem[]> => {
      await mockDelay();
      return [...getStore()];
    },

    createOrigin: async (body: CreateEmbedOriginRequest): Promise<PlatformEmbedOriginItem> => {
      await mockDelay();
      const store = getStore();
      const clean = body.origin.trim().toLowerCase();
      if (store.some((i) => i.origin === clean)) {
        throw new Error('Origin already authorized');
      }
      const item: PlatformEmbedOriginItem = {
        id: `01937000-${String(store.length + 1).padStart(4, '0')}-7000-8000-000000000000`,
        origin: clean,
        firmSlug: body.firmSlug ?? null,
        firmName: body.firmName ?? null,
        allowedWidgets: body.allowedWidgets ?? ['booking', 'intake'],
        status: 'ACTIVE',
        notes: body.notes ?? null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.unshift(item);
      return item;
    },

    deleteOrigin: async (id: string): Promise<{ ok: true }> => {
      await mockDelay();
      originsStore = getStore().filter((i) => i.id !== id);
      return { ok: true };
    },

    publicOrigins: async (): Promise<string[]> => {
      await mockDelay();
      return getStore()
        .filter((i) => i.status === 'ACTIVE')
        .map((i) => i.origin);
    },
  };
}
