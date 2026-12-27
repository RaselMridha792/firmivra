import { expect, test } from '@playwright/test';

// R56: the firm Reports module in mock mode (every module on mock data, as an Owner): nine report
// categories, twelve quick reports (Staff & Team, SM3, the twelfth), four recent and four
// scheduled reports.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Dashboard: range, four KPIs, category cards, quick reports and the three lists', async ({
  page,
}) => {
  await page.goto(base);
  await expect(page.getByRole('heading', { name: 'Reports', level: 1 })).toBeVisible();
  await expect(page.getByTestId('reports-kpis').getByRole('listitem')).toHaveCount(4);
  await expect(page.getByTestId('category-cards').locator(':scope > li')).toHaveCount(9);
  // 12, Tax Planning's two (C18: Projected Savings by Plan, Planning Plans by Status), and R04's
  // four (Revenue by Service, AR Aging, Clients by Service, Client Lifecycle), and Business
  // Advisory's two (BA-02: Advisory Plans and Approvals, Plans by Client Approval) in place of one.
  await expect(page.getByTestId('quick-reports').getByRole('link')).toHaveCount(19);
  await expect(page.getByTestId('recent')).toContainText('Revenue Summary');
  await expect(page.getByTestId('scheduled')).toContainText('Weekly Revenue Report');
  await expect(page.getByTestId('insights')).toContainText('Insights');
  await page.getByLabel('Date range', { exact: true }).selectOption('last_month');
  await expect(page.getByTestId('range')).toBeVisible();
});

test('Dashboard: a scheduled report is paused and resumed', async ({ page }) => {
  await page.goto(base);
  const sw = page.getByTestId('scheduled').getByRole('switch', { name: /Weekly Revenue Report/ });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(
    page.getByTestId('scheduled').getByRole('switch', { name: /Weekly Revenue Report/ }),
  ).not.toBeChecked();
});

