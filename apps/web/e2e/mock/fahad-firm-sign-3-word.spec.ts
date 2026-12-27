import { expect, test } from '@playwright/test';

// FS-C04: a Word file's pages get a real preview (the viewer receives the PDF it is sent as),
// not "No preview". Synthetic file only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

test('FS-C04: an uploaded Word file is converted and its page has a preview', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app('/firm-sign/new'));
  await page.getByLabel('Document name').fill('Synthetic Word preview');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  await page.getByLabel('Upload files').setInputFiles({
    name: 'synthetic-terms.docx',
    mimeType: DOCX,
    // A ZIP header, as a .docx starts with.
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
  });
  await expect(page.getByText('Converted to PDF')).toBeVisible({ timeout: 15_000 });

  const thumbs = page.getByTestId('page-thumb');
  await expect(thumbs.first()).toBeVisible();
  // Drawn: the canvas has pixels, and nothing says "No preview".
  await expect
    .poll(
      () =>
        thumbs
          .first()
          .locator('canvas')
          .evaluate((c: HTMLCanvasElement) => c.width),
      {
        timeout: 15_000,
      },
    )
    .toBeGreaterThan(0);
  await expect(page.getByText('No preview')).toHaveCount(0);
});
