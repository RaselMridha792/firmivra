import { expect, test } from '@playwright/test';

// Clients Review 3 R24 (required design change, first pass): the client portal's pages have one
// plain header at the top: the title and sub-line on the page background, with no band, leaves,
// script line or slogan. The greeting and the page titles and controls stay. Mock mode, the
// portal's client; synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-r24';

test.describe.configure({ timeout: 240_000 });

const SLOGANS = [
  'Your documents. Your services. All in one place.',
  'Your Goals. Our Support.',
  'Brighter Tomorrows.',
  'More Than Taxes.',
];

for (const [name, path, title] of [
  ['appointments', '/lvp/appointments', 'Appointments'],
  ['services', '/lvp/services', 'My Services'],
  ['profile', '/lvp/profile', 'My Profile'],
  ['documents', '/lvp/documents', 'My Client Portal'],
] as const) {
  test(`R24: ${name} has one plain header and no slogan at the top`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(portal(path));
    const heading = page
      .getByRole('heading', { level: 1 })
      .or(page.getByTestId('portal-page-header'));
    await expect(heading.filter({ hasText: title }).first()).toBeVisible({ timeout: 60_000 });
    // The greeting stays; no slogan or script line anywhere at the top.
    await expect(page.getByText(/Welcome Back,/)).toBeVisible();
    for (const s of SLOGANS) await expect(page.getByText(s, { exact: false })).toHaveCount(0);
    // The shared header has no band (no artwork inside it, no background of its own).
    const header = page.getByTestId('portal-page-header');
    if ((await header.count()) > 0) {
      await expect(header.first().locator('svg')).toHaveCount(0);
      expect(await header.first().evaluate((el) => getComputedStyle(el).backgroundImage)).toBe(
        'none',
      );
    }
    // The page has loaded (no loading placeholder left) before the picture.
    await expect(page.locator('.animate-pulse')).toHaveCount(0, { timeout: 60_000 });
    await page.screenshot({ path: `${shots}/${name}.png` });
  });
}
