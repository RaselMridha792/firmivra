import { expect, test } from '@playwright/test';

// Automations Review 3 follow-up (Tumit, firmivra-team #81, Dec 26) in mock mode
// (playwright.mock.config.ts, as an Owner; the mock answers as the API): the Custom category
// offers the custom triggers; a confirmed outcome may keep one of the client's documents, and the
// confirmed outcomes are listed. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;

test('the Custom category offers the custom triggers, and the saved rule keeps their own category', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  const category = page.getByLabel('Trigger Category *');
  const event = page.getByLabel('Trigger Event *');
  await category.selectOption({ label: 'Custom Rules' }, { timeout: 60_000 });
  await expect(event.getByRole('option', { name: 'Custom event confirmed' })).toHaveCount(1);
  await expect(event.getByRole('option', { name: 'On a date you choose' })).toHaveCount(1);
  await event.selectOption({ label: 'Custom event confirmed' });
  await expect(category).toHaveValue('CUSTOM');
  // The trigger search finds them by "Custom Rules" too, each listed once under Clients.
  await page.getByLabel('Find a trigger').fill('custom rules');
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
  // Manual Event Confirmation is off by default; an Owner turns it on (the mock keeps it while
  // the app is reached by its own links).
  await page.goto(`${base}/logs`);
  await page.getByRole('button', { name: 'View Automation Settings' }).click({ timeout: 60_000 });
  await page.getByLabel('Manual Event Confirmation').check();
  await page.getByRole('button', { name: 'Save Settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Automation', exact: true })
    .click();

  const listed = page.getByTestId('confirmed-events');
  await expect(listed).toContainText('No outcome has been confirmed yet.');

  const confirm = async (client: string, occurrence: string, document?: string) => {
    await page.getByRole('button', { name: 'Confirm an External Event' }).click();
    const dialog = page.getByTestId('confirm-event');
    await dialog.getByLabel('Outcome *').selectOption({ label: 'Custom event confirmed' });
    await expect(dialog.getByLabel('Evidence document')).toHaveCount(0);
    const search = dialog.getByRole('combobox', { name: 'Client' });
    await search.fill(client.split(' ')[0] ?? client);
    await dialog.getByRole('option', { name: client }).click();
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
  await expect(acme).not.toContainText('A document is kept as evidence.');
  await expect(jamie).toContainText('For 2026-12-01');
  await expect(jamie).toContainText(/Confirmed by .+ on /);
  await expect(jamie).toContainText('A document is kept as evidence.');
});
