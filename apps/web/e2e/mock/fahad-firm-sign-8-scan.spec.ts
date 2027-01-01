import { expect, test } from '@playwright/test';

// Firm Sign FS-N05 / FS-N06: a scanned page is previewed before it is added, every change can be
// undone one at a time or all at once (Start over), and Discard photo drops it so another can be
// taken (rescan). The original photo can be kept as its own page. Mock mode (mocks/esign.ts).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

test('scan: preview, undo one step at a time, start over, discard and rescan, then add', async ({
  page,
}) => {
  await page.goto(app('/firm-sign/new'));
  await page.getByLabel('Document name').fill('Synthetic scan steps');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByTestId('scan-tool').locator('summary').click();
  const photo = { name: 'synthetic.png', mimeType: 'image/png', buffer: PNG };
  await page.getByTestId('scan-input').setInputFiles(photo);

  const editor = page.getByTestId('scan-editor');
  await expect(editor.getByTestId('scan-preview')).toBeVisible();
  const undo = editor.getByTestId('scan-undo');
  const startOver = editor.getByTestId('scan-start-over');
  await expect(undo).toBeDisabled();
  await expect(startOver).toBeDisabled();

  // Three changes, then undo them newest first.
  await editor.getByRole('button', { name: 'Rotate right' }).click();
  await editor.getByTestId('scan-clean').check();
  await editor.getByTestId('scan-tilt').fill('3');
  await expect(editor.getByText('Straighten: 3°')).toBeVisible();
  await undo.click();
  await expect(editor.getByText('Straighten: 0°')).toBeVisible();
  await expect(editor.getByTestId('scan-clean')).toBeChecked();
  await undo.click();
  await expect(editor.getByTestId('scan-clean')).not.toBeChecked();
  await expect(startOver).toBeEnabled();
  await startOver.click();
  await expect(undo).toBeDisabled();
  await expect(startOver).toBeDisabled();

  // Discard is the rescan: nothing is added and the camera button is back.
  await editor.getByTestId('scan-discard').click();
  await expect(page.getByTestId('scan-editor')).toHaveCount(0);
  await expect(page.getByText('Take or choose a photo')).toBeVisible();
  await expect(page.getByTestId('scan-added')).toHaveCount(0);

  // A new photo, cleaned up, added with its original kept beside it.
  await page.getByTestId('scan-input').setInputFiles(photo);
  await page.getByTestId('scan-clean').check();
  await page.getByTestId('scan-keep-original').locator('input').check();
  await page.getByTestId('scan-add').click();
  await expect(page.getByTestId('scan-added')).toContainText(
    'Cleaned page and original photo added.',
  );
});
