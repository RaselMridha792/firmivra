// Invoices Review 3 R06: an invoice's Schedule Follow-Up opens the appointment form with the
// client and the invoice it is about. The invoice number is a link on the form, is saved with the
// appointment, shows on the saved appointment as a link, and is still there when it is edited.
// Mock mode, as the firm's Owner. Synthetic data only.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

const NUMBER = 'INV-2026-0106';

test('Schedule Follow-Up carries the invoice into the appointment and keeps it after saving', async ({
  page,
}) => {
  // The mock's bookings are at a fixed -04:00 offset: "tomorrow" stays in daylight time.
  await page.clock.setFixedTime(new Date('2026-10-14T12:00:00-04:00'));
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices'));
  await page.getByRole('button', { name: `Actions for ${NUMBER}` }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Schedule Follow-Up' }).click();
  await expect(page).toHaveURL(/\/calendar\/new\?.*invoiceId=[0-9a-f-]{36}/, { timeout: 60_000 });
  const invoiceId = new URL(page.url()).searchParams.get('invoiceId') ?? '';
  const clientId = new URL(page.url()).searchParams.get('clientId') ?? '';

  // The right client, and the invoice as a link to it.
  await expect(page.locator('main')).toContainText('Jamie Sample', { timeout: 60_000 });
  const linked = page.getByTestId('linked-invoice');
  await expect(linked).toContainText(`Invoice: ${NUMBER}`, { timeout: 60_000 });
  await expect(linked.getByRole('link', { name: NUMBER })).toHaveAttribute(
    'href',
    `/invoices/${invoiceId}`,
  );

  // Opened without a page to go back to, scheduling lands on the saved appointment.
  await page.goto(app(`/calendar/new?clientId=${clientId}&invoiceId=${invoiceId}`));
  await expect(page.getByTestId('linked-invoice')).toContainText(`Invoice: ${NUMBER}`, {
    timeout: 60_000,
  });
  await page.getByLabel('Appointment Type *').selectOption({ label: 'Follow-Up' });
  await page.getByLabel('Date *').fill('2026-10-15');
  await page.getByLabel('Start Time *').selectOption('08:00');
  await page.getByLabel('End Time *').selectOption('08:30');
  await page.getByRole('button', { name: 'Schedule Appointment' }).click();
  await expect(page).toHaveURL(/\/calendar\/[0-9a-f-]{36}$/, { timeout: 30_000 });

  // Saved: the appointment names the invoice, as a link.
  const related = page.getByTestId('related-invoice');
  await expect(related).toHaveText(NUMBER, { timeout: 60_000 });
  await expect(related).toHaveAttribute('href', `/invoices/${invoiceId}`);

  // Edit still shows it, and saving again keeps it.
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByTestId('linked-invoice')).toContainText(`Invoice: ${NUMBER}`, {
    timeout: 60_000,
  });
});

test('the link can be taken off before scheduling; an appointment without one shows no invoice', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-14T12:00:00-04:00'));
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices'));
  await page.getByRole('button', { name: `Actions for ${NUMBER}` }).click({ timeout: 60_000 });
  await page.getByRole('menuitem', { name: 'Schedule Follow-Up' }).click();
  await expect(page).toHaveURL(/\/calendar\/new\?.*invoiceId=[0-9a-f-]{36}/, { timeout: 60_000 });
  const opened = new URL(page.url()).searchParams;
  await page.goto(
    app(`/calendar/new?clientId=${opened.get('clientId')}&invoiceId=${opened.get('invoiceId')}`),
  );
  const linked = page.getByTestId('linked-invoice');
  await expect(linked).toContainText(NUMBER, { timeout: 60_000 });
  await linked.getByRole('button', { name: `Remove the link to invoice ${NUMBER}` }).click();
  await expect(linked).toHaveCount(0);

  await page.getByLabel('Appointment Type *').selectOption({ label: 'Follow-Up' });
  await page.getByLabel('Date *').fill('2026-10-15');
  await page.getByLabel('Start Time *').selectOption('09:00');
  await page.getByLabel('End Time *').selectOption('09:30');
  await page.getByRole('button', { name: 'Schedule Appointment' }).click();
  await expect(page).toHaveURL(/\/calendar\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByTestId('detail-related')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('related-invoice')).toHaveCount(0);
});
