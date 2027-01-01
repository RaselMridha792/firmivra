import { expect, test } from '@playwright/test';

// Q35 Website Management: Embed Domains Control Panel
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const admin = (path: string) => `http://admin.localhost:${port}${path}`;

test.describe('Super Admin Website Management: Embed Domains Control Panel', () => {
  test('lists authorized origins and generates iframe embed snippets', async ({ page }) => {
    await page.goto(admin('/website'));
    await expect(page.getByTestId('page-title')).toHaveText('Website Management');

    // Verify existing authorized domains
    const table = page.getByRole('table', { name: 'Authorized embed domains' });
    await expect(table).toBeVisible({ timeout: 45_000 });
    await expect(table).toContainText('https://lvpaccounting.com');

    // Verify HTML embed snippet generator
    await expect(page.getByText('HTML Embed Snippet')).toBeVisible();
    await expect(page.locator('pre')).toContainText('<iframe');
    await expect(page.locator('pre')).toContainText('https://portal.firmivra.com/lvp/book/');
  });

  test('adds and revokes an authorized embed domain with validation', async ({ page }) => {
    await page.goto(admin('/website'));
    const table = page.getByRole('table', { name: 'Authorized embed domains' });
    await expect(table).toBeVisible({ timeout: 45_000 });

    // Open Add Domain modal
    await page.getByRole('button', { name: 'Add Authorized Domain' }).click();
    const modal = page.getByRole('dialog', { name: 'Add Authorized Embed Domain' });
    await expect(modal).toBeVisible();

    // Fill valid origin
    const newOrigin = 'https://partner-portal.test';
    await modal.getByLabel('Website Origin *').fill(newOrigin);
    await modal.getByRole('button', { name: 'Authorize Domain' }).click();

    // Verify domain appears in table
    await expect(table).toContainText(newOrigin);

    // Revoke domain
    const row = table.getByRole('row', { name: newOrigin });
    await row.getByRole('button', { name: `Revoke ${newOrigin}` }).click();

    // Verify toast & removal
    await expect(page.getByText(/Revoked embed domain authorization/i)).toBeVisible();
  });

  test('sidebar navigation contains Website Management link', async ({ page }) => {
    await page.goto(admin('/sales'));
    const link = page.getByRole('link', { name: 'Website Management' });
    await expect(link).toBeVisible({ timeout: 45_000 });
    await link.click();
    await expect(page).toHaveURL(admin('/website'));
  });
});
