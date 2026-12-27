import { expect, type Page, test } from '@playwright/test';

// Invoices Review 3 R08: Create Invoice has four separate actions: Save Draft, Send to Client,
// Publish to Portal and Schedule Send. Each send asks first and shows the destination, the channel
// and the timing (on the button and in the step); a portal-only publish never says email; a bulk
// send of drafts asks the same way. Mock mode as the Owner.
// Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test.describe.configure({ timeout: 240_000 });

/** The new invoice form with one line, ready to save. */
const fields = async (page: Page) => {
  await expect(page.getByTestId('page-title')).toHaveText('Create Invoice', { timeout: 60_000 });
  await page.getByLabel('Client *').selectOption({ index: 1 });
  await page.getByLabel('Due Date *').fill('2099-10-31');
  await page.getByLabel('Description 1 *').fill('Quarterly review (fake)');
  await page.getByLabel('Rate 1 *').fill('120');
};
const fill = async (page: Page) => {
  await page.goto(app('/invoices/new'));
  await fields(page);
};

test('four separate actions, and Schedule Send needs a later Send On day', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fill(page);
  await expect(page.getByRole('button', { name: 'Save Draft' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Send to Client' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Publish to Portal' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Schedule Send' })).toBeDisabled();
  // The lead's Dec 25 answer: each button names the destination, the channel and the timing, and
  // Publish to Portal never says email.
  const client = (await page.getByLabel('Client *').locator('option:checked').innerText()).trim();
  await expect(page.getByTestId('send-preview-send')).toHaveText(
    `To ${client}: an email and a notice in their client portal, now. You confirm first.`,
  );
  await expect(page.getByTestId('send-preview-publish')).toHaveText(
    `To ${client}: a notice in their client portal only, now. You confirm first.`,
  );
  await expect(page.getByTestId('send-preview-publish')).not.toContainText(/email/i);
  await expect(page.getByTestId('send-preview-schedule')).toHaveText(
    'To use Schedule Send, choose a Send On date after today.',
  );
  await expect(page.getByTestId('send-preview-draft')).toHaveText(
    `Kept here as a draft. Nothing goes to ${client}.`,
  );
  await expect(page.getByRole('button', { name: 'Send Invoice' })).toHaveCount(0);

  // A later send day: only Schedule Send, so a scheduled invoice is never sent by mistake.
  await page.getByLabel('Send On').fill('2099-10-01');
  await expect(page.getByRole('button', { name: 'Schedule Send' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Send to Client' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Publish to Portal' })).toBeDisabled();
  await expect(page.getByTestId('send-preview-schedule')).toContainText(
    `To ${client} on 10/01/2099: an email and a notice in their client portal.`,
  );
  await expect(page.getByTestId('send-preview-send')).toContainText('use Schedule Send');

  await page.getByRole('button', { name: 'Schedule Send' }).click();
  const dialog = page.getByRole('dialog');
  // No channel was chosen yet: it starts from the email, as a bulk send does.
  const portalOnly = dialog.getByRole('radio', { name: /^Publish to Portal/ });
  await expect(dialog.getByRole('radio', { name: /^Send to Client/ })).toBeChecked();
  await expect(portalOnly).not.toBeChecked();
  await portalOnly.check();
  await expect(dialog.getByTestId('send-timing')).toContainText('On 10/01/2099');
  await expect(dialog.getByTestId('send-timing')).toContainText(
    'Nothing goes to the client before that day.',
  );
  await dialog.getByRole('button', { name: 'Schedule Send' }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]+$/, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'Scheduled. Nothing goes to the client until the send day.',
  );
  await expect(page.getByTestId('invoice-detail-status')).toContainText('Scheduled');
  // Nothing went out yet.
  await expect(page.getByTestId('invoice-timeline').getByTestId('timeline-item')).toHaveCount(0);
  // The channel chosen then is kept: Send Now starts from it.
  await expect(page.getByTestId('invoice-detail')).toContainText('Email to ClientOff: portal only');
  await page.getByRole('button', { name: 'Send Now' }).click();
  await expect(portalOnly).toBeChecked();
});

test('Send to Client shows destination, channel and timing; Cancel keeps one draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // From the list (the mock keeps its invoices while the page is not reloaded): the drafts now.
  await page.goto(app('/invoices'));
  const drafts = page
    .getByRole('tablist', { name: 'Invoice views' })
    .getByRole('tab', { name: /^Draft/ });
  await expect(page.getByRole('button', { name: /^Actions for / }).first()).toBeVisible({
    timeout: 60_000,
  });
  const draftsBefore = (await drafts.textContent()) ?? '';
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await fields(page);
  await page.getByRole('button', { name: 'Send to Client' }).click();
  const dialog = page.getByRole('dialog');
  // The button picked the channel: no switch here.
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await expect(dialog.getByTestId('send-channel')).toHaveText(
    'ChannelSend to Client: an email and a notice in the client portal',
  );
  await expect(dialog.getByTestId('send-destination')).toContainText(/email to \w•••@[\w.]+/);
  await expect(dialog.getByTestId('send-timing')).toContainText('Now, as soon as you confirm.');

  // Cancel sends nothing: the invoice is a draft, and the form says so.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('invoice-draft-note')).toContainText(
    'is saved as a draft. Nothing went to the client.',
  );

  // Sending again works on that same draft, not a second invoice.
  await page.getByRole('button', { name: 'Send to Client' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Send to Client' }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]+$/, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'Sent to the client: an email and a notice in their portal.',
  );
  await expect(page.getByTestId('invoice-detail')).toContainText('Email to ClientOn');
  await expect(page.getByTestId('page-title')).toHaveText(/^INV-/);
  const number = (await page.getByTestId('page-title').innerText()).trim();
  const first = page.getByTestId('invoice-timeline').getByTestId('timeline-item').first();
  await expect(first).toContainText('Invoice sent');
  await expect(first).toContainText(/Email to \w•••@[\w.]+/);

  // Back on the list: the one invoice is there as sent, and no second draft was left behind.
  await page.getByRole('link', { name: 'Invoices & Payments' }).first().click();
  await expect(drafts).toHaveText(draftsBefore, { timeout: 60_000 });
  await page.getByLabel('Search invoices').fill(number);
  await expect(page.getByRole('button', { name: `Actions for ${number}` })).toHaveCount(1);
});

