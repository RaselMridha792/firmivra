import { expect, test } from '@playwright/test';

// R61: the portal menu line lit on each page follows docs/mockups/client-portal
// (src/app/portal/[firmSlug]/(client)/_components/portal-menu.ts has the rule page by page).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

const pages: [path: string, lit: string][] = [
  // Each of these has its own menu line (CP Review One); Home is lit on Home itself (below).
  ['/lvp/intake', 'Intake Forms'],
  ['/lvp/documents', 'My Documents'],
  ['/lvp/invoices', 'Invoices & Payments'],
  ['/lvp/messages', 'Messages'],
  ['/lvp/appointments', 'Appointments'],
  ['/lvp/services', 'My Services'],
  ['/lvp/profile', 'My Profile'],
];

// One test per page: each page's first visit compiles it in the dev server.
for (const [path, lit] of pages) {
  test(`${path} lights ${lit}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(portal(path));
    const menu = page.getByRole('navigation', { name: 'Main' });
    await expect(menu.getByRole('link', { name: lit })).toHaveAttribute('aria-current', 'page');
    await expect(menu.locator('[aria-current="page"]')).toHaveCount(1);
  });
}

// Client Portal Review 3 R01: on the My Client Portal tab pages Home is softly lit as the way
// back, and no line is marked as the current page.
for (const path of ['/lvp/business', '/lvp/taxes', '/lvp/resources/external-links']) {
  test(`${path} softly lights Home`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(portal(path));
    const menu = page.getByRole('navigation', { name: 'Main' });
    await expect(menu.getByRole('link', { name: 'Home' })).toHaveAttribute(
      'data-menu-state',
      'related',
      { timeout: 60_000 },
    );
    await expect(menu.locator('[aria-current="page"]')).toHaveCount(0);
  });
}

test('Home opens the Home tab and stays lit there', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: 'Messages' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await menu.getByRole('link', { name: 'Home' }).click();
  // The dev server compiles /home on its first visit.
  await expect(page).toHaveURL(/\/lvp\/home$/, { timeout: 60_000 });
  await expect(menu.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Intake Forms' })).not.toHaveAttribute(
    'aria-current',
    'page',
  );
});
