// SA-SYS-F8 API contract: Super Admin's platform restrictions (admin/system-settings/precedence)
// and the firm's own setting policies and locks (business/setting-policies). The key names a
// catalog entry, and the value is checked against that entry, so a bad value is a 400.
import { z } from 'zod';
import { SettingKey, settingEntry } from './catalog.js';

const DateTime = z.iso.datetime({ offset: true });
const Reason = z.string().trim().min(1).max(500);
const Version = z.number().int().min(1);
/**
 * A setting's value: every catalog setting holds one scalar (a switch, a zone, a format). Not
 * `z.json()`: a flat schema keeps the request readable to the tenant-isolation body reader.
 */
export const SettingValue = z.union([z.boolean(), z.number(), z.string().max(500)]);
export type SettingValue = z.infer<typeof SettingValue>;

/** The value must be one the catalog entry allows. */
const valueFits = (
  body: { key: string; value?: unknown },
  ctx: z.RefinementCtx,
  level: 'platformRestriction' | 'firmLock',
) => {
  const entry = settingEntry(body.key);
  if (!entry) return;
  if (!entry[level]) {
    ctx.addIssue({
      code: 'custom',
      path: ['key'],
      message:
        level === 'platformRestriction'
          ? 'This setting cannot be restricted by the platform'
          : 'This setting cannot be set or locked by the firm',
    });
    return;
  }
  if ('value' in body && !entry.value.safeParse(body.value).success) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'This value is not allowed here' });
  }
};

/** What the catalog says about a setting (the same for both sites). */
const CatalogFacts = z.object({
  key: SettingKey,
  label: z.string(),
  description: z.string(),
  platformRestriction: z.boolean(),
  firmLock: z.boolean(),
  userChoice: z.boolean(),
  defaultLabel: z.string(),
  modules: z.array(z.string()),
  takesEffect: z.string(),
  rollbackOwner: z.string(),
});

// ---------- Super Admin ----------

export const AdminSettingRestriction = z.object({
  value: SettingValue,
  reason: z.string(),
  version: z.number().int(),
  updatedAt: DateTime,
  updatedBy: z.string().nullable(),
});
export type AdminSettingRestriction = z.infer<typeof AdminSettingRestriction>;

export const AdminSettingPrecedenceItem = CatalogFacts.extend({
  firmValueAt: z.string().nullable(),
  userValueAt: z.string().nullable(),
  restriction: AdminSettingRestriction.nullable(),
  /** Firms with their own value for it, and how many of those lock it. */
  firmPolicies: z.object({ total: z.number().int(), locked: z.number().int() }),
});
export type AdminSettingPrecedenceItem = z.infer<typeof AdminSettingPrecedenceItem>;

export const AdminSettingPrecedenceList = z.object({ items: z.array(AdminSettingPrecedenceItem) });
export type AdminSettingPrecedenceList = z.infer<typeof AdminSettingPrecedenceList>;

/** Sets (version null) or changes (the version it started from) a platform restriction. */
export const SetAdminSettingRestrictionRequest = z
  .strictObject({
    key: SettingKey,
    value: SettingValue,
    reason: Reason,
    version: Version.nullable(),
  })
  .superRefine((b, ctx) => valueFits(b, ctx, 'platformRestriction'));
export type SetAdminSettingRestrictionRequest = z.infer<typeof SetAdminSettingRestrictionRequest>;

/** Lifts a platform restriction; the reason goes to the audit row's length only. */
export const LiftAdminSettingRestrictionRequest = z
  .strictObject({ key: SettingKey, reason: Reason, version: Version })
  .superRefine((b, ctx) => valueFits(b, ctx, 'platformRestriction'));
export type LiftAdminSettingRestrictionRequest = z.infer<typeof LiftAdminSettingRestrictionRequest>;

// ---------- Firm (Owner and Admin) ----------

export const FirmSettingPolicy = z.object({
  value: SettingValue,
  locked: z.boolean(),
  version: z.number().int(),
  updatedAt: DateTime,
  updatedBy: z.string().nullable(),
});
export type FirmSettingPolicy = z.infer<typeof FirmSettingPolicy>;

export const FirmSettingPolicyItem = CatalogFacts.extend({
  /** A platform restriction over it: the firm can't set or lock it while one is in place. */
  restriction: z.object({ value: SettingValue, reason: z.string() }).nullable(),
  policy: FirmSettingPolicy.nullable(),
});
export type FirmSettingPolicyItem = z.infer<typeof FirmSettingPolicyItem>;

export const FirmSettingPolicyList = z.object({ items: z.array(FirmSettingPolicyItem) });
export type FirmSettingPolicyList = z.infer<typeof FirmSettingPolicyList>;

/** Sets (version null) or changes (the version it started from) the firm's value and lock. */
export const SetFirmSettingPolicyRequest = z
  .strictObject({
    key: SettingKey,
    value: SettingValue,
    locked: z.boolean(),
    version: Version.nullable(),
  })
  .superRefine((b, ctx) => valueFits(b, ctx, 'firmLock'));
export type SetFirmSettingPolicyRequest = z.infer<typeof SetFirmSettingPolicyRequest>;

/** Back to inherit: removes the firm's row. */
export const ResetFirmSettingPolicyRequest = z
  .strictObject({ key: SettingKey, version: Version })
  .superRefine((b, ctx) => valueFits(b, ctx, 'firmLock'));
export type ResetFirmSettingPolicyRequest = z.infer<typeof ResetFirmSettingPolicyRequest>;
