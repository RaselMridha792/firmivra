import { expect, type Locator, type Page, test } from '@playwright/test';

// Templates M03: the firm's Appointment templates where staff act on an appointment: a cancel's
// reason, a no-show's message, a change's message (Edit) and each reminder's note, with the
// templates about that action suggested first. The words stay editable and the template is not
// changed. In mock mode as the Owner; mock appointment 1 is Avery Lawson's, on Monday Nov 16.
// Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;
const appointment = `${base}/calendar/0199c0b0-0a10-7000-8000-000000000001`;
test.use({ viewport: { width: 1440, height: 1000 } });

async function openAsk(page: Page, now: string, button: string) {
  await page.clock.setFixedTime(new Date(now));
  await page.goto(appointment);
  const close = page.getByTestId('detail-close');
  await expect(close.getByRole('button', { name: button })).toBeEnabled({ timeout: 60_000 });
  await close.getByRole('button', { name: button }).click();
  const dialog = page.getByRole('dialog', { name: button });
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Use a Template for the box `target` in `scope`: the first row should be `first`, marked
 * Suggested when `suggested`; it is used through the review step as it is.
 */
async function useFirst(
  page: Page,
  scope: Locator | Page,
  target: string,
  first: string,
  suggested = true,
) {
  await scope.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  const picker = page.getByTestId('template-picker');
  const top = picker.getByTestId('template-list').locator('li').first();
  await expect(top).toContainText(first);
  if (suggested) await expect(top).toContainText('Suggested');
  await top.getByRole('button', { name: /^Use / }).click();
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByTestId('template-review')).toBeHidden();
}

test('M03: a no-show takes a message to the client from a no-show template, suggested first', async ({
  page,
}) => {
  const dialog = await openAsk(page, '2026-11-21T17:00:00Z', 'Mark No-Show');
  const message = dialog.getByRole('textbox', { name: 'Message to client (optional)' });
  await expect(message).toHaveValue('');
  await useFirst(page, dialog, 'Message to client', 'No-Show');
  await expect(message).not.toHaveValue('');
  await expect(dialog.getByTestId('close-template-note')).toContainText('No-Show');
  // Editing the words keeps them, and the template is no longer named.
  await message.fill('Fake: we missed you, please book again.');
  await expect(dialog.getByTestId('close-template-note')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Mark No-Show' }).click();
  await expect(page.getByRole('dialog', { name: 'Mark No-Show' })).toBeHidden();
});

test("M03: a cancel's reason comes from a template; a change on Edit has its own message", async ({
  page,
}) => {
  const dialog = await openAsk(page, '2026-11-14T17:00:00Z', 'Cancel Appointment');
  const reason = dialog.getByRole('textbox', { name: 'Reason (optional)' });
  // No starter is about a cancel: none is marked Suggested, and any may be used.
  await useFirst(page, dialog, 'Reason', 'Appointment', false);
  await expect(reason).not.toHaveValue('');
  await expect(dialog.getByTestId('close-template-note')).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep It' }).click();

  // Edit: the message about this change, with the reschedule template suggested first.
  await page.goto(`${appointment}/edit`);
  const change = page.getByTestId('change-message');
  await expect(change).toBeVisible({ timeout: 60_000 });
  await useFirst(page, change, 'Message about this change', 'Rescheduled');
  await expect(change.getByRole('textbox', { name: /Message about this change/ })).not.toHaveValue(
    '',
  );
  await expect(page.getByTestId('change-template-note')).toContainText('Rescheduled');
});

test('M03: a reminder note comes from a reminder template, on one line', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-14T17:00:00Z'));
  await page.goto(`${appointment}/edit`);
  await expect(page.getByTestId('change-message')).toBeVisible({ timeout: 60_000 });
  const email = page.getByRole('textbox', { name: 'Email Reminder note' });
  if (!(await email.isVisible())) {
    await page.getByRole('checkbox', { name: 'Email Reminder' }).check();
  }
  await expect(email).toBeVisible();
  await useFirst(page, page, 'Email Reminder note', 'Reminder');
  await expect(email).not.toHaveValue('');
  expect(await email.inputValue()).not.toContain('\n');
});
