import { expect, test } from '@playwright/test';

// Tax Returns Review 3 Correction-N1 (Dec 13): Record Extension is one jurisdiction's. It shows the
// existing filing deadline and the unchanged payment date, keeps the agency's confirmation number
// on that jurisdiction's filing, and the return shows each jurisdiction's extension. Mock mode as
// the Owner (an individual mock return files US and GA). Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

test("a state's extension is saved on its jurisdiction with the confirmation number", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/tax-returns?status=IN_PREPARATION'));
  const dialog = page.getByTestId('extension-dialog');
  const modal = page.getByRole('dialog');
  let row = page.getByRole('row').nth(1);
  // The first return that files in a state (the individual ones file US and GA).
  for (let n = 1; n <= 6; n += 1) {
    row = page.getByRole('row').nth(n);
    await row.getByRole('button', { name: /^Actions for/ }).click({ timeout: 60_000 });
    await page.getByRole('menuitem', { name: 'Record Extension', exact: true }).click();
    await expect(dialog.getByTestId('extension-existing')).toBeVisible({ timeout: 60_000 });
    await expect(modal.getByRole('button', { name: 'Record Extension' })).toBeVisible();
    // The filings load with the dialog; a state return then offers its jurisdictions.
    await page.waitForTimeout(500);
    if (await dialog.getByLabel('Jurisdiction').isVisible()) break;
    await modal.getByRole('button', { name: 'Cancel' }).click();
  }
  const jurisdiction = dialog.getByLabel('Jurisdiction');
  await expect(jurisdiction).toBeVisible();
  await expect(dialog.getByTestId('extension-existing')).toContainText('Existing Filing Deadline');
  await expect(dialog.getByTestId('extension-payment')).toContainText('Payment due date');
  await expect(dialog).toContainText('Unchanged: an extension to file is not an extension to pay.');
  await jurisdiction.selectOption('GA');
  await dialog.getByLabel('Extension filed on *').fill('2026-04-10');
  await dialog.getByLabel('Confirmation number (optional)').fill('GA-EXT-777');
  await dialog.getByLabel('New due date').fill('2099-10-15');
  await modal.getByRole('button', { name: 'Record Extension' }).click();
  await expect(
    page.getByText(
      /^Extension recorded, due .* \(GA\)\. A record only: nothing was sent to an agency\.$/,
    ),
  ).toBeVisible();

  // In-app, so the mock keeps the change: the return lists the state's extension.
  await row.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Open / View Return' }).click();
  const list = page.getByTestId('extension-list');
  await expect(list).toContainText('GA: due', { timeout: 60_000 });
  await expect(list).toContainText('Conf. GA-EXT-777');

  // Opened again for GA, the dialog shows what is on record.
  await page
    .getByTestId('info-cards')
    .getByRole('button', { name: /^(Record|Edit) Extension$/ })
    .click();
  await dialog.getByLabel('Jurisdiction').selectOption('GA');
  await expect(dialog).toContainText('GA extension on record');
  await expect(dialog).toContainText('confirmation GA-EXT-777');
  await expect(dialog.getByLabel('Confirmation number (optional)')).toHaveValue('GA-EXT-777');
});
