import { expect, test, type Page } from '@playwright/test';

// Tax Planning Review 3, R13 (baseline additions) in mock mode, as an Owner: an opportunity made
// from a library strategy keeps the link and each eligibility check's reason; the calculator
// takes a typed tax year; the financial headings are blue and say the year and the currency; the
// resources and the starter strategies are still there. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
const YEAR = new Date().getFullYear();
const TEMPLATE = 'Section 179 Equipment Deduction';

const dialog = (page: Page) => page.getByRole('dialog');
const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/**
 * Add Opportunity, started from the library strategy `TEMPLATE`, for the first client. `open`
 * false: the queue is already on screen (the mock keeps what was added only until a reload).
 */
async function addFromTemplate(page: Page, name: string, open = true) {
  if (open) await page.goto(`${base}/opportunities`);
  await page.getByRole('button', { name: 'Add Opportunity' }).click();
  const d = page.getByTestId('add-opp');
  await d.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await d.getByLabel('Strategy template').selectOption({ label: TEMPLATE });
  // The template starts the name, the category, the checks, the actions and the documents.
  await expect(d.getByLabel('Name', { exact: true })).toHaveValue(TEMPLATE);
  await expect(d.getByLabel('Category', { exact: true })).toHaveValue('BUSINESS');
  await expect(d.getByLabel('Check 1', { exact: true })).not.toHaveValue('');
  await expect(d.getByLabel('Recommended Actions (one per line)')).toHaveValue(
    /Confirm eligibility with the client/,
  );
  await expect(d.getByLabel('Documents Needed (one per line)')).toHaveValue(
    'Prior-year tax return',
  );
  await d.getByLabel('Name', { exact: true }).fill(name);
  return d;
}

test('Add Opportunity from a strategy template keeps the link and each check’s reason', async ({
  page,
}) => {
  const name = 'R13 equipment opportunity (synthetic)';
  const d = await addFromTemplate(page, name);
  await d.getByRole('checkbox', { name: 'Met' }).first().check();
  await d.getByLabel('Reason 1', { exact: true }).fill('Bought a van in March (synthetic).');
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Opportunity added.')).toBeVisible();

  const queue = page.getByTestId('tp-opps');
  await queue.getByRole('searchbox').fill('R13 equipment');
  await queue.getByTestId('opp-link').filter({ hasText: name }).click();
  await expect(page.getByTestId('opp-detail')).toBeVisible();
  await expect(page.getByTestId('opp-strategy')).toContainText(`Strategy template: ${TEMPLATE}`);
  const checks = page.getByRole('region', { name: 'Eligibility and assumptions' });
  await expect(checks.getByTestId('eligibility-reason')).toHaveText(
    'Reason: Bought a van in March (synthetic).',
  );

  // The reason is edited with the check, and a second check gets its own.
  await page.getByTestId('edit-why').click();
  const e = page.getByTestId('edit-opportunity');
  await expect(e.getByLabel('Reason 1', { exact: true })).toHaveValue(
    'Bought a van in March (synthetic).',
  );
  await e.getByLabel('Reason 1', { exact: true }).fill('Invoice on file (synthetic).');
  await e.getByRole('button', { name: 'Add Check' }).click();
  const added = await e
    .getByTestId('eligibility-rows')
    .getByLabel(/^Check \d+$/)
    .count();
  await e.getByLabel(`Check ${added}`, { exact: true }).fill('Placed in service this year');
  await e.getByLabel(`Reason ${added}`, { exact: true }).fill('Not confirmed yet (synthetic).');
  await dialog(page).getByRole('button', { name: 'Save Details' }).click();
  await expect(page.getByText('Details saved.')).toBeVisible();
  await expect(checks).toContainText('Reason: Invoice on file (synthetic).');
  await expect(checks).toContainText('Placed in service this year (not met)');
  await expect(checks).toContainText('Reason: Not confirmed yet (synthetic).');
  await expect(checks).not.toContainText('Bought a van in March');

  // One open opportunity per client, strategy and year: a second from the same template is refused.
  await page.getByRole('link', { name: /Back to Tax Planning/ }).click();
  await expect(page.getByTestId('tp-opps')).toBeVisible();
  await addFromTemplate(page, 'R13 second (synthetic)', false);
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(
    page.getByText('This client already has an open opportunity for that strategy.'),
  ).toBeVisible();
});

