import { expect, type Page, test } from '@playwright/test';

// Automations Review 3 follow-up (Tumit, firmivra-team #81, Dec 26) in mock mode
// (playwright.mock.config.ts, as an Owner; the mock answers as the API): the Custom category
// offers the custom triggers; a confirmed outcome may keep one of the client's documents, and the
// confirmed outcomes are listed with their evidence and note. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;

/**
 * Manual Event Confirmation is off by default; an Owner turns it on (the mock keeps it while the
 * app is reached by its own links). Ends on the Automations screen.
 */
async function allowConfirmations(page: Page) {
  await page.goto(`${base}/logs`);
  await page.getByRole('button', { name: 'View Automation Settings' }).click({ timeout: 60_000 });
  await page.getByLabel('Manual Event Confirmation').check();
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Automation', exact: true })
    .click();
}

/** Opens the dialog on "Custom event confirmed" with the client chosen. */
async function openFor(page: Page, client: string) {
  await page.getByRole('button', { name: 'Confirm an External Event' }).click();
  const dialog = page.getByTestId('confirm-event');
  await dialog.getByLabel('Outcome *').selectOption({ label: 'Custom event confirmed' });
  await expect(dialog.getByLabel('Evidence document')).toHaveCount(0);
  await dialog.getByRole('combobox', { name: 'Client' }).fill(client.split(' ')[0] ?? client);
  await dialog.getByRole('option', { name: client }).click();
  return dialog;
}

test('the Custom category offers the custom triggers, and the saved rule keeps their own category', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  const category = page.getByLabel('Trigger Category *');
  const event = page.getByLabel('Trigger Event *');
  await category.selectOption({ label: 'Custom' }, { timeout: 60_000 });
  await expect(event.getByRole('option', { name: 'Custom event confirmed' })).toHaveCount(1);
  await expect(event.getByRole('option', { name: 'On a date you choose' })).toHaveCount(1);
  await expect(event.getByRole('option', { name: 'Custom field changed' })).toHaveCount(1);
  await event.selectOption({ label: 'Custom event confirmed' });
  await expect(category).toHaveValue('CUSTOM');
  // The trigger search finds them by "Custom" too, each listed once under Clients.
  await page.getByLabel('Find a trigger').fill('custom');
  const found = page.getByTestId('trigger-results');
  await expect(found.getByRole('region', { name: 'Clients' })).toContainText(
    'Custom event confirmed',
  );
  await expect(found.getByRole('button', { name: /On a date you choose/ })).toHaveCount(1);
  await page.getByLabel('Find a trigger').fill('');

  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption('SEND_EMAIL');
  await page.getByLabel('Action 1: Email Template *').selectOption({ index: 1 });
  await page.getByLabel('Rule Name *').fill('Signed In Person Thanks');
  await page.getByTestId('save-draft').click();
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByLabel('Trigger Event *')).toHaveValue('client.custom_event');
  await expect(page.getByLabel('Trigger Category *')).toHaveValue('CLIENTS');
});

test('a confirmed outcome keeps one of the client’s documents, and the confirmed outcomes are listed newest first', async ({
  page,
}) => {
  await allowConfirmations(page);
  const listed = page.getByTestId('confirmed-events');
  await expect(listed).toContainText('No outcome has been confirmed yet.');

  const confirm = async (client: string, occurrence: string, document?: string) => {
    const dialog = await openFor(page, client);
    await dialog.getByLabel('Occurrence *').fill(occurrence);
    await dialog.getByLabel('Event name *').fill('Signed in person');
    const evidence = dialog.getByLabel('Evidence document');
    if (document) {
      await expect(evidence.getByRole('option', { name: document })).toHaveCount(1);
      await evidence.selectOption({ label: document });
    } else {
      await expect(
        evidence.getByRole('option', { name: 'This client has no documents' }),
      ).toHaveCount(1);
    }
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.getByText('Outcome confirmed.')).toBeVisible();
  };
  await confirm('Jamie Sample', '2026-12-01', 'W-2_2025.pdf');
  await confirm('Acme Widgets LLC (fake)', '2026-12-02');

  const items = listed.getByTestId('confirmed-event');
  await expect(items).toHaveCount(2);
  const acme = items.filter({ hasText: 'Acme Widgets LLC (fake)' });
  const jamie = items.filter({ hasText: 'Jamie Sample' });
  await expect(items.nth(0)).toContainText('Acme Widgets LLC (fake)');
  await expect(acme).toContainText('Custom event confirmed');
  await expect(acme).toContainText('For 2026-12-02');
  await expect(acme).toContainText('Reference: Signed in person');
  await expect(acme).not.toContainText('View evidence document');
  await expect(jamie).toContainText('For 2026-12-01');
  await expect(jamie).toContainText(/Confirmed by .+ on /);
  await expect(jamie.getByRole('link', { name: 'View evidence document' })).toHaveAttribute(
    'href',
    /^\/documents\/[0-9a-f-]{36}$/,
  );
});

