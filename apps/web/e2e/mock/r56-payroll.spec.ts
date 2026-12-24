import { expect, test } from '@playwright/test';

// R56: the Payroll module in mock mode (playwright.mock.config.ts runs every module on mock data,
// as an Owner). Payroll client 1 is Green Leaf Café LLC (Gusto, semi-monthly) with run 9 in progress.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/payroll`;
const GREEN = '0199c0f0-9c00-7000-8000-000000000001';
const RUN = '0199c0f0-9d00-7000-8000-000000000109';

// Payroll Review 3 Flow-N1 added the eighth view, Needs Attention.
test('Overview: five cards, the charts, eight views and the table', async ({ page }) => {
  await page.goto(base);
  await expect(page.getByRole('heading', { name: 'Payroll', level: 1 })).toBeVisible();
  await expect(page.getByTestId('payroll-kpis').getByRole('listitem')).toHaveCount(5);
  await expect(page.getByRole('tablist', { name: 'Payroll views' }).getByRole('tab')).toHaveCount(
    8,
  );
  await expect(page.getByTestId('client-table').getByTestId('client-link').first()).toBeVisible();
  for (const id of [
    'card-status',
    'card-volume',
    'card-provider-chart',
    'card-providers',
    'card-upcoming',
    'card-resources',
  ]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
});

test('Views and filters: Past Due, search, more filters, Clear', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('tab', { name: 'Past Due' }).click();
  await expect(page.getByTestId('client-table')).toContainText('Jordan Services');
  await page.getByRole('tab', { name: 'All Clients' }).click();
  await page
    .getByTestId('payroll-page')
    .getByRole('searchbox', { name: 'Search clients' })
    .fill('smith');
  await expect(page.getByTestId('client-table').getByTestId('client-link')).toHaveCount(1);
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(page.getByTestId('more-filters')).toBeVisible();
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByTestId('client-table').getByTestId('client-link').first()).toBeVisible();
  await page.getByLabel('Period').selectOption('THIS_YEAR');
  await expect(page.getByTestId('payroll-kpis')).toBeVisible();
});

// Payroll Review 3 F06 (Octavia, Dec 24): a Next Payroll Date range under Filters. Both days are
// included, it reaches the API as nextFrom/nextTo and the address, and a reversed range is held back.
test('Filters: a Next Payroll Date range narrows the list and stays in the address', async ({
  page,
}) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Filters' }).click();
  const range = page.getByTestId('filter-next-payroll');
  await expect(range).toBeVisible();
  const from = range.getByLabel('Next Payroll Date: From, start date');
  const to = range.getByLabel('Next Payroll Date: To, end date');
  const asked = page.waitForRequest(
    (r) => r.url().includes('/payroll/clients') && r.url().includes('nextTo=2099-01-31'),
  );
  await from.fill('2099-01-01');
  await to.fill('2099-01-31');
  const url = new URL((await asked).url());
  expect(url.searchParams.get('nextFrom')).toBe('2099-01-01');
  expect(url.searchParams.get('nextTo')).toBe('2099-01-31');
  await expect(page.getByTestId('client-table').getByTestId('client-link')).toHaveCount(0);
  await expect(page).toHaveURL(/nextFrom=2099-01-01/);
  await expect(page).toHaveURL(/nextTo=2099-01-31/);
  // A To before the From is held back with the reason, and the list keeps the last good range.
  await to.fill('2098-12-01');
  await expect(range.getByRole('alert')).toHaveText('End date is before start date');
  await expect(page).toHaveURL(/nextTo=2099-01-31/);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByTestId('client-table').getByTestId('client-link').first()).toBeVisible();
  await expect(page).not.toHaveURL(/nextFrom=/);
});

