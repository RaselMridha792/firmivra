import { z } from 'zod';
import type { MembershipRole } from '../db-enums.js';

// Tax Returns F31/F32 (Octavia's answer, Dec 16): the Owner, an Admin and a Tax Preparer may see a
// full SSN or EIN, one view at a time, each view audited; every other role sees only the last 4,
// everywhere in the system and in exports. Nothing else ever returns the full number.

/** The roles that may see a full SSN or EIN (a client's, or a business return's own EIN). */
export const TAX_ID_FULL_VIEW_ROLES = [
  'OWNER',
  'ADMIN',
  'TAX_PREPARER',
] as const satisfies readonly MembershipRole[];

/** True for a role in TAX_ID_FULL_VIEW_ROLES. */
export const canSeeFullTaxId = (role: string | null | undefined): boolean =>
  (TAX_ID_FULL_VIEW_ROLES as readonly string[]).includes(role ?? '');

export const TaxIdField = z.enum(['ssn', 'ein']);
export type TaxIdField = z.infer<typeof TaxIdField>;

/**
 * POST /business/clients/{id}/tax-ids/reveal: one view of the client's full SSN or EIN. 403
 * TAX_ID_FULL_VIEW_DENIED for a role not in TAX_ID_FULL_VIEW_ROLES, 404 when none is on file (or
 * the client is out of reach), 503 ENCRYPTION_UNAVAILABLE when it can't be read right now.
 */
export const RevealTaxIdRequest = z.strictObject({ field: TaxIdField });
export type RevealTaxIdRequest = z.input<typeof RevealTaxIdRequest>;

/** The full number, 9 digits. Shown once and never cached (Cache-Control: no-store). */
export const RevealedTaxId = z.object({
  field: TaxIdField,
  value: z.string().regex(/^\d{9}$/),
});
export type RevealedTaxId = z.infer<typeof RevealedTaxId>;

/** "123-45-6789" for an SSN, "12-3456789" for an EIN; a value that isn't 9 digits as given. */
export function formatTaxId(field: TaxIdField, value: string): string {
  if (!/^\d{9}$/.test(value)) return value;
  return field === 'ssn'
    ? `${value.slice(0, 3)}-${value.slice(3, 5)}-${value.slice(5)}`
    : `${value.slice(0, 2)}-${value.slice(2)}`;
}
