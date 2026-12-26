// Invoices Review 3 R05: recurring integrity. A $0.00 recurring start is refused before anything
// is saved (no invoice, no paused schedule); a one-time $0.00 invoice can only be kept as a
// draft after an explicit "Save $0 invoice", can't be sent, and the page says so. End on a schedule still waiting for its draft really ends it: the
// row reads Ended, and the draft stays as a one-time invoice. Mock mode, as the firm's Owner.
// Synthetic data only.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

async function fill(page: Page, description: string, rate: string) {
  await page.getByLabel('Client *').selectOption({ label: 'Jamie Sample' }, { timeout: 60_000 });
  await page.getByLabel('Payment Terms').selectOption('net_30');
  await page.getByLabel('Description 1 *').fill(description);
  await page.getByLabel('Rate 1 *').fill(rate);
}
const recurringList = async (page: Page) => {
  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await page.getByRole('link', { name: 'Recurring Invoices' }).first().click();
  await expect(page.getByTestId('recurring-invoices')).toBeVisible({ timeout: 60_000 });
  return page.getByTestId('recurring-invoices');
};

test('a $0.00 recurring start saves nothing; a $0.00 one-time invoice is a draft only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  await fill(page, 'Free review (fake)', '0');
  const card = page.getByTestId('invoice-recurring');
  await card.getByRole('switch', { name: 'Repeat this invoice' }).click();
  await card.getByLabel('Frequency').selectOption('MONTHLY');

  for (const button of ['Send to Client', 'Publish to Portal', 'Save Draft']) {
    await page.getByRole('button', { name: button }).first().click();
    await expect(
      page.getByText('A recurring invoice needs a total above $0.00. Nothing was saved.'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/invoices\/new/);
  }

  // One-time: Send to Client is refused with the reason, and Save Draft keeps it as a draft.
  await card.getByRole('switch', { name: 'Repeat this invoice' }).click();
  await page.getByRole('button', { name: 'Send to Client' }).first().click();
  await expect(
    page.getByText('A $0.00 invoice cannot be sent, so nothing was saved.'),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/invoices\/new/);
  // The lead's Dec 25 answer: Save Draft asks first, and Cancel keeps nothing.
  await page.getByRole('button', { name: 'Save Draft' }).click();
  const ask = page.getByRole('dialog', { name: 'Save a $0.00 invoice?' });
  await expect(ask.getByTestId('zero-invoice-confirm')).toContainText("can't be sent");
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  await expect(page).toHaveURL(/\/invoices\/new/);
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await ask.getByRole('button', { name: 'Save $0 invoice' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  const detail = page.getByTestId('invoice-detail');
  await expect(detail).toContainText('Draft');
  // It can't be sent: the send buttons are off, and the page says why.
  await expect(detail.getByTestId('zero-draft-note')).toContainText(
    "This invoice totals $0.00, so it can't be sent, published or scheduled.",
  );
  await expect(detail.getByRole('button', { name: 'Send to Client' })).toBeDisabled();
  await expect(detail.getByRole('button', { name: 'Publish to Portal' })).toBeDisabled();

  // Nothing was left behind by the refused starts: no schedule for it in Recurring Invoices.
  const list = await recurringList(page);
  await expect(list.getByRole('row').nth(1)).toBeVisible();
  await expect(list).not.toContainText('Free review (fake)');
});

test('End on a schedule waiting for its draft ends it, and the draft stays one-time', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  await fill(page, 'Monthly close (fake R05)', '120');
  const card = page.getByTestId('invoice-recurring');
  await card.getByRole('switch', { name: 'Repeat this invoice' }).click();
  await card.getByLabel('Frequency').selectOption('MONTHLY');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);

  const list = await recurringList(page);
  const row = list.getByRole('row').filter({ hasText: 'Monthly close (fake R05)' });
  await expect(row).toContainText('Paused');
  await expect(row).toContainText('Not started: draft not sent');

  // It has not started: End is offered, Resume is not.
  await row.getByRole('button', { name: 'Actions for Monthly close (fake R05)' }).click();
  await expect(page.getByRole('menuitem', { name: 'End' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Resume' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'End' }).click();
  await expect(page.getByTestId('end-confirm')).toContainText(
    'Its draft invoice stays as a one-time draft.',
  );
  await page.getByRole('button', { name: 'End Recurring Invoice' }).click();

  await expect(list).toContainText('Ended: no more invoices are made.');
  await expect(row).toContainText('Ended');
  await expect(row).not.toContainText('Paused');
  await expect(row).not.toContainText('Not started');
  // Still ended in the Ended tab, and gone from Paused.
  await list.getByRole('tab', { name: 'Paused' }).click();
  await expect(list).not.toContainText('Monthly close (fake R05)');
  await list.getByRole('tab', { name: 'Ended' }).click();
  await expect(list).toContainText('Monthly close (fake R05)');
  // An ended one offers nothing more to do.
  await list.getByRole('button', { name: 'Actions for Monthly close (fake R05)' }).click();
  await expect(page.getByRole('menuitem', { name: 'End' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Its own page reads Ended too.
  await page.getByRole('link', { name: 'Monthly close (fake R05)' }).click();
  await expect(page.getByTestId('recurring-detail')).toContainText('Ended');
});
