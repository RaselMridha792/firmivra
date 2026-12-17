import { expect, test } from '@playwright/test';

// Client Portal Review 3 R02: My Documents and Messages keep their filters and search in the
// address, so leaving the page and pressing Back (or reloading) brings the list back as it was.
// Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('My Documents: Back keeps the source and the search', async ({ page }) => {
  await page.goto(portal('/lvp/documents'));
  await expect(page.getByRole('table')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Firm Documents' }).click();
  await expect(page).toHaveURL(/source=firm/);
  await page.getByLabel('Search').fill('return');
  await expect(page).toHaveURL(/q=return/);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/lvp\/home/);
  await page.goBack();

  await expect(page).toHaveURL(/source=firm/);
  await expect(page.getByLabel('Search')).toHaveValue('return', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Firm Documents' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.reload();
  await expect(page.getByLabel('Search')).toHaveValue('return', { timeout: 60_000 });
});

test('Messages: Back keeps the filter and the search; Clear filters empties both', async ({
  page,
}) => {
  await page.goto(portal('/lvp/messages'));
  const sent = page.getByRole('button', { name: 'Messages I Sent' });
  await expect(sent).toBeVisible({ timeout: 60_000 });
  await sent.click();
  await expect(page).toHaveURL(/show=sent/);
  await page.getByLabel('Search').fill('tax');
  await expect(page).toHaveURL(/q=tax/);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page).toHaveURL(/\/lvp\/home/);
  await page.goBack();

  await expect(page.getByRole('button', { name: 'Messages I Sent' })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 60_000 },
  );
  await expect(page.getByLabel('Search')).toHaveValue('tax');

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Search')).toHaveValue('');
  await expect(page).not.toHaveURL(/show=|q=/);
});

test('Back puts the scroll back only on the page Back landed on', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 600 });
  const menu = page.getByRole('navigation', { name: 'Main' });
  const scrollY = () => page.evaluate(() => window.scrollY);
  await page.goto(portal('/lvp/documents'));
  await expect(page.getByRole('table')).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => window.scrollTo({ top: 700 }));
  await expect
    .poll(() =>
      page.evaluate(() =>
        Number(sessionStorage.getItem('firmivra_portal_scroll:/lvp/documents') ?? 0),
      ),
    )
    .toBeGreaterThan(300);

  // Back onto Documents: it returns to where the client had scrolled.
  await menu.locator('a[href="/lvp/home"]').click();
  await expect(page).toHaveURL(/\/lvp\/home$/, { timeout: 60_000 });
  await page.goBack();
  await expect(page).toHaveURL(/\/lvp\/documents$/, { timeout: 60_000 });
  await expect(page.getByRole('table')).toBeVisible({ timeout: 60_000 });
  await expect.poll(scrollY, { timeout: 10_000 }).toBeGreaterThan(300);

  // Back onto another page, then Documents from the menu at once: it opens at the top.
  await menu.locator('a[href="/lvp/home"]').click();
  await expect(page).toHaveURL(/\/lvp\/home$/, { timeout: 60_000 });
  await menu.locator('a[href="/lvp/messages"]').click();
  await expect(page).toHaveURL(/\/lvp\/messages$/, { timeout: 60_000 });
  await page.goBack();
  await expect(page).toHaveURL(/\/lvp\/home$/, { timeout: 60_000 });
  await menu.locator('a[href="/lvp/documents"]').click();
  await expect(page).toHaveURL(/\/lvp\/documents$/, { timeout: 60_000 });
  await expect(page.getByRole('table')).toBeVisible({ timeout: 60_000 });
  // The scroll is put back in an effect once the table is ready: two frames give it its turn.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  expect(await scrollY()).toBeLessThan(100);
});
