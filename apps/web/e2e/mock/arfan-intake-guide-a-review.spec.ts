// Intake guide A (#74), the mock specs the lead listed as missing: Annual Tax's temporary absence
// and special situation questions, Enter on a help panel, the certification wording and the
// outstanding items on the review; Quarterly Tax's Step 2 sections by the Step 1 answers and its
// Filing Summary. Mock mode. Synthetic data only.
import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ timeout: 240_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

async function start(page: Page, form: string) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/${form}`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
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

test('Annual Tax: temporary absence and special situation follow the months lived with you', async ({
  page,
}) => {
  await start(page, 'annual-tax');
  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('Yes')
    .check();
  const row = page.getByTestId('dependents-1');
  const months = row.getByLabel(/how many months did this dependent live with you/);
  const absence = row.getByText(/away for part of the year for school, medical care/);
  const special = row.getByText(/Does a special situation apply/);

  await months.selectOption('12');
  await expect(absence).toHaveCount(0);
  await expect(special).toHaveCount(0);
  for (const part of ['11', '0', 'NOT_SURE']) {
    await months.selectOption(part);
    await expect(absence).toBeVisible();
    await expect(special).toBeVisible();
  }
  // Each asks Yes, No or Not sure.
  const absenceSet = row.getByRole('group', { name: /away for part of the year/ });
  for (const label of ['Yes', 'No', 'Not sure']) {
    await expect(absenceSet.getByLabel(label, { exact: true })).toBeVisible();
  }
  await months.selectOption('12');
  await expect(absence).toHaveCount(0);
});

test('Annual Tax: a help panel opens and closes with Enter', async ({ page }) => {
  await start(page, 'annual-tax');
  const panel = page
    .getByTestId('info-disclosure')
    .filter({ hasText: 'How tax residency is decided' });
  const summary = panel.locator('summary');
  await expect(panel).not.toHaveAttribute('open', '');
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toHaveAttribute('open', '');
  await expect(panel.getByRole('link').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(panel).not.toHaveAttribute('open', '');

  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('Yes')
    .check();
  const dependents = page
    .getByTestId('info-disclosure')
    .filter({ hasText: 'Who qualifies as a dependent?' });
  await dependents.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(dependents).toHaveAttribute('open', '');
  await expect(dependents.getByRole('listitem').first()).toBeVisible();
});

test('Annual Tax: the certification wording and the outstanding items on the review', async ({
  page,
}) => {
  await start(page, 'annual-tax');
  const line = page.getByTestId('step-line');
  // Walk to the documents step: a personal return, no dependents.
  await page.getByLabel('Personal (1040)', { exact: true }).check();
  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('No')
    .check();
  for (let i = 0; i < 3 && !/Required Document Upload/.test(await line.innerText()); i += 1) {
    const before = await line.innerText();
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).not.toHaveText(before, { timeout: 30_000 });
  }
  await expect(line).toContainText('Required Document Upload');

  // AT-07.1 / AT-07.2: the two statements, and not the old "uploaded all required documents".
  const certify = page.getByLabel(
    'I certify that the information I provided is true and accurate to the best of my knowledge. I understand that missing documents may delay the preparation of my tax return.',
  );
  const accounted = page.getByLabel(
    'I uploaded the requested documents or identified the missing items and explained why.',
  );
  await expect(certify).toBeVisible();
  await expect(accounted).toBeVisible();
  await expect(page.getByText(/uploaded all (of the )?required documents/i)).toHaveCount(0);

  // Explain the two required documents not uploaded.
  const page3 = page.getByTestId('intake-page');
  const missing = page3.getByLabel("I don't have this document");
  const reasons = ['Waiting for a replacement ID.', 'Ordered a new card from the agency.'];
  for (const [n, reason] of reasons.entries()) {
    await missing.nth(n).check();
    await page3.getByLabel("Please explain why you don't have this document *").nth(n).fill(reason);
  }
  await certify.check();
  await accounted.check();
  await page.getByTestId('intake-next').click();

  const outstanding = page.getByTestId('outstanding-items');
  await expect(outstanding).toBeVisible({ timeout: 30_000 });
  await expect(outstanding).toContainText('Outstanding items');
  for (const reason of reasons) await expect(outstanding).toContainText(reason);
  await outstanding.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/at-outstanding-items.png' });

  // Edit goes back to the documents step, with the reasons kept.
  await outstanding
    .getByRole('button', { name: /^Edit / })
    .first()
    .click();
  await expect(line).toContainText('Required Document Upload', { timeout: 30_000 });
  await expect(
    page3.getByLabel("Please explain why you don't have this document *").first(),
  ).toHaveValue(reasons[0]!);

  // 390 px on the review: no sideways scroll.
  await page.getByTestId('intake-next').click();
  await expect(outstanding).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 390, height: 900 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

test('Quarterly Tax: Step 2 asks the payments only where Step 1 says they were paid', async ({
  page,
}) => {
  await start(page, 'quarterly-tax');
  const line = page.getByTestId('step-line');
  const stepper = page.locator('[aria-label="Intake progress"]');
  const heading = (name: string) => page.getByRole('heading', { name, exact: true });

  await page.getByLabel('Q1 (Jan – Mar)').check();
  await page.getByLabel('Federal (IRS)').check();
  await page.getByLabel('Yes, to the IRS (federal)').check();
  await fillRest(page);
  await page.getByTestId('intake-next').click();
  await expect(line).toHaveText(/^Step 2 of 4/, { timeout: 30_000 });
  await expect(heading('Estimated Federal Tax Payments')).toBeVisible();
  await expect(heading('Estimated State Tax Payments')).toHaveCount(0);
  await expect(heading('Estimated Local Tax Payments')).toHaveCount(0);

  // Local instead of federal: only the local payments, per quarter chosen.
  await stepper.getByRole('button', { name: /Business Information/ }).click();
  await page.getByLabel('Local (city or county)').check();
  await page.getByLabel('Which city or county tax agency? *').fill('Sample County');
  await page.getByLabel('Yes, to the IRS (federal)').uncheck();
  await page.getByLabel('Yes, to a city or county').check();
  await page.getByTestId('intake-next').click();
  await expect(line).toHaveText(/^Step 2 of 4/, { timeout: 30_000 });
  await expect(heading('Estimated Local Tax Payments')).toBeVisible();
  await expect(heading('Estimated Federal Tax Payments')).toHaveCount(0);
  await expect(page.getByLabel('Q1 (Jan – Mar) Amount Paid')).toBeVisible();
  await expect(page.getByLabel('Q2 (Apr – Jun) Amount Paid')).toHaveCount(0);

  // No payments yet: none of the three.
  await stepper.getByRole('button', { name: /Business Information/ }).click();
  await page.getByLabel('No payments yet').check();
  await page.getByTestId('intake-next').click();
  await expect(line).toHaveText(/^Step 2 of 4/, { timeout: 30_000 });
  for (const name of [
    'Estimated Federal Tax Payments',
    'Estimated State Tax Payments',
    'Estimated Local Tax Payments',
  ]) {
    await expect(heading(name)).toHaveCount(0);
  }
});

test('Quarterly Tax: the Filing Summary shows the year, quarters, agencies and service', async ({
  page,
}) => {
  await start(page, 'quarterly-tax');
  const line = page.getByTestId('step-line');
  await page.getByLabel('Tax Year *').fill('2026');
  await page.getByLabel('Q1 (Jan – Mar)').check();
  await page.getByLabel('Q3 (Jul – Sep)').check();
  await page.getByLabel('Prepare my quarterly estimate or return').check();
  await page.getByLabel('Federal (IRS)').check();
  await page.getByLabel('State', { exact: true }).check();
  await page.locator('select[data-field="jurisdictionStates"]').selectOption('GA');
  await page.getByLabel('No payments yet').check();
  for (const next of [2, 3, 4]) {
    await fillRest(page);
    await page.getByTestId('intake-next').click();
    await expect(line).toHaveText(new RegExp(`^Step ${String(next)} of 4`), { timeout: 30_000 });
  }

  const summary = page.getByTestId('intake-review').locator('details').first();
  await expect(summary).toContainText('Filing Summary');
  // It opens first, without a click.
  await expect(summary).toHaveAttribute('open', '');
  for (const text of [
    '2026',
    'Q1 (Jan – Mar)',
    'Q3 (Jul – Sep)',
    'Prepare my quarterly estimate or return',
    'Federal (IRS)',
    'State',
    'Georgia',
  ]) {
    await expect(summary).toContainText(text);
  }
  await expect(summary).not.toContainText('Q2 (Apr – Jun)');
  await summary.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/qt-filing-summary.png' });
});
