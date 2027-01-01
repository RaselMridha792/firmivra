// Payroll Review 3 Flow-N1: the list's Needs Attention view. Each client says what is next, who
// owns it, the cutoff (labelled as the firm's own deadline) and the pay date with its source,
// soonest cutoff first, and the page's filters still apply. Mock mode: Davis Consulting has a run
// that needs attention (Mock User); Jordan Services is past due (Alicia Park).
import { expect, test, type Page } from '@playwright/test';

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/payroll`;

const table = (page: Page) => page.getByTestId('client-table');
const rowOf = (page: Page, name: string) => table(page).getByRole('row').filter({ hasText: name });
const minusDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const dayText = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

test('the Items Need Attention card opens the Needs Attention view, soonest cutoff first', async ({
  page,
}) => {
  await page.goto(base);
  const card = page.getByTestId('kpi-attention');
  await expect(card).toContainText('2');
  await card.getByRole('button', { name: 'Open Items Need Attention' }).click();
  await expect(page.getByRole('tab', { name: /^Needs Attention/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page).toHaveURL(/tab=NEEDS_ATTENTION/);
  for (const h of [
    'Company / Client',
    'Next Action',
    'Responsible',
    'Next Cutoff',
    'Pay Date',
    'Status',
  ])
    await expect(table(page).getByRole('columnheader', { name: h })).toBeVisible();
  const links = table(page).getByTestId('client-link');
  // The card counts the same clients the view lists.
  await expect(links).toHaveCount(2);
  // Jordan Services is past due, so its cutoff is the soonest.
  await expect(links.nth(0)).toHaveText('Jordan Services');
  await expect(links.nth(1)).toHaveText('Davis Consulting');

  const jordan = rowOf(page, 'Jordan Services');
  await expect(jordan).toContainText('Pay date passed: confirm a new pay date');
  await expect(jordan).toContainText('Alicia Park');
  const davis = rowOf(page, 'Davis Consulting');
  await expect(davis).toContainText('Resolve the run’s issues');
  await expect(davis).toContainText('Mock User');
  // Nothing comes from a provider yet: every cutoff is the firm's own deadline.
  await expect(table(page).getByTestId('row-cutoff').first()).toContainText('Firm-set deadline');
  await expect(table(page).getByText('Provider cutoff')).toHaveCount(0);
});

test('the cutoff is the pay date less the firm’s submit days, and follows the setting', async ({
  page,
}) => {
  await page.goto(`${base}?tab=NEEDS_ATTENTION`);
  const davis = rowOf(page, 'Davis Consulting');
  const payText = (
    await davis.getByTestId('row-pay-date').locator('span').first().innerText()
  ).trim();
  const pay = new Date(`${payText} UTC`).toISOString().slice(0, 10);
  // Default: two days before the pay date.
  await expect(davis.getByTestId('row-cutoff')).toContainText(dayText(minusDays(pay, 2)));

  await page.getByRole('button', { name: 'Payroll Settings' }).click();
  const form = page.getByTestId('settings-form');
  const submit = form.getByLabel('Submit to the provider this many days before the pay date');
  await expect(submit).toHaveValue('2');
  await submit.fill('5');
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(davis.getByTestId('row-cutoff')).toContainText(dayText(minusDays(pay, 5)));
});

test('the page filters still apply on Needs Attention', async ({ page }) => {
  await page.goto(`${base}?tab=NEEDS_ATTENTION`);
  await expect(table(page).getByTestId('client-link')).toHaveCount(2);
  await page.getByLabel('Payroll Frequency').selectOption('MONTHLY');
  await expect(table(page).getByTestId('client-link')).toHaveCount(1);
  await expect(table(page).getByTestId('client-link')).toHaveText('Davis Consulting');
  await expect(page.getByRole('tab', { name: /^Needs Attention/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('a client that needs no attention has no next action on the other views', async ({ page }) => {
  await page.goto(base);
  await expect(table(page).getByRole('columnheader', { name: 'Next Action' })).toHaveCount(0);
  await expect(table(page).getByRole('columnheader', { name: 'Next Payroll Date' })).toBeVisible();
});
