// Client Portal Review 3 R13: Help sits beside Log Out on every portal page and opens Contact
// Support with the firm's contact and Send a Message. Mock mode, as the client. Synthetic data.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

for (const path of ['/lvp/home', '/lvp/services']) {
  test(`${path}: Help beside Log Out opens Contact Support`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(portal(path));
    const menu = page.getByRole('navigation', { name: 'Main' });
    const help = menu.getByRole('button', { name: 'Help' });
    await expect(help).toBeVisible({ timeout: 60_000 });
    await expect(menu.getByRole('button', { name: 'Log Out' })).toBeVisible();
    await help.click();
    const dialog = page.getByRole('dialog', { name: 'Contact Support' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('link', { name: /Send a Message/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

test('the phone menu has Help too', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/home'));
  await page.getByRole('button', { name: 'Open menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Portal menu' });
  await drawer.getByRole('button', { name: 'Help' }).click();
  await expect(page.getByRole('dialog', { name: 'Contact Support' })).toBeVisible({
    timeout: 60_000,
  });
});
