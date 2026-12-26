// Invoices Review 3 R04: one firm-branded, client-facing invoice. Create Invoice's preview and a
// saved invoice's preview are the same document: the firm's logo, every line's whole description,
// the amounts and the note to the client, never the internal note. Download PDF is its own action
// on the invoice page and in the preview, apart from the payment link. A template set to no logo
// prints the firm's name alone. Mock mode, as the firm's Owner. Synthetic data only.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

const LONG =
  'Monthly bookkeeping for the fake bakery: bank and card reconciliation, payroll journal entries, sales tax workpapers and the month-end close review';
const NOTE = 'Thank you for your business (fake).';
const INTERNAL = 'INTERNAL-ONLY fake note';

async function fillInvoice(page: Page) {
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });
  await page.getByLabel('Payment Terms').selectOption('net_30');
  await page.getByLabel('Description 1 *').fill(LONG);
  await page.getByLabel('Rate 1 *').fill('450');
  await page.getByLabel('Notes to Client').fill(NOTE);
  await page.getByLabel('Internal Note').fill(INTERNAL);
}

async function expectDocument(page: Page, logo: boolean, name = 'LVP Accounting & Taxes') {
  const dialog = page.getByRole('dialog', { name: 'Invoice preview' });
  const doc = dialog.getByTestId('invoice-preview');
  await expect(doc).toContainText(LONG);
  await expect(doc).toContainText('Net 30');
  await expect(doc).toContainText('$450.00');
  await expect(doc.getByTestId('invoice-preview-notes')).toContainText(NOTE);
  await expect(doc).not.toContainText(INTERNAL);
  const head = dialog.getByTestId('invoice-preview-logo');
  if (logo) {
    const image = head.getByRole('img');
    await expect(image).toBeVisible();
    expect(await image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  } else {
    await expect(head.getByRole('img')).toHaveCount(0);
    await expect(head).toContainText(name);
  }
  return dialog;
}

test('the preview before saving and the saved preview are the same branded invoice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices/new'));
  await fillInvoice(page);

  await page.getByRole('button', { name: 'Preview Invoice' }).first().click();
  const before = await expectDocument(page, true);
  const draftText = await before.getByTestId('invoice-preview').locator('table').innerText();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  const detail = page.getByTestId('invoice-detail');
  // The PDF is its own action on the invoice page.
  await expect(detail.getByRole('button', { name: 'Download PDF' })).toBeVisible();
  await detail.getByRole('button', { name: 'Download PDF' }).click();
  await expect(detail).toContainText('saved as a PDF.');

  await detail.getByRole('button', { name: 'Preview', exact: true }).click();
  const saved = await expectDocument(page, true);
  // The same lines as the preview before saving.
  expect(await saved.getByTestId('invoice-preview').locator('table').innerText()).toBe(draftText);
  // The same copy as a file, from the preview itself; nothing in it is a link to pay.
  await expect(saved.getByRole('button', { name: 'Download PDF' })).toBeVisible();
  await expect(saved.getByRole('link')).toHaveCount(0);
  await saved.getByRole('button', { name: 'Download PDF' }).click();
  await expect(saved.getByRole('alert')).toHaveCount(0);

  // 390 px: the whole description wraps inside the dialog.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(saved.getByTestId('invoice-preview')).toContainText(LONG);
  const wide = await saved
    .getByTestId('invoice-preview')
    .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(wide).toBe(false);
});

test('a template set to no logo prints the firm name alone, before and after saving', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/payments'));
  await page.getByLabel('Template name').fill('Fake Plain', { timeout: 60_000 });
  await page.getByLabel('Show logo').uncheck();
  await page.getByRole('button', { name: 'Add Template' }).click();
  await expect(page.getByText('No logo').first()).toBeVisible();

  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await fillInvoice(page);
  await page.getByLabel('Template', { exact: true }).selectOption({ label: 'Fake Plain' });

  await page.getByRole('button', { name: 'Preview Invoice' }).first().click();
  await expectDocument(page, false);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  await page
    .getByTestId('invoice-detail')
    .getByRole('button', { name: 'Preview', exact: true })
    .click();
  // Saved, the invoice has its issuer: the firm's legal name and address, still without a logo.
  await expectDocument(page, false, 'Sample Legal Name LLC');
});

// The lead's Dec 25 answers: a WebP logo is redrawn as a PNG in the browser before upload, and a
// firm whose only logo is an older WebP is asked, in Branding settings, for it again as PNG or JPG.
const REUPLOAD = 'Upload your logo again as PNG or JPG so it shows on invoice PDFs.';

async function webpLogo(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 20;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = '#1f3a6b';
      context.fillRect(0, 0, 40, 20);
    }
    return canvas.toDataURL('image/webp');
  });
  expect(data.startsWith('data:image/webp;base64,')).toBe(true);
  return Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
}

for (const width of [1440, 390]) {
  test(`an older WebP logo is asked for again, and a new WebP upload goes up as PNG (${width} px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(() => sessionStorage.setItem('firmivra-mock:webp-logo', 'on'));
    await page.goto(app('/settings/profile'));
    await expect(page.getByTestId('logo-reupload-note')).toHaveText(REUPLOAD, { timeout: 60_000 });
    await page.goto(app('/settings/branding'));
    const note = page.getByTestId('logo-reupload-note');
    await expect(note).toHaveText(REUPLOAD, { timeout: 60_000 });
    const box = await note.boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(width);

    // A WebP picked again: the mock records the type the browser sent, and only a PNG clears it.
    const field = page.getByTestId('logo-field-dark');
    await page.getByTestId('logo-input-dark').setInputFiles({
      name: 'firm-logo.webp',
      mimeType: 'image/webp',
      buffer: await webpLogo(page),
    });
    await expect(field.getByRole('status')).toHaveText('Logo saved.');
    await expect(note).toHaveCount(0);
  });
}

test('a firm with a PNG or JPG logo is not asked to upload it again', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/settings/branding'));
  await expect(page.getByTestId('logo-field-dark')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('logo-input-light').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
  });
  await expect(page.getByTestId('logo-field-light').getByRole('status')).toHaveText('Logo saved.');
  await expect(page.getByTestId('logo-reupload-note')).toHaveCount(0);
});