test('another outcome starts with no client and no evidence', async ({ page }) => {
  await allowConfirmations(page);
  const dialog = await openFor(page, 'Jamie Sample');
  const evidence = dialog.getByLabel('Evidence document');
  await evidence.selectOption({ label: 'W-2_2025.pdf' });

  // A payroll run is about its own client: Jamie's document must not go with it.
  const outcome = dialog.getByLabel('Outcome *');
  const chosen = await outcome.inputValue();
  const payroll = await outcome.locator('option[value="payroll.filing_confirmed"]').textContent();
  await outcome.selectOption({ label: payroll ?? '' });
  await expect(evidence).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'Client' })).toHaveCount(0);

  await outcome.selectOption(chosen);
  const client = dialog.getByRole('combobox', { name: 'Client' });
  await expect(client).toHaveValue('');
  await expect(evidence).toHaveCount(0);
  await client.fill('Jamie');
  await dialog.getByRole('option', { name: 'Jamie Sample' }).click();
  await expect(evidence.getByRole('option', { name: 'W-2_2025.pdf' })).toHaveCount(1);
  await expect(evidence).toHaveValue('');
});

test('documents that fail to load are an error, not "no documents", and can be tried again', async ({
  page,
}) => {
  await allowConfirmations(page);
  await page.evaluate(() => sessionStorage.setItem('fv-mock-fail', 'documents.list'));
  const dialog = await openFor(page, 'Jamie Sample');
  const evidence = dialog.getByLabel('Evidence document');
  await expect(dialog.getByRole('alert')).toHaveText("We could not load this client's documents.");
  await expect(evidence.getByRole('option', { name: 'Documents are not available' })).toHaveCount(
    1,
  );
  await expect(evidence.getByRole('option', { name: 'This client has no documents' })).toHaveCount(
    0,
  );

  await page.evaluate(() => sessionStorage.removeItem('fv-mock-fail'));
  await dialog.getByRole('button', { name: 'Try Again' }).click();
  await expect(evidence.getByRole('option', { name: 'W-2_2025.pdf' })).toHaveCount(1);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test('Show all lists every confirmation, and a long reference and note wrap on a phone', async ({
  page,
}) => {
  test.slow();
  await allowConfirmations(page);
  const listed = page.getByTestId('confirmed-events');
  const items = listed.getByTestId('confirmed-event');
  const long = 'ACK'.padEnd(200, '0123456789');
  const note = 'Signed'.padEnd(500, 'x');
  const occurrence = '2026-12-'.padEnd(60, '9');
  for (let n = 0; n < 11; n += 1) {
    // The oldest one is the long one: only Show all reaches it.
    const dialog = await openFor(page, 'Jamie Sample');
    await dialog.getByLabel('Occurrence *').fill(n === 0 ? occurrence : `2026-11-${n + 10}`);
    await dialog.getByLabel('Event name *').fill(n === 0 ? long : 'Signed in person');
    if (n === 0) await dialog.getByLabel('Note').fill(note);
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(items).toHaveCount(Math.min(n + 1, 10));
  }
  await expect(listed).not.toContainText(long);
  const toggle = listed.getByRole('button', { name: 'Show all (11)' });
  await toggle.click();
  await expect(items).toHaveCount(11);
  const oldest = items.filter({ hasText: long });
  await expect(oldest).toContainText(`For ${occurrence}`);
  await expect(oldest).toContainText(`Note: ${note}`);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(oldest).toBeVisible();
  const overflow = await listed.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(wide).toBeLessThanOrEqual(0);

  await listed.getByRole('button', { name: 'Show fewer' }).click();
  await expect(items).toHaveCount(10);
});
