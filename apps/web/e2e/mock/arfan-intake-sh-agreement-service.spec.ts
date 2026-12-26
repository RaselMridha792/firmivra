import { expect, test } from '@playwright/test';

// Intake guide A SH-02.2: each agreement stays with the service it was written for, and a form
// stays with its service, so its clients never sign another service's agreement. Mock mode,
// synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

test('an agreement pasted for one service is listed under that service only', async ({ page }) => {
  await page.goto(app('/settings/legal?tab=agreements'));
  const agreements = page.getByTestId('agreement');
  await expect(agreements).toHaveCount(2);

  await page.getByRole('combobox', { name: 'Service' }).selectOption({ label: 'Payroll' });
  await page.getByRole('button', { name: 'Add agreement' }).click();
  await expect(page.getByText('Service: Payroll')).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill('Payroll Terms (sample)');
  await page.getByLabel('Agreement text').fill('Synthetic text: hours are due every Tuesday.');
  await page.getByRole('button', { name: 'Publish version 1' }).click();
  await expect(page.getByRole('button', { name: 'Publish version 2' })).toBeVisible();
  await expect(page.getByText('Service: Payroll')).toBeVisible();

  await page.getByRole('button', { name: '← All agreements' }).click();
  await expect(agreements).toHaveCount(3);
  const payroll = agreements.filter({ hasText: 'Payroll Terms (sample)' });
  await expect(payroll).toContainText('Service: Payroll');
  const bookkeeping = agreements.filter({ hasText: 'Bookkeeping Terms (sample)' });
  await expect(bookkeeping).toContainText('Service: Bookkeeping');
  await expect(bookkeeping).toContainText('Version 1');
});

// SH-04.3: the text itself is checked, not just the title.
test("another service's text is pointed out before it is published", async ({ page }) => {
  await page.goto(app('/settings/legal?tab=agreements'));
  const bookkeeping = page
    .getByTestId('agreement')
    .filter({ hasText: 'Bookkeeping Terms (sample)' });
  await bookkeeping.getByRole('button', { name: /^Open/ }).click();
  const warning = page.getByTestId('agreement-other-service');
  const text = page.getByLabel('Agreement text');
  await expect(text).not.toHaveValue('');
  await expect(warning).toHaveCount(0);

  await page.getByLabel('Title', { exact: true }).fill('Client Terms (sample)');
  await text.fill('Synthetic text: we run your payroll twice a month.');
  await expect(warning).toContainText('it is for Bookkeeping, but it mentions Payroll');
  await page.screenshot({ path: 'test-results/sh-other-service.png', fullPage: true });
  await text.fill('Synthetic text: we close your bookkeeping each month, after payroll.');
  await expect(warning).toHaveCount(0);
});

test('a form keeps its service in the builder, and saving keeps it too', async ({ page }) => {
  await page.goto(app('/intake-forms/builder/0199c0d0-0f00-7000-8000-000000000001'));
  const details = page.getByTestId('form-details');
  const service = details.getByRole('combobox', { name: /Service \/ Category/ });
  await expect(service).toBeDisabled();
  await expect(service).toHaveValue('PERSONAL_TAX');
  await expect(details).toContainText("Clients sign that service's agreement.");

  await page.getByLabel('Form Name').fill('Personal Tax Intake Form 2');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await expect(page.getByText('The published form is unchanged.')).toBeVisible();
  await expect(service).toHaveValue('PERSONAL_TAX');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
});

/** A one-page PDF of text lines, 14 points apart; with none, a page with no text, as a scan. */
function pdfOf(lines: string[]) {
  const stream = lines.length
    ? `BT /F1 11 Tf 14 TL 72 720 Td ${lines.map((l) => `(${l}) Tj T*`).join(' ')} ET`
    : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return { name: 'payroll-terms.pdf', mimeType: 'application/pdf', buffer: Buffer.from(out) };
}

// SH-02.1: "set its service agreement by uploading a document or entering or pasting text".
test('uploading a PDF sets the agreement: its text is filled in to check, then published', async ({
  page,
}) => {
  await page.goto(app('/settings/legal?tab=agreements'));
  await page.getByRole('combobox', { name: 'Service' }).selectOption({ label: 'Payroll' });
  await page.getByRole('button', { name: 'Add agreement' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Payroll Terms (sample)');
  const text = page.getByLabel('Agreement text');
  const upload = page.locator('input[type="file"]');
  const note = page.getByTestId('pdf-text-note');

  // A scan has no text to read, and the form says so.
  await upload.setInputFiles(pdfOf([]));
  await expect(note).toContainText('It may be a scan', { timeout: 30_000 });
  await expect(text).toHaveValue('');

  await upload.setInputFiles(
    pdfOf(['1. Synthetic text: hours are due every Tuesday.', '2. Fees are due on receipt.']),
  );
  await expect(note).toContainText('Check it before you publish', { timeout: 30_000 });
  const filled = '1. Synthetic text: hours are due every Tuesday.\n\n2. Fees are due on receipt.';
  await expect(text).toHaveValue(filled);

  // Text already there is kept until the firm asks for the PDF's.
  await text.fill('My own words.');
  await upload.setInputFiles(pdfOf(['A newer document.']));
  await expect(note).toContainText('is different from the agreement text', { timeout: 30_000 });
  await expect(text).toHaveValue('My own words.');
  await page.getByRole('button', { name: "Use the PDF's text" }).click();
  await expect(text).toHaveValue('A newer document.');

  await page.getByRole('button', { name: 'Publish version 1' }).click();
  await expect(page.getByRole('button', { name: 'Publish version 2' })).toBeVisible();
  await expect(page.getByText('A newer document.').first()).toBeVisible();
});
