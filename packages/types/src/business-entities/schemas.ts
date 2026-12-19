import { z } from 'zod';

const DateTime = z.iso.datetime({ offset: true });

export const BusinessEntityId = z.uuid();

const addressFields = {
  addressLine1: z.string().nullable(),
  addressLine2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().length(2),
};

/** The legal identity shown on invoices and invoice PDFs. Payment methods remain firm-wide. */
export const BusinessEntityInvoiceIdentity = z.object({
  legalName: z.string(),
  ...addressFields,
  logoUrl: z.string().nullable(),
});
export type BusinessEntityInvoiceIdentity = z.infer<typeof BusinessEntityInvoiceIdentity>;

export const BusinessEntity = BusinessEntityInvoiceIdentity.omit({ logoUrl: true }).extend({
  id: z.uuid(),
  isDefault: z.boolean(),
  hasLogo: z.boolean(),
  hasLightLogo: z.boolean(),
  archivedAt: DateTime.nullable(),
  createdAt: DateTime,
  updatedAt: DateTime,
  version: z.string(),
});
export type BusinessEntity = z.infer<typeof BusinessEntity>;

export const BusinessEntityList = z.object({ items: z.array(BusinessEntity) });
export type BusinessEntityList = z.infer<typeof BusinessEntityList>;

const legalName = z.string().trim().min(1, 'Enter the legal name').max(200);
const optionalText = (max: number) => z.string().trim().max(max).nullable();
const entityFields = {
  legalName,
  addressLine1: optionalText(200).optional(),
  addressLine2: optionalText(200).optional(),
  city: optionalText(100).optional(),
  state: optionalText(100).optional(),
  postalCode: optionalText(32).optional(),
  country: z.string().trim().length(2).toUpperCase().optional(),
  isDefault: z.boolean().optional(),
};

export const CreateBusinessEntityRequest = z.strictObject(entityFields);
export type CreateBusinessEntityRequest = z.input<typeof CreateBusinessEntityRequest>;

export const UpdateBusinessEntityRequest = z
  .strictObject(entityFields)
  .partial()
  .extend({ version: z.string().min(1).max(100) });
export type UpdateBusinessEntityRequest = z.input<typeof UpdateBusinessEntityRequest>;

export const BusinessEntityLogoUploadRequest = z.strictObject({
  variant: z.enum(['dark', 'light']).default('dark'),
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  sizeBytes: z.number().int().positive().max(2_097_152),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type BusinessEntityLogoUploadRequest = z.input<typeof BusinessEntityLogoUploadRequest>;

export const BusinessEntityLogoUploadConfirmRequest = z.strictObject({
  uploadToken: z.string().min(1).max(8192),
});

export const BusinessEntityLogoVariant = z.enum(['dark', 'light']);
export type BusinessEntityLogoVariant = z.infer<typeof BusinessEntityLogoVariant>;
