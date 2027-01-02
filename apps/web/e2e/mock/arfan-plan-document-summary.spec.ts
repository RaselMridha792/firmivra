import { expect, type Page, test } from '@playwright/test';

// Business Advisory Review 3 BP-12, in mock mode: a Comprehensive plan's executive summary, written
// last in the document editor, first on the pages, and the same text as the builder's. The API's
// own checks are in apps/api/test/e2e/advisory-plan-document.e2e.test.ts.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const PLAN = `http://app.localhost:${port}/business-advisory/plans/0199c0f1-a400-7000-8000-000000000002`;

/** Makes the plan Comprehensive, then goes to its document by the builder's own link. */
async function open(page: Page) {
  await page.goto(`${PLAN}/edit`);
  const type = page.getByLabel('Plan Type');
  await expect(type).toBeVisible({ timeout: 60_000 });
  await type.selectOption({ label: 'Comprehensive' });
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByRole('button', { name: 'Save as Draft' })).toBeEnabled();
  await page.getByRole('button', { name: 'Go to step 5 of 5: Review & Save' }).click();
  await page.getByRole('link', { name: 'Open the document editor' }).click({ timeout: 60_000 });
  await expect(page.getByTestId('plan-document')).toBeVisible({ timeout: 60_000 });
}

test('BP-12: the executive summary is written last and stands first', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Add section' }).click();
  await page.getByRole('textbox', { name: 'Title of section 1' }).fill('Market');

  const panel = page.getByTestId('summary-panel');
  await panel.getByRole('button', { name: 'Write the summary' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('summary-unwritten')).toContainText('Risks');
  const field = dialog.getByLabel('Executive Summary');
  await field.fill('In short (fake).');
  // Closing asks first.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toContainText('Your changes are not saved.');
  await field.fill('In short (fake).\nSecond line (fake).');
  await dialog.getByRole('button', { name: 'Save summary' }).click();
  await expect(dialog).toBeHidden();

  const first = page.getByTestId('doc-summary');
  await expect(first).toContainText('In short (fake).');
  const market = page.getByRole('textbox', { name: 'Title of section 1' });
  await expect(market).toHaveText('Market');
  expect((await first.boundingBox())!.y).toBeLessThan((await market.boundingBox())!.y);
  // Written in its own panel, not on the page.
  await expect(first.locator('[contenteditable]:not([contenteditable="false"])')).toHaveCount(0);
  await expect(page.getByTestId('plan-document')).toContainText('• Comprehensive •');

  // The builder shows the same words.
  await page.getByRole('button', { name: 'Save now' }).click();
  await expect(page.getByTestId('save-state')).toHaveText(/^Saved /);
  await page.goBack();
  await expect(page.getByLabel('Executive Summary', { exact: true })).toHaveValue(
    'In short (fake).\nSecond line (fake).',
    { timeout: 60_000 },
  );
});

test('BP-12: someone else’s summary is shown before it is replaced', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Write the summary' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Executive Summary').fill('Mine (fake)');
  await page.evaluate(() => sessionStorage.setItem('firmivra-mock:plan-summary-other-save', 'on'));
  await dialog.getByRole('button', { name: 'Save summary' }).click();
  await expect(dialog.getByTestId('summary-theirs')).toContainText(
    'Written by someone else (fake)',
  );
  await dialog.getByRole('button', { name: 'Replace with mine' }).click();
  await expect(page.getByTestId('doc-summary')).toContainText('Mine (fake)');
});
