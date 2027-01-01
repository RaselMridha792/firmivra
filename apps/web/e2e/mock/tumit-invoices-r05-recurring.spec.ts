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
const SHOTS = process.env['INVOICE_SHOTS'];
/** A picture at desktop width and at 390 px, where nothing makes the page scroll sideways. */
async function shoot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-${name}.png`, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-${name}.png`, fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 1100 });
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

test('an invoice of a started schedule is edited alone: Recurring is read only', async ({
  page,
}) => {
  const name = 'Monthly plan (fake R05)';
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/invoices/new'));
  await fill(page, name, '120');
  await page.getByLabel('Send On').fill('2099-10-01');
  const card = page.getByTestId('invoice-recurring');
  await card.getByRole('switch', { name: 'Repeat this invoice' }).click();
  await page.getByRole('button', { name: 'Schedule Send' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Schedule Send' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  await expect(page.getByTestId('invoice-detail-status')).toContainText('Scheduled');

  await page.getByRole('link', { name: /^Edit/ }).first().click();
  await expect(page.getByTestId('invoice-correction')).toBeVisible({ timeout: 60_000 });
  await expect(card.getByTestId('recurring-locked')).toContainText('changes this invoice only');
  await expect(card.getByTestId('recurring-summary')).toContainText('Monthly, from 10/01/2099');
  await expect(card.getByRole('switch')).toHaveCount(0);
  await expect(card.getByRole('combobox')).toHaveCount(0);
  await shoot(page, 'r05-started-schedule');

  await page.getByLabel('Rate 1 *').fill('150');
  await page.getByLabel('Reason for the change *').fill('Wrong amount (fake)');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  await expect(page.getByTestId('invoice-detail')).toContainText('$150.00');

  // Still one schedule, running, with its own amount; the card's link opens it.
  const list = await recurringList(page);
  const row = list.getByRole('row').filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Active');
  await expect(row).toContainText('$120.00');
  await page.goBack();
  await page.goBack();
  await expect(page.getByTestId('invoice-detail')).toBeVisible();
  await page.getByRole('link', { name: /^Edit/ }).first().click();
  await card.getByRole('link', { name: 'Manage the schedule in Recurring Invoices' }).click();
  await expect(page.getByTestId('recurring-detail')).toContainText(name);
});

test('a one-time invoice already sent or scheduled shows Recurring read only, with a copy to repeat it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  // Sent and unpaid (INV-2026-0101).
  const sent = '0199b6e1-0000-7000-8000-000000000001';
  await page.goto(app(`/invoices/${sent}/edit`));
  const card = page.getByTestId('invoice-recurring');
  await expect(card.getByTestId('recurring-summary')).toHaveText('One-time invoice', {
    timeout: 60_000,
  });
  await expect(card.getByTestId('recurring-locked')).toContainText('this one is already sent');
  await expect(card.getByRole('switch')).toHaveCount(0);
  await expect(card.getByRole('combobox')).toHaveCount(0);
  await shoot(page, 'r05-sent-one-time');
  // The edit itself still saves.
  await page.getByLabel('Internal Note').fill('Fake private note');
  await page.getByLabel('Reason for the change *').fill('Note added (fake)');
  await page.getByRole('button', { name: 'Save Only' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${sent}$`), { timeout: 30_000 });
  // The copy is a new invoice, where Recurring can be turned on.
  await page.getByRole('link', { name: /^Edit/ }).first().click();
  await card.getByRole('link', { name: 'Copy into a new invoice' }).click();
  await expect(page).toHaveURL(new RegExp(`/invoices/new\\?copyFrom=${sent}$`));
  await expect(card.getByRole('switch', { name: 'Repeat this invoice' })).toBeEnabled({
    timeout: 60_000,
  });

  // Scheduled for a later day: the same.
  await page.goto(app('/invoices/new'));
  await fill(page, 'One time (fake R05)', '90');
  await page.getByLabel('Send On').fill('2099-10-01');
  await page.getByRole('button', { name: 'Schedule Send' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Schedule Send' }).click();
  await page.waitForURL(/\/invoices\/[0-9a-f-]+$/);
  await expect(page.getByTestId('invoice-detail-status')).toContainText('Scheduled');
  await page.getByRole('link', { name: /^Edit/ }).first().click();
  await expect(card.getByTestId('recurring-locked')).toContainText('this one is already scheduled');
  await expect(card.getByRole('switch')).toHaveCount(0);
});

test('R13: a schedule whose tax rate was removed says what happens to its invoices', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const open = async () => {
    await page.goto(`http://app.localhost:${port}/invoices/recurring`);
    await page.locator('a[href^="/invoices/recurring/"]').first().click();
    await expect(page.getByTestId('recurring-detail')).toBeVisible();
  };
  await open();
  const note = page.getByTestId('recurring-tax-removed');
  await expect(note).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('firmivra-mock:recurring-tax-removed', 'on'));
  await open();
  await expect(note).toContainText('made as a draft without tax');
  await shoot(page, 'r13-tax-rate-removed');
});

test('archiving a client says how many recurring invoices pause, and the schedule says why', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(app('/clients'));
  const list = page.getByTestId('clients-table');
  await list.getByRole('link', { name: 'Jamie Sample' }).first().click({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Archive client' }).click({ timeout: 60_000 });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('archive-billing-note')).toContainText(
    '1 active recurring invoice will be paused.',
  );
  await shoot(page, 'archive-note');
  await dialog.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('button', { name: 'Restore client' })).toBeVisible();

  const recurring = await recurringList(page);
  await recurring.getByRole('link', { name: 'Monthly bookkeeping' }).first().click();
  const detail = page.getByTestId('recurring-detail');
  await expect(detail.getByTestId('recurring-client-archived')).toContainText(
    'Paused because this client was archived.',
  );
  await expect(detail.getByTestId('recurring-history')).toContainText(
    'Paused because the client was archived',
  );
  await shoot(page, 'recurring-client-archived');
});
