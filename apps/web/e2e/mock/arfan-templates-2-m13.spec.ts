import { expect, test, type Page } from '@playwright/test';
import { takeWords } from './template-words';

// Templates Review 3 M13: a tax plan's discovery, strategy review and implementation checklists
// start separately from a Task template, and its client messages take a Portal Message template.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/tax-planning`;
const year = new Date().getUTCFullYear();
const CHECKLIST = 'Use Standard Client Follow-Up Task Checklist';
test.use({ viewport: { width: 1440, height: 1000 } });

const openPlan = async (page: Page) => {
  await page.goto(`${base}/clients`);
  await page.getByTestId('tp-clients').getByLabel('Search clients').fill('Mitchell');
  await page.getByRole('link', { name: `${year} Tax Plan` }).click();
  await expect(page.getByTestId('plan-workflow')).toBeVisible();
};
const picker = (page: Page, target: string) =>
  page.locator(`[data-testid="use-template"][data-target="${target}"]`);
const useFirstMessage = async (page: Page, target: string) => {
  await picker(page, target).click();
  await page
    .getByRole('button', { name: /^Use (?!a Template|these words)/ })
    .first()
    .click();
  await expect(page.getByTestId('review-channel')).toHaveText(
    'Message in the client portal conversation',
  );
  await takeWords(page);
};

test('M13: discovery and strategy review are two checklists, each a task on the plan', async ({
  page,
}) => {
  await openPlan(page);
  await picker(page, 'Discovery and strategy review').click();
  await page.getByRole('button', { name: CHECKLIST }).click();
  const dialog = page.getByTestId('start-checklist');
  await expect(dialog.getByLabel('Checklist')).toHaveValue('discovery');
  await dialog.getByLabel('Checklist').selectOption('review');
  await dialog.getByLabel('Steps, one on each line').fill('Check the entity type\nCheck the HSA');
  await page.getByRole('button', { name: 'Start Strategy review checklist' }).click();
  await expect(page.getByTestId('checklist-started')).toContainText('The client does not see it');
  await page.getByRole('link', { name: 'Open the task' }).click();
  await expect(page.getByText(`Strategy review checklist: ${year} Tax Plan`).first()).toBeVisible();
  await expect(page.getByText('Check the HSA')).toBeVisible();
  await expect(page.getByRole('link', { name: `Tax plan: ${year} Tax Plan` })).toBeVisible();
});

test('M13: the implementation checklist starts beside the plan’s tasks', async ({ page }) => {
  await openPlan(page);
  await page.goto(`${page.url().split('?')[0]!.replace(/\/$/, '')}/implementation`);
  await expect(page.getByTestId('plan-tasks')).toBeVisible();
  await page.getByTestId('plan-tasks').getByRole('button', { name: 'Use a Template' }).click();
  await page.getByRole('button', { name: CHECKLIST }).click();
  await expect(page.getByTestId('start-checklist').getByLabel('Checklist')).toHaveCount(0);
  await page.getByRole('button', { name: 'Start Implementation checklist' }).click();
  await expect(page.getByTestId('checklist-started')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('plan-tasks')).toBeVisible();
});

test('M13: an information request takes a template’s words, held while it is too long', async ({
  page,
}) => {
  await openPlan(page);
  await page
    .getByTestId('workflow-actions')
    .getByRole('button', { name: 'Request Information', exact: true })
    .click();
  const dialog = page.getByTestId('request-dialog');
  await useFirstMessage(page, 'Information request');
  const words = dialog.getByLabel('What you need *');
  await expect(words).not.toHaveValue('');
  await words.fill('a'.repeat(4_001));
  const send = page.getByRole('button', { name: 'Send Request' });
  await expect(send).toBeDisabled();
  await expect(dialog).toContainText('Shorten it to 4,000 characters');
  await words.fill('Please send the 2025 return (fake).');
  await send.click();
  await expect(page.getByText('Request sent to the client by a portal message.')).toBeVisible();
});

test('M13: a resource’s words are filled for one client and dropped for the next', async ({
  page,
}) => {
  await page.goto(`${base}/resources`);
  await page.getByTestId('tp-resources').getByRole('button', { name: /^Send/ }).first().click();
  const dialog = page.getByTestId('send-resource');
  await expect(dialog).toContainText('Choose the client first to use a template.');
  await dialog.getByLabel('Client').selectOption({ index: 1 });
  await useFirstMessage(page, 'Resource message');
  const words = dialog.getByLabel('Message (optional)');
  await expect(words).not.toHaveValue('');
  await dialog.getByLabel('Client').selectOption({ index: 2 });
  await expect(words).toHaveValue('');
});
