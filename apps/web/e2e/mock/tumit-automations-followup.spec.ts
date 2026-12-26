import { expect, test } from '@playwright/test';

// Automations Review 3 follow-up (Tumit, firmivra-team #81, Dec 26) in mock mode
// (playwright.mock.config.ts, as an Owner; the mock answers as the API): the Custom category
// offers the custom triggers. Synthetic data only.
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