test('Actions menu: the design list, a note and a status change', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Actions for Green Leaf Café LLC' }).click();
  await expect(page.getByRole('menuitem')).toHaveCount(22);
  await expect(page.getByRole('menuitem', { name: 'Remove Payroll Service' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Add Note' }).click();
  await page
    .getByLabel('Internal note (never shown to the client)')
    .fill('Call the owner on Monday.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Note added.')).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Green Leaf Café LLC' }).click();
  await page.getByRole('menuitem', { name: 'Update Payroll Status' }).click();
  await page.getByRole('dialog').getByLabel('Status').selectOption('ACTION_REQUIRED');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Status updated.')).toBeVisible();
});

test('Settings save, and a payroll client is added', async ({ page }) => {
  await page.goto(base);
  await page.getByRole('button', { name: 'Payroll Settings' }).click();
  await page.getByLabel('Remind this many days before a pay date').fill('5');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Add Payroll Client' }).first().click();
  await page
    .getByLabel('Client', { exact: true })
    .selectOption({ label: 'Acme Widgets LLC (fake)' });
  await page.getByTestId('add-client-form').getByLabel('Payroll frequency').selectOption('MONTHLY');
  await page.getByRole('button', { name: 'Add Client' }).click();
  await expect(page).toHaveURL(/\/payroll\/clients\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('client-title')).toHaveText('Acme Widgets LLC (fake)');
  await expect(page.getByTestId('run-payroll')).toBeDisabled();
});

test('Client workspace: panels, tabs, notes and settings', async ({ page }) => {
  await page.goto(`${base}/clients/${GREEN}`);
  await expect(page.getByTestId('client-title')).toHaveText('Green Leaf Café LLC');
  for (const id of [
    'stat-provider',
    'stat-period',
    'stat-employees',
    'stat-gross',
    'stat-taxes',
    'stat-net',
    'quick-actions',
    'panel-upcoming',
    'panel-latest',
    'panel-tasks',
    'panel-workers',
    'panel-documents',
    'panel-notes',
  ]) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  await tab('Employees').click();
  await expect(page.getByTestId('tab-employees')).toContainText('Marcus Davis');
  await tab('Payroll Runs').click();
  await expect(page.getByTestId('tab-runs')).toContainText('Completed');
  await tab('Tax Filings').click();
  await expect(page.getByTestId('tab-filings')).toContainText('941');
  await tab('Reports').click();
  await expect(page.getByTestId('year-end')).toBeVisible();
  await tab('Notes').click();
  await page.getByLabel('Internal note (never shown to the client)').fill('Bank form received.');
  await page.getByRole('button', { name: 'Add Note' }).click();
  await expect(page.getByText('Note added.')).toBeVisible();
  await tab('Settings').click();
  // SH9: the plan comes from Services & Pricing (the last payroll service listed).
  const planSelect = page.getByLabel('Plan or service');
  await expect(planSelect).toBeEnabled();
  const plans = planSelect.locator('option');
  await planSelect.selectOption({ index: (await plans.count()) - 1 });
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await expect(page.getByTestId('change-history')).toContainText('plan');
});

test('Add an employee from the workspace', async ({ page }) => {
  await page.goto(`${base}/clients/${GREEN}`);
  await page.getByTestId('quick-actions').getByRole('button', { name: 'Add Employee' }).click();
  await page.getByLabel('Name *').fill('Dana Fox');
  await page.getByLabel('Pay rate ($ per hour)').fill('21.5');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Dana Fox added.')).toBeVisible();
});

test('Run Payroll continues the run in progress', async ({ page }) => {
  await page.goto(`${base}/clients/${GREEN}`);
  await page.getByTestId('run-payroll').click();
  await expect(page).toHaveURL(new RegExp(`/payroll/runs/${RUN}$`));
  await expect(page.getByTestId('run-title')).toHaveText('Green Leaf Café LLC');
});

test('Run: edit a line, mark ready, approve, submit and complete', async ({ page }) => {
  await page.goto(`${base}/runs/${RUN}`);
  await expect(page.getByTestId('run-summary')).toBeVisible();
  // A line's own Edit button, in the table: before the lines load, the first Edit on the page is
  // the disabled Edit Selected below it.
  await page
    .getByRole('region', { name: 'Employees & Hours' })
    .getByRole('table')
    .getByRole('button', { name: /^Edit / })
    .first()
    .click();
  await page.getByRole('dialog').getByLabel('Hours').fill('82');
  await page.getByRole('button', { name: 'Save Line' }).click();
  await expect(page.getByText('Line saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Mark Ready for Review' }).click();
  await expect(page.getByText('Marked ready for review.')).toBeVisible();
  await page.getByTestId('approve-run').click();
  await expect(page.getByText('Payroll approved.')).toBeVisible();
  await page.getByTestId('submit-provider').click();
  await page.getByLabel('Provider confirmation').fill('GUSTO-7781');
  await page.getByRole('button', { name: 'Record Submission' }).click();
  await expect(page.getByText('Submitted to the provider.')).toBeVisible();
  await expect(page.getByTestId('provider-confirmation')).toContainText('GUSTO-7781');
  await page.getByTestId('complete-run').click();
  await expect(page.getByText('Payroll completed.')).toBeVisible();
});

test('Run: an unvalidated bank blocks review until the issue is resolved', async ({ page }) => {
  await page.goto(`${base}/runs/${RUN}`);
  await page.getByRole('button', { name: 'Add Employee' }).first().click();
  await page.getByLabel('Name *').fill('Pat Newhire');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(/Pat Newhire added/)).toBeVisible();
  await page.getByRole('button', { name: 'Mark Ready for Review' }).click();
  await expect(page.getByText('Resolve the errors before review.')).toBeVisible();
  await page.getByRole('button', { name: /^Resolve .*bank account/ }).click();
  await page.getByRole('button', { name: 'Mark Ready for Review' }).click();
  await expect(page.getByText('Marked ready for review.')).toBeVisible();
  await page.getByRole('button', { name: 'Reopen' }).click();
  await page.getByLabel('Why is it being reopened?').fill('Missed a bonus');
  await page.getByRole('dialog').getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByText('Run reopened.')).toBeVisible();
});

