// Intake Forms Review 3, QT rows: Quarterly Tax's four steps carry the review's names, and Step 1
// asks the tax year with the quarters. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

test('Quarterly Tax: the step names and the tax year on Step 1', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();

  const stepper = page.locator('[aria-label="Intake progress"]');
  await expect(stepper).toBeVisible({ timeout: 60_000 });
  for (const name of [
    'Business Information',
    'Taxes and Income',
    'Business Expenses',
    'Review and Submit',
  ]) {
    await expect(stepper).toContainText(name);
  }
  // Step 1 asks the tax year beside the quarters.
  await expect(page.getByLabel('Tax Year *')).toBeVisible();
  await expect(page.getByText('Which quarter(s) are you filing for?')).toBeVisible();
});

// Intake guide A QT-01.2 and QT-02.1: the service and the tax agencies are asked on Step 1, and
// the state and local questions open only for the agencies chosen.
test('Quarterly Tax: the service and the agencies on Step 1', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.locator('[aria-label="Intake progress"]')).toBeVisible({ timeout: 60_000 });

  await expect(page.getByText('What do you need for these quarter(s)?')).toBeVisible();
  await expect(page.getByLabel('Make or schedule an estimated tax payment')).toBeVisible();
  await expect(page.getByText('Which tax agencies is this for?')).toBeVisible();
  await expect(page.getByText(/Have you already paid estimated taxes/)).toBeVisible();
  await expect(page.getByText('Which city or county tax agency?')).toHaveCount(0);
  await expect(page.getByText('Which state(s)?')).toHaveCount(0);

  await page.getByLabel('Local (city or county)').check();
  await expect(page.getByLabel('Which city or county tax agency? *')).toBeVisible();
  await page.getByLabel('State', { exact: true }).check();
  await expect(page.getByText('Which state(s)?')).toBeVisible();
  await page.getByLabel('Something else').check();
  await expect(page.getByLabel('Please describe what you need *')).toBeVisible();
  // The old "Have you paid estimated taxes" yes/no and its free-text details are gone.
  await expect(
    page.getByText("Did you pay any estimated taxes for the quarter(s) you're filing?"),
  ).toHaveCount(0);
  await expect(
    page.getByText('If yes, please provide the amount(s) and date(s) paid.'),
  ).toHaveCount(0);

  // 390 px: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 900 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

