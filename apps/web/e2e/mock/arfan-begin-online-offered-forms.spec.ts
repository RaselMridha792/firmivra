import { expect, test } from '@playwright/test';

// Begin Online shows a card only for the forms the firm offers online (GET .../begin/forms), so no
// card leads to "We couldn't find this" (seen on dev for Test Firm B, which has none). Mock mode,
// synthetic data only; sessionStorage 'firmivra-mock:begin-forms' limits the mock's forms.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const begin = `http://portal.localhost:${port}/lvp/begin`;

async function limitForms(page: import('@playwright/test').Page, forms: string | null) {
  await page.addInitScript((value) => {
    if (value === null) sessionStorage.removeItem('firmivra-mock:begin-forms');
    else sessionStorage.setItem('firmivra-mock:begin-forms', value);
  }, forms);
}

test('every offered form has its card', async ({ page }) => {
  await limitForms(page, null);
  await page.goto(begin);
  await expect(page.locator('[data-testid^="service-"]')).toHaveCount(6, { timeout: 60_000 });
});

test('only the offered forms have a card', async ({ page }) => {
  await limitForms(page, 'ANNUAL_TAX,PAYROLL');
  await page.goto(begin);
  await expect(page.getByTestId('service-annual-tax')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('service-payroll')).toBeVisible();
  await expect(page.locator('[data-testid^="service-"]')).toHaveCount(2);
  await page.getByTestId('intake-payroll').click();
  await expect(page).toHaveURL(/\/lvp\/begin\/payroll$/);
});

test('a firm with no online forms says so and offers an appointment', async ({ page }) => {
  await limitForms(page, '');
  await page.goto(begin);
  await expect(page.getByTestId('no-online-forms')).toContainText('Schedule an appointment', {
    timeout: 60_000,
  });
  await expect(page.locator('[data-testid^="service-"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Schedule an Appointment' }).first()).toBeVisible();
});