test('Publish to Portal never says email, before and after', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fill(page);
  await page.getByRole('button', { name: 'Publish to Portal' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await expect(dialog.getByTestId('send-channel')).toContainText(
    'Publish to Portal: a notice in the client portal only',
  );
  await expect(dialog.getByTestId('send-destination')).toContainText(
    /their client portal only, for \d+ active portal logins?\./,
  );
  await expect(dialog.getByTestId('send-timing')).toContainText('Now, as soon as you confirm.');
  await expect(dialog).not.toContainText(/email/i);
  await dialog.getByRole('button', { name: 'Publish to Portal' }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]+$/, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-notice')).toHaveText(
    'Published to the client portal only.',
  );
  await expect(page.getByTestId('invoice-detail')).toContainText('Email to ClientOff: portal only');
  const first = page.getByTestId('invoice-timeline').getByTestId('timeline-item').first();
  await expect(first).toContainText('Client portal notice');
  await expect(first).toContainText('Not emailed');
});

test('a saved draft has the same choices on its page', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fill(page);
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page).toHaveURL(/\/invoices\/[0-9a-f-]+$/, { timeout: 60_000 });
  await expect(page.getByTestId('invoice-notice')).toContainText('draft');
  await expect(page.getByRole('button', { name: 'Send to Client' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish to Portal' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('send-destination')).toContainText('their client portal only');
  await expect(dialog).not.toContainText(/email/i);
  // The other channel is the other button: Cancel, then Send to Client.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send to Client' }).click();
  await expect(dialog.getByTestId('send-destination')).toContainText(/email to \w•••@[\w.]+/);
  await dialog.getByRole('button', { name: 'Send to Client' }).click();
  await expect(page.getByTestId('invoice-notice')).toContainText(
    'sent to the client: an email and a notice in their portal.',
  );
  await expect(page.getByTestId('invoice-detail-status')).toContainText('Sent');
});

test('the send actions and the confirm step fit a phone (390 px)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fill(page);
  for (const name of ['Save Draft', 'Send to Client', 'Publish to Portal', 'Schedule Send']) {
    await expect(page.getByRole('button', { name })).toBeVisible();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Publish to Portal' }).click();
  await expect(page.getByRole('dialog').getByTestId('send-timing')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('send selected drafts asks first: how many, to how many clients, by which channel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Two more drafts (one at $0.00), made in the app so the mock keeps them (no reloads).
  const title = page.getByTestId('page-title');
  await fill(page);
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(title).toHaveText(/^INV-/, { timeout: 60_000 });
  const paid = (await title.innerText()).trim();
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await page.getByRole('link', { name: 'Create Invoice' }).first().click();
  await fields(page);
  await page.getByLabel('Rate 1 *').fill('0');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await page
    .getByRole('dialog', { name: 'Save a $0.00 invoice?' })
    .getByRole('button', { name: 'Save $0 invoice' })
    .click();
  await expect(title).toHaveText(/^INV-/, { timeout: 60_000 });
  await expect(title).not.toHaveText(paid);
  const zero = (await title.innerText()).trim();
  await page.getByRole('link', { name: 'Back to Invoices & Payments' }).click();
  await page
    .getByRole('tablist', { name: 'Invoice views' })
    .getByRole('tab', { name: /^Draft/ })
    .click({ timeout: 60_000 });
  for (const n of ['INV-2026-0107', paid, zero]) {
    await page.getByRole('checkbox', { name: `Select ${n}` }).check();
  }
  await page.getByRole('button', { name: 'Send 3 drafts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send selected drafts: 2 invoices' });
  await expect(dialog.getByTestId('bulk-send-destination')).toContainText(
    /2 invoices to [12] clients? \(.+\), by email and in their client portal\.$/,
  );
  await expect(dialog.getByTestId('bulk-send-timing')).toHaveText(
    'TimingNow, as soon as you confirm.',
  );
  await expect(dialog.getByTestId('bulk-send-skipped')).toContainText(
    `${zero}: a $0.00 invoice can't be sent, so it stays a draft.`,
  );
  // Cancel sends nothing.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: `Select ${paid}` })).toBeChecked();

  await page.getByRole('button', { name: 'Send 3 drafts' }).click();
  await dialog.getByRole('radio', { name: /^Publish to Portal/ }).check();
  await expect(dialog.getByTestId('bulk-send-destination')).toContainText(
    'in their client portal only.',
  );
  await dialog.getByRole('button', { name: 'Publish 2 invoices' }).click();
  await expect(page.getByText('Published 2 invoices to the client portal only.')).toBeVisible({
    timeout: 60_000,
  });
  // The $0.00 one is still a draft; the other two left the Draft view.
  await expect(page.getByRole('link', { name: zero })).toBeVisible();
  await expect(page.getByRole('link', { name: paid })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'INV-2026-0107' })).toHaveCount(0);
});

test('the bulk send step fits a phone (390 px)', async ({ page }) => {
  // The rows are picked in the wide table, then the step is checked on a phone.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/invoices'));
  await page
    .getByRole('tablist', { name: 'Invoice views' })
    .getByRole('tab', { name: /^Draft/ })
    .click({ timeout: 60_000 });
  await page.getByRole('checkbox', { name: 'Select INV-2026-0107' }).check();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Send 1 draft' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send selected drafts: 1 invoice' });
  await expect(dialog.getByTestId('bulk-send-destination')).toContainText('1 invoice to 1 client');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
