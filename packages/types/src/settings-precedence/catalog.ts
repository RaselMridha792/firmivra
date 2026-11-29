// SA-SYS-F8: the one catalog of governed settings. Each entry says which precedence levels apply
// to it, where its firm and user values live today, what it touches and who rolls it back. The
// resolver (resolve.ts), the Super Admin restrictions, the firm locks and the SA-SYS-A1 map all
// read this list, so a new governed setting is one more entry here and no schema change.
import { z } from 'zod';

/** A real IANA time zone ("America/New_York"), as the runtime knows it. */
const IanaTimeZone = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Not a known time zone');

export const SETTING_DATE_FORMATS = ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] as const;

/** The precedence levels, highest first. */
export const SETTING_LEVELS = ['PLATFORM_RESTRICTION', 'FIRM_LOCK', 'USER', 'DEFAULT'] as const;
export type SettingLevel = (typeof SETTING_LEVELS)[number];

export interface SettingCatalogEntry<V extends z.ZodType = z.ZodType> {
  key: string;
  label: string;
  description: string;
  /** Super Admin may force one value on every firm and user, with a reason. */
  platformRestriction: boolean;
  /** The firm's Owner/Admin may set the firm's value and lock it so users can't change it. */
  firmLock: boolean;
  /** A user picks their own value (unless something above forbids it). */
  userChoice: boolean;
  /** The values a restriction or a firm policy may hold. */
  value: V;
  /** The value when no level sets one, in words (some come from the firm, e.g. its time zone). */
  defaultLabel: string;
  /** Where the firm's own value lives today, if it has one outside `firm_setting_policies`. */
  firmValueAt: string | null;
  /** Where a user's choice lives today. */
  userValueAt: string | null;
  /** The modules whose behaviour follows this setting. */
  modules: string[];
  /** When a change reaches people. */
  takesEffect: string;
  /** Who rolls a bad change back. */
  rollbackOwner: string;
}

const entry = <V extends z.ZodType>(e: SettingCatalogEntry<V>) => e;

/**
 * The first three governed settings (approved by the lead, Nov 29, firmivra-team issue 60): one
 * per level, so the map shows a platform restriction, a firm lock and a firm value with a default.
 */
export const SETTING_CATALOG = [
  entry({
    key: 'notifications.sms',
    label: 'SMS notifications',
    description:
      'Whether people can receive notifications by text message. A platform restriction can turn texts off for everyone.',
    platformRestriction: true,
    firmLock: false,
    userChoice: true,
    // A restriction may only switch texts off: nobody is opted in to texts by the platform.
    value: z.literal(false),
    defaultLabel: 'Off until the person turns texts on',
    firmValueAt: null,
    userValueAt: 'notification_preferences.sms',
    modules: ['Notifications', 'Appointments reminders', 'Tasks reminders'],
    takesEffect: 'The next notification sent',
    rollbackOwner: 'Super Admin',
  }),
  entry({
    key: 'staff.time_zone',
    label: 'Staff time zone',
    description:
      "The time zone a staff member sees times in. The firm can lock everyone to one zone, usually the firm's own.",
    platformRestriction: false,
    firmLock: true,
    userChoice: true,
    value: IanaTimeZone,
    defaultLabel: "The firm's time zone",
    firmValueAt: 'business_settings.timezone',
    userValueAt: 'staff_profiles.time_zone',
    modules: ['Dashboard', 'Appointments', 'Tasks', 'Audit Log'],
    takesEffect: "The staff member's next page load",
    rollbackOwner: "The firm's Owner or Admin",
  }),
  entry({
    key: 'firm.date_format',
    label: 'Date format',
    description: 'How the firm writes dates on screens, documents and emails.',
    platformRestriction: false,
    firmLock: false,
    userChoice: false,
    value: z.enum(SETTING_DATE_FORMATS),
    defaultLabel: 'The new-firm default set (MM/DD/YYYY unless changed)',
    firmValueAt: 'business_settings.date_format',
    userValueAt: null,
    modules: ['Invoices', 'Documents', 'Emails', 'Reports'],
    takesEffect: 'The next page, document or email',
    rollbackOwner: "The firm's Owner or Admin",
  }),
] as const;

export type SettingKey = (typeof SETTING_CATALOG)[number]['key'];
export const SETTING_KEYS = SETTING_CATALOG.map((e) => e.key) as [SettingKey, ...SettingKey[]];
export const SettingKey = z.enum(SETTING_KEYS);

/** The catalog entry for a key; undefined for a key the catalog doesn't name. */
export const settingEntry = (key: string): SettingCatalogEntry | undefined =>
  SETTING_CATALOG.find((e) => e.key === key);
