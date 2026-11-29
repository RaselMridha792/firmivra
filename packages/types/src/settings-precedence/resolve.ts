// SA-SYS-F8: the one precedence rule. A mandatory platform restriction, then the firm's lock,
// then the person's own choice, then the firm's unlocked value, then the default. The answer
// carries where the value came from and whether the person may change it, with the reason.
import type { SettingCatalogEntry } from './catalog.js';

export const SETTING_SOURCES = [
  'PLATFORM_RESTRICTION',
  'FIRM_LOCK',
  'USER',
  'FIRM',
  'DEFAULT',
] as const;
export type SettingSource = (typeof SETTING_SOURCES)[number];

export interface SettingInputs<T> {
  /** The platform restriction's value and reason, if Super Admin set one. */
  restriction?: { value: T; reason: string } | null;
  /** The firm's value and whether it is locked (`firm_setting_policies`, or the firm's own column). */
  firm?: { value: T; locked: boolean } | null;
  /** The person's own choice, if they made one. */
  user?: T | null;
  /** The value when nothing above sets one. */
  fallback: T;
}

export interface ResolvedSetting<T> {
  value: T;
  source: SettingSource;
  /** The person (or the firm, for a restriction) can't change it. */
  locked: boolean;
  /** Why it is locked: the restriction's reason, or the firm's lock. Null when not locked. */
  reason: string | null;
}

export const FIRM_LOCK_REASON = 'Your firm has set this for everyone.';

/**
 * The effective value of one setting. The levels the catalog entry doesn't allow are ignored,
 * so a stray row never changes the answer.
 */
export function resolveSetting<T>(
  entry: Pick<SettingCatalogEntry, 'platformRestriction' | 'firmLock' | 'userChoice'>,
  inputs: SettingInputs<T>,
): ResolvedSetting<T> {
  const { restriction, firm, user, fallback } = inputs;
  if (entry.platformRestriction && restriction) {
    return {
      value: restriction.value,
      source: 'PLATFORM_RESTRICTION',
      locked: true,
      reason: restriction.reason,
    };
  }
  if (entry.firmLock && firm?.locked) {
    return { value: firm.value, source: 'FIRM_LOCK', locked: true, reason: FIRM_LOCK_REASON };
  }
  if (entry.userChoice && user !== undefined && user !== null) {
    return { value: user, source: 'USER', locked: false, reason: null };
  }
  if (firm) return { value: firm.value, source: 'FIRM', locked: false, reason: null };
  return { value: fallback, source: 'DEFAULT', locked: false, reason: null };
}