test('Detail: cards, chart, table, quick range and settings', async ({ page }) => {
  await page.goto(`${base}/revenue-summary`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Revenue Summary');
  await expect(page.getByTestId('report-filters')).toBeVisible();
  // IP-F22: Revenue Summary is the payments received (Stripe's and recorded), as the API's.
  await expect(page.getByTestId('report-kpis').getByRole('listitem')).toHaveCount(2);
  await expect(page.getByTestId('report-kpis')).toContainText('Total Payments');
  await expect(page.getByTestId('report-chart')).toBeVisible();
  await expect(page.getByTestId('report-table')).toContainText('Anderson LLC');
  // Octavia's D2: Group By (Payment Method by default) changes the breakdown.
  const groupBy = page.getByTestId('report-breakdown').getByLabel('Group by');
  await expect(groupBy).toHaveValue('method');
  await expect(page.getByTestId('report-breakdown')).toContainText('Cash');
  await groupBy.selectOption({ label: 'Service' });
  await expect(page.getByTestId('report-breakdown')).toContainText('Tax Preparation');
  await expect(groupBy.locator('option')).toHaveText(['Client', 'Service', 'Payment Method']);
  await expect(page.getByTestId('totals')).toContainText('Total');
  await page.getByTestId('quick-range').getByRole('button', { name: 'Last 30 Days' }).click();
  await expect(
    page.getByTestId('quick-range').getByRole('button', { name: 'Last 30 Days' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('switch', { name: 'Show data labels' }).click();
  await page.getByLabel('Search results').fill('anderson');
  await expect(page.getByTestId('report-table')).toContainText('Anderson LLC');
});

test('Detail: More Filters, export, save and schedule', async ({ page }) => {
  await page.goto(`${base}/revenue-summary`);
  await page.getByRole('button', { name: /More Filters/ }).click();
  await page.getByRole('button', { name: 'Add Filter', exact: true }).click();
  await page.getByTestId('more-filters').getByLabel('Field').selectOption({ label: 'Status' });
  await page.getByTestId('more-filters').getByLabel('Value').selectOption('SUCCEEDED');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: /More Filters \(1\)/ })).toBeVisible();
  await page
    .getByTestId('report-actions')
    .getByRole('button', { name: 'Export', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'PDF' }).click();
  await expect(page.getByText(/Export ready/)).toBeVisible();
  await page.getByRole('button', { name: 'Schedule Report' }).click();
  await page
    .getByTestId('schedule-dialog')
    .getByLabel('Other email addresses (separated by commas)')
    .fill('cfo@example.test');
  await page.getByRole('dialog').getByRole('button', { name: 'Schedule Report' }).click();
  await expect(page.getByText('Report scheduled.')).toBeVisible();
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByTestId('save-dialog').getByLabel('Report name').fill('My Revenue View');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('My Revenue View');
  // IP-F24: a saved report is one step from Saved Reports, which lists it and opens it again.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Saved Reports' })
    .click();
  await expect(page).toHaveURL(/\/reports\/library\?tab=saved$/);
  await page.getByRole('link', { name: 'My Revenue View' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('My Revenue View');
});

test('Dashboard: Saved Reports is one click away (IP-F24)', async ({ page }) => {
  await page.goto(base);
  await page.getByTestId('saved-reports-link').click();
  await expect(page).toHaveURL(/\/reports\/library\?tab=saved$/);
  await expect(page.getByRole('tab', { name: 'Saved Reports' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('Builder: choose a source and columns, preview it, save it', async ({ page }) => {
  await page.goto(`${base}/builder`);
  await expect(page.getByTestId('step-1')).toBeVisible();
  await expect(page.getByTestId('selected-columns').getByRole('listitem').first()).toBeVisible();
  await expect(page.getByTestId('preview')).toContainText('Report Preview');
  await page.getByTestId('step-4').getByLabel('Group By').selectOption({ index: 1 });
  await page.getByRole('switch', { name: 'Show totals' }).click();
  await expect(page.getByTestId('preview')).toContainText('Report Data (Preview)');
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByTestId('save-dialog').getByLabel('Report name').fill('Builder Report');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
});

test('Library: recent, saved and scheduled reports', async ({ page }) => {
  await page.goto(`${base}/library`);
  await expect(page.getByTestId('lib-link').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Scheduled Reports' }).click();
  await expect(page.getByRole('table', { name: 'Scheduled reports' })).toContainText(
    'Weekly Revenue Report',
  );
  await page.getByRole('tab', { name: 'Saved Reports' }).click();
  await expect(page.getByRole('heading', { name: /No saved reports yet/ })).toBeVisible();
});

test('Filters fit their field: money in dollars, a bad value named before Apply (RP-F02, F10)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  await page.getByRole('button', { name: /More Filters/ }).click();
  const dialog = page.getByTestId('more-filters');
  await page.getByRole('button', { name: 'Add Filter', exact: true }).click();
  await dialog.getByLabel('Field').selectOption({ label: 'Amount Collected' });
  await dialog.getByLabel('Condition').selectOption({ label: 'Greater Than' });
  await dialog.getByLabel('Value ($)').fill('abc');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.getByText('Enter an amount in dollars, like 500 or 500.50.')).toBeVisible();
  await expect(dialog.getByLabel('Value ($)')).toHaveAttribute('aria-invalid', 'true');
  await page.screenshot({ path: test.info().outputPath('more-filters.png') });
  await dialog.getByLabel('Value ($)').fill('500');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText(
    'Amount Collected greater than $500.00',
  );
  await expect(page.getByTestId('run-error')).toHaveCount(0);

  // The builder: the same rows; a filter that does not fit stays out of the preview, said in place.
  await page.goto(`${base}/builder`);
  const step = page.getByTestId('step-3');
  await step.getByRole('button', { name: 'Add Filter', exact: true }).click();
  await step.getByLabel('Field').selectOption({ label: 'Amount Collected' });
  await step.getByLabel('Condition').selectOption({ label: 'Greater Than' });
  await step.getByLabel('Value ($)').fill('abc');
  await expect(step.getByText('Enter an amount in dollars, like 500 or 500.50.')).toBeVisible();
  await expect(step.getByText('One filter is not in the preview until fixed.')).toBeVisible();
  await expect(page.getByText(/The preview could not run/)).toHaveCount(0);
  await step.getByLabel('Value ($)').fill('500');
  await expect(step.getByText('One filter is not in the preview until fixed.')).toHaveCount(0);
  await expect(page.getByTestId('preview')).not.toContainText('Loading…');
  await page.screenshot({ path: test.info().outputPath('builder-filters.png'), fullPage: true });
});

test('A saved report reopens as saved; Save Changes keeps it; Back returns to the library (RP-F03, F06, F12, F13)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  const settings = page.getByTestId('report-settings');
  await settings.getByLabel('Chart Type').selectOption({ label: 'Line Chart' });
  await page.getByRole('switch', { name: 'Show comparison period' }).click();
  await page.getByRole('switch', { name: 'Show data labels' }).click();
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByTestId('save-dialog').getByLabel('Report name').fill('Line View');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  // RP-F06: it opens as it was saved, not with the page's defaults.
  await expect(settings.getByLabel('Chart Type')).toHaveValue('LINE');
  await expect(page.getByRole('switch', { name: 'Show comparison period' })).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Show data labels' })).toBeChecked();
  // RP-F13: its owner saves changes on the same report; Save As makes a new one.
  await settings.getByLabel('Chart Type').selectOption({ label: 'Area Chart' });
  const url = page.url();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Changes saved.')).toBeVisible();
  expect(page.url()).toBe(url);
  await expect(page.getByRole('button', { name: 'Save As' })).toBeVisible();

  // RP-F12: the library finds it by name, with its owner and status; RP-F03: Back comes here.
  // In mock mode a saved report lives in the page: go by its link, not a reload.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Saved Reports' })
    .click();
  await page.getByTestId('library-filters').getByLabel('Search').fill('Line View');
  await expect(page).toHaveURL(/q=Line\+View/);
  const table = page.getByRole('table', { name: 'Saved reports' });
  await expect(table).toContainText('Line View');
  await expect(table).toContainText('Active');
  await page.screenshot({ path: test.info().outputPath('library.png') });
  await table.getByRole('link', { name: 'Line View' }).click();
  await expect(settings.getByLabel('Chart Type')).toHaveValue('AREA');
  await page.screenshot({ path: test.info().outputPath('saved-report.png') });
  await expect(page.getByTestId('back-to-origin')).toHaveText('Back to Report Library');
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(/\/reports\/library\?tab=saved&q=Line\+View$/);
  await expect(page.getByRole('tab', { name: 'Saved Reports' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('The overview’s range and comparison go to a report and come back; Custom Range says what is wrong (RP-F01, F16)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base);
  await page.getByLabel('Date range', { exact: true }).selectOption('last_month');
  await expect(page).toHaveURL(/range=last_month/);
  await page.getByLabel('Compare to').selectOption('NONE');
  await expect(page).toHaveURL(/\/reports\?range=last_month&compare=NONE$/);
  await page.getByRole('link', { name: 'Revenue Summary' }).first().click();
  await expect(page).toHaveURL(/\/reports\/revenue-summary\?range=last_month&compare=NONE/);
  const filters = page.getByTestId('report-filters');
  await expect(filters.getByLabel('Date Range')).toHaveValue('last_month');
  await expect(filters.getByLabel('Compare To')).toHaveValue('NONE');
  await page.getByRole('link', { name: '← Back to Reports' }).click();
  await expect(page).toHaveURL(/\/reports\?range=last_month&compare=NONE$/);
  await expect(page.getByLabel('Date range', { exact: true })).toHaveValue('last_month');

  // RP-F16: the overview's Custom Range, reversed dates named in place.
  await page.getByLabel('Date range', { exact: true }).selectOption('custom');
  const custom = page.getByTestId('custom-range');
  await custom.getByLabel('From').fill('2026-10-26');
  await custom.getByLabel('To').fill('2026-10-24');
  await expect(custom.getByText('The start date must be on or before the end date.')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('custom-range.png') });
  await custom.getByLabel('To').fill('2026-10-27');
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/range=custom&start=2026-10-26&end=2026-10-27/);
  await expect(page.getByTestId('range')).toContainText('Oct 26, 2026');
});

test('Builder: Run Report opens the full report and Back finds the work; leaving asks first (RP-F05, F08, F14, F15)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // RP-F08: a KPI card opens its report.
  await page.goto(base);
  await page.getByTestId('kpi-link').first().click();
  await expect(page).toHaveURL(/\/reports\/[a-z-]+\?range=this_year/);

  await page.goto(`${base}/builder`);
  const step3 = page.getByTestId('step-3');
  await page.getByLabel('Report Name').fill('Big Invoices');
  await step3.getByRole('button', { name: 'Add Filter', exact: true }).click();
  // RP-F15: a new data source asks before it resets the filter; Cancel keeps everything.
  const source = page.getByTestId('step-1').getByLabel('Data Source');
  const before = await source.inputValue();
  await source.selectOption({ index: 1 });
  await expect(page.getByTestId('switch-resets')).toContainText('1 filters');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(source).toHaveValue(before);
  await expect(step3.getByTestId('filter-row-1')).toBeVisible();
  // RP-F05: leaving with unsaved work asks Save, Discard or Keep Editing.
  await page.getByRole('link', { name: '← Back to Reports' }).click();
  await expect(page.getByTestId('unsaved-keep')).toBeVisible();
  await page.getByTestId('unsaved-keep').click();
  await expect(page).toHaveURL(/\/reports\/builder/);
  // RP-F14: Run Report opens the full report of the unsaved definition, by its name.
  await step3.getByLabel('Field').selectOption({ label: 'Amount Collected' });
  await step3.getByLabel('Condition').selectOption({ label: 'Greater Than' });
  await step3.getByLabel('Value ($)').fill('500');
  await page.getByRole('button', { name: 'Run Report' }).click();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Big Invoices');
  await expect(page.getByTestId('unsaved-note')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('run-report.png') });
  await page.getByTestId('back-to-origin').click();
  await expect(page).toHaveURL(/\/reports\/builder\?d=/);
  await expect(page.getByLabel('Report Name')).toHaveValue('Big Invoices');
  await expect(step3.getByLabel('Value ($)')).toHaveValue('500');
});

test('Help icons explain each area, on press and with Escape (RP-F22)', async ({ page }) => {
  await page.goto(base);
  const about = (topic: string) => page.getByRole('button', { name: `About ${topic}` });
  await expect(about('Report cards')).toBeVisible();
  await expect(about('Date range and comparison')).toBeVisible();
  await expect(about('Report categories')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await about('Report cards').click();
  await expect(page.getByTestId('help-tip')).toContainText('Each card counts one thing');
  await page.screenshot({ path: test.info().outputPath('help-tip.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('help-tip')).toHaveCount(0);
  await page.goto(`${base}/revenue-summary`);
  for (const topic of ['Filters', 'The table', 'Export and print', 'Charts', 'Insights'])
    await expect(about(topic).first()).toBeVisible();
  await page.goto(`${base}/builder`);
  await expect(about('Fields, grouping and sorting').first()).toBeVisible();
  await page.goto(`${base}/library`);
  await expect(about('Saved reports and sharing')).toBeVisible();
});

test('Schedule shows the next run in the firm time zone, and revenue says what it counts (RP-F19, F21)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  // RP-F21: collected payments, said on the KPI.
  await expect(page.getByText('Total Amount Collected').first()).toBeVisible();
  // RP-F19: the next run, named with the zone and its offset, recomputed as the form changes.
  await page.getByRole('button', { name: 'Schedule Report' }).click();
  const dialog = page.getByTestId('schedule-dialog');
  await expect(page.getByRole('dialog')).toContainText(
    "The report runs in your firm's time zone, America/New_York.",
  );
  const next = dialog.getByTestId('next-run');
  await expect(next).toContainText(
    /Next run: Mon, \w{3} \d{1,2}, \d{4}, 8:00 AM E[SD]T \(America\/New_York, UTC−0[45]:00\)/,
  );
  await dialog.getByLabel('How often').selectOption('MONTHLY');
  await dialog.getByLabel('Day of the month').fill('32');
  await expect(next).toContainText('Choose a day of the month from 1 to 31.');
  await dialog.getByLabel('Day of the month').fill('15');
  await dialog.getByLabel('At', { exact: true }).fill('18:30');
  await expect(next).toContainText(/Next run: \w{3}, \w{3} 15, \d{4}, 6:30 PM E[SD]T/);
  await page.screenshot({ path: test.info().outputPath('schedule-next-run.png') });
});

test('A report shows as Table Only or KPI Only, as a line, without its legend; the builder keeps its display (RP-F18)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  const type = page.getByTestId('chart-type');
  await type.selectOption('TABLE');
  await expect(page.getByTestId('report-table')).toBeVisible();
  await expect(page.getByTestId('report-kpis')).toBeHidden();
  await expect(page.getByTestId('report-chart')).toBeHidden();
  await type.selectOption('KPI');
  await expect(page.getByTestId('report-kpis')).toBeVisible();
  await expect(page.getByTestId('report-table')).toBeHidden();
  await type.selectOption('LINE');
  await expect(page.getByTestId('chart-line')).toBeVisible();
  await expect(page.getByTestId('report-table')).toBeVisible();
  // The legend names this period and the comparison; it can be hidden.
  await expect(page.getByTestId('chart-legend')).toBeVisible();
  await page.getByRole('switch', { name: 'Show legend' }).click();
  await expect(page.getByTestId('chart-legend')).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('line-chart.png') });

  // The builder's display travels with the report it runs.
  await page.goto(`${base}/builder`);
  await page.getByLabel('Report Name').fill('Payments table');
  await page.getByTestId('builder-display').selectOption('TABLE');
  await page.getByRole('button', { name: 'Run Report' }).click();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);
  await expect(page.getByTestId('report-table')).toBeVisible();
  await expect(page.getByTestId('report-kpis')).toBeHidden();
  await expect(page.getByTestId('chart-type')).toHaveValue('TABLE');
});

test('A row opens its record in the same tab, Back finds the report as left, and a row menu opens or copies (RP-F17)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  const table = page.getByTestId('report-table');
  // Page 2 of a search, then a row's invoice.
  await table.getByPlaceholder('Search results...').fill('INV-10');
  const link = table.getByTestId('row-link').first();
  await expect(link).toHaveText(/^INV-10/);
  const onPage1 = (await link.textContent()) ?? '';
  await table.getByRole('button', { name: 'Page 2' }).click();
  await expect(link).not.toHaveText(onPage1);
  const number = (await link.textContent()) ?? '';
  expect(number).toMatch(/^INV-10/);
  // The row menu: open the invoice, or copy its number.
  await table.getByRole('button', { name: `Actions for ${number}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Open invoice' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy Invoice' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('row-menu.png') });
  await page.keyboard.press('Escape');
  await link.click();
  await expect(page).toHaveURL(/\/invoices\/0199c3a0-0000-7000-8000-/);
  // Back: the same search, page and row.
  await page.goBack();
  await expect(page).toHaveURL(/\/reports\/revenue-summary\?.*view=/);
  await expect(table.getByPlaceholder('Search results...')).toHaveValue('INV-10');
  await expect(table.getByTestId('row-link').first()).toHaveText(number);
});

test('Filters that do not fit say why; chart values show on focus, keys and a tap; Print gives every row as a document (RP-Y03, Y09, Y16)', async ({
  page,
}) => {
  // The browser's print dialog is not opened in a test: count the calls instead.
  await page.addInitScript(() => {
    const w = window as unknown as { printed: number };
    w.printed = 0;
    window.print = () => {
      w.printed += 1;
    };
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  const filters = page.getByTestId('report-filters');
  // RP-Y03: payments have no client status, and no report filters by service yet.
  await expect(filters.getByLabel('Client Type')).toBeDisabled();
  await expect(filters.getByLabel('Service Type')).toBeDisabled();
  await expect(filters.getByLabel('Date Range')).toBeEnabled();
  await expect(page.getByTestId('filters-off')).toContainText(
    'Client Type: Payments has no client status. Service Type: no report can filter by service yet.',
  );

  // RP-Y16: Tab reaches the chart's first period; arrows move; Escape hides; a tap shows.
  const chart = page.getByTestId('report-chart');
  const points = chart.getByTestId('chart-point');
  await expect(points.first()).toHaveAttribute('tabindex', '0');
  await points.first().focus();
  const tip = chart.getByRole('tooltip');
  await expect(tip).toBeVisible();
  const first = (await tip.textContent()) ?? '';
  expect(first).toMatch(/\$/);
  await page.keyboard.press('ArrowRight');
  await expect(points.nth(1)).toBeFocused();
  await expect(tip).not.toHaveText(first);
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await points.nth(2).click();
  await expect(tip).toBeVisible();
  await expect(points.nth(2)).toHaveAttribute('aria-describedby', /.+/);
  await page.screenshot({ path: test.info().outputPath('chart-tip.png') });

  // RP-Y09: Print gathers every row, then prints the print copy: no sidebar, header or controls.
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { printed: number }).printed))
    .toBe(1);
  await page.emulateMedia({ media: 'print' });
  const doc = page.getByTestId('report-print');
  await expect(doc).toBeVisible();
  await expect(page.getByTestId('report-detail')).toBeHidden();
  await expect(doc.getByRole('heading', { level: 1 })).toContainText('Revenue Summary');
  await expect(doc).toContainText(/America\/New_York|UTC|\//);
  await expect(doc).toContainText('Printed');
  const said = (await page.getByTestId('print-rows').textContent()) ?? '';
  const all = Number(/All ([\d,]+) rows/.exec(said)?.[1]?.replace(/,/g, '') ?? NaN);
  await expect(doc.locator('tbody tr')).toHaveCount(all);
  await page.screenshot({ path: test.info().outputPath('print.png'), fullPage: true });
  await page.emulateMedia({ media: 'screen' });
  await expect(page.getByTestId('report-detail')).toBeVisible();
});

test('The library finds reports changed lately; Archive asks first and can be undone (RP-Y01, Y16)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/revenue-summary`);
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByTestId('save-dialog').getByLabel('Report name').fill('Archive Me');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  // In mock mode a saved report lives in the page: go by its link, not a reload.
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Saved Reports' })
    .click();
  await page.getByTestId('library-filters').getByLabel('Updated').selectOption('7');
  await expect(page).toHaveURL(/updated=7/);
  const row = page.getByRole('row', { name: /Archive Me/ });
  await expect(row).toBeVisible();

  const archive = async () => {
    await page.getByRole('button', { name: 'Actions for Archive Me' }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
  };
  await archive();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Nothing is deleted');
  await page.screenshot({ path: test.info().outputPath('archive-confirm.png') });
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toBeVisible();

  await archive();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  const note = page.getByTestId('archived-note');
  await expect(note).toContainText('Archive Me is archived');
  await expect(row).toHaveCount(0);
  await note.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Restored.' }).first()).toBeVisible();
  await expect(row).toBeVisible();
  await expect(note).toBeHidden();
});

test('No sideways scroll at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  for (const path of ['', '/revenue-summary', '/builder', '/library']) {
    await page.goto(`${base}${path}`);
    await page.waitForTimeout(800);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
  }
});

test("SM3: Staff Management's Reports tile opens Staff & Team inside Reports, the whole team at any range", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`http://app.localhost:${port}/team`);
  await page
    .getByTestId('staff-links')
    .getByRole('link', { name: /^Reports/ })
    .click();
  await expect(page).toHaveURL(/\/reports\/staff_team\?from=%2Fteam$/);
  await expect(page.getByRole('heading', { name: 'Staff & Team', level: 1 })).toBeVisible();
  for (const name of ['Alex Rivera', 'Sam Staff', 'Mock User', 'Dana Cole'])
    await expect(page.getByTestId('report-table')).toContainText(name);
  await page.screenshot({ path: test.info().outputPath('staff-team.png') });
});

test('R01: Group By control binds to persisted grouping after reload (Status, Client, no grouping)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 1. Save with Status grouping
  await page.goto(`${base}/builder`);
  await page.getByLabel('Report Name').fill('Status Grouped Report');
  const groupSelect = page.getByTestId('step-4').getByLabel('Group By');
  await groupSelect.selectOption({ label: 'Status' });
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);

  const detailGroup = page.getByTestId('report-breakdown').getByLabel('Group by');
  await expect(detailGroup).toHaveValue('status');
  await expect(page.getByTestId('report-table').locator('th').first()).toContainText('Status');

  // Reload and verify control and table still identify Status
  await page.reload();
  await expect(page.getByTestId('report-breakdown').getByLabel('Group by')).toHaveValue('status');
  await expect(page.getByTestId('report-table').locator('th').first()).toContainText('Status');

  // 2. Repeat with Client grouping
  await page.goto(`${base}/builder`);
  await page.getByLabel('Report Name').fill('Client Grouped Report');
  await page.getByTestId('step-4').getByLabel('Group By').selectOption({ label: 'Client' });
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);

  await expect(page.getByTestId('report-breakdown').getByLabel('Group by')).toHaveValue('client');
  await expect(page.getByTestId('report-table').locator('th').first()).toContainText('Client');

  await page.reload();
  await expect(page.getByTestId('report-breakdown').getByLabel('Group by')).toHaveValue('client');
  await expect(page.getByTestId('report-table').locator('th').first()).toContainText('Client');

  // 3. Repeat with No grouping
  await page.goto(`${base}/builder`);
  await page.getByLabel('Report Name').fill('Ungrouped Report');
  await page.getByTestId('step-4').getByLabel('Group By').selectOption({ label: 'No grouping' });
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);

  await expect(page.getByTestId('report-breakdown').getByLabel('Group by')).toHaveValue('');
  await expect(page.getByTestId('report-table').locator('th').first()).not.toContainText('Status');
  await expect(page.getByTestId('report-table').locator('th').first()).not.toContainText('Client');

  await page.reload();
  await expect(page.getByTestId('report-breakdown').getByLabel('Group by')).toHaveValue('');
  // The breakdown says so too, instead of the source's default grouping (dev showed Status).
  await expect(page.getByTestId('breakdown-ungrouped')).toBeVisible();
});

