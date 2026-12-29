import { expect, test, type Page } from '@playwright/test';

// Templates Review 3 M12: payroll onboarding and pay-period checklists start from a Task template,
// and the client approval and missing-hours messages from a Payroll template, on the pay run.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
/** Green Leaf Café's run 9, in progress (as lead-payroll-n3.spec.ts). */
const RUN = app('/payroll/runs/0199c0f0-9d00-7000-8000-000000000109');
test.use({ viewport: { width: 1440, height: 1000 } });

const openPicker = (page: Page, target: string) =>
  page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();

test('M12: a client’s onboarding becomes an internal task with the reviewed steps', async ({
  page,
}) => {
  await page.goto(RUN);
  await page.getByRole('link', { name: 'View Client' }).click();
  await expect(page.getByTestId('client-overview')).toBeVisible();
  await openPicker(page, 'Payroll checklist');
  await page.getByRole('button', { name: 'Use Standard Client Follow-Up Task Checklist' }).click();
  const dialog = page.getByTestId('start-checklist');
  await expect(dialog.getByLabel('Checklist')).toHaveValue('onboarding');
  const steps = dialog.getByLabel('Steps, one on each line');
  await expect(steps).toHaveValue(/Request any missing documents/);
  await steps.fill('Collect the tax IDs\nSet up direct deposit');
  await page.getByRole('button', { name: 'Start Payroll onboarding' }).click();
  await expect(page.getByTestId('checklist-started')).toContainText('The client does not see it');
  await page.getByRole('link', { name: 'Open the task' }).click();
  await expect(page.getByText('Set up direct deposit')).toBeVisible();
});

test('M12: a pay run starts its own period’s checklist', async ({ page }) => {
  await page.goto(RUN);
  await openPicker(page, 'Pay-period checklist');
  await page.getByRole('button', { name: 'Use Standard Client Follow-Up Task Checklist' }).click();
  await expect(page.getByTestId('start-checklist')).toContainText('For pay period');
  await page.getByRole('button', { name: 'Start Pay-period checklist' }).click();
  await expect(page.getByTestId('checklist-started')).toBeVisible();
});

test('M12: the client is asked to confirm with a message, then reminded', async ({ page }) => {
  await page.goto(RUN);
  const card = page.getByTestId('client-confirmation');
  await card.getByRole('button', { name: 'Ask with a Message' }).click();
  const dialog = page.getByTestId('payroll-message');
  const send = dialog.getByRole('button', { name: 'Ask and Send' });
  await expect(send).toBeDisabled();
  await dialog.getByLabel('Message', { exact: true }).fill('Please check this pay period.');
  await send.click();
  await expect(dialog).toHaveCount(0);
  await expect(card.getByTestId('confirmation-status')).toHaveText('Awaiting Response');
  await card.getByRole('button', { name: 'Send a Reminder' }).click();
  await dialog.getByLabel('Message', { exact: true }).fill('A short reminder.');
  await dialog.getByRole('button', { name: 'Send Reminder' }).click();
  await expect(page.getByText('The reminder was sent to the client’s portal.')).toBeVisible();
});

test('M12: a missing-hours notice takes a Payroll template’s words', async ({ page }) => {
  await page.goto(RUN);
  await page.getByRole('button', { name: 'Ask for Missing Hours' }).click();
  const dialog = page.getByTestId('payroll-message');
  await expect(dialog.getByTestId('missing-hours')).toContainText(/hours/);
  await openPicker(page, 'Missing hours');
  await page.getByRole('button', { name: 'Use Payroll Information Reminder' }).click();
  await expect(page.getByTestId('review-channel')).toHaveText(
    'Message in the client portal conversation',
  );
  await page.getByRole('button', { name: 'Use these words' }).click();
  const message = dialog.getByLabel('Message', { exact: true });
  await expect(message).toHaveValue(/payroll cutoff/);
  await message.fill('Please send the hours by Friday.');
  await dialog.getByRole('button', { name: 'Send Message' }).click();
  await expect(
    page.getByText('The client was asked for the missing hours in their portal.'),
  ).toBeVisible();
});

test('M12: the demo run offers none of these', async ({ page }) => {
  await page.goto(app('/payroll/runs/demo'));
  await expect(page.getByTestId('run-employees')).toBeVisible();
  await expect(page.getByTestId('use-template')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ask for Missing Hours' })).toHaveCount(0);
});