// Intake guide A QT-02.2: a state's payments ask only the quarters chosen on Step 1, and follow a
// change to them.
/** Answers every empty shown field of the step (made-up values), leaving the choices made. */
async function fillRest(page: Page) {
  const root = page.getByTestId('intake-page').locator('form');
  for (let round = 0; round < 3; round += 1) {
    for (const input of await root.locator('input:visible').all()) {
      const type = (await input.getAttribute('type')) ?? 'text';
      if (['radio', 'checkbox', 'file'].includes(type) || (await input.inputValue())) continue;
      const kind = (await input.getAttribute('data-type')) ?? '';
      const value =
        type === 'email'
          ? 'owner@example.test'
          : type === 'tel'
            ? '4045550123'
            : type === 'password'
              ? '123456789'
              : type === 'url'
                ? 'example.test'
                : kind === 'zip'
                  ? '30303'
                  : kind === 'year'
                    ? '2026'
                    : kind === 'currency' || (await input.getAttribute('inputmode')) === 'decimal'
                      ? '100'
                      : 'Synthetic answer';
      await input.fill(value);
    }
    for (const area of await root.locator('textarea:visible').all()) {
      if (!(await area.inputValue())) await area.fill('Synthetic details.');
    }
    for (const select of await root.locator('select:visible').all()) {
      // A list of states adds one each time it is chosen: the test picks those itself.
      if ((await select.locator('option').first().textContent())?.includes('state(s)')) continue;
      if ((await select.locator('option').first().textContent())?.includes('Add another')) continue;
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

test("Quarterly Tax: a state's payments only for the quarters chosen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  const stepper = page.locator('[aria-label="Intake progress"]');
  await expect(stepper).toBeVisible({ timeout: 60_000 });

  await page.getByLabel('Q1 (Jan – Mar)').check();
  await page.getByLabel('Q2 (Apr – Jun)').check();
  await page.getByLabel('State', { exact: true }).check();
  await page.locator('select[data-field="jurisdictionStates"]').selectOption('GA');
  await page.getByLabel('Yes, to a state').check();
  await fillRest(page);
  await page.getByTestId('intake-next').click();

  const state = page.locator('[data-group="statePayments"]');
  await expect(state).toBeVisible({ timeout: 30_000 });
  await expect(state.getByLabel('Q1 (Jan – Mar) Amount Paid')).toBeVisible();
  await expect(state.getByLabel('Q2 (Apr – Jun) Date Paid')).toBeVisible();
  await expect(state.getByLabel('Q3 (Jul – Sep) Amount Paid')).toHaveCount(0);
  await expect(state.getByLabel('Q4 (Oct – Dec) Date Paid')).toHaveCount(0);

  // Choosing Q3 on Step 1 adds it to the state's row.
  await stepper.getByRole('button', { name: /Business Information/ }).click();
  await page.getByRole('checkbox', { name: 'Q3 (Jul – Sep)', exact: true }).check();
  await page.getByTestId('intake-next').click();
  await expect(state.getByLabel('Q3 (Jul – Sep) Amount Paid')).toBeVisible({ timeout: 30_000 });
  await expect(state.getByLabel('Q4 (Oct – Dec) Amount Paid')).toHaveCount(0);
});

// Intake guide A QT-02.4 (#74): the payment answer offers only the agencies chosen above, "No
// payments yet" is never ticked with a "Yes", and the state rows are the states chosen on Step 1.
test('Quarterly Tax: the payments follow the agencies and states on Step 1', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  const stepper = page.locator('[aria-label="Intake progress"]');
  await expect(stepper).toBeVisible({ timeout: 60_000 });

  // No agency chosen yet: only "No payments yet" and "Not sure" (and the IRS once Federal or Not
  // sure is chosen).
  await expect(page.getByLabel('Yes, to a state')).toHaveCount(0);
  await expect(page.getByLabel('Yes, to a city or county')).toHaveCount(0);
  await page.getByLabel('Federal (IRS)').check();
  await expect(page.getByLabel('Yes, to the IRS (federal)')).toBeVisible();
  await expect(page.getByLabel('Yes, to a state')).toHaveCount(0);

  // "No payments yet" and a "Yes" clear each other.
  await page.getByLabel('Yes, to the IRS (federal)').check();
  await page.getByLabel('No payments yet').check();
  await expect(page.getByLabel('Yes, to the IRS (federal)')).not.toBeChecked();
  await page.getByLabel('Yes, to the IRS (federal)').check();
  await expect(page.getByLabel('No payments yet')).not.toBeChecked();

  // Two states on Step 1 make two rows on Step 2, titled by state, with no state to type.
  await page.getByLabel('Q1 (Jan – Mar)').check();
  await page.getByLabel('State', { exact: true }).check();
  const states = page.locator('select[data-field="jurisdictionStates"]');
  await states.selectOption('GA');
  await states.selectOption('TX');
  await page.getByLabel('Yes, to a state').check();
  await fillRest(page);
  await page.getByTestId('intake-next').click();
  const rows = page.locator('[data-group="statePayments"]');
  await expect(rows).toHaveAttribute('data-rows', '2', { timeout: 30_000 });
  await expect(page.getByTestId('statePayments-1')).toContainText('Georgia');
  await expect(page.getByTestId('statePayments-2')).toContainText('Texas');
  await expect(rows.getByRole('combobox')).toHaveCount(0);
  await expect(rows.getByRole('button', { name: /Add Another State|Remove/ })).toHaveCount(0);
  await page.getByTestId('statePayments-1').getByLabel('Q1 (Jan – Mar) Amount Paid').fill('250');
  await rows.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/qt-state-rows-1440.png' });

  // Taking Texas off Step 1 drops its row; Georgia keeps its amount.
  await stepper.getByRole('button', { name: /Business Information/ }).click();
  await page.getByRole('button', { name: 'Remove Texas' }).click();
  await page.getByTestId('intake-next').click();
  await expect(rows).toHaveAttribute('data-rows', '1', { timeout: 30_000 });
  await expect(
    page.getByTestId('statePayments-1').getByLabel('Q1 (Jan – Mar) Amount Paid'),
  ).toHaveValue(/250/);

  // 390 px: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 900 });
  await rows.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/qt-state-rows-390.png' });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

// Intake guide A QT-03.1: a section the firm added in the form builder, which no review row names,
// still shows on the review with its answer, after the look's rows.
test('Quarterly Tax: a section added in the form builder shows on the review', async ({ page }) => {
  await page.addInitScript(() =>
    sessionStorage.setItem('firmivra-mock:builder-section', 'QUARTERLY_TAX'),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  const line = page.getByTestId('step-line');
  await expect(line).toHaveText(/^Step 1 of 4/, { timeout: 60_000 });

  await page.getByLabel('Which bank does the business use?').fill('Sample Community Bank');
  await page.getByLabel('No payments yet').check();
  for (const next of [2, 3, 4]) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(new RegExp(`^Step ${String(next)} of 4`), { timeout: 30_000 });
  }

  const rows = page.getByTestId('intake-review').locator('details');
  await expect(rows.first()).toContainText('Filing Summary');
  const extra = rows.filter({ hasText: 'Questions From Your Firm' });
  await expect(extra).toHaveCount(1);
  await extra.getByText('Questions From Your Firm').click();
  await expect(extra.getByText('Sample Community Bank')).toBeVisible();
  await page.screenshot({ path: 'test-results/qt-review-builder-section.png', fullPage: true });
});

// Intake guide A QT-03.2: the last step keeps its exact heading, is laid out as Payroll's (answers
// on the left, the agreement and signature on the right) and signs Quarterly's own agreement.
test("Quarterly Tax: the last step is laid out as Payroll's and signs the Quarterly agreement", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/quarterly-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  const line = page.getByTestId('step-line');
  await expect(line).toHaveText(/^Step 1 of 4/, { timeout: 60_000 });
  await page.getByLabel('No payments yet').check();
  for (const next of [2, 3, 4]) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(new RegExp(`^Step ${String(next)} of 4`), { timeout: 30_000 });
  }
  await expect(line).toHaveText('Step 4 of 4: Review and Submit');

  // Payroll's three panels, in its order: the answers, the files, then the agreement on the right.
  const review = page.getByTestId('intake-review');
  await expect(page.getByText('Review Your Information')).toBeVisible();
  await expect(page.getByText('Review Your Uploaded Documents')).toBeVisible();
  await expect(page.getByText('3. Review Our Service Agreement')).toBeVisible();
  const terms = page.getByRole('region', { name: 'Quarterly Tax Terms (sample)' });
  await expect(terms).toContainText('the quarterly filings and estimated payments');
  // SH-02.1: each clause keeps the number it is written with.
  const second = terms.getByRole('listitem').filter({ hasText: 'Fees are due on receipt.' });
  expect(await second.evaluate((li) => (li as HTMLLIElement).value)).toBe(2);
  const [left, right] = [(await review.boundingBox())!, (await terms.boundingBox())!];
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);

  // The firm's agreement and Quarterly's own: never another service's.
  await expect(page.getByRole('region', { name: /\(sample\)$/ })).toHaveCount(2);
  await expect(page.getByRole('region', { name: /Payroll|Bookkeeping/ })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/qt-review-sign.png', fullPage: true });

  // Quarterly's own box is asked for before the form can go.
  await page.getByRole('checkbox', { name: 'I have read the agreement *' }).check();
  await page.getByRole('checkbox', { name: 'My information is accurate *' }).check();
  await page.getByRole('checkbox', { name: /^I accept the Terms of Service/ }).check();
  await page.getByTestId('intake-consent').getByRole('checkbox').check();
  await page.getByLabel('Full Name *').fill('Avery Example');
  await page.getByLabel('Signature (type your full name) *').fill('Avery Example');
  await page.getByTestId('intake-next').click();
  await expect(page.getByText('Please tick each required box to continue.').first()).toBeVisible();
  await page.getByRole('checkbox', { name: 'Quarterly payments *' }).check();
  await expect(page.getByText('Please tick each required box to continue.')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 900 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
  await page.screenshot({ path: 'test-results/qt-review-sign-390.png', fullPage: true });

  await page.getByTestId('intake-next').click();
  await expect(page).toHaveURL(/\/begin\/done\?form=quarterly-tax$/, { timeout: 60_000 });
});
