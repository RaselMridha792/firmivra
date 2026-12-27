// Intake guide B, BK-02.2: what is outstanding, in the client's review and on the firm's submitted
// form. Mock mode, as an Owner on the firm side. Synthetic data only.
import { expect, type Page, test } from '@playwright/test';
import { continueForm, goToStep, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const form = (n: number, tab = '') =>
  `http://app.localhost:${port}/intake-forms/0199c0d0-0a00-7000-8000-${String(n).padStart(12, '0')}${tab}`;
const scrollsSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test('BK-02.2: the review lists the documents still to come', async ({ page }) => {
  await startForm(page, 'bookkeeping');
  await goToStep(page, /Document Upload/);
  await page.getByLabel('I will provide some or all of my documents later').check();
  await page.locator('[data-slot="einDocument"] input[type=file]').setInputFiles({
    name: 'ein.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(page.locator('[data-slot="einDocument"]')).toContainText('ein.pdf');
  const formation = page.locator('[data-slot="formationDocument"]');
  await formation.getByLabel("I don't have this document").check();
  await formation.getByRole('textbox').fill('The state is still processing it');
  await continueForm(page);

  const items = page.getByTestId('outstanding-items');
  await expect(items.getByRole('listitem')).toHaveCount(2);
  await expect(items).toContainText('Business Formation Document');
  await expect(items).toContainText('The state is still processing it');
  await expect(items).toContainText("Last Year's Business Tax Return");
  await expect(items).toContainText('Not uploaded yet');
  await expect(items).not.toContainText('Business EIN Document');
  await items.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/bk-022-review.png' });
});

test('BK-02.2: the firm sees them on the submitted form', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(form(6));
  const card = page.getByTestId('card-outstanding');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('listitem')).toHaveCount(2);
  await expect(card).toContainText('Business Formation Document');
  await expect(card).toContainText('Not uploaded yet');
  await expect(card).toContainText("Last Year's Business Tax Return");
  await expect(card).toContainText('The return is still being prepared.');
  await expect(card).not.toContainText('Business EIN Document');
  // The page no longer says everything arrived.
  await expect(page.getByTestId('card-ready')).toContainText('with outstanding documents');
  await expect(page.getByTestId('card-ready')).not.toContainText('All required information');
  await page.screenshot({ path: 'test-results/bk-022-overview-1440.png', fullPage: true });

  await card.getByRole('link', { name: 'See the uploaded documents on the Documents tab' }).click();
  await expect(page).toHaveURL(/\/documents$/);
  await expect(page.getByTestId('documents-outstanding').getByRole('listitem')).toHaveCount(2);
  await expect(page.getByTestId('document-list')).toContainText('EIN_Letter.pdf');

  await page.setViewportSize({ width: 390, height: 900 });
  await page.screenshot({ path: 'test-results/bk-022-documents-390.png', fullPage: true });
  expect(await scrollsSideways(page)).toBe(false);
  await page.goto(form(6));
  await expect(card).toBeVisible({ timeout: 60_000 });
  expect(await scrollsSideways(page)).toBe(false);
});

test('BK-02.2: nothing is listed when all arrived, or before the form is submitted', async ({
  page,
}) => {
  await page.goto(form(3));
  await expect(page.getByTestId('card-ready')).toContainText('All required information', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('card-outstanding')).toHaveCount(0);
  await page.goto(form(2));
  await expect(page.getByTestId('card-ready')).toContainText('Waiting for the client', {
    timeout: 60_000,
  });
  await expect(page.getByTestId('card-outstanding')).toHaveCount(0);
});