test('A custom opportunity has no template; a screened one shows its strategy and reason', async ({
  page,
}) => {
  await page.goto(`${base}/opportunities`);
  await page.getByRole('button', { name: 'Add Opportunity' }).click();
  const d = page.getByTestId('add-opp');
  await expect(d.getByLabel('Strategy template')).toHaveValue('');
  await d.getByLabel('Client', { exact: true }).selectOption({ index: 1 });
  await d.getByLabel('Name', { exact: true }).fill('R13 custom opportunity (synthetic)');
  await dialog(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Opportunity added.')).toBeVisible();
  const queue = page.getByTestId('tp-opps');
  await queue.getByRole('searchbox').fill('R13 custom');
  await queue.getByTestId('opp-link').first().click();
  await expect(page.getByTestId('opp-detail')).toContainText('R13 custom opportunity');
  await expect(page.getByTestId('opp-strategy')).toHaveCount(0);

  await page.goto(`${base}/opportunities`);
  await page.getByTestId('opp-link').first().click();
  await expect(page.getByTestId('opp-strategy')).toContainText('Strategy template:');
  await expect(page.getByTestId('eligibility-reason').first()).toContainText(
    `Reason: Screened from the ${YEAR} plan figures.`,
  );
});

test('Calculator: a typed tax year is used, checked, and named in the blue headings', async ({
  page,
}) => {
  await page.goto(`${base}/calculator`);
  const calc = page.getByTestId('tp-calculator');
  const year = calc.getByLabel('Tax year', { exact: true });
  await expect(year).toHaveValue(String(YEAR));
  const baseline = calc.getByText(`Baseline (${YEAR}, $ per year)`);
  await expect(baseline).toHaveClass(/text-action/);
  await expect(calc.getByText(`Strategy (${YEAR}, $)`)).toHaveClass(/text-action/);

  // A year before 2000 is refused in words and the year chosen stays.
  await year.selectOption({ label: 'Custom year…' });
  const typed = calc.getByLabel('Tax year: custom year');
  await typed.fill('1999');
  await expect(calc.getByText('Use a year from 2000 to 2100.')).toBeVisible();
  await expect(calc.getByText(`Baseline (${YEAR}, $ per year)`)).toBeVisible();

  // A typed year is taken as it is, and a year without tax tables says so.
  await typed.fill('2031');
  await expect(year).toHaveValue('2031');
  await expect(calc.getByText('Baseline (2031, $ per year)')).toBeVisible();
  await expect(calc.getByText('Strategy (2031, $)')).toBeVisible();
  await calc.getByLabel('Wages & salary').fill('120000');
  await calc.getByLabel('Retirement contribution').fill('10000');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByTestId('calc-result')).toContainText(
    'Tax tables for 2031 are not loaded.',
  );

  // Back on a year with tables the saving is worked out, and the scenario keeps the year.
  await year.selectOption(String(YEAR));
  await page.getByRole('button', { name: 'Calculate' }).click();
  await expect(page.getByTestId('saving')).toBeVisible();
  await page.getByRole('button', { name: 'Save Scenario' }).click();
  await expect(page.getByText('Scenario saved.')).toBeVisible();
  await expect(page.getByTestId('scenarios')).toContainText(String(YEAR));
});

test('Financial Overview: the group and amount headings are blue, with year and currency', async ({
  page,
}) => {
  await page.goto(`${base}/clients`);
  const link = page.getByTestId('tp-clients').locator('a[href$="/edit"]').first();
  const href = await link.getAttribute('href');
  expect(href).toMatch(/\/tax-planning\/plans\/.+\/edit$/);
  await page.goto(`http://app.localhost:${port}${href}/financials`);
  const step = page.getByTestId('step-financial');
  await expect(step).toBeVisible();
  await expect(step.getByRole('heading', { name: 'Income', level: 3 })).toHaveClass(/text-action/);
  const text = (await step.textContent()) ?? '';
  const years = /(\d{4}) \(prior year, \$\).*?(\d{4}) \(projected, \$\)/.exec(text);
  expect(years, 'the amount headings name the year and the currency').not.toBeNull();
  expect(Number(years?.[2])).toBe(Number(years?.[1]) + 1);
  for (const heading of [`${years?.[1]} (prior year, $)`, `${years?.[2]} (projected, $)`]) {
    for (const el of await step.getByText(heading, { exact: true }).all()) {
      await expect(el).toHaveClass(/text-action/);
    }
  }
});

test('Preserved: the resources with their own words to edit, and the starter strategies', async ({
  page,
}) => {
  await page.goto(`${base}/resources`);
  const resources = page.getByTestId('tp-resources');
  for (const title of [
    'Year-End Tax Planning Checklist',
    'Retirement Contribution Guide',
    'Small Business Deductions Guide',
    'Estimated Tax Payments Explained',
  ]) {
    await expect(resources).toContainText(title);
  }
  await expect(resources).toContainText('staff only');
  await resources.getByTestId('view-resource').first().click();
  await expect(page.getByTestId('resource-view')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByTestId('resource-edit')).toBeVisible();

  await page.goto(`${base}/strategies`);
  const library = page.getByTestId('tp-library');
  await expect(library).toContainText('Maximize Retirement Contributions');
  await expect(library).toContainText('Health Savings Account (HSA)');
});

test('390 px: Add Opportunity with a check and its reason, and the calculator, do not scroll sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const d = await addFromTemplate(page, 'R13 narrow (synthetic)');
  await d.getByLabel('Reason 1', { exact: true }).fill('A reason long enough to wrap (synthetic).');
  expect(await noSidewaysScroll(page)).toBeTruthy();
  const row = await d.getByLabel('Reason 1', { exact: true }).boundingBox();
  expect(row && row.x >= 0 && row.x + row.width <= 390).toBeTruthy();

  await page.goto(`${base}/calculator`);
  const calc = page.getByTestId('tp-calculator');
  await calc.getByLabel('Tax year', { exact: true }).selectOption({ label: 'Custom year…' });
  await expect(calc.getByLabel('Tax year: custom year')).toBeVisible();
  expect(await noSidewaysScroll(page)).toBeTruthy();
});
