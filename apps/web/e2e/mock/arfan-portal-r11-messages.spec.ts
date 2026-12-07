// Client Portal Review 3 R11: Messages has Clear filters and says when a filter hides every
// conversation; a message notification's link opens that conversation; a reminder without a time
// asks for one in plain words. Mock mode, as the client. Synthetic data.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
/** The mock's "Tax Return Update" thread (src/mocks/messages.ts, the fifth). */
const THREAD = '0199b6e1-0000-7000-8000-000000000005';

test('a search with no match says so, and Clear filters brings the list back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  await expect(page.getByRole('button', { name: /View Tax Return Update/ })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  await page.getByLabel('Search').fill('zzz no such message');
  await expect(page.getByText('No messages match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Search')).toHaveValue('');
  await expect(page.getByRole('button', { name: /View Tax Return Update/ })).toBeVisible();
});

test("a notification's link opens that conversation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/messages?thread=${THREAD}`));
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Your return is in review', { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(portal('/lvp/messages'));
});

test('a reminder without a time asks for one in plain words', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/messages'));
  await page.getByPlaceholder('Add a note...').fill('Call about the 1099 (synthetic)');
  await page.getByLabel('Set as reminder').check();
  // The mock's note may already have a time: clear it.
  await page.getByLabel('Remind me on').fill('');
  await page.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText('Pick the date and time for your reminder')).toBeVisible();
  await expect(page.getByText(/Invalid ISO datetime/)).toHaveCount(0);
});
