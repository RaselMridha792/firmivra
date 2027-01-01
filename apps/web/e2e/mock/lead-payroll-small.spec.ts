// Payroll Review 3, the small fixes: B02 (the run's steps go back as well as forward and say
// "Step X of Y"), UX04 (the worker count says it is the provider's). Mock mode, Green Leaf Café.
import { expect, test } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/payroll`;
const GREEN = '0199c0f0-9c00-7000-8000-000000000001';
const RUN = '0199c0f0-9d00-7000-8000-000000000109';

test('B02: the run steps are buttons both ways and say where you are', async ({ page }) => {
  await page.goto(`${base}/runs/${RUN}`);
  const steps = page.getByRole('list', { name: 'Payroll run steps' });
  await expect(steps).toBeVisible();
  const position = page.getByTestId('stepper-position');
  // The stepper shows step 1 until the run loads; read the step only once it has.
  await expect(page.getByTestId('run-summary')).toBeVisible();
  await expect(position).toHaveText(/^Step \d of 5: /);
  const now = Number((await position.textContent())?.match(/Step (\d)/)?.[1]);
  // The current step is not a button; every other one is.
  await expect(steps.getByRole('button')).toHaveCount(4);
  const target = now === 1 ? 2 : now - 1;
  await steps.getByRole('button', { name: new RegExp(`^Go to step ${target} of 5`) }).click();
  await expect(page.getByText('Step updated.')).toBeVisible();
  await expect(position).toHaveText(new RegExp(`^Step ${target} of 5: `));
  // And back again, by keyboard.
  await steps.getByRole('button', { name: new RegExp(`^Go to step ${now} of 5`) }).focus();
  await page.keyboard.press('Enter');
  await expect(position).toHaveText(new RegExp(`^Step ${now} of 5: `));
});

test('B02: the demo opens a readable sample report of its own lines', async ({ page }) => {
  await page.goto(`${base}/runs/demo`);
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await page.getByRole('button', { name: 'Preview Payroll Reports' }).click();
  const report = page.getByTestId('demo-report');
  await expect(
    page.getByRole('dialog', { name: /Sample Payroll Register \(demo\)/ }),
  ).toBeVisible();
  for (const name of ['Alex Rivera (sample)', 'Jordan Lee (sample)', 'Sam Patel (sample)'])
    await expect(report.getByRole('cell', { name })).toBeVisible();
  await expect(report.getByText('Gross Payroll')).toBeVisible();
  await expect(report.getByText(/Nothing is saved, filed or sent/)).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).last().click();
  await expect(report).toHaveCount(0);
  await expect(page).toHaveURL(/\/payroll\/runs\/demo$/);
});

test('B02: a stepper without navigation has no buttons', async ({ page }) => {
  await page.goto(`http://app.localhost:${port}/messages/bulk`);
  const steps = page.getByRole('list', { name: 'Bulk message steps' });
  await expect(steps).toBeVisible();
  await expect(steps.getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('stepper-position')).toHaveCount(0);
});

test('UX04: the worker count says it comes from the payroll provider', async ({ page }) => {
  await page.goto(`${base}/clients/${GREEN}`);
  await expect(page.getByTestId('header-workers')).toHaveText(
    /provider count|Worker count not synced yet/,
  );
  await page.goto(base);
  await expect(page.getByText('Workers (provider count)').first()).toBeVisible();
  // The run header counts the workers on that run, and says so.
  await page.goto(`${base}/runs/${RUN}`);
  await expect(page.getByTestId('run-summary')).toBeVisible();
  await expect(page.getByText(/\d+ workers? in this run/)).toBeVisible();
  await expect(page.getByText(/\d+ Employees\b/)).toHaveCount(0);
  // The run's own counts include contractors, so they say workers, not employees.
  await expect(page.getByText('Workers in this run', { exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^All Workers/ })).toBeVisible();
  await expect(page.getByText('Total Employees')).toHaveCount(0);
});
