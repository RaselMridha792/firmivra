import type { Prisma } from '@firmivra/db';
import { z } from 'zod';

// Which provider company a payroll client's records come from, kept in the client's settings. One
// Integrations connection is one company at the provider, so at most one payroll client of a
// connection holds its link: the other clients of the firm are never given that company's pay.

const CompanyLink = z.object({
  connectionId: z.uuid(),
  /** A digest of the provider's company id; null until the first sync has read the company. */
  company: z.string().nullable(),
  /** The provider's changes up to here are imported; null before the first full import. */
  changesThrough: z.iso.datetime().nullable(),
});
export type CompanyLink = z.infer<typeof CompanyLink>;

const asObject = (settings: unknown) =>
  (settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}) as {
    [key: string]: Prisma.InputJsonValue;
  };

export const companyLinkOf = (settings: unknown): CompanyLink | null =>
  CompanyLink.safeParse(asObject(settings)['providerCompany']).data ?? null;

export const withCompanyLink = (settings: unknown, link: CompanyLink): Prisma.InputJsonObject => ({
  ...asObject(settings),
  providerCompany: link,
});