test('R07: Custom Report Builder display-mode preview hides irrelevant elements (Table Only, KPI Only)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/builder`);

  const display = page.getByTestId('builder-display');
  // Default preview shows KPIs, chart, table
  await expect(page.getByTestId('preview-kpis')).toBeVisible();
  await expect(page.getByTestId('preview-chart')).toBeVisible();
  await expect(page.getByTestId('preview-table')).toBeVisible();

  // Switch to KPI Only
  await display.selectOption('KPI');
  await expect(page.getByTestId('preview-kpis')).toBeVisible();
  await expect(page.getByTestId('preview-chart')).toBeHidden();
  await expect(page.getByTestId('preview-table')).toBeHidden();

  // Switch to Table Only
  await display.selectOption('TABLE');
  await expect(page.getByTestId('preview-kpis')).toBeHidden();
  await expect(page.getByTestId('preview-chart')).toBeHidden();
  await expect(page.getByTestId('preview-table')).toBeVisible();

  // Switch back to Automatic / Column
  await display.selectOption('AUTO');
  await expect(page.getByTestId('preview-kpis')).toBeVisible();
  await expect(page.getByTestId('preview-chart')).toBeVisible();
  await expect(page.getByTestId('preview-table')).toBeVisible();

  // Test final run with Table Only
  await display.selectOption('TABLE');
  await page.getByRole('button', { name: 'Run Report' }).click();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);
  await expect(page.getByTestId('report-table')).toBeVisible();
  await expect(page.getByTestId('report-kpis')).toBeHidden();
  await expect(page.getByTestId('report-chart')).toBeHidden();

  // Test final run with KPI Only
  await page.goto(`${base}/builder`);
  await page.getByTestId('builder-display').selectOption('KPI');
  await page.getByRole('button', { name: 'Run Report' }).click();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);
  await expect(page.getByTestId('report-kpis')).toBeVisible();
  await expect(page.getByTestId('report-chart')).toBeHidden();
  await expect(page.getByTestId('report-table')).toBeHidden();
});

