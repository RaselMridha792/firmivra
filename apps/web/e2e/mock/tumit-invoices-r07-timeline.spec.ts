import { expect, test } from '@playwright/test';

// Invoices Review 3 R07: the invoice's Activity Timeline. Each time the invoice, a reminder or a
// receipt went to the client, with who did it, when, where it went and what became of it: Queued,
// Sent, Failed or Not emailed, never "Delivered". Resend shows the last send and its recipient
// before anything is sent. Mock mode as the Owner: invoice 3 (INV-2026-0098, overdue) has one send
// of each outcome; invoice 1 (INV-2026-0101) is sent and unpaid. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const invoice = (n: number) => `0199b6e1-0000-7000-8000-${String(n).padStart(12, '0')}`;

test.describe.configure({ timeout: 240_000 });

test('every send is listed with actor, time, destination and outcome', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/invoices/${invoice(3)}`));
  const timeline = page.getByTestId('invoice-timeline');
  await expect(timeline.getByRole('heading', { name: 'Activity Timeline' })).toBeVisible({
    timeout: 60_000,
  });
  const items = timeline.getByTestId('timeline-item');
  await expect(items).toHaveCount(5);
  // Newest first: the overdue notices, the reminder, then the invoice itself.
  await expect(items.nth(0)).toContainText('Overdue notice');
  await expect(items.nth(0)).toContainText('Queued');
  await expect(items.nth(1)).toContainText('Client portal notice');
  await expect(items.nth(1)).toContainText('Not emailed');
  await expect(items.nth(2)).toContainText('Overdue notice');
  await expect(items.nth(2)).toContainText('Failed');
  await expect(items.nth(3)).toContainText('Payment reminder');
  await expect(items.nth(3)).toContainText('Automatic');
  await expect(items.nth(3)).toContainText('Sent');
  await expect(items.nth(4)).toContainText('Invoice sent');
  await expect(items.nth(4)).toContainText('Sent');
  // The address is masked, and each line has a time.
  await expect(items.nth(4)).toContainText(/Email to \w•••@[\w.]+/);
  await expect(items.nth(4)).toContainText(/\d{4}, \d{1,2}:\d{2}/);
  await expect(timeline).not.toContainText(/delivered/i);
});

test('Resend shows the last send and its recipient first; Cancel sends nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/invoices/${invoice(1)}`));
  const timeline = page.getByTestId('invoice-timeline');
  const items = timeline.getByTestId('timeline-item');
  await expect(items).toHaveCount(1, { timeout: 60_000 });
  await expect(items.first()).toContainText('Invoice sent');

  await page.getByRole('button', { name: 'Resend' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('resend-last')).toContainText(/Email to \w•••@[\w.]+/);
  await expect(dialog.getByTestId('resend-last')).toContainText('Sent');
  await expect(dialog.getByTestId('resend-next')).toContainText(/Email to \w•••@[\w.]+/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(items).toHaveCount(1);
  await expect(page.getByTestId('invoice-notice')).toHaveCount(0);

  await page.getByRole('button', { name: 'Resend' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Resend' }).click();
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'INV-2026-0101 sent to the client again.',
  );
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Invoice resent');
  await expect(items.first()).toContainText('Sent');
});

test('a portal-only update is Not emailed, and the resend step says no email goes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app(`/invoices/${invoice(1)}/edit`));
  await expect(page.getByTestId('invoice-correction')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Send email notification to client').uncheck();
  await page.getByLabel('Reason for the change *').fill('Portal-only update (fake)');
  await page.getByRole('button', { name: 'Save & Notify' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${invoice(1)}$`), { timeout: 60_000 });
  const first = page.getByTestId('invoice-timeline').getByTestId('timeline-item').first();
  await expect(first).toContainText('Invoice resent');
  await expect(first).toContainText('Client portal notice');
  await expect(first).toContainText('Not emailed');

  await page.getByRole('button', { name: 'Resend' }).click();
  const next = page.getByRole('dialog').getByTestId('resend-next');
  await expect(next).toContainText('A notice in the client portal only');
  await expect(next).toContainText('No email');
});

test('the list’s Resend Invoice shows the last send too', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await page.getByLabel('Search invoices').fill('0098');
  await page.getByRole('button', { name: 'Actions for INV-2026-0098' }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Resend Invoice' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('resend-last')).toContainText(/Email to \w•••@[\w.]+/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('INV-2026-0098 sent to the client again.')).toHaveCount(0);
});

test('the timeline fits a phone (390 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(app(`/invoices/${invoice(3)}`));
  const timeline = page.getByTestId('invoice-timeline');
  await expect(timeline.getByTestId('timeline-item')).toHaveCount(5, { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
