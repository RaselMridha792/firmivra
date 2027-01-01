// SA-SYS-F8 on the SMS paths, with fakes: the platform restriction is global data, so an e2e that
// sets it would switch texts off for every other test running at the same time.
import { describe, expect, it, vi } from 'vitest';
import { NotificationsService } from '../../src/notifications/notifications.service.js';
import { PreferenceSource } from '../../src/notify/preferences.js';

const FIRM_ID = '00000000-0000-4000-8000-000000000001';
const USER_ID = '00000000-0000-4000-8000-000000000002';
const RESTRICTION = { value: false, reason: 'Fake carrier outage' };

const platform = (row: typeof RESTRICTION | null) =>
  vi.fn(() => ({ platformSettingRestriction: { findUnique: () => Promise.resolve(row) } }));

describe('SA-SYS-F8: the SMS restriction when a text would go out', () => {
  it('no text at all while restricted, an ACCOUNT one too; email is untouched', async () => {
    const forBusiness = vi.fn(() => {
      throw new Error('queried');
    });
    const source = new PreferenceSource({
      forBusiness,
      forPlatform: platform(RESTRICTION),
    } as never);
    expect(await source.allows(FIRM_ID, { userId: USER_ID }, 'ACCOUNT', 'sms')).toBe(false);
    expect(await source.allows(FIRM_ID, { userId: USER_ID }, 'BILLING', 'sms')).toBe(false);
    expect(await source.allows(FIRM_ID, { userId: USER_ID }, 'ACCOUNT', 'email')).toBe(true);
    expect(await source.allows(FIRM_ID, { userId: USER_ID }, 'BILLING', 'email')).toBe(true);
    expect(forBusiness).not.toHaveBeenCalled();
  });

  it('with no restriction, the rules before apply (ACCOUNT goes out)', async () => {
    const forPlatform = platform(null);
    const source = new PreferenceSource({ forBusiness: vi.fn(), forPlatform } as never);
    expect(await source.allows(FIRM_ID, { userId: USER_ID }, 'ACCOUNT', 'sms')).toBe(true);
    expect(forPlatform).toHaveBeenCalled();
  });
});

describe('SA-SYS-F8: the SMS restriction on My Settings > Notifications', () => {
  const service = (row: typeof RESTRICTION | null) =>
    new NotificationsService(
      {
        forPlatform: platform(row),
        forBusiness: () => {
          throw new Error('reached the texts check');
        },
      } as never,
      {} as never,
    );
  const me = { businessId: FIRM_ID, userId: USER_ID, side: 'staff' as const };

  it('turning a text on is 409 SETTING_LOCKED with the reason, before anything is saved', async () => {
    const error = await service(RESTRICTION)
      .updatePreferences(me, { items: [{ category: 'BILLING', sms: true }] })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 409,
      response: { code: 'SETTING_LOCKED', reason: 'Fake carrier outage' },
    });
  });

  it('without a restriction it goes on to the usual checks', async () => {
    await expect(
      service(null).updatePreferences(me, { items: [{ category: 'BILLING', sms: true }] }),
    ).rejects.toThrow('reached the texts check');
  });
});
