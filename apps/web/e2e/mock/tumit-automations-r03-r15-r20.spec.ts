import { expect, test } from '@playwright/test';

// Automations Review 3 (Tumit, firmivra-team #81) in mock mode (playwright.mock.config.ts, as an
// Owner; the mock answers as the API): R03 the supported integration event trigger, R15 the
// invoice triggers with a follow-up on the balance still owed, R20 the business-day calendar a
// delay counts on. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;
const PROVIDERS = 'firmivra-mock:automation-connected-providers';

test('R03: "Provider event received" is offered with a connected app that reports events, with its event types in words', async ({
  page,
}) => {
  await page.addInitScript((key) => sessionStorage.setItem(key, 'accounting'), PROVIDERS);
  await page.goto(`${base}/new`);
  await page.getByLabel('Find a trigger').fill('provider event');
  const results = page.getByTestId('trigger-results');
  await expect(results.getByRole('region', { name: 'Integrations' })).toContainText(
    'When a connected app reports a supported event for a client',
  );
  await results.getByRole('button', { name: /Provider event received/ }).click();
  await expect(page.getByLabel('Trigger Category *')).toHaveValue('INTEGRATIONS');
  await expect(page.getByLabel('Trigger Event *')).toHaveValue('integration.provider_event');
  await expect(page.getByTestId('trigger-needs-connection')).toHaveCount(0);
  await expect(page.getByTestId('trigger-sentence')).toContainText('Runs as soon as it happens.');

  // The event type is chosen from the connected app's own list, in plain words, naming the app
  // as Integrations does (#81, Dec 26: QuickBooks first, with "Invoice paid").
  await page.getByRole('button', { name: 'Add Condition' }).click();
  await page.getByLabel('Condition 1 field').selectOption({ label: 'Event type' });
  const type = page.getByLabel('Condition 1 value');
  await expect(type.locator('option')).toHaveText(['Choose…', 'Invoice paid (QuickBooks Online)']);
  await type.selectOption({ label: 'Invoice paid (QuickBooks Online)' });
  await page.getByRole('button', { name: 'Add Condition' }).click();
  await page.getByLabel('Condition 2 field').selectOption({ label: 'Connection' });
  await page
    .getByLabel('Condition 2 value')
    .selectOption({ label: 'QuickBooks Online · Synthetic Books LLC' });

  // It is about one client, so a client action fits, and the review names the trigger.
  await page.getByLabel('Rule Name *').fill('Thank the client when the books show a payment');
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption({ label: 'Send client email' });
  await page.getByTestId('test-only').click();
  await expect(page.getByTestId('activate-review')).toContainText('Provider event received');
});

test('R03: with no app that reports events, "Provider event received" is not offered at all', async ({
  page,
}) => {
  await page.addInitScript((key) => sessionStorage.setItem(key, 'mail-only'), PROVIDERS);
  await page.goto(`${base}/new`);
  await page.getByLabel('Find a trigger').fill('provider event');
  await expect(page.getByTestId('trigger-results')).toContainText('No trigger matches');
  await page.getByLabel('Trigger Category *').selectOption({ label: 'Integrations' });
  await expect(page.getByLabel('Trigger Event *').locator('option')).not.toContainText([
    'Provider event received',
  ]);
});

test('R15: the four invoice triggers are listed, and a follow-up can name the balance still owed', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Category *').selectOption({ label: 'Invoices & Payments' });
  const event = page.getByLabel('Trigger Event *');
  for (const label of [
    'Invoice Overdue',
    'Invoice partially paid',
    'Invoice paid in full',
    'Invoice canceled',
  ])
    await expect(event.locator('option', { hasText: label })).toHaveCount(1);
  await event.selectOption({ label: 'Invoice partially paid' });
  await expect(page.getByTestId('trigger-sentence')).toContainText(
    'When a payment is recorded and part of the invoice is still owed',
  );

  // The balance still owed is a condition and a merge field of the follow-up.
  await page.getByRole('button', { name: 'Add Condition' }).click();
  await expect(page.getByLabel('Condition 1 field').locator('option')).toContainText([
    'Balance due',
    'Payment amount',
  ]);
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption({ label: 'Send client email' });
  const email = page.getByLabel('Action 1: Email', { exact: true });
  await email.fill('You still owe ');
  const fields = page.getByRole('group', { name: 'Merge fields for Action 1: Email' });
  await expect(fields.getByRole('button')).toHaveText([
    'Client name',
    'Deadline name',
    'Deadline due date',
    'Invoice number',
    'Invoice balance still owed',
    'Invoice total',
    'Invoice due date',
  ]);
  await fields.getByRole('button', { name: 'Invoice balance still owed' }).click();
  await expect(email).toHaveValue('You still owe {{invoice.balanceDue}}');
  await email.fill(`${await email.inputValue()} on invoice `);
  await fields.getByRole('button', { name: 'Invoice number' }).click();
  await expect(email).toHaveValue(
    'You still owe {{invoice.balanceDue}} on invoice {{invoice.number}}',
  );
});

test('R15: an invoice’s merge fields are offered only on an invoice trigger', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption({ label: 'Send client email' });
  const fields = page.getByRole('group', { name: 'Merge fields for Action 1: Email' });
  await expect(fields.getByRole('button')).toHaveText([
    'Client name',
    'Deadline name',
    'Deadline due date',
  ]);
});

test('R20: a business-day offset shows the firm’s own business days, hours and closed days, and stops at 260', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByLabel('When *').selectOption('BEFORE');
  await page.getByLabel('Before *').fill('2');
  // Plain days: no business calendar.
  await page.getByLabel('Unit').selectOption('DAY');
  await expect(page.getByTestId('trigger-business-days')).toHaveCount(0);
  await page.getByLabel('Unit').selectOption('BUSINESS_DAY');
  const note = page.getByTestId('trigger-business-days');
  await expect(note).toContainText(
    'Business days: Monday to Thursday, 9:00 AM to 5:00 PM; Friday, 9:00 AM to 1:00 PM (America/New_York). Saturdays and Sundays never count.',
  );
  await expect(note).toContainText(
    'Closed on your firm calendar: Fri, Jan 1, 2027; Mon, Jan 18, 2027.',
  );
  await expect(note).toContainText(
    'If it comes due while your firm is open, that day counts. After closing, or on a closed day, it moves to the next business day at opening.',
  );
  await expect(page.getByTestId('trigger-timezone')).toContainText('America/New_York');

  // One business year at most, as the API allows; plain days keep their own limit.
  await page.getByLabel('Before *').fill('261');
  await expect(page.getByText('Enter a whole number from 0 to 260 business days')).toBeVisible();
  await page.getByLabel('Unit').selectOption('DAY');
  await expect(page.getByText('Enter a whole number from 0 to 260 business days')).toHaveCount(0);
});

test('R20: an action delayed in business days shows the same calendar', async ({ page }) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Event *').selectOption({ label: 'Deadline Approaching' });
  await page.getByRole('button', { name: 'Add Action' }).click();
  await expect(page.getByTestId('action-business-days')).toHaveCount(0);
  await page.getByLabel('Action 1 timing').selectOption('custom');
  const note = page.getByTestId('action-business-days');
  await expect(note).toContainText('Friday, 9:00 AM to 1:00 PM');
  await expect(note).toContainText('Closed on your firm calendar: Fri, Jan 1, 2027');
  await page.getByLabel('Action 1 delay unit').selectOption('HOURS');
  await expect(page.getByTestId('action-business-days')).toHaveCount(0);
});
