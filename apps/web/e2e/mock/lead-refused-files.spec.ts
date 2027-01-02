// A file the picker refuses is named with the true reason, and that stays on screen beside the
// result of the files that did go. Mock mode; synthetic data.
import { closeSync, ftruncateSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const packet = `http://portal.localhost:${port}/lvp/requests/0199b6a6-0000-7000-8000-000000000024`;
const MB = 1024 * 1024;
let folder = '';
const path = (name: string) => join(folder, name);

test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'refused-files-'));
  writeFileSync(path('w2-a.pdf'), '%PDF-1.4 example');
  writeFileSync(path('w2-b.pdf'), '%PDF-1.4 example');
  writeFileSync(path('notes.txt'), 'example');
  // Over the limit without its size on the disk.
  const big = openSync(path('scan.pdf'), 'w');
  ftruncateSync(big, 100 * MB + 1);
  closeSync(big);
});
test.afterAll(() => rmSync(folder, { recursive: true, force: true }));

test('a document request names the files it refused beside the ones it took', async ({ page }) => {
  await page.goto(packet);
  const drop = page.getByTestId('upload-files').locator('input[type="file"]');
  await expect(drop).toBeEnabled({ timeout: 60_000 });
  await drop.setInputFiles(['w2-a.pdf', 'scan.pdf', 'notes.txt', 'w2-b.pdf'].map(path));
  await expect(page.getByText('2 files uploaded for W-2 Forms (All Employers).')).toBeVisible();
  const refused = page.getByText(/^Not uploaded: /);
  await expect(refused).toContainText('scan.pdf is larger than 100 MB.');
  await expect(refused).toContainText('notes.txt is not a ');
  await expect(refused).not.toContainText('w2-');

  // The next choice replaces it; an item's own button says the same.
  await drop.setInputFiles(path('w2-a.pdf'));
  await expect(refused).toHaveCount(0);
  const item = page.getByTestId('packet-items').getByRole('listitem').filter({ hasText: '1099' });
  await item.locator('input[type="file"]').setInputFiles(path('scan.pdf'));
  await expect(refused).toHaveText('Not uploaded: scan.pdf is larger than 100 MB.');
  await expect(item).toContainText('Upload file');
});
