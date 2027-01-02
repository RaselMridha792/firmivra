import { expect, type Page, test } from '@playwright/test';

// Business Advisory Review 3 BP-13, in mock mode: the document saves itself and says when, a save
// that fails is tried again with the changes kept, another person's save is never overwritten
// unseen, and changes that never went through are offered back.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const url = `http://app.localhost:${port}/business-advisory/plans/0199c0f1-a400-7000-8000-000000000002/document`;

const state = (page: Page) => page.getByTestId('save-state');
async function write(page: Page, title: string) {
  await page.goto(url);
  await expect(page.getByTestId('plan-document')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Add section' }).click();
  await page
    .getByRole('textbox', { name: /^Title of section/ })
    .last()
    .fill(title);
}
const turn = (page: Page, name: string, on: boolean) =>
  page.evaluate(
    ([key, value]) =>
      value ? window.sessionStorage.setItem(key, 'on') : window.sessionStorage.removeItem(key),
    [`firmivra-mock:${name}`, on] as const,
  );
const titleBox = (page: Page) => page.getByRole('textbox', { name: 'Title of section 1' });

test('BP-13: saves by itself, says when and by whom, and has it all on reopening', async ({
  page,
}) => {
  await write(page, 'Operations');
  await expect(state(page)).toHaveText('Unsaved changes');
  await expect(state(page)).toHaveText(/^Saved \w{3} \d+, \d{4}, \d+:\d\d [AP]M .+ by .+/, {
    timeout: 15_000,
  });
  // Left before the next save is due: it goes through on the way out.
  await titleBox(page).fill('Operations plan');
  await page.getByRole('link', { name: 'Back to business plans' }).click();
  await expect(page).toHaveURL(/business-advisory\/plans$/);
  await page.goBack();
  await expect(titleBox(page)).toHaveText('Operations plan');
  await expect(state(page)).toHaveText(/^Saved /);
  await expect(page.getByTestId('draft-found')).toBeHidden();
});

test('BP-13: a save that fails keeps the changes, and they come back after a reload', async ({
  page,
}) => {
  await page.goto(url);
  await turn(page, 'plan-document-save-fail', true);
  await write(page, 'Funding');
  await expect(page.getByTestId('save-problem')).toContainText('kept in this browser tab', {
    timeout: 15_000,
  });
  await expect(state(page)).toHaveText('Not saved');

  page.on('dialog', (d) => void d.accept());
  await page.reload();
  const found = page.getByTestId('draft-found');
  await expect(found).toBeVisible({ timeout: 60_000 });
  await expect(titleBox(page)).toBeHidden();
  await turn(page, 'plan-document-save-fail', false);
  await found.getByRole('button', { name: 'Restore my changes' }).click();
  await expect(titleBox(page)).toHaveText('Funding');
  await expect(state(page)).toHaveText(/^Saved /, { timeout: 15_000 });
});

test('BP-13: someone else’s save is shown, not overwritten', async ({ page }) => {
  await write(page, 'Mine');
  await turn(page, 'plan-document-other-save', true);
  await page.getByRole('button', { name: 'Save now' }).click();
  const problem = page.getByTestId('save-problem');
  await expect(problem).toContainText('Someone else saved this document');
  await problem.getByRole('button', { name: 'Open theirs' }).click();
  await expect(titleBox(page)).toHaveText('Written by someone else (fake)');
  await expect(problem).toBeHidden();
  // One's own is an Undo away.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(titleBox(page)).toHaveText('Mine');
  await expect(state(page)).toHaveText(/^Saved /, { timeout: 15_000 });
});