test('R06: Returning from a record preserves date/filter/sort/page context and normalizes shrunk page', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  // Start from builder, select Invoices & Payments (which has 11 invoices with INV links)
  await page.goto(`${base}/builder`);
  await page.getByLabel('Data Source').selectOption('invoices_payments');
  await page.getByRole('button', { name: 'Run Report' }).click();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);

  // Set range to This Year (has 72 invoices across pages)
  await page.getByTestId('report-filters').getByLabel('Date Range').selectOption('this_year');
  await expect(page.getByTestId('report-table')).toContainText('Showing 1 – 10 of');

  // Go to page 2
  await page.getByRole('button', { name: 'Page 2' }).click();
  await expect(page.getByTestId('report-table')).toContainText('Showing 11 – 20 of');
  const invoiceLink = page.getByTestId('row-link').first();
  await expect(invoiceLink).toBeVisible();

  // Click invoice link
  await invoiceLink.click();
  await expect(page).toHaveURL(/\/invoices\/0199c3a0-/);

  // Click browser Back
  await page.goBack();
  await expect(page).toHaveURL(/\/reports\/custom\?d=/);

  // Range must still be this_year, NOT reset to default
  await expect(page.getByTestId('report-filters').getByLabel('Date Range')).toHaveValue(
    'this_year',
  );
  // Page 2 must be preserved
  await expect(page.getByTestId('report-table')).toContainText('Showing 11 – 20 of');
  await expect(page.getByTestId('row-link').first()).toBeVisible();

  // Test page normalization when dataset shrinks:
  // If we change range to last_month (only 1 page), page 2 normalizes to page 1 rather than showing No Results
  await page.getByTestId('report-filters').getByLabel('Date Range').selectOption('last_month');
  await expect(page.getByTestId('report-table')).toContainText('Showing 1 –');
  await expect(page.getByTestId('row-link').first()).toBeVisible();
});

