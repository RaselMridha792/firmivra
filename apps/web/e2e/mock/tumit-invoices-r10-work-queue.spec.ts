import { expect, test, type Page } from '@playwright/test';

// Invoices Review 3 R10: the billing work queue. Views for drafts, scheduled invoices, overdue
// balances and failed sends; each row shows the status, the balance and the next action, which
// opens the invoice. Mock mode as the Owner (mocks/invoices.ts): INV-2026-0107 is a draft,
// INV-2026-0106 is scheduled, INV-2026-0098 is 15 days overdue and INV-2026-0104's invoice email
// failed. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 240_000 });

async function openQueue(page: Page, path = '/invoices/work-queue') {
  await page.goto(app(path));
  const queue = page.getByTestId('work-queue');
  await expect(queue.getByRole('tablist', { name: 'Work queue views' })).toBeVisible({
    timeout: 60_000,
  });
  return queue;
}
const rowOf = (page: Page, number: string) =>
  page.getByTestId('work-queue-table').getByTestId('work-queue-row').filter({ hasText: number });

test('each view lists its invoices with status, balance and next action', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const queue = await openQueue(page);
  const tab = (name: RegExp) => queue.getByRole('tab', { name });
  await expect(tab(/^Drafts/)).toHaveAttribute('aria-selected', 'true');
  for (const name of [/^Drafts/, /^Scheduled/, /^Overdue Balances/, /^Failed Sends/]) {
    await expect(tab(name)).toBeVisible();
  }

  const draft = rowOf(page, 'INV-2026-0107');
  await expect(draft).toContainText('Draft');
  await expect(draft).toContainText('Review and send');
  await expect(draft).toContainText('Not sent yet.');

  await tab(/^Scheduled/).click();
  await expect(page).toHaveURL(/\?view=SCHEDULED$/);
  const scheduled = rowOf(page, 'INV-2026-0106');
  await expect(scheduled).toContainText('Scheduled');
  await expect(scheduled).toContainText('$300.00');
  await expect(scheduled).toContainText('Check before it sends');
  await expect(scheduled).toContainText('Goes to the client on');
  // Scheduled is not sent yet.
  await expect(scheduled).not.toContainText('Sent');
  await expect(page.getByTestId('work-queue-table')).not.toContainText('INV-2026-0107');

  await tab(/^Overdue Balances/).click();
  const overdue = rowOf(page, 'INV-2026-0098');
  await expect(overdue).toContainText('Overdue');
  await expect(overdue).toContainText('$225.00');
  await expect(overdue).toContainText('Send a reminder or record a payment');
  await expect(overdue).toContainText('$225.00 due, 15 days overdue.');

  await tab(/^Failed Sends/).click();
  const failed = rowOf(page, 'INV-2026-0104');
  await expect(failed).toContainText('Check the email address and resend');
  await expect(failed).toContainText(
    /The invoice email to \w•••@[\w.]+ failed on \d{2}\/\d{2}\/\d{4}\./,
  );
  await expect(failed).toContainText('$200.00');
});

test('the next action opens the invoice; a resend clears the failed send', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openQueue(page, '/invoices/work-queue?view=FAILED_SENDS');
  await expect(page.getByRole('tab', { name: /^Failed Sends/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await rowOf(page, 'INV-2026-0104')
    .getByRole('link', { name: 'Check the email address and resend: INV-2026-0104' })
    .click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  const first = page.getByTestId('invoice-timeline').getByTestId('timeline-item').first();
  await expect(first).toContainText('Failed', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Resend' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Resend' }).click();
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'INV-2026-0104 sent to the client again.',
  );
  await page.goBack();
  const queue = page.getByTestId('work-queue');
  await expect(queue.getByRole('tab', { name: /^Failed Sends/ })).toHaveAttribute(
    'aria-selected',
    'true',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('work-queue-empty')).toBeVisible();
});

test('Quick Links opens the work queue from Invoices & Payments', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await page
    .getByRole('complementary', { name: 'Invoice tools' })
    .getByRole('link', { name: 'Billing Work Queue' })
    .click({ timeout: 60_000 });
  await expect(page.getByTestId('page-title')).toHaveText('Billing Work Queue', {
    timeout: 60_000,
  });
  await page.getByRole('link', { name: 'Back to Invoices' }).click();
  await expect(page.getByTestId('page-title')).toHaveText('Invoices & Payments', {
    timeout: 60_000,
  });
});

test('the work queue fits a phone (390 px) as cards', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const queue = await openQueue(page, '/invoices/work-queue?view=OVERDUE');
  const card = queue
    .getByRole('list', { name: 'Work queue rows' })
    .getByTestId('work-queue-row')
    .filter({ hasText: 'INV-2026-0098' });
  await expect(card).toContainText('Balance $225.00');
  await expect(card).toContainText('Send a reminder or record a payment');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
