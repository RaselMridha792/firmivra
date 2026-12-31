import { expect, test } from '@playwright/test';

// Clients Review 3 R20: a file the firm shared with this login to view only (Download unticked)
// shows "View only" in the client's Firm Uploaded Documents list and has no Download in its
// details; View still opens it. Another of the firm's files still downloads. Mock mode, the
// portal's client; `fv-mock-view-only` marks the file (the mock has no grants of its own).
// Synthetic files only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const shots = 'e2e/screenshots/nahid-clients-r20';
const VIEW_ONLY = 'Engagement_Letter_2025.pdf';

test.describe.configure({ timeout: 180_000 });

test('R20: a file shared to view only has no Download, and View still opens it', async ({
  page,
}) => {
  await page.addInitScript((name) => {
    window.sessionStorage.setItem('fv-mock-view-only', name);
  }, VIEW_ONLY);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/documents?source=firm'));
  await expect(page.getByRole('heading', { name: 'Firm Uploaded Documents' }).first()).toBeVisible({
    timeout: 60_000,
  });

  const row = page.getByRole('row').filter({ hasText: VIEW_ONLY });
  await expect(row.getByTestId('view-only')).toHaveText('View only', { timeout: 60_000 });
  await expect(row.getByRole('button', { name: `Download ${VIEW_ONLY}` })).toHaveCount(0);
  // The firm's other ready file still downloads.
  const other = page.getByRole('row').filter({ hasText: 'Tax_Return_2024.pdf' });
  await expect(other.getByRole('button', { name: 'Download Tax_Return_2024.pdf' })).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/list-view-only.png` });

  // Its details: View, no Download.
  await row.getByRole('button', { name: VIEW_ONLY }).first().click();
  const details = page.getByRole('dialog', { name: 'Document Details' });
  await expect(details).toContainText(VIEW_ONLY, { timeout: 60_000 });
  await expect(details.getByRole('button', { name: 'View' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Download' })).toHaveCount(0);
  await page.screenshot({ path: `${shots}/details-view-only.png` });
});
