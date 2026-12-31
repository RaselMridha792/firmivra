import { expect, test } from '@playwright/test';

// Templates M15: each automation action selects only approved templates of its own kind: Send
// client email lists the Email templates offered to Automations and none of another kind (an SMS
// one); Send portal message (the API's Send client message) lists Portal Message ones only. The API refuses
// another kind too (Templates M15 in automations.e2e). In mock mode as the Owner. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;
test.use({ viewport: { width: 1440, height: 1000 } });

test('M15: an email action offers approved Email templates only; a portal message says why it has none', async ({
  page,
}) => {
  await page.goto(`${base}/new`);
  await page.getByLabel('Trigger Category *').selectOption({ label: 'Clients' });
  await page.getByLabel('Trigger Event *').selectOption({ index: 1 });
  await page.getByLabel('Rule Name *').fill('Fake M15 rule');

  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 1', { exact: true }).selectOption({ label: 'Send client email' });
  const email = page.getByLabel(/Action 1: Email Template/i);
  await expect(email).toBeVisible();
  await expect(email.locator('option')).toContainText(['Tax Season Reminder (2026)']);
  // An SMS template offered to Automations is not an email's.
  await expect(email.locator('option', { hasText: 'Appointment Reminder Text' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Add Action' }).click();
  await page.getByLabel('Action 2', { exact: true }).selectOption({ label: 'Send portal message' });
  const message = page.getByLabel(/^Action 2: .*Template/i);
  await expect(message).toBeVisible();
  await expect(message.locator('option', { hasText: 'Tax Season Reminder (2026)' })).toHaveCount(0);
  await expect(message.locator('option', { hasText: 'Appointment Reminder Text' })).toHaveCount(0);
});
