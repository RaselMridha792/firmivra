// SA-SYS-F8 on the firm side: Settings > System Preferences sets and locks the staff time zone;
// while it is locked, Create Staff and Edit Staff show that zone disabled with the reason. Mock
// mode as the Owner, with the setting-policies API answered from the published contract.
// Synthetic data only.
import { FirmSettingPolicyItem, FirmSettingPolicyList, SETTING_CATALOG } from '@firmivra/types';
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const API = '**/api/v1/business/setting-policies';
const HANA = '0199c0a0-0a00-7000-8000-000000000006';

type Policy = NonNullable<FirmSettingPolicyItem['policy']>;

async function mockPolicies(page: Page, start: Policy | null = null) {
  let policy = start;
  const bodies: unknown[] = [];
  const items = () =>
    SETTING_CATALOG.map((e) =>
      FirmSettingPolicyItem.parse({
        key: e.key,
        label: e.label,
        description: e.description,
        platformRestriction: e.platformRestriction,
        firmLock: e.firmLock,
        userChoice: e.userChoice,
        defaultLabel: e.defaultLabel,
        modules: [...e.modules],
        takesEffect: e.takesEffect,
        rollbackOwner: e.rollbackOwner,
        restriction: null,
        policy: e.key === 'staff.time_zone' ? policy : null,
      }),
    );
  const zone = () => items().find((i) => i.key === 'staff.time_zone')!;
  await page.route(API, async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { value: string; locked: boolean };
      bodies.push(body);
      policy = {
        value: body.value,
        locked: body.locked,
        version: (policy?.version ?? 0) + 1,
        updatedAt: '2026-11-29T18:00:00.000Z',
        updatedBy: 'Fake Owner',
      };
      return route.fulfill({ json: zone() });
    }
    return route.fulfill({ json: FirmSettingPolicyList.parse({ items: items() }) });
  });
  await page.route(`${API}/reset`, async (route) => {
    bodies.push(route.request().postDataJSON());
    policy = null;
    await route.fulfill({ json: zone() });
  });
  return bodies;
}

const LOCKED: Policy = {
  value: 'America/Denver',
  locked: true,
  version: 3,
  updatedAt: '2026-11-29T18:00:00.000Z',
  updatedBy: 'Fake Owner',
};

test.use({ viewport: { width: 1440, height: 1000 } });

test('System Preferences: lock the staff time zone, then reset it', async ({ page }) => {
  const bodies = await mockPolicies(page);
  await page.goto(app('/settings/preferences'));
  const card = page.getByTestId('staff-time-zone');
  await expect(card.getByTestId('staff-zone-state')).toHaveText(/Not set/, { timeout: 60_000 });
  await card.getByLabel('Staff time zone').selectOption('America/Chicago');
  await card.getByLabel('Lock it, so no staff member can use another zone').check();
  await card.getByRole('button', { name: 'Save Staff Time Zone' }).click();
  await expect(card.getByRole('status')).toHaveText('Staff time zone locked.');
  expect(bodies[0]).toEqual({
    key: 'staff.time_zone',
    value: 'America/Chicago',
    locked: true,
    version: null,
  });
  await expect(card.getByTestId('staff-zone-state')).toHaveText(
    'Locked to America/Chicago by Fake Owner · Version 1',
  );

  await card.getByRole('button', { name: 'Reset' }).click();
  await expect(card.getByRole('status')).toHaveText('Staff time zone reset.');
  expect(bodies[1]).toEqual({ key: 'staff.time_zone', version: 1 });
  await expect(card.getByTestId('staff-zone-state')).toHaveText(/Not set/);
});

test('a locked zone shows disabled, with the reason, in Create Staff and Edit Staff', async ({
  page,
}) => {
  await mockPolicies(page, LOCKED);
  await page.goto(app('/team/new/details'));
  const create = page.getByLabel('Time Zone');
  await expect(create).toBeDisabled({ timeout: 60_000 });
  await expect(create).toHaveValue('America/Denver');
  await expect(page.getByText(/Your firm has set this for everyone/)).toBeVisible();

  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
  const edit = page.getByLabel('Time Zone');
  await expect(edit).toBeDisabled();
  await expect(edit).toHaveValue('America/Denver');
});

test('an unlocked firm value leaves the zone free in Edit Staff', async ({ page }) => {
  await mockPolicies(page, { ...LOCKED, locked: false });
  await page.goto(app(`/team/${HANA}`));
  await expect(page.getByLabel('First Name *')).toHaveValue('Hana', { timeout: 60_000 });
  await expect(page.getByLabel('Time Zone')).toBeEnabled();
});
