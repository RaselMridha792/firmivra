import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// Tax Planning Review 3 (R02), in mock mode as an Owner: the Word-style Document View. The guided
// builder stays; the view reads the plan's client-facing sections from it (nothing typed again),
// lays them out on pages with the logo placed and the margins chosen (saved with the plan for
// every staff member), and downloads the same document as an editable Word file. A kept version is shown as it was kept, so the reviewed
// version is preserved after a revision. Nothing is sent. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
const year = new Date().getFullYear();

async function openPlan(page: Page) {
  await page.goto(`${base}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill('Mitchell');
  await page.getByRole('link', { name: `${year} Tax Plan` }).click();
  await expect(page.getByTestId('plan-workflow')).toBeVisible({ timeout: 60_000 });
}
const toReview = async (page: Page) => {
  await page
    .getByTestId('stepper')
    .getByRole('link', { name: /Review & Save/ })
    .click();
  await expect(page.getByTestId('step-review')).toBeVisible();
};
const action = (page: Page, name: string) =>
  page.getByTestId('workflow-actions').getByRole('button', { name, exact: true });
/** Clicks Download Word and reads the saved file. */
const saved = async (page: Page) => {
  const download = page.waitForEvent('download');
  await page.getByTestId('doc-download-word').click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    text: (await readFile(await file.path())).toString('utf8'),
  };
};
const docView = (page: Page) => page.getByTestId('plan-document');
/** The pages as shown (the view also measures each block once, out of sight). */
const sheets = (page: Page) => page.getByTestId('doc-page');
const control = (page: Page, name: string) => docView(page).getByLabel(name, { exact: true });

test('R02: the Document View reads the plan from the builder and lays it out on pages', async ({
  page,
}) => {
  await openPlan(page);
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'SAVED');
  await page.getByTestId('open-document-view').click();
  await expect(page).toHaveURL(/\/tax-planning\/plans\/[^/]+\/document$/);
  await expect(docView(page).getByRole('heading', { name: 'Document View' })).toBeVisible();
  await expect(page.getByTestId('doc-source')).toContainText(
    'The sections come from the plan builder',
  );
  await expect(page.getByTestId('doc-source')).toContainText('Nothing is sent to the client');

  // The plan's own sections: its name, the client, a Draft mark, the strategies and the total.
  const first = page.getByTestId('doc-page').first();
  await expect(first).toBeVisible();
  await expect(sheets(page).getByTestId('doc-title')).toHaveText(`${year} Tax Plan`);
  await expect(first).toContainText('Prepared for');
  await expect(first.getByTestId('doc-page-label')).toHaveText('DRAFT');
  await expect(sheets(page).getByTestId('doc-draft')).toContainText(
    'this plan has not been finalized',
  );
  await expect(sheets(page).getByTestId('doc-row').first()).toBeVisible();
  await expect(sheets(page).filter({ hasText: 'Recommended strategies' })).not.toHaveCount(0);
  await expect(sheets(page).filter({ hasText: 'Important' })).not.toHaveCount(0);
  const pages = await page.getByTestId('doc-page').count();
  await expect(page.getByTestId('doc-page-count').first()).toHaveText(`Page 1 of ${pages}`);
  // Nothing staff-only: no internal notes or figures.
  await expect(sheets(page).filter({ hasText: 'Internal notes' })).toHaveCount(0);
  await expect(sheets(page).filter({ hasText: 'Staff only' })).toHaveCount(0);

  // Back to the builder, which stays as it was.
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await expect(page.getByTestId('plan-word')).toContainText('nothing is typed again');
});

test('R02: the logo place and margins change the pages and the Word file, and are saved with the plan', async ({
  page,
}) => {
  await openPlan(page);
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('doc-page').first()).toBeVisible();
  await expect(sheets(page).getByTestId('doc-logo')).toHaveAttribute('data-place', 'left');
  await expect(page.getByTestId('doc-page').first()).toHaveAttribute('data-margins', 'normal');
  // The choices change only while the document is being edited.
  await expect(control(page, 'Logo')).toBeDisabled();
  await docView(page).getByRole('button', { name: 'Edit document' }).click();

  await control(page, 'Logo').selectOption('center');
  await expect(sheets(page).getByTestId('doc-logo')).toHaveAttribute('data-place', 'center');
  await control(page, 'Margins').selectOption('wide');
  await expect(page.getByTestId('doc-page').first()).toHaveAttribute('data-margins', 'wide');
  const padding = await page
    .getByTestId('doc-page')
    .first()
    .evaluate((el) => getComputedStyle(el).paddingLeft);
  expect(padding).toBe('144px');
  // The Word file uses the saved layout: it waits for the save.
  await expect(page.getByTestId('doc-download-word')).toBeDisabled();
  await docView(page).getByRole('button', { name: 'Save document' }).click();
  await expect(page.getByTestId('doc-saved')).toContainText('Layout saved by Mock User');

  const file = await saved(page);
  expect(file.name).toBe(`${year}-Tax-Plan-${year}-draft.docx`);
  expect(file.text.startsWith('PK')).toBe(true);
  expect(file.text).toContain('word/document.xml');
  expect(file.text).toContain(`${year} Tax Plan`);
  expect(file.text).toContain('Logo: center');
  expect(file.text).toContain('w:left="2160"');
  expect(file.text).toContain(`Tax year ${year} - Draft`);
  await expect(
    page.getByText(`Downloaded ${file.name}. Nothing was sent to the client.`),
  ).toBeVisible();

  // Hide the logo: the firm's name stands alone.
  await docView(page).getByRole('button', { name: 'Edit document' }).click();
  await control(page, 'Logo').selectOption('none');
  await expect(sheets(page).getByTestId('doc-logo')).toHaveCount(0);
  await expect(sheets(page).getByTestId('doc-firm')).toHaveText('LVP Accounting & Taxes');

  await docView(page).getByRole('button', { name: 'Save document' }).click();
  await expect(page.getByTestId('doc-editor')).toHaveCount(0);

  // The layout is saved with the plan: away and back, it is still there.
  await docView(page).getByRole('link', { name: 'Edit in the plan builder' }).click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await page.getByTestId('open-document-view').click();
  await expect(page.getByTestId('doc-page').first()).toBeVisible({ timeout: 60_000 });
  await expect(control(page, 'Logo')).toHaveValue('none');
  await expect(control(page, 'Margins')).toHaveValue('wide');
  await expect(page.getByTestId('doc-page').first()).toHaveAttribute('data-margins', 'wide');
});

test('R02: a reviewed version keeps its document and Word file after a revision', async ({
  page,
}) => {
  await openPlan(page);
  await toReview(page);
  await action(page, 'Finalize Plan').click();
  await expect(page.getByText('Plan finalized.')).toBeVisible();
  const row = page.getByTestId('version-row').first();
  const version = /Version (\d+)/.exec((await row.textContent()) ?? '')![1]!;
  await row.getByRole('link', { name: `Document View of version ${version}` }).click();
  await expect(page).toHaveURL(new RegExp(`/document\\?version=${version}$`));
  await expect(page.getByTestId('doc-page-label').first()).toHaveText(`VERSION ${version}`);
  await expect(sheets(page).getByTestId('doc-draft')).toHaveCount(0);
  await expect(control(page, 'Version')).toHaveValue(version);
  const kept = await saved(page);
  expect(kept.name).toBe(`${year}-Tax-Plan-${year}-v${version}.docx`);
  expect(kept.text).toContain(`Tax year ${year} - Version ${version}`);
  const keptTitle = await sheets(page).getByTestId('doc-title').textContent();

  // Revise the plan and rename it in the builder: the plan as it is now is a Draft with the new
  // name; the kept version reads as it was.
  await docView(page).getByRole('link', { name: 'Back to the plan builder' }).click();
  await expect(page.getByTestId('step-review')).toBeVisible();
  await action(page, 'Revise Plan').click();
  await page
    .getByRole('dialog')
    .getByLabel('Reason *')
    .fill('The client asked for a change (fake)');
  await page.getByRole('dialog').getByRole('button', { name: 'Revise Plan' }).click();
  await expect(page.getByTestId('plan-editor')).toContainText('In Progress');
  await page
    .getByTestId('stepper')
    .getByRole('link', { name: /Client & Plan Details/ })
    .click();
  await page.getByLabel('Plan Name').fill(`${year} Tax Plan revised (fake)`);
  await page.getByRole('button', { name: 'Save as Draft' }).first().click();
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'SAVED');
  await page.getByTestId('open-document-view').click();
  await expect(sheets(page).getByTestId('doc-title')).toHaveText(`${year} Tax Plan revised (fake)`);
  await expect(page.getByTestId('doc-page-label').first()).toHaveText('DRAFT');

  await control(page, 'Version').selectOption(version);
  await expect(page.getByTestId('doc-page-label').first()).toHaveText(`VERSION ${version}`);
  await expect(sheets(page).getByTestId('doc-title')).toHaveText(keptTitle!);
  const again = await saved(page);
  expect(again.name).toBe(kept.name);
  expect(again.text).toBe(kept.text);
});

test('R02: the Document View fits a 390 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlan(page);
  await page.getByTestId('open-document-view').click();
  const first = page.getByTestId('doc-page').first();
  await expect(first).toBeVisible();
  const box = (await first.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  for (const item of [
    page.getByTestId('doc-download-word'),
    control(page, 'Logo'),
    control(page, 'Margins'),
  ]) {
    await item.scrollIntoViewIfNeeded();
    const b = (await item.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
