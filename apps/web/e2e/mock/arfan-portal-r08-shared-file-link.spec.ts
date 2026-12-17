import { expect, test } from '@playwright/test';

// Client Portal Review 3, R08: a shared file's link (`/lvp/documents?doc=<id>`) opens that file's
// details even when the file is not on the first page of My Documents (the lead's Dec 13 review:
// the file is loaded by its id, not looked for in the rows shown). Mock mode: the documents mock's
// switch gives the client twelve more (older, synthetic) uploads, so the list has a second page.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
// The oldest of the mock's extra uploads (mocks/documents.ts, morePortalDocuments).
const OLDEST_EXTRA = '0199b6a5-0000-7000-8000-000000000060';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('firmivra-mock:portal-documents', 'many'));
  await page.setViewportSize({ width: 1440, height: 1000 });
});

test("R08: a link to a file past the first page opens that file's details", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(portal(`/lvp/documents?doc=${OLDEST_EXTRA}`));
  const details = page.getByRole('dialog', { name: 'Document Details' });
  await expect(details).toBeVisible({ timeout: 60_000 });
  const fileName = (
    await details.getByTestId('document-details').locator('p').first().innerText()
  ).trim();
  expect(fileName).not.toBe('');
  await expect(page.getByTestId('shared-file-missing')).toHaveCount(0);

  // The file is not among the first page's rows: only on the second.
  const table = page.getByRole('table', { name: 'My uploaded documents' });
  const row = table.getByRole('button', { name: `Details of ${fileName}`, exact: true });
  await expect(table.getByRole('button', { name: /^Details of / }).first()).toBeVisible();
  await expect(row).toHaveCount(0);

  // Closing it takes the file out of the address; the file is on the second page.
  await details.getByRole('button', { name: /Close/ }).first().click();
  await expect(details).toHaveCount(0);
  await expect(page).not.toHaveURL(/doc=/);

  await page.goto(portal('/lvp/documents?page=2'));
  await expect(row).toBeVisible({ timeout: 60_000 });
});