test('R-N03: Accessible names for move and remove column controls match friendly visible labels', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/builder`);

  // Default source is Payments (FINANCIAL category)
  const selectedList = page.getByTestId('selected-columns');
  await expect(selectedList).toBeVisible();

  // Audit selected column buttons: accessible names must match friendly labels, not raw field keys
  await expect(selectedList.getByRole('button', { name: 'Move Invoice up' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Move Invoice down' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Remove Invoice' })).toBeVisible();

  await expect(selectedList.getByRole('button', { name: 'Move Client up' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Move Client down' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Remove Client' })).toBeVisible();

  await expect(
    selectedList.getByRole('button', { name: 'Move Amount Collected up' }),
  ).toBeVisible();
  await expect(
    selectedList.getByRole('button', { name: 'Move Amount Collected down' }),
  ).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Remove Amount Collected' })).toBeVisible();

  // Switch to Invoices & Payments to audit invoice-specific fields (Invoice Date, Payment Status)
  await page.getByLabel('Data Source').selectOption('invoices_payments');
  await expect(selectedList.getByRole('button', { name: 'Move Invoice Date up' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Move Invoice Date down' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Remove Invoice Date' })).toBeVisible();

  await expect(selectedList.getByRole('button', { name: 'Move Payment Status up' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Remove Payment Status' })).toBeVisible();

  // Switch to Client Reports category to audit across categories
  await page.getByLabel('Report Category').selectOption('CLIENT');
  await expect(selectedList.getByRole('button', { name: 'Move Client Name up' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Move Client Since up' })).toBeVisible();
  await expect(selectedList.getByRole('button', { name: 'Remove Client Since' })).toBeVisible();
});

test('R03: Bookkeeping, Payroll, and Communications report categories show Not Connected empty states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 1. Dashboard: all categories present, disconnected categories show Not Connected state
  await page.goto(base);
  const cards = page.getByTestId('category-cards');
  await expect(cards.getByRole('heading', { name: 'Bookkeeping Reports' })).toBeVisible();
  await expect(cards.getByRole('heading', { name: 'Payroll Reports' })).toBeVisible();
  await expect(cards.getByRole('heading', { name: 'Communications Reports' })).toBeVisible();

  await expect(page.getByTestId('not-connected-bookkeeping')).toBeVisible();
  await expect(page.getByTestId('not-connected-payroll')).toBeVisible();
  await expect(page.getByTestId('not-connected-communications')).toBeVisible();

  // 2. Report Detail for disconnected category shows clear banner and empty state, zero fake data
  await page.goto(`${base}/bookkeeping-status`);
  await expect(page.getByTestId('category-not-connected-banner')).toBeVisible();
  await expect(
    page.getByText('Bookkeeping reports require QuickBooks Online or Xero'),
  ).toBeVisible();
  await expect(page.getByTestId('report-table')).toContainText('Provider Not Connected');

  await page.goto(`${base}/payroll-summary`);
  await expect(page.getByTestId('category-not-connected-banner')).toBeVisible();
  await expect(page.getByText('Payroll reports require Gusto or ADP')).toBeVisible();
  await expect(page.getByTestId('report-table')).toContainText('Provider Not Connected');

  // 3. Report Builder: categories and layouts selectable, preview shows Not Connected guidance
  await page.goto(`${base}/builder`);
  await page.getByLabel('Report Category').selectOption('BOOKKEEPING');
  await expect(page.getByTestId('builder-not-connected')).toBeVisible();
  await expect(page.getByTestId('selected-columns')).toContainText('Accounting Software');

  await page.getByLabel('Report Category').selectOption('PAYROLL');
  await expect(page.getByTestId('builder-not-connected')).toBeVisible();
  await expect(page.getByTestId('selected-columns')).toContainText('Employees');

  await page.getByLabel('Report Category').selectOption('COMMUNICATIONS');
  await expect(page.getByTestId('builder-not-connected')).toBeVisible();
  await expect(page.getByTestId('selected-columns')).toContainText('Channel');
});

test('R08: Financial metric definitions in field picker and accurate labeling of unsupported accrual revenue', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 1. In report builder, field picker shows metric definitions
  await page.goto(`${base}/builder`);
  await page.getByLabel('Data Source').selectOption('invoices_payments');

  // Check Amount / Gross Invoiced definition
  const amountHelp = page.getByRole('button', { name: 'About Amount', exact: true });
  await expect(amountHelp).toBeVisible();
  await amountHelp.click();
  await expect(
    page
      .getByTestId('help-tip')
      .getByText('Gross Invoiced: total billed before discounts, refunds, or processing fees'),
  ).toBeVisible();

  // Check Recognized Revenue: must be marked Not Supported and disabled
  await expect(page.getByTestId('not-supported-badge')).toBeVisible();
  const recRevHelp = page.getByRole('button', { name: 'About Recognized Revenue' });
  await expect(recRevHelp).toBeVisible();
  await recRevHelp.click();
  await expect(
    page
      .getByTestId('help-tip')
      .getByText('Not supported — Firmivra reports on cash collected or invoices issued'),
  ).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Recognized Revenue' })).toBeDisabled();

  // 2. The same key in another source keeps its own meaning: Payments' Amount Collected is
  // collected by paid date, never "Gross Invoiced".
  await page.getByLabel('Data Source').selectOption('payments_received');
  await page.getByRole('button', { name: 'About Amount Collected', exact: true }).click();
  await expect(
    page.getByTestId('help-tip').getByText(/Collected: each payment received/),
  ).toBeVisible();
  await expect(page.getByTestId('help-tip').getByText(/Gross Invoiced/)).toHaveCount(0);
});

test('R04: Missing named reports for Financial (Revenue by Service, AR Aging) and Client (Retention, By Service, Lifecycle)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 1. Financial category: Revenue by Service
  await page.goto(`${base}/revenue-by-service`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Revenue by Service');
  const rbsTable = page.getByTestId('report-table');
  await expect(rbsTable.locator('th').first()).toContainText('Service Category');
  await expect(rbsTable).toContainText('Tax Preparation');
  await expect(rbsTable).toContainText('Bookkeeping');

  // 2. Financial category: AR Aging
  await page.goto(`${base}/ar-aging`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('AR Aging');
  const arTable = page.getByTestId('report-table');
  await expect(arTable.locator('th').first()).toContainText('Aging Bucket');
  await expect(arTable).toContainText('Current');
  await expect(arTable).toContainText('1–30 Days');

  // 3. Client category: Client Retention
  await page.goto(`${base}/client-retention`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Client Retention');
  const retTable = page.getByTestId('report-table');
  await expect(retTable.locator('th').first()).toContainText('Status');

  // 4. Client category: Clients by Service
  await page.goto(`${base}/clients-by-service`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Clients by Service');
  const cbsTable = page.getByTestId('report-table');
  await expect(cbsTable.locator('th').first()).toContainText('Primary Service');
  await expect(cbsTable).toContainText('Tax Preparation');

  // 5. Client category: Client Lifecycle
  await page.goto(`${base}/client-lifecycle`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Client Lifecycle');
  const clTable = page.getByTestId('report-table');
  await expect(clTable.locator('th').first()).toContainText('Lifecycle Stage');
  await expect(clTable).toContainText('Active');
  await expect(clTable).toContainText('Lead');
});

test('R05: Rename and Edit Definition controls on saved report detail and library rows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });

  // 1. Create a custom report to edit
  await page.goto(`${base}/builder`);
  await page.getByLabel('Report Name').fill('Alpha Report');
  await page.getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  const reportUrl = page.url();

  // 2. Discover Rename and Edit Definition on detail view
  await expect(page.getByRole('button', { name: 'Rename' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Edit Definition' })).toBeVisible();

  // Test Cancel without mutation on Rename
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Report name').fill('Unsaved Name');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Alpha Report');

  // Test Rename save
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByLabel('Report name').fill('Beta Report');
  await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByText('Report renamed.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Beta Report');

  // 3. Test Edit Definition route
  await page.getByRole('link', { name: 'Edit Definition' }).click();
  await expect(page).toHaveURL(/\/reports\/builder\?edit=[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Edit Definition: Beta Report',
  );

  // Test Cancel without mutation on Edit Definition
  await page.getByRole('link', { name: 'Cancel' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  expect(page.url()).toBe(reportUrl);

  // Edit Definition: change grouping and save
  await page.getByRole('link', { name: 'Edit Definition' }).click();
  await page.getByTestId('step-4').getByLabel('Group By').selectOption({ label: 'Status' });
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page).toHaveURL(reportUrl);
  await expect(page.getByTestId('report-breakdown').getByLabel('Group by')).toHaveValue('status');

  // 4. Test Library row actions (Rename and Edit Definition)
  await page.goto(`${base}/library?tab=saved`);
  const row = page
    .getByRole('table', { name: 'Saved reports' })
    .getByRole('row', { name: /Beta Report/ });
  await row.getByRole('button', { name: 'Actions for Beta Report' }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Edit Definition' })).toBeVisible();

  // Rename via library
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Report name').fill('Gamma Report');
  await page.getByRole('dialog').getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByText('Report renamed.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Saved reports' })).toContainText('Gamma Report');
});

test('R02: Total Clients KPI counts all 25 active clients and drilldown scope is explicitly labeled', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base);

  // 1. Total Clients KPI card counts 25 clients
  const kpis = page.getByTestId('reports-kpis');
  const totalClientsCard = kpis.getByRole('listitem').first();
  await expect(totalClientsCard).toContainText('Total Clients');
  await expect(totalClientsCard).toContainText('25');
  await expect(totalClientsCard).toContainText('All non-archived clients (all-time roster).');

  // Narrow dates to last month on dashboard: Total Clients still counts all 25 (it is an
  // all-time roster metric, not scoped to the selected range).
  await page.getByLabel('Date range', { exact: true }).selectOption('last_month');
  await expect(totalClientsCard).toContainText('25');

  // 2. Click Total Clients drilldown -> reproduces 25 clients and explains scope
  await totalClientsCard.getByTestId('kpi-link').click();
  await expect(page).toHaveURL(/\/reports\/client-retention\?range=this_year/);
  await expect(
    page.getByText('All Active Clients: Showing all 25 active clients across all statuses'),
  ).toBeVisible();

  // 3. Narrow dates in drilldown -> explicitly labels the alternative scope, and the number in
  // that label matches the table's own total (not a fixed number: the fixture's createdAt dates
  // are relative to today, so how many fall in "last month" drifts with the calendar).
  const totalsBefore = await page.getByTestId('totals').innerText();
  await page.getByTestId('report-filters').getByLabel('Date Range').selectOption('last_month');
  await expect.poll(async () => page.getByTestId('totals').innerText()).not.toBe(totalsBefore);
  const totalsText = await page.getByTestId('totals').innerText();
  const narrowedCount = totalsText.match(/# of Clients:\s*(\d+)/)?.[1];
  expect(narrowedCount, `totals row text: "${totalsText}"`).toBeTruthy();
  await expect(
    page.getByText(
      `Date Filtered: Showing ${narrowedCount} clients created in this date range (of 25 total active clients).`,
    ),
  ).toBeVisible();
});
