import { expect, test } from '@playwright/test';

// Templates Review 3 M15 in mock mode (playwright.mock.config.ts, as an Owner): task templates
// show who gets the task and when it is due, their checklist joins a task being written, and an
// automation action names the kind of template it lacks. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;

test('a task template shows its assignee and due rules where it is listed and chosen', async ({
  page,
}) => {
  await page.goto(`${base}/tasks?view=templates`);
  const row = page.getByRole('row').filter({ hasText: 'EIN Application Assistance' });
  await expect(row).toContainText('Client’s team', { timeout: 60_000 });
  await expect(row).toContainText('7 days after');

  await page.goto(`${base}/tasks/new`);
  await page.getByRole('button', { name: 'Use Template', exact: true }).click({ timeout: 60_000 });
  await expect(
    page.getByTestId('task-template-list').getByRole('button', { name: /EIN Application/ }),
  ).toContainText('2 checklist items · Assignee: Client’s team · Due 7 days after');
});

test('Create Task adds a template’s checklist and keeps what was typed', async ({ page }) => {
  await page.goto(`${base}/tasks/new`);
  const section = page.getByTestId('form-checklist');
  await section.getByRole('button', { name: 'Add Checklist Item' }).click({ timeout: 60_000 });
  await section.getByRole('textbox').first().fill('My own step');
  await section.getByRole('button', { name: 'Use Checklist Template' }).click();
  await page
    .getByTestId('task-template-list')
    .getByRole('button', { name: /EIN Application/ })
    .click();
  await expect(section.getByRole('textbox')).toHaveCount(3);
  await expect(section.getByRole('textbox').nth(0)).toHaveValue('My own step');
  await expect(section.getByRole('textbox').nth(1)).toHaveValue('Gather the documents');
  await expect(page).toHaveURL(/\/tasks\/new$/);
});
