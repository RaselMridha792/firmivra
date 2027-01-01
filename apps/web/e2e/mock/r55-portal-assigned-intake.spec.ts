import { expect, test } from '@playwright/test';

// R55, Intake Forms Review Two (ACCESS-01): the client opens the exact form the firm sent, from
// the Intake Forms page's "Forms from your firm", fills it step by step and saves; a completed one
// shows its answers without editing. In mock mode (playwright.mock.config.ts) as the portal
// client. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('opens a sent form by its own address, saves a step, and shows a completed one read-only', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal('/lvp/intake'));
  const sent = page.getByTestId('sent-intakes');
  await expect(sent).toContainText('Forms from your firm');
  const row = sent.getByRole('listitem').filter({ hasText: 'Q3 2026 Quarterly Taxes' });
  await expect(row).toContainText('Not Started');
  // Intake Forms Review 3 (IF-N3): a form not started yet says Start.
  await row.getByRole('link', { name: /^Start:/ }).click();

  await expect(page).toHaveURL(/\/lvp\/intake\/[0-9a-f-]{36}$/);
  const form = page.getByTestId('assigned-intake');
  await expect(form.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(form.getByTestId('intake-next')).toHaveText(/Continue/);
  await form.getByRole('button', { name: 'Save and Continue Later' }).click();
  await expect(form.getByRole('status')).toContainText('Your answers are saved');

  // A completed form: its answers, no editing.
  await page.goto(portal('/lvp/intake'));
  // The mock's completed 2024 return: its card says when it was submitted (IF-N3).
  const done = sent.getByRole('listitem').filter({ hasText: '2024 Personal Tax' });
  await done.getByRole('link', { name: /^View Submission:/ }).click();
  await expect(page.getByTestId('intake-read-only')).toBeVisible();
  const answers = page.getByTestId('assigned-intake');
  await expect(answers).toContainText('Uploaded');
  await expect(answers.getByRole('button', { name: /edit|replace/i })).toHaveCount(0);
  await expect(answers).not.toContainText(/\bedit\b|replace|make changes/i);
  await expect(page.getByTestId('intake-next')).toHaveCount(0);
});
