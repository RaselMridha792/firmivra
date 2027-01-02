import { expect, type Page, test } from '@playwright/test';
import { takeWords } from './template-words';

// Templates Review 3 M08: a message to one client is posted as written, so a Portal Message
// template is filled from that client before it goes in the box, in the inbox and on the client's
// profile. Communications names a campaign template as one. Mock mode as the Owner; client 1 is
// Jamie Sample. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const jamie = '0199b6a1-0000-7000-8000-000000000001';
const shots = 'e2e/screenshots/arfan-templates-m08';

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

async function use(page: Page, target: string) {
  await page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: 'Use New Portal Message Notification' })
    .click();
  await expect(page.getByTestId('review-recipient')).toContainText('Jamie Sample');
  await takeWords(page);
}

test('an inbox reply takes the template filled in, never its [fields]', async ({ page }) => {
  await page.goto(app('/messages'));
  await page
    .getByTestId('thread-row')
    .filter({ hasText: 'Jamie Sample' })
    .first()
    .click({ timeout: 60_000 });
  const conversation = page.getByTestId('conversation');
  const box = conversation.getByLabel('Type a message');
  await use(page, 'Reply');
  await expect(box).toHaveValue(/new secure message/);
  await expect(box).not.toHaveValue(/\[/);
  await expect(conversation.getByTestId('message-template-note')).toContainText(
    'From “New Portal Message Notification”',
  );
  await page.screenshot({ path: `${shots}/inbox-reply.png` });
  await conversation.getByRole('button', { name: 'Send message' }).click();
  await expect(box).toHaveValue('');
  await expect(conversation.getByRole('list', { name: 'Messages' })).toContainText(
    'new secure message',
  );
});

test('New Message on the client’s profile takes one too, and keeps the typed words', async ({
  page,
}) => {
  await page.goto(app(`/clients/${jamie}/messages`));
  await page
    .getByRole('button', { name: /New Message/i })
    .first()
    .click({ timeout: 60_000 });
  const box = page.locator('#new-message');
  await box.fill('Good morning.');
  // Escape in the picker closes the picker only.
  await page.locator('[data-testid="use-template"][data-target="New Message"]').click();
  await expect(page.getByTestId('template-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('template-picker')).toBeHidden();
  await expect(box).toHaveValue('Good morning.');
  await use(page, 'New Message');
  await expect(box).toHaveValue(/^Good morning\.\n\n[\s\S]*new secure message/);
  await page.screenshot({ path: `${shots}/client-new-message.png` });
});

test('Communications offers campaign templates, named as campaigns', async ({ page }) => {
  await page.goto(app('/communications/new?channel=EMAIL'));
  await page
    .getByTestId('template-card')
    .getByRole('button', { name: 'Use a Template' })
    .click({ timeout: 60_000 });
  const row = page
    .getByTestId('template-list')
    .getByRole('listitem')
    .filter({ hasText: 'Monthly Tax & Business Newsletter' });
  await expect(row).toContainText('Email campaign');
  await page.screenshot({ path: `${shots}/composer-campaign.png` });
});
