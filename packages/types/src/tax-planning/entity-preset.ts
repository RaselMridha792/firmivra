/** C24 (Tax Planning Review 2): the plan's entity presets; a custom entity can still be typed. */
export const TAX_PLAN_ENTITY_PRESETS = [
  'Individual',
  'Sole Proprietor',
  'LLC',
  'S Corp',
  'C Corp',
  'Partnership',
] as const;
export type TaxPlanEntityPreset = (typeof TAX_PLAN_ENTITY_PRESETS)[number];

/**
 * The entity types a business client's record in Clients offers that stand for exactly one plan
 * preset. Professional Corporation, Nonprofit and a typed "Other" stand for none: a professional
 * corporation may be taxed as an S or a C corporation, and a nonprofit has no preset.
 */
const FROM_CLIENTS: Record<string, TaxPlanEntityPreset> = {
  'sole proprietorship': 'Sole Proprietor',
  llc: 'LLC',
  's corporation': 'S Corp',
  'c corporation': 'C Corp',
  partnership: 'Partnership',
};

/**
 * Tax Planning Review 3 (R13): the plan's entity preset for a client, from the client's own record
 * in Clients, when it maps one-to-one: an Individual client is "Individual"; a Business client's
 * entity type maps by the table above (ignoring case and spacing; a value that already is a
 * preset stands for itself, except "Individual"). Null when nothing maps: no prefill, and the
 * staff member picks the entity type.
 */
export function entityPresetFor(
  accountType: string,
  clientEntityType: string | null | undefined,
): TaxPlanEntityPreset | null {
  if (accountType === 'INDIVIDUAL') return 'Individual';
  if (accountType !== 'BUSINESS') return null;
  const key = clientEntityType?.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!key) return null;
  const mapped = FROM_CLIENTS[key];
  if (mapped) return mapped;
  return TAX_PLAN_ENTITY_PRESETS.find((p) => p !== 'Individual' && p.toLowerCase() === key) ?? null;
}
