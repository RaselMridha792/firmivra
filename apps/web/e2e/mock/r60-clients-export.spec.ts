import { expect, test } from '@playwright/test';

// R60, Clients Export (Octavia's E2 additions): Export shows its scope (the clients the list shows
// now, with its filters), the count and the columns (never an SSN, EIN or date of birth) before
// the CSV is made, then opens the file's link. Mock mode as the Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/r60-clients-export';

test.describe.configure({ timeout: 180_000 });

test('Export previews its scope and count, then opens the CSV', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // The list as the address keeps it: Business clients only.
  await page.goto(app('/clients?type=BUSINESS'));
  const names = page.getByTestId('clients-table').getByTestId('client-link');
  await expect(names.first()).toBeVisible({ timeout: 60_000 });
  const count = await names.count();

  await page.getByTestId('export-clients').click();
  const dialog = page.getByTestId('export-dialog');
  await expect(dialog).toContainText(`the ${count} clients the list shows with its filters`);
  await expect(dialog).toContainText('Never an SSN, EIN or date of birth');
  await expect(dialog).toContainText('recorded in your firm');
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${shots}/export.png` });

  // Clients Review 3 R15: no popup after the wait (the browser blocked it): the dialog offers
  // the file as a download link, and says "Exported" once it is taken.
  await page.getByRole('button', { name: `Export ${count} clients` }).click();
  await expect(dialog.getByTestId('export-ready')).toContainText(`${count} clients`);
  await page.screenshot({ path: `${shots}/export-ready.png` });
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download CSV' }).click();
  const file = await download;
  expect(file.url()).toMatch(/^data:text\/csv/);
  await expect(page.getByText(`Exported ${count} clients.`)).toBeVisible();
  await expect(dialog).toBeHidden();
});
