// Intake guide B PS-03.2: Payroll's reviewed sequence (answers, uploaded documents, agreement,
// confirmation and signature) is the model for the other forms. Mock mode. Synthetic data only.
import { expect, test, type Locator } from '@playwright/test';
import { goToStep, startForm } from './arfan-intake-helpers';

test.describe.configure({ timeout: 240_000 });

const FORMS = ['payroll', 'bookkeeping', 'business-development', 'tax-planning'];

for (const form of FORMS) {
  test(`PS-03.2: ${form} reviews and signs in Payroll's order`, async ({ page }) => {
    await startForm(page, form);
    await goToStep(page, /Review/);
    const agreement = page.getByRole('region', { name: /^Client Intake Agreement/ });
    await expect(agreement).toBeVisible({ timeout: 30_000 });

    const parts: Locator[] = [
      page.getByRole('heading', { name: '1. Review Your Information' }),
      page.getByRole('heading', { name: '2. Review Your Uploaded Documents' }),
      page.getByRole('heading', { name: /^3\. Review (Our|& Sign)/ }),
      agreement,
      page.getByLabel('I have read the agreement *'),
      ...(form === 'bookkeeping'
        ? [page.getByLabel(/I have reviewed all the information I provided/)]
        : []),
      page.getByLabel('Signature (type your full name) *'),
      page.getByTestId('intake-next'),
    ];
    // On a phone the parts stand one under another, in this order.
    await page.screenshot({ path: `test-results/ps-032-${form}-1440.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 900 });
    const tops: number[] = [];
    for (const part of parts) {
      await expect(part).toHaveCount(1);
      tops.push((await part.boundingBox())!.y);
    }
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    await expect(page.getByRole('heading', { name: /^4\. / })).toHaveCount(0);

    // Confirmed, signed and sent.
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const box of await page.getByRole('checkbox', { name: /\*$/ }).all()) await box.check();
    await page.getByLabel('Full Name *', { exact: true }).fill('Avery Example');
    await page.getByLabel('Signature (type your full name) *').fill('Avery Example');
    await page.getByTestId('intake-next').click();
    await expect(page).toHaveURL(new RegExp(`/begin/done\\?form=${form}`), { timeout: 30_000 });
  });
}
