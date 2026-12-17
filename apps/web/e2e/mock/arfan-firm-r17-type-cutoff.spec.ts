import { expect, test } from '@playwright/test';

// Client Portal Review 3, R17: clients change or cancel an appointment until it starts. Manage
// Appointment Types says so ("The start") and its Add and Edit forms offer no cutoff they can't
// keep. Mock mode as the Owner, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('R17: each type allows changes until the start; Edit and Add have no cutoff picker', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(app('/calendar/types'));
  const list = page.getByTestId('types-list');
  const actions = list.getByRole('button', { name: /^Actions for / });
  await expect(actions.first()).toBeVisible({ timeout: 60_000 });
  await expect(list.getByRole('columnheader', { name: 'Changes Until' })).toBeVisible();
  const rows = list
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: /^Actions for / }) });
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let n = 0; n < count; n += 1) await expect(rows.nth(n)).toContainText('The start');

  const name = ((await actions.first().getAttribute('aria-label')) ?? '').replace(
    /^Actions for /,
    '',
  );
  await actions.first().click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = page.getByRole('dialog', { name: `Edit ${name}` });
  await expect(edit).toBeVisible();
  await expect(edit.getByTestId('type-change-window')).toContainText(
    'until the appointment starts',
  );
  await expect(edit.getByLabel(/cutoff|changes until|cancel until|hours before/i)).toHaveCount(0);
  await expect(edit.getByRole('combobox')).toHaveCount(2); // Length and Location only.
  await edit.getByRole('button', { name: 'Save Changes' }).click();
  await expect(edit).toHaveCount(0);
  await expect(list.getByRole('row').filter({ hasText: name }).first()).toContainText('The start');

  await page.getByRole('button', { name: 'Add Type' }).click();
  const add = page.getByRole('dialog', { name: 'Add Appointment Type' });
  await expect(add.getByTestId('type-change-window')).toContainText('until the appointment starts');
  await expect(add.getByLabel(/cutoff|changes until|cancel until|hours before/i)).toHaveCount(0);
});
