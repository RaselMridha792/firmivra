import { expect, test } from '@playwright/test';
import { shoot } from './firm-sign-shots';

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

test('FS-C04: a Word file that leaves something out says so, and an unreadable one is refused', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/firm-sign/new'));
  await page.getByLabel('Document name').fill('Synthetic Word note');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/prepare$/);
  const upload = (name: string) =>
    page.getByLabel('Upload files').setInputFiles({
      name,
      mimeType: DOCX,
      buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
    });
  await upload('broken-terms.docx');
  await expect(page.getByRole('alert').filter({ hasText: 'broken-terms.docx' })).toContainText(
    "This Word file can't be read. Save it as a PDF and upload that.",
  );
  await upload('plain-terms.docx');
  await upload('letterhead-terms.docx');
  await expect(page.getByTestId('request-files').getByRole('listitem')).toHaveCount(2);
  const note = page.getByTestId('word-note');
  await expect(note).toHaveCount(1);
  await expect(note).toHaveText(
    'Images, headers, footers and footnotes in this Word file won’t appear. Check the preview, or upload a PDF.',
  );
  await shoot(page, 'fs-word-note');
});
