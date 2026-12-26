import { expect, test } from '@playwright/test';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 2), in mock mode as an Owner
// (playwright.mock.config.ts). Each row clicks through the screen it changed. Fixed future dates
// only, so nothing depends on the day or the hour the spec runs.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/compliance`;

test('D05: the original, adjusted, extended filing and payment dates are labelled apart', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill('D05 Partnership Return');
  await page.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  // 2031-03-15 is a Saturday.
  await page.locator('#df-due').fill('2031-03-15');
  await page.getByLabel('Payment Due Date').fill('2031-03-15');
  await page.getByTestId('deadline-save').click();
  await expect(page).toHaveURL(/\/compliance\/[0-9a-f-]{36}$/);

  const dates = page.getByTestId('detail-dates');
  await expect(dates.getByText('Original due date')).toBeVisible();
  await expect(page.getByTestId('due-original')).toContainText('Mar 15, 2031');
  await expect(page.getByTestId('due-original')).toContainText('It never changes.');
  await expect(page.getByTestId('due-adjusted')).toContainText('Mar 17, 2031');
  await expect(page.getByTestId('due-adjusted')).toContainText('falls on a weekend');
  await expect(page.getByTestId('due-extended')).toHaveAttribute('data-applies', 'no');
  await expect(page.getByTestId('due-extended')).toContainText('Does not apply');
  await expect(page.getByTestId('due-extended')).toContainText('No filing extension');
  await expect(page.getByTestId('due-payment')).toContainText('Mar 15, 2031');

  await page.getByRole('button', { name: 'File Extension' }).click();
  const dialog = page.getByRole('dialog', { name: 'File an Extension' });
  await expect(dialog.getByTestId('extension-payment-note')).toContainText(
    'Payment stays due on Mar 15, 2031.',
  );
  await dialog.getByLabel('Extended filing due date').fill('2031-09-15');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Extension filed.')).toBeVisible();
  await expect(page.getByTestId('due-extended')).toContainText('Sep 15, 2031');
  await expect(page.getByTestId('due-extended')).toContainText('extends the time to file only');
  await expect(page.getByTestId('due-original')).toContainText('Mar 15, 2031');
  await expect(page.getByTestId('due-payment')).toContainText('Mar 15, 2031');
  await expect(page.getByTestId('due-payment')).toContainText(
    'the filing extension does not extend the time to pay',
  );
});
