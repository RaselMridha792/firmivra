import { expect, test } from '@playwright/test';

// Firm Sign FS-013 / FS-C10: Continue on an assigned intake form either moves on with valid
// input, or stays and focuses the first invalid field with its own explanation (it used to stay
// on Section 1 with no usable error). Mock mode: mocks/intake.ts, the LVP client's forms.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

test('Continue on an empty step explains and focuses the first missing field', async ({ page }) => {
  await page.goto(portal('/lvp/intake/0199b6a8-0000-7000-8000-000000000001'));
  const form = page.getByTestId('assigned-intake');
  await expect(form.getByText('Step 1 of 4: Personal & Filing Information')).toBeVisible({
    timeout: 90_000,
  });
  await form
    .getByRole('button', { name: /^Continue/ })
    .first()
    .click();

  await expect(form.getByRole('alert').first()).toHaveText(
    'Please complete the highlighted fields before continuing.',
  );
  const year = form.getByLabel(/^Tax Year You Are Filing For/);
  await expect(year).toBeFocused();
  await expect(year).toHaveAttribute('aria-invalid', 'true');
  await expect(year).toHaveAccessibleDescription(/This is required/);
  // Still on step 1: nothing moved on with a missing answer.
  await expect(form.getByText('Step 1 of 4: Personal & Filing Information')).toBeVisible();

  // With the missing answer given, the same Continue moves on (the client's other details are
  // already on file), and the step's error is gone.
  await year.fill('2025');
  await form
    .getByRole('button', { name: /^Continue/ })
    .first()
    .click();
  await expect(form.getByText('Step 1 of 4: Personal & Filing Information')).toHaveCount(0);
  await expect(form.getByText(/^Step [2-4] of 4:/)).toBeVisible();
  await expect(
    form.getByText('Please complete the highlighted fields before continuing.'),
  ).toHaveCount(0);
});
