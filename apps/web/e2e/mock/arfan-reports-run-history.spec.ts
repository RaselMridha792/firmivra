import { expect, test, type Page } from '@playwright/test';

// Reports Review 3 rows 02 and 03: a schedule's run history, and canceling only its next run.
// Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;
const NAME = 'Weekly Revenue Report';

async function openHistory(page: Page) {
  await page.getByRole('button', { name: `Actions for ${NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Run History' }).click();
  const dialog = page.getByRole('dialog', { name: 'Run History' });
  await expect(dialog.getByRole('list', { name: 'Runs' })).toBeVisible();
  return dialog;
}
const runsOf = (dialog: Awaited<ReturnType<typeof openHistory>>) =>
  dialog.getByRole('list', { name: 'Runs' }).locator(':scope > li');

test('The history keeps making a report apart from delivering it, with reasons', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/library?tab=scheduled`);
  const dialog = await openHistory(page);
  const runs = runsOf(dialog);
  await expect(runs).toHaveCount(4);
  await expect(runs.nth(0)).toContainText('Queued');
  await expect(runs.nth(0)).toContainText('Not made yet. This is the next run.');
  // The email was taken by the email service, which is not proof that it arrived.
  await expect(runs.nth(1)).toContainText('Report made');
  await expect(runs.nth(1)).toContainText('Delivery is not confirmed.');
  await expect(runs.nth(1).getByText('Sent', { exact: true })).toBeVisible();
  await expect(runs.nth(2).getByText('Failed', { exact: true })).toBeVisible();
  await expect(runs.nth(2)).toContainText('They may not open this report.');
  await expect(runs.nth(3)).toContainText('so this one was skipped');
  await page.screenshot({ path: test.info().outputPath('run-history.png') });
});

test('Cancel stops the next run only and stays in the history', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/library?tab=scheduled`);
  const dialog = await openHistory(page);
  const runs = runsOf(dialog);
  const next = await runs.nth(0).locator('span').first().innerText();
  await expect(dialog.getByRole('button', { name: 'Cancel This Run' })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Cancel This Run' }).click();
  await dialog.getByRole('button', { name: 'Keep Run' }).click();
  await expect(runs).toHaveCount(4);
  await dialog.getByRole('button', { name: 'Cancel This Run' }).click();
  await dialog.getByRole('button', { name: 'Cancel Run', exact: true }).click();
  await expect(runs).toHaveCount(5);
  await expect(runs.nth(1)).toContainText(next);
  await expect(runs.nth(1).getByText('Canceled', { exact: true })).toBeVisible();
  // A later run takes its place.
  await expect(runs.nth(0)).toContainText('Queued');
  await expect(runs.nth(0)).not.toContainText(next);
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.getByText('Run canceled. Later runs stay as scheduled.')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: NAME })).toBeVisible();
});

test('The history fits a phone, and a run that is not there says so', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`${base}/library?tab=scheduled`);
  await openHistory(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.goto(`${base}/runs/0199c0e0-0a00-7000-8000-000000000001`);
  await expect(page.getByText('This scheduled report is not available')).toBeVisible();
});
