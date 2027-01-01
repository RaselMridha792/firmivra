import { ConflictException } from '@nestjs/common';
import type { Database, TxClient } from '@firmivra/db';
import { FIRM_LOCK_REASON, type SettingKey, type SettingValue } from '@firmivra/types';

// SA-SYS-F8: what the existing write paths ask before they save a governed setting. A platform
// restriction (Super Admin, platform data) is read in platform scope; a firm's lock in the
// firm's own scope, inside the caller's transaction.

/** 409 SETTING_LOCKED, with the reason the screens show next to the disabled control. */
export const settingLocked = (reason: string) =>
  new ConflictException({
    code: 'SETTING_LOCKED',
    message: `This setting is locked: ${reason}`,
    reason,
  });

/** The platform restriction on a setting, or null when there is none. */
export async function platformRestriction(
  db: Pick<Database, 'forPlatform'>,
  key: SettingKey,
): Promise<{ value: SettingValue; reason: string } | null> {
  const row = await db.forPlatform().platformSettingRestriction.findUnique({
    where: { settingKey: key },
    select: { value: true, reason: true },
  });
  return row ? { value: row.value as SettingValue, reason: row.reason } : null;
}

/** The firm's locked value for a setting, or null when the firm hasn't locked it. */
export async function firmLock(
  tx: TxClient,
  businessId: string,
  key: SettingKey,
): Promise<{ value: SettingValue; reason: string } | null> {
  const row = await tx.firmSettingPolicy.findUnique({
    where: { businessId_settingKey: { businessId, settingKey: key } },
    select: { value: true, locked: true },
  });
  return row?.locked ? { value: row.value as SettingValue, reason: FIRM_LOCK_REASON } : null;
}
