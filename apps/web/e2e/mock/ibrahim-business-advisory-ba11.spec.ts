import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-11 (Acceptance review), in mock mode: the signed-in client's
// advisory page shows only what the firm shared, and each shared file names the service it was
// shared under (mocks/my-advisory.ts). Staff-only recommendations, tasks, notes and internal files
// are filtered by the API; apps/api/test/e2e/advisory-workflow.e2e.test.ts (BA-11) proves it.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('BA-11: a shared file shows under its service; staff-only work never shows', async ({
  page,
}) => {
  await page.goto(portal('/lvp/services/advisory'));
  const file = page.getByText('Second shop budget (sample).pdf');
  await expect(file).toBeVisible({ timeout: 60_000 });
  const row = page.getByRole('listitem').filter({ has: file });
  await expect(row.getByTestId('advisory-file-service')).toHaveText('Business Planning');

  await expect(page.getByTestId('advisory-recommendation').first()).toBeVisible();
  await expect(page.getByTestId('advisory-task').first()).toBeVisible();
  // The firm's staff-only recommendation and its progress notes are not on the page.
  await expect(page.getByText('Hire Operations Manager')).toHaveCount(0);
  await expect(page.getByText('Gathered the last two years of statements')).toHaveCount(0);
});
