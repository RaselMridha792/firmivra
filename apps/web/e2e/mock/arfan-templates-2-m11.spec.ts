import { expect, test, type Page } from '@playwright/test';

// Templates Review 3 M11: a client's onboarding, monthly or quarterly close and cleanup start from
// an active Bookkeeping template on the client's Bookkeeping page, after staff review the steps.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

async function openTemplate(page: Page) {
  await page.goto(app('/bookkeeping'));
  await page.locator('a[href^="/bookkeeping/clients/"]').first().click();
  await expect(page.getByTestId('bk-client')).toBeVisible();
  await page.locator('[data-testid="use-template"][data-target="Bookkeeping workflow"]').click();
  await page.getByRole('button', { name: 'Use Year-End Bookkeeping Checklist' }).click();
  const dialog = page.getByTestId('start-workflow');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('M11: a monthly close opens its period with the reviewed steps', async ({ page }) => {
  const dialog = await openTemplate(page);
  // A starter has words but no steps yet: said, with the way to add them.
  await expect(dialog.getByTestId('workflow-no-steps')).toContainText('no steps');
  const go = page.getByRole('button', { name: 'Start Monthly close' });
  await expect(go).toBeDisabled();
  await dialog
    .getByLabel('Steps, one on each line')
    .fill('Review the bank feed\nReconciliations approved');
  await dialog.getByLabel('Month', { exact: true }).selectOption({ index: 12 });
  await expect(dialog).toContainText('Nothing is sent to the client');
  await go.click();
  await page.getByRole('link', { name: 'Open the close checklist' }).click();
  await expect(page).toHaveURL(/\/bookkeeping\/periods\//);
  await expect(page.getByText('Review the bank feed')).toBeVisible();
});

test('M11: onboarding makes an internal task, with an optional due date', async ({ page }) => {
  const dialog = await openTemplate(page);
  await dialog.getByLabel('Workflow', { exact: true }).selectOption('ONBOARDING');
  await expect(dialog.getByLabel('Month', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Due date (optional)')).toBeVisible();
  await dialog.getByLabel('Steps, one on each line').fill('Collect opening balances');
  await page.getByRole('button', { name: 'Start Onboarding' }).click();
  await expect(page.getByTestId('workflow-started')).toContainText('The client does not see it');
  await expect(page.getByRole('link', { name: 'Open the task' })).toHaveAttribute(
    'href',
    /^\/tasks\//,
  );
});

test('M11: only Bookkeeping templates are offered', async ({ page }) => {
  await page.goto(app('/bookkeeping'));
  await page.locator('a[href^="/bookkeeping/clients/"]').first().click();
  await page.locator('[data-testid="use-template"][data-target="Bookkeeping workflow"]').click();
  const list = page.getByTestId('template-picker').getByTestId('template-list');
  await expect(list).toContainText('Monthly Books Completed');
  await expect(list).not.toContainText('Invoice Issued');
});