test('No sideways scroll at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ['', `/clients/${GREEN}`, `/runs/${RUN}`]) {
    await page.goto(`${base}${path}`);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForTimeout(800);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, path || 'overview').toBeLessThanOrEqual(1);
  }
});

test('A demo review shows the five Run Payroll steps and processes no payroll: only a draft, Mark Ready, Approve and Submit off (PY-B02)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/clients/${GREEN}`);
  await page.getByTestId('demo-run-link').click();
  await page.waitForURL(/\/payroll\/runs\/demo$/);
  const run = page.getByTestId('payroll-run');
  await expect(page.getByTestId('demo-banner')).toContainText('no payroll is processed here');
  await expect(page.getByTestId('demo-sample')).toContainText('samples');
  // N01 (Payroll Q02): sample rates are labelled as illustrative, not provider figures.
  await expect(page.getByTestId('demo-sample')).toContainText('12%');
  await expect(page.getByTestId('demo-sample')).toContainText('7.65%');
  await expect(page.getByTestId('demo-sample')).toContainText('3.8%');
  for (const name of ['Alex Rivera (sample)', 'Jordan Lee (sample)', 'Sam Patel (sample)']) {
    await expect(run).toContainText(name);
  }
  for (const step of [
    'Payroll Period',
    'Employees & Hours',
    'Earnings & Deductions',
    'Taxes & Employer Costs',
    'Review & Approve',
  ]) {
    await expect(run).toContainText(step);
  }
  await run.getByRole('button', { name: 'Save Draft' }).click();
  // Nothing past the draft: each of these is absent or off.
  for (const name of ['Mark Ready for Review', 'Approve Payroll', 'Submit to Provider']) {
    const button = run.getByRole('button', { name });
    if ((await button.count()) > 0) await expect(button.first()).toBeDisabled();
  }
  await page.screenshot({ path: test.info().outputPath('demo-run.png') });
  await expect(page.getByRole('link', { name: 'Back to Payroll' })).toHaveAttribute(
    'href',
    '/payroll',
  );
});
