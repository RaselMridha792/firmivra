import { expect, test } from '@playwright/test';

// Client Portal Review 3, R06 (My Documents): each row shows who it came from and its service, the
// name and actions are not cut off, and the client asks the firm to delete a file instead of
// deleting it. Mock mode, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('R06: rows show source and service; nothing is clipped', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(portal('/lvp/documents'));
  const table = page.getByRole('table');
  await expect(table.getByRole('columnheader', { name: 'Service' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(table.getByText(/^Uploaded by /).first()).toBeVisible();
  // No cell's content is wider than its cell.
  const clipped = await table.evaluate(
    (t) => [...t.querySelectorAll('td')].filter((td) => td.scrollWidth > td.clientWidth + 1).length,
  );
  expect(clipped).toBe(0);
  await page.screenshot({ path: testInfo.outputPath('r06-1280.png'), fullPage: true });

  await page.goto(portal('/lvp/documents?source=firm'));
  await expect(table.getByText(/^Shared by /).first()).toBeVisible({ timeout: 60_000 });
  // A firm file can't be asked to be deleted.
  await expect(page.getByRole('button', { name: /^Request deletion of / })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 900 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBeTruthy();
});

test('R06: Request Deletion sends the firm a message naming the file', async ({ page }) => {
  await page.goto(portal('/lvp/documents'));
  const ask = page.getByRole('button', { name: /^Request deletion of / }).first();
  await expect(ask).toBeVisible({ timeout: 60_000 });
  const label = (await ask.getAttribute('aria-label')) ?? '';
  const fileName = label.replace('Request deletion of ', '');
  await ask.click();
  const dialog = page.getByRole('dialog', { name: 'Request Deletion' });
  await expect(dialog.getByLabel('Subject')).toHaveValue(`Request to delete ${fileName}`);
  await expect(dialog.getByLabel('Message')).toHaveValue(
    new RegExp(`"${fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`),
  );
  // Cancel leaves nothing sent.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'request to delete' })).toHaveCount(0);

  await ask.click();
  await page
    .getByRole('dialog', { name: 'Request Deletion' })
    .getByRole('button', { name: 'Send Message' })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'request to delete' })).toContainText(
    fileName,
  );
});
