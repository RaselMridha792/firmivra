import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R17: the overview's cards and charts agree. A part payment recorded today
// counts in Paid This Month and in this month's Paid bar of Invoice Activity at once, the same
// money All Payments shows for this month; each chart names the days or years it covers; a tax
// typed in Settings > Payments taxes only the taxable lines, rounded as saved. Mock mode, as the
// firm's Owner, moving inside the app (a reload would start the mock over). Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 180_000 });

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const cents = (text: string) => Math.round(Number(text.replace(/[^0-9.-]/g, '')) * 100);
const usDay = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
const kpi = (page: Page, label: string) =>
  page.getByTestId('invoice-kpis').locator('div', { hasText: label }).last();

// A fixed day: the mock's records are dated back from today, so early in a year or a month "This
// Year" and "This Month" would leave them out.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00-05:00')));

test('a part payment counts in Paid This Month and Invoice Activity, as All Payments shows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await expect(page.getByTestId('page-title')).toHaveText('Invoices & Payments', {
    timeout: 60_000,
  });
  // A part payment of the overdue invoice today: it stays open, and the money came in this month.
  await page
    .getByRole('tablist', { name: 'Invoice views' })
    .getByRole('tab', { name: /^Overdue/ })
    .click();
  await page.getByRole('button', { name: 'Actions for INV-2026-0098' }).click();
  await page.getByRole('menuitem', { name: 'Record Payment' }).click();
  await expect(page.getByTestId('selected-invoice')).toContainText('INV-2026-0098');
  await page.getByLabel('Amount Received ($) *').fill('40.25');
  await page.getByLabel('Payment Method *').selectOption('CASH');
  await page.getByRole('button', { name: 'Record Payment' }).click();
  await expect(page.getByTestId('invoice-balance')).toHaveText('$184.75', { timeout: 60_000 });

  // All Payments for this month: the money received, less refunds.
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await page
    .getByRole('complementary', { name: 'Invoice tools' })
    .getByRole('link', { name: 'View All Payments' })
    .click();
  await expect(page.getByTestId('page-title')).toHaveText('All Payments', { timeout: 60_000 });
  const to = await page.getByLabel('To', { exact: true }).inputValue();
  await page.getByLabel('From', { exact: true }).fill(`${to.slice(0, 7)}-01`);
  const received = page.getByTestId('received');
  await expect(received).not.toContainText('—', { timeout: 60_000 });
  await expect(page.getByRole('table', { name: 'Payments' })).toContainText('INV-2026-0098');
  const month = cents((await received.locator('span').innerText()).trim());
  expect(month).toBeGreaterThanOrEqual(4_025);

  await page.getByRole('link', { name: 'Back to Invoices' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Invoices & Payments', {
    timeout: 60_000,
  });
  // The card shows whole dollars.
  await expect(kpi(page, 'Paid This Month')).toContainText(
    `$${Math.round(month / 100).toLocaleString('en-US')}`,
  );
  // This month's Paid bar is the same money, to the cent.
  const label = `${MONTHS[Number(to.slice(5, 7)) - 1]} ${to.slice(0, 4)} Paid: `;
  const bar = page.getByTestId('invoice-activity').locator(`[title^="${label}"]`);
  await expect(bar).toHaveAttribute(
    'title',
    `${label}$${(month / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
  );
  // Total Collected says what it counts.
  await expect(kpi(page, 'Total Collected')).toContainText('all invoices, before refunds');
});

test('each chart names the days or years it covers', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  const range = page.getByTestId('methods-range');
  await expect(range).toBeVisible({ timeout: 60_000 });
  const text = (await range.innerText()).trim();
  const year = text.slice(-4);
  // This year to today, on the firm's calendar.
  expect(text).toMatch(new RegExp(`^01/01/${year} – \\d{2}/\\d{2}/${year}$`));
  const status = page.getByTestId('invoice-status-chart').getByLabel('Invoices counted');
  await expect(status.locator('option')).toHaveText([
    'All Invoices',
    `This Year (${year})`,
    `Last Year (${Number(year) - 1})`,
    'Custom Range…',
  ]);
  const activity = page.getByTestId('invoice-activity').getByLabel('Activity range');
  await expect(activity.locator('option')).toHaveText([
    `This Year (${year})`,
    `Last Year (${Number(year) - 1})`,
    'Custom Range…',
  ]);
  expect(usDay(`${year}-01-01`)).toBe(text.slice(0, 10));
});

test('a deleted draft leaves the Payment Status count; the month names stay under their bars', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  const status = page.getByTestId('invoice-status-chart');
  await status.getByLabel('Status counted').selectOption('DRAFT');
  const drafts = async () =>
    Number(/(\d+)\s*Invoices/.exec((await status.innerText()).replace(/\s+/g, ' '))?.[1]);
  await expect.poll(drafts, { timeout: 60_000 }).toBeGreaterThan(0);
  const before = await drafts();
  await page.getByRole('tab', { name: /^Draft/ }).click();
  await page
    .getByRole('button', { name: /^Actions for / })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Delete Draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Draft' }).click();
  if (before > 1) await expect.poll(drafts).toBe(before - 1);
  else await expect(status).toContainText('No invoices match.');

  // Each month's name is centred under its bars, December inside the card.
  const activity = page.getByTestId('invoice-activity');
  const names = activity.getByTestId('activity-months').getByRole('listitem');
  await expect(names).toHaveCount(12);
  const bars = activity.getByRole('img').locator('> li');
  for (const i of [0, 6, 11]) {
    const name = (await names.nth(i).boundingBox())!;
    const bar = (await bars.nth(i).boundingBox())!;
    expect(Math.abs(name.x + name.width / 2 - (bar.x + bar.width / 2))).toBeLessThan(2);
  }
  const card = (await activity.boundingBox())!;
  const dec = (await names.nth(11).locator('span').first().boundingBox())!;
  expect(dec.x + dec.width).toBeLessThanOrEqual(card.x + card.width);
});

test('a typed tax rate taxes only the taxable lines, rounded half up', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/settings/payments'));
  const taxes = page.getByRole('region', { name: 'Taxes', exact: true });
  await taxes.getByLabel('Tax name').fill('Fake County Tax R17');
  await taxes.getByLabel('Rate (%)').fill('5');
  await taxes.getByRole('button', { name: 'Add Tax' }).click();
  await expect(taxes).toContainText('Fake County Tax R17', { timeout: 60_000 });
  await expect(taxes).toContainText('5.00%');

  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' });
  await page.getByLabel('Description 1 *').fill('Fake taxable filing');
  await page.getByLabel('Rate 1 *').fill('10.10');
  await page.getByLabel('Tax 1', { exact: true }).selectOption('TAXABLE');
  await page.getByRole('button', { name: 'Add Line Item' }).click();
  await page.getByLabel('Description 2 *').fill('Fake exempt courier fee');
  await page.getByLabel('Rate 2 *').fill('25');
  await expect(page.getByLabel('Tax 2', { exact: true })).toHaveValue('NON');
  const rate = page.getByLabel('Tax rate', { exact: true });
  const option = rate.locator('option', { hasText: 'Fake County Tax R17' });
  await rate.selectOption((await option.getAttribute('value')) ?? '');
  // $10.10 x 5% = 50.5 cents: 51 cents; the exempt $25.00 line adds no tax.
  await expect(page.getByTestId('invoice-total')).toHaveText('$35.61');
});
