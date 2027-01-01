// SA-SYS-F8 with F2 and A1: System Settings > Settings Precedence. The precedence order, the
// Control & Impact Map from the settings catalog, and restricting / lifting a setting for every
// firm, with the API answered from the published contract (packages/types/src/settings-precedence).
import {
  AdminSettingPrecedenceItem,
  AdminSettingPrecedenceList,
  SETTING_CATALOG,
} from '@firmivra/types';
import { expect, test, type Page } from '@playwright/test';

const port = Number(process.env['WEB_PORT'] ?? '3000') + 1;
const url = `http://admin.localhost:${port}/system-settings/precedence`;
const BASE = '**/api/v1/admin/system-settings/precedence';

const itemOf = (e: (typeof SETTING_CATALOG)[number]) =>
  AdminSettingPrecedenceItem.parse({
    key: e.key,
    label: e.label,
    description: e.description,
    platformRestriction: e.platformRestriction,
    firmLock: e.firmLock,
    userChoice: e.userChoice,
    defaultLabel: e.defaultLabel,
    firmValueAt: e.firmValueAt,
    userValueAt: e.userValueAt,
    modules: [...e.modules],
    takesEffect: e.takesEffect,
    rollbackOwner: e.rollbackOwner,
    restriction: null,
    firmPolicies: e.firmLock ? { total: 3, locked: 1 } : { total: 0, locked: 0 },
  });

/** A fake API: the list, Restrict and Lift, each checked against the request schema's shape. */
async function mockApi(page: Page) {
  const items = SETTING_CATALOG.map(itemOf);
  const bodies: unknown[] = [];
  await page.route(BASE, (route) =>
    route.fulfill({ json: AdminSettingPrecedenceList.parse({ items }) }),
  );
  await page.route(`${BASE}/restriction`, async (route) => {
    const body = route.request().postDataJSON() as { key: string; value: false; reason: string };
    bodies.push(body);
    const item = items.find((i) => i.key === body.key)!;
    item.restriction = {
      value: body.value,
      reason: body.reason,
      version: (item.restriction?.version ?? 0) + 1,
      updatedAt: '2026-11-29T18:00:00.000Z',
      updatedBy: 'Fake Super Admin',
    };
    await route.fulfill({ json: item });
  });
  await page.route(`${BASE}/restriction/lift`, async (route) => {
    const body = route.request().postDataJSON() as { key: string };
    bodies.push(body);
    const item = items.find((i) => i.key === body.key)!;
    item.restriction = null;
    await route.fulfill({ json: item });
  });
  return bodies;
}

test.use({ timezoneId: 'UTC', viewport: { width: 1440, height: 1024 } });

test('SA-SYS-F2 / A1: the order and one map row per catalog setting', async ({ page }) => {
  await mockApi(page);
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Settings Precedence', level: 1 })).toBeVisible();
  await expect(page.getByTestId('precedence-order').getByRole('listitem')).toHaveCount(5);
  const rows = page.getByTestId('precedence-setting');
  await expect(rows).toHaveCount(SETTING_CATALOG.length);
  const tz = page.getByRole('listitem', { name: 'Staff time zone' });
  await expect(tz.getByText('Firm lock: Yes')).toBeVisible();
  await expect(tz.getByText('3 set their own value · 1 lock it')).toBeVisible();
  await expect(tz.getByText('staff_profiles.time_zone')).toBeVisible();
  // Only a setting the platform may restrict offers it.
  await expect(tz.getByRole('button', { name: 'Restrict for Everyone' })).toHaveCount(0);
  await expect(
    page
      .getByRole('listitem', { name: 'SMS notifications' })
      .getByRole('button', { name: 'Restrict for Everyone' }),
  ).toBeVisible();
});

test('SA-SYS-F8: restrict SMS with a reason, then lift it', async ({ page }) => {
  const bodies = await mockApi(page);
  await page.goto(url);
  const sms = page.getByRole('listitem', { name: 'SMS notifications' });
  await expect(sms.getByText('Not restricted')).toBeVisible();

  await sms.getByRole('button', { name: 'Restrict for Everyone' }).click();
  const dialog = page.getByRole('dialog', { name: 'Restrict for Everyone' });
  await dialog.getByRole('button', { name: 'Restrict for Everyone' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(/Enter the reason/);
  expect(bodies).toHaveLength(0);
  await dialog.getByLabel('Reason').fill('Fake carrier outage');
  await dialog.getByRole('button', { name: 'Restrict for Everyone' }).click();
  await expect(page.getByText('SMS notifications: restricted for everyone.')).toBeVisible();
  expect(bodies[0]).toEqual({
    key: 'notifications.sms',
    value: false,
    reason: 'Fake carrier outage',
    version: null,
  });
  await expect(sms.getByText('Restricted: Off')).toBeVisible();
  await expect(sms.getByTestId('restriction')).toContainText('Fake carrier outage');
  await expect(sms.getByTestId('restriction')).toContainText('Version 1');

  await sms.getByRole('button', { name: 'Lift Restriction' }).click();
  const lift = page.getByRole('dialog', { name: 'Lift Restriction' });
  await lift.getByLabel('Reason').fill('Fake carrier fixed');
  await lift.getByRole('button', { name: 'Lift Restriction' }).click();
  await expect(sms.getByText('Not restricted')).toBeVisible();
  expect(bodies[1]).toEqual({ key: 'notifications.sms', reason: 'Fake carrier fixed', version: 1 });
});

test('a phone width keeps the page without sideways scroll; the API down shows a quiet line', async ({
  page,
}) => {
  await mockApi(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(url);
  await expect(page.getByTestId('precedence-setting')).toHaveCount(SETTING_CATALOG.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );

  await page.unroute(BASE);
  await page.route(BASE, (route) => route.fulfill({ status: 503, json: {} }));
  await page.setViewportSize({ width: 1440, height: 1024 });
  await page.reload();
  await expect(page.getByText('Could not load this right now.')).toBeVisible();
});
