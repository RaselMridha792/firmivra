// Intake guide A AT-07.3 (#74): the review shows the return the client asked for (Personal, Business
// or Both) beside the agreement, and a firm with no agreement for the service refuses the submit
// with a clear reason. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ mode: 'parallel', timeout: 240_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

async function start(page: Page, email = 'avery@example.test') {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/annual-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill(email);
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 1 of/, { timeout: 60_000 });
}

/** Answers every empty shown field of the step with made-up values, leaving the choices made. */
async function fillRest(page: Page) {
  const root = page.getByTestId('intake-page').locator('form');
  for (let round = 0; round < 3; round += 1) {
    for (const input of await root.locator('input:visible').all()) {
      const type = (await input.getAttribute('type')) ?? 'text';
      if (['radio', 'checkbox', 'file'].includes(type) || (await input.inputValue())) continue;
      const kind = (await input.getAttribute('data-type')) ?? '';
      const value =
        type === 'date' || kind === 'date'
          ? '2015-06-01'
          : type === 'month' || kind === 'month'
            ? '2025-06'
            : type === 'email'
              ? 'owner@example.test'
              : type === 'tel'
                ? '4045550123'
                : type === 'password'
                  ? '900123456'
                  : type === 'url'
                    ? 'example.test'
                    : kind === 'zip'
                      ? '30303'
                      : kind === 'year'
                        ? '2025'
                        : kind === 'currency' ||
                            kind === 'number' ||
                            (await input.getAttribute('inputmode')) === 'decimal'
                          ? '100'
                          : 'Synthetic answer';
      await input.fill(value);
    }
    for (const area of await root.locator('textarea:visible').all()) {
      if (!(await area.inputValue())) await area.fill('Synthetic details.');
    }
    for (const select of await root.locator('select:visible').all()) {
      const first = (await select.locator('option').first().textContent()) ?? '';
      // A list of states adds one each time: one is enough.
      if (/Add another/.test(first)) continue;
      if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    }
    for (const set of await root.locator('fieldset:visible').all()) {
      const choices = set.locator('input[type=radio], input[type=checkbox]');
      if ((await choices.count()) === 0 || (await set.locator('input:checked').count()) > 0)
        continue;
      await choices.first().check();
    }
  }
}

/** From the first step to the review: no dependents, the documents not at hand explained. */
async function toReview(page: Page) {
  const line = page.getByTestId('step-line');
  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('No')
    .check();
  for (let i = 0; i < 6 && !/Review/.test(await line.innerText()); i += 1) {
    const before = await line.innerText();
    if (/Required Document Upload/.test(before)) {
      for (const box of await page.getByLabel("I don't have this document").all()) {
        await box.check();
      }
      for (const reason of await page
        .getByLabel("Please explain why you don't have this document *")
        .all()) {
        await reason.fill('Waiting for a replacement.');
      }
      await page.getByLabel(/^I certify that the information/).check();
      await page.getByLabel(/^I uploaded the requested documents or/).check();
    }
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).not.toHaveText(before, { timeout: 30_000 });
  }
  await expect(line).toContainText('Review');
}

test('the return type chosen shows beside the agreement', async ({ page }) => {
  await start(page);
  await page.getByLabel('Personal (1040)', { exact: true }).check();
  await toReview(page);
  const type = page.getByTestId('agreement-return-type');
  await expect(type).toHaveText('Tax return:Personal');
  await expect(page.getByTestId('confirm-sign')).toBeVisible();
  await type.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/at-return-type.png' });

  await page.setViewportSize({ width: 390, height: 900 });
  await expect(type).toBeVisible();
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('no agreement for the service: the reason shows and the submit is refused', async ({
  page,
}) => {
  await start(page, 'noagreement@example.test');
  await page.getByLabel('Both Personal & Business', { exact: true }).check();
  await toReview(page);
  const notReady = page.getByTestId('agreement-not-ready');
  await expect(notReady).toContainText("the firm hasn't published an agreement for this service");
  await expect(page.getByTestId('agreement-return-type')).toHaveText('Tax return:Both');
  await expect(page.getByTestId('confirm-sign')).toHaveCount(0);
  await fillRest(page);
  await page.getByTestId('intake-next').click();
  // Still on the review, nothing submitted.
  await expect(notReady).toBeVisible();
  await expect(page.getByTestId('step-line')).toContainText('Review');
  await page.screenshot({ path: 'test-results/at-no-agreement.png' });
});
