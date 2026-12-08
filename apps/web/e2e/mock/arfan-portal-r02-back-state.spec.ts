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
