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

test('BK-02.1: the documents can be provided later, by a choice on the page', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await startForm(page, 'bookkeeping');
  await goToStep(page, /Document Upload/);
  const choice = page.getByRole('group', { name: /provide your documents now or later/ });
  const slot = page.locator('[data-slot="einDocument"]');
  const line = page.getByTestId('step-line');

  // Now: the documents are required, and Continue says so.
  await choice.getByLabel('I will upload my documents now').check();
  await expect(slot.getByText('*')).toHaveCount(1);
  await page.getByTestId('intake-next').click();
  const problem = page.getByText("Upload a file or tell us why you don't have it");
  await expect(problem).toHaveCount(3);
  await expect(line).toHaveText(/Document Upload/);

  // Later: nothing is marked required, on a phone too, and Continue goes on with no file.
  await choice.getByLabel('I will provide some or all of my documents later').check();
  await expect(slot.getByText('*')).toHaveCount(0);
  await expect(problem).toHaveCount(0);
  await expect(page.getByText('You can continue without uploading')).toBeVisible();
  await expect(page.getByTestId('intake-page').getByText(/required documents/i)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/bk-021-later-1440.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 900 });
  await choice.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-021-later-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await continueForm(page);
  await expect(line).toHaveText(/Review/);

  // The form is sent without the documents, and no browser prompt was used.
  await expect(page.getByRole('region', { name: /^Client Intake Agreement/ })).toBeVisible({
    timeout: 30_000,
  });
  for (const box of await page.getByRole('checkbox', { name: /\*$/ }).all()) await box.check();
  await page.getByLabel('Full Name *', { exact: true }).fill('Avery Example');
  await page.getByLabel('Signature (type your full name) *').fill('Avery Example');
  await page.getByTestId('intake-next').click();
  await expect(page).toHaveURL(/\/begin\/done\?form=bookkeeping/, { timeout: 30_000 });
  expect(dialogs).toEqual([]);
});

test('BK-03.1: catch-up and cleanup are explained and asked separately', async ({ page }) => {
  await startForm(page, 'bookkeeping');
  await goToStep(page, /Business Background/);
  await expect(page.getByText('Catch-up or cleanup?')).toBeVisible();
  await expect(page.getByText(/recording past months that were never entered/)).toBeVisible();
  const catchUp = page.getByRole('group', { name: /prior months or years caught up/ });
  const cleanup = page.getByRole('group', { name: /already in your books need to be cleaned up/ });
  await expect(page.getByText(/What month and year would you like us to begin/)).toBeVisible();

  // Cleanup must be answered, and does not depend on catch-up.
  await catchUp.getByLabel('No', { exact: true }).check();
  await page.getByTestId('intake-next').click();
  await expect(cleanup).toContainText('This is required');
  await cleanup.getByLabel('Yes', { exact: true }).check();
  await expect(page.getByText('If yes, from what date should we start?')).toHaveCount(0);
  await cleanup.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-031-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await cleanup.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-031-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // "No" goes on with no month asked for.
  await cleanup.getByLabel('No', { exact: true }).check();
  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Business Background Details' }).click();
  const answer = review.locator('dl > div', { hasText: 'need to be cleaned up' });
  await expect(answer).toContainText('No');
  await expect(answer).toBeVisible();
});

test('BK-03.2: the months to clean up and the last reconciled month', async ({ page }) => {
  await startForm(page, 'bookkeeping');
  await goToStep(page, /Business Background/);
  const cleanup = page.getByRole('group', { name: /already in your books need to be cleaned up/ });
  const months = page.locator('[data-group="cleanupMonths"]');
  const reconciled = page.getByLabel(/last month your accounts were reconciled/);
  await cleanup.getByLabel('No', { exact: true }).check();
  await expect(months).toHaveCount(0);
  await expect(reconciled).toHaveCount(0);
  await cleanup.getByLabel('Not sure').check();
  await expect(months).toHaveCount(0);
  await expect(reconciled).toBeVisible();

  await cleanup.getByLabel('Yes', { exact: true }).check();
  await expect(months).toBeVisible();
  // The first period is open already, also after changing the answer back and forth.
  await expect(months).toHaveAttribute('data-rows', '1');
  await months
    .getByLabel(/^From month/)
    .first()
    .fill('2026-01');
  await months
    .getByLabel(/^Through month/)
    .first()
    .fill('2026-03');
  await months.getByRole('button', { name: 'Add Another Period' }).click();
  await expect(months).toHaveAttribute('data-rows', '2');
  await months
    .getByLabel(/^From month/)
    .nth(1)
    .fill('2026-06');
  await months
    .getByLabel(/^Through month/)
    .nth(1)
    .fill('2026-06');
  await months.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-032-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await months.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-032-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The last reconciled month stays blank ("if known"): the form still goes on without it.
  await fillRest(page);
  await reconciled.fill('');
  await continueForm(page);
  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Business Background Details' }).click();
  await expect(review).toContainText('01/2026');
  await expect(review).toContainText('03/2026');
  await expect(review).toContainText('06/2026');
  await review.getByText('01/2026').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-032-review.png' });
});

test('BK-03.3: access is by accountant invitation, with no login asked for', async ({ page }) => {
  await startForm(page, 'bookkeeping');
  const panel = page.locator('section', {
    has: page.getByRole('heading', { name: /System Access/ }),
  });
  await expect(panel).toContainText('You will invite us as your accountant');
  await expect(panel).toContainText('please do not enter passwords on this form');
  await expect(panel).toContainText('as an authorized accountant or user in each system');
  await expect(panel).not.toContainText('{firmName}');
  await expect(panel.getByLabel(/username|password|log ?in/i)).toHaveCount(0);

  const systems = page.locator('[data-group="systems"]');
  if ((await systems.getAttribute('data-rows')) === '0')
    await systems.getByRole('button', { name: 'Add Another System' }).click();
  await systems.getByLabel('System / Platform').first().fill('QuickBooks Online');
  await systems.getByLabel('Who can send the invitation?').first().fill('Avery Example, owner');
  await systems.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-033-1440.png' });
  await page.setViewportSize({ width: 390, height: 900 });
  await systems.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-033-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.setViewportSize({ width: 1440, height: 1000 });

  await goToStep(page, /Review/);
  const review = page.getByTestId('intake-review');
  await review.locator('summary', { hasText: 'Personal and Business Information' }).click();
  await expect(review).toContainText('QuickBooks Online');
  await expect(review).toContainText('Who can send the invitation?');
  await expect(review).toContainText('Avery Example, owner');
});
