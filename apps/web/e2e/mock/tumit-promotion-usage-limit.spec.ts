import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1200 } });

test('R13: promotion usage limits save, show real use, and explain exhaustion', async ({
  page,
}) => {
  await page.goto(app('/services-pricing/promotions'));
  const row = page.locator('tr', { hasText: 'Payroll Switch Offer' });
  await expect(row).toContainText('6 / 6');
  await expect(row.locator('[aria-label="6 of 6 redemptions"]')).toBeVisible();

  await row.getByRole('button', { name: 'Edit Payroll Switch Offer' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Promotion' });
  const limit = editor.getByLabel('Usage limit (optional)');
  await expect(limit).toHaveValue('6');
  await expect(editor).toContainText(
    'Every real order that uses it counts, also one canceled later; test orders stay separate.',
  );
  await limit.fill('0');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toContainText(
    'Enter a positive whole number, or leave it blank for no limit.',
  );
  await limit.fill('6');
  await expect(editor.getByTestId('promotion-errors')).toBeHidden();
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/services-pricing/promotion-usage-limit-edit.png',
    fullPage: true,
  });
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(row).toContainText('6 / 6');
  await page.reload();
  await expect(row).toContainText('6 / 6');
  await page.getByRole('link', { name: 'Active Services', exact: true }).click();
  await expect(page).toHaveURL(app('/services-pricing'));
  await page.goBack();
  await expect(page).toHaveURL(app('/services-pricing/promotions'));
  await expect(row).toContainText('6 / 6');

  // The seeded all-client offer conflicts with this non-stackable code; end it so the check
  // reaches Payroll Switch Offer's eligibility and usage cap.
  await page
    .locator('tr', { hasText: 'New Client Welcome' })
    .getByRole('button', { name: 'End New Client Welcome' })
    .click();

  await page.getByRole('button', { name: 'Check a Code' }).click();
  const check = page.getByRole('dialog', { name: 'Check a Code' });
  await check.getByLabel('Promo code').fill('PAYROLL15');
  await check.getByLabel('Service').selectOption({ label: 'Payroll Services' });
  await check.getByTestId('check-code-run').click();
  await expect(check.getByTestId('check-code-answer')).toContainText(
    '"Payroll Switch Offer" has reached its usage limit. Ask the firm for another current code.',
  );
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/services-pricing/promotion-usage-limit-desktop.png',
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: 'e2e/mock/tumit-screenshots/services-pricing/promotion-usage-limit-390.png',
    fullPage: true,
  });
});
