// Intake guide B, BK rows: the Bookkeeping form. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';
import { continueForm, fillRest, goToStep, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

test('BK-01.1: "No expenses yet" stands alone and the client continues', async ({ page }) => {
  await startForm(page, 'bookkeeping');
  const none = page.getByLabel('No expenses yet');
  const rent = page.getByLabel('Rent / Lease (Office or Equipment)');
  await rent.check();
  await none.check();
  await expect(rent).not.toBeChecked();
  await rent.check();
  await expect(none).not.toBeChecked();
  await none.check();
  await none.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-011-1440.png' });

  // No category, amount or asset is asked for.
  await fillRest(page);
  await expect(page.locator('[data-group="assets"]')).toHaveAttribute('data-rows', '0');
  await continueForm(page);
  await goToStep(page, /Review/);
  await expect(page.getByTestId('intake-review')).toContainText('No expenses yet');
});
