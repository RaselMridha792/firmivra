import { expect, test } from '@playwright/test';

// Client Portal Review 3, R05: a service on the Business tab opens My Services on that service
// (its tab chosen, the card marked with its details open); one no longer listed says so. Mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R05: a Business service opens My Services on that service', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/business'));
  const link = page.locator('[aria-labelledby="business-services"] a').first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  const href = (await link.getAttribute('href')) ?? '';
  expect(href).toMatch(/\/lvp\/services\?service=[0-9a-f-]{36}$/);
  const id = href.split('service=')[1]!;
  await link.click();
  await expect(page).toHaveURL(portal(href), { timeout: 60_000 });
  const card = page.locator(`#service-${id}`);
  await expect(card).toHaveAttribute('aria-current', 'true', { timeout: 60_000 });
  await expect(card).toContainText('This service');
  await expect(page.locator(`#service-details-${id}`)).toBeVisible();
  // A reload keeps it.
  await page.reload();
  await expect(page.locator(`#service-${id}`)).toHaveAttribute('aria-current', 'true', {
    timeout: 60_000,
  });
});

test('R05: a service no longer listed says so', async ({ page }) => {
  await page.goto(portal('/lvp/services?service=00000000-0000-4000-8000-000000000999'));
  await expect(
    page.getByRole('status').filter({ hasText: "That service isn't in your list any more" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('[aria-current="true"][data-testid="service-card"]')).toHaveCount(0);
});

test('R05: My Services on one service has no sideways scroll at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(portal('/lvp/business'));
  const link = page.locator('[aria-labelledby="business-services"] a').first();
  await expect(link).toBeVisible({ timeout: 60_000 });
  await link.click();
  await expect(page.locator('[aria-current="true"][data-testid="service-card"]')).toBeVisible({
    timeout: 60_000,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
