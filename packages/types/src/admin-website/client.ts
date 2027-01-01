import { z } from 'zod';
import { type ApiRequest, parseInput } from '../client.js';
import {
  CreateEmbedOriginRequest,
  EmbedOriginsListResponse,
  PlatformEmbedOriginId,
  PlatformEmbedOriginItem,
} from './schemas.js';

const BASE = '/admin/website/embed-origins';

export function createAdminWebsiteClient(request: ApiRequest) {
  return {
    origins: async (): Promise<PlatformEmbedOriginItem[]> =>
      (await request(EmbedOriginsListResponse, BASE)).items,

    createOrigin: async (body: CreateEmbedOriginRequest): Promise<PlatformEmbedOriginItem> =>
      request(PlatformEmbedOriginItem, BASE, {
        method: 'POST',
        body: parseInput(CreateEmbedOriginRequest, body),
      }),

    deleteOrigin: async (id: string): Promise<{ ok: true }> =>
      request(
        z.object({ ok: z.literal(true) }),
        `${BASE}/${parseInput(PlatformEmbedOriginId, id)}`,
        { method: 'DELETE' },
      ),

    publicOrigins: async (): Promise<string[]> =>
      request(z.array(z.string()), '/public/embed-origins'),
  };
}

export type AdminWebsiteClient = ReturnType<typeof createAdminWebsiteClient>;
