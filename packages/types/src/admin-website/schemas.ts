import { z } from 'zod';

const UUID = z.string().uuid();
const OriginString = z
  .string()
  .trim()
  .regex(
    /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/,
    'Origin must be a bare https://host[:port] with no path, credentials, or wildcard',
  )
  .max(255);

export const PlatformEmbedOriginId = UUID;
export type PlatformEmbedOriginId = z.infer<typeof PlatformEmbedOriginId>;

export const PlatformEmbedOriginItem = z.object({
  id: UUID,
  origin: OriginString,
  firmSlug: z.string().nullable(),
  firmName: z.string().nullable(),
  allowedWidgets: z.array(z.string()),
  status: z.enum(['ACTIVE', 'PENDING', 'REVOKED']),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PlatformEmbedOriginItem = z.infer<typeof PlatformEmbedOriginItem>;

export const CreateEmbedOriginRequest = z.strictObject({
  origin: OriginString,
  firmSlug: z.string().trim().max(100).optional().nullable(),
  firmName: z.string().trim().max(100).optional().nullable(),
  allowedWidgets: z.array(z.string()).default(['booking', 'intake']),
  notes: z.string().trim().max(1000).optional().nullable(),
});
export type CreateEmbedOriginRequest = z.input<typeof CreateEmbedOriginRequest>;

export const EmbedOriginsListResponse = z.object({
  items: z.array(PlatformEmbedOriginItem),
  total: z.number().int(),
});
export type EmbedOriginsListResponse = z.infer<typeof EmbedOriginsListResponse>;
