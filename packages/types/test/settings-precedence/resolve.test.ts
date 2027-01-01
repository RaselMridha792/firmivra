// SA-SYS-F8: the precedence rule and the request checks against the catalog.
import { describe, expect, it } from 'vitest';
import {
  FIRM_LOCK_REASON,
  LiftAdminSettingRestrictionRequest,
  ResetFirmSettingPolicyRequest,
  SETTING_CATALOG,
  SetAdminSettingRestrictionRequest,
  SetFirmSettingPolicyRequest,
  resolveSetting,
  settingEntry,
} from '../../src/index.js';

const ALL = { platformRestriction: true, firmLock: true, userChoice: true };

describe('resolveSetting', () => {
  it('a platform restriction wins over everything, locked with its reason', () => {
    expect(
      resolveSetting(ALL, {
        restriction: { value: 'R', reason: 'Carrier outage' },
        firm: { value: 'F', locked: true },
        user: 'U',
        fallback: 'D',
      }),
    ).toEqual({
      value: 'R',
      source: 'PLATFORM_RESTRICTION',
      locked: true,
      reason: 'Carrier outage',
    });
  });

  it("then the firm's lock, over the person's choice", () => {
    expect(
      resolveSetting(ALL, { firm: { value: 'F', locked: true }, user: 'U', fallback: 'D' }),
    ).toEqual({ value: 'F', source: 'FIRM_LOCK', locked: true, reason: FIRM_LOCK_REASON });
  });

  it("then the person's choice, over the firm's unlocked value", () => {
    expect(
      resolveSetting(ALL, { firm: { value: 'F', locked: false }, user: 'U', fallback: 'D' }),
    ).toEqual({ value: 'U', source: 'USER', locked: false, reason: null });
  });

  it("then the firm's unlocked value, then the default", () => {
    expect(resolveSetting(ALL, { firm: { value: 'F', locked: false }, fallback: 'D' })).toEqual({
      value: 'F',
      source: 'FIRM',
      locked: false,
      reason: null,
    });
    expect(resolveSetting(ALL, { user: null, fallback: 'D' })).toEqual({
      value: 'D',
      source: 'DEFAULT',
      locked: false,
      reason: null,
    });
  });

  it('a false choice is still a choice', () => {
    expect(resolveSetting(ALL, { user: false, fallback: true }).source).toBe('USER');
  });

  it("ignores a level the catalog entry doesn't allow", () => {
    const userOnly = { platformRestriction: false, firmLock: false, userChoice: true };
    expect(
      resolveSetting(userOnly, {
        restriction: { value: 'R', reason: 'x' },
        firm: { value: 'F', locked: true },
        user: 'U',
        fallback: 'D',
      }).source,
    ).toBe('USER');
    const firmOnly = { platformRestriction: false, firmLock: false, userChoice: false };
    expect(
      resolveSetting(firmOnly, { user: 'U', firm: { value: 'F', locked: true }, fallback: 'D' }),
    ).toEqual({ value: 'F', source: 'FIRM', locked: false, reason: null });
  });
});

describe('the catalog', () => {
  it('has unique keys in the database form, and one setting per level', () => {
    const keys = SETTING_CATALOG.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);
    expect(SETTING_CATALOG.some((e) => e.platformRestriction)).toBe(true);
    expect(SETTING_CATALOG.some((e) => e.firmLock)).toBe(true);
    expect(SETTING_CATALOG.some((e) => !e.platformRestriction && !e.firmLock)).toBe(true);
  });

  it('checks each value', () => {
    expect(settingEntry('notifications.sms')!.value.safeParse(false).success).toBe(true);
    expect(settingEntry('notifications.sms')!.value.safeParse(true).success).toBe(false);
    expect(settingEntry('staff.time_zone')!.value.safeParse('America/Chicago').success).toBe(true);
    expect(settingEntry('staff.time_zone')!.value.safeParse('Mars/Olympus').success).toBe(false);
    expect(settingEntry('firm.date_format')!.value.safeParse('YYYY-MM-DD').success).toBe(true);
    expect(settingEntry('unknown.key')).toBeUndefined();
  });

  it('keeps the audit history period to 1 to 10 whole years, and a lead time to 0 to 30 days', () => {
    const fits = (key: string, value: unknown) => settingEntry(key)!.value.safeParse(value).success;
    for (const years of [1, 7, 10]) expect(fits('audit.retention_days', years * 365)).toBe(true);
    for (const bad of [0, 364, 400, 11 * 365, '365'])
      expect(fits('audit.retention_days', bad)).toBe(false);
    for (const days of [0, 30]) expect(fits('tax_payment.lead_business_days', days)).toBe(true);
    for (const bad of [-1, 31, 1.5])
      expect(fits('tax_payment.lead_business_days', bad)).toBe(false);
    expect(fits('tax_payment.cutoff_time', '15:00')).toBe(true);
    for (const bad of ['24:00', '3 PM', '9:00'])
      expect(fits('tax_payment.cutoff_time', bad)).toBe(false);
  });
});

describe('the requests', () => {
  it('a restriction: only on a restrictable setting, with an allowed value and a reason', () => {
    const ok = { key: 'notifications.sms', value: false, reason: 'Carrier outage', version: null };
    expect(SetAdminSettingRestrictionRequest.safeParse(ok).success).toBe(true);
    expect(SetAdminSettingRestrictionRequest.safeParse({ ...ok, value: true }).success).toBe(false);
    expect(SetAdminSettingRestrictionRequest.safeParse({ ...ok, reason: '  ' }).success).toBe(
      false,
    );
    expect(
      SetAdminSettingRestrictionRequest.safeParse({ ...ok, key: 'staff.time_zone', value: 'UTC' })
        .success,
    ).toBe(false);
    expect(SetAdminSettingRestrictionRequest.safeParse({ ...ok, key: 'nope.key' }).success).toBe(
      false,
    );
    expect(SetAdminSettingRestrictionRequest.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(
      LiftAdminSettingRestrictionRequest.safeParse({
        key: 'notifications.sms',
        reason: 'x',
        version: 0,
      }).success,
    ).toBe(false);
  });

  it('a firm policy: only on a lockable setting, with an allowed value', () => {
    const ok = { key: 'staff.time_zone', value: 'America/Denver', locked: true, version: null };
    expect(SetFirmSettingPolicyRequest.safeParse(ok).success).toBe(true);
    expect(SetFirmSettingPolicyRequest.safeParse({ ...ok, value: 'Nowhere/Here' }).success).toBe(
      false,
    );
    expect(
      SetFirmSettingPolicyRequest.safeParse({ ...ok, key: 'notifications.sms', value: false })
        .success,
    ).toBe(false);
    expect(
      ResetFirmSettingPolicyRequest.safeParse({ key: 'staff.time_zone', version: 2 }).success,
    ).toBe(true);
    expect(
      ResetFirmSettingPolicyRequest.safeParse({ key: 'firm.date_format', version: 2 }).success,
    ).toBe(false);
  });
});
