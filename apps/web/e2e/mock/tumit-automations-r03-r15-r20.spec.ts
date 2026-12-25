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

  // The event type is chosen from the connected app's own list, in plain words.
  await page.getByRole('button', { name: 'Add Condition' }).click();
  await page.getByLabel('Condition 1 field').selectOption({ label: 'Event type' });
  const type = page.getByLabel('Condition 1 value');
  await expect(type.locator('option')).toHaveText([
    'Choose…',
    'Invoice paid in the accounting app',
    'Estimate accepted',
  ]);
  await type.selectOption({ label: 'Invoice paid in the accounting app' });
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
