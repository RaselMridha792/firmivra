import { expect, test, type Page } from '@playwright/test';

// Templates Review 3 M16: an open deadline's client reminder, escalation and checklist take the
// firm's templates. Mock mode, as an Owner. Synthetic data only. The mock's store lives for one
// page load, so each test moves by in-app links after its first page.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/compliance`;
const CHECKLIST = 'Use Standard Client Follow-Up Task Checklist';
test.use({ viewport: { width: 1440, height: 1000 } });

/** Adds a deadline through the form and lands on its page. */
async function add(page: Page, name: string, visible = false) {
  await page.goto(`${base}/new`);
  await page.getByLabel('Deadline Name *').fill(name);
  await page.locator('#df-type').selectOption('BOOKKEEPING');
  const id = await page
    .locator('#df-client option', { hasText: 'Acme Widgets LLC (fake)' })
    .first()
    .getAttribute('value');
  await page.locator('#df-client').selectOption(id!);
  await page.locator('#df-due').fill('2031-05-20');
  if (visible) await page.getByLabel('Add to client portal (visible to client)').check();
  await page.getByTestId('deadline-save').click();
  await expect(page.getByTestId('deadline-templates')).toBeVisible();
}
const openPicker = (page: Page, target: string) =>
  page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();

test('M16: the client’s reminder takes a template’s words and this deadline’s due date', async ({
  page,
}) => {
  await add(page, 'M16 Monthly Books', true);
  await page.getByRole('button', { name: 'Write a Reminder' }).click();
  const dialog = page.getByTestId('deadline-message');
  await expect(dialog.getByLabel('Subject')).toHaveValue('Reminder: M16 Monthly Books');
  await openPicker(page, 'Deadline reminder');
  await page
    .getByRole('button', { name: /^Use (?!a Template|these words)/ })
    .first()
    .click();
  // The due date comes from this deadline; no template can fill a field it does not know.
  await page.getByLabel('Words to use').fill('Your books are due [Due Date].');
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(dialog.getByLabel('Message', { exact: true })).toHaveValue(
    'Your books are due May 20, 2031.',
  );
  await dialog.getByRole('button', { name: 'Send Reminder' }).click();
  await expect(page.getByText('The reminder was sent to the client’s portal.')).toBeVisible();
});

test('M16: a deadline the client cannot see offers no reminder to them', async ({ page }) => {
  await add(page, 'M16 Hidden');
  const card = page.getByTestId('deadline-templates');
  await expect(card).toContainText('This deadline is not visible to the client.');
  await expect(card.getByRole('button', { name: 'Write a Reminder' })).toHaveCount(0);
});

test('M16: a deadline’s checklist becomes an internal task due on its date', async ({ page }) => {
  await add(page, 'M16 Checklist');
  await openPicker(page, 'Deadline checklist');
  await page.getByRole('button', { name: CHECKLIST }).click();
  const dialog = page.getByTestId('start-checklist');
  await expect(dialog).toContainText('M16 Checklist is due May 20, 2031');
  await expect(dialog.getByLabel('Due date (optional)')).toHaveValue('2031-05-20');
  await dialog.getByLabel('Steps, one on each line').fill('Reconcile the bank\nFile the report');
  await page.getByRole('button', { name: 'Start Deadline checklist' }).click();
  await page.getByRole('link', { name: 'Open the task' }).click();
  await expect(page.getByText('File the report')).toBeVisible();
  await expect(page.getByText('Deadline checklist: M16 Checklist').first()).toBeVisible();
});

test('M16: an escalation needs an Owner or Admin and says where the deadline stands', async ({
  page,
}) => {
  await add(page, 'M16 Escalation');
  await openPicker(page, 'Deadline escalation');
  await page.getByRole('button', { name: CHECKLIST }).click();
  const dialog = page.getByTestId('start-checklist');
  await expect(dialog).toContainText('Nobody is assigned to it.');
  const start = page.getByRole('button', { name: 'Start Escalation' });
  await expect(start).toBeDisabled();
  const people = dialog.getByLabel('Assign to *');
  await expect(people.locator('option', { hasText: 'Sam Staff' })).toHaveCount(0);
  await people.selectOption({ index: 1 });
  await start.click();
  await page.getByRole('link', { name: 'Open the task' }).click();
  await expect(page.getByText('Escalation: M16 Escalation').first()).toBeVisible();
  await expect(page.getByText('Olivia Owner').first()).toBeVisible();
});

test('M16: a closed deadline offers none of these', async ({ page }) => {
  await add(page, 'M16 Closed');
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Complete' }).last().click();
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await expect(page.getByTestId('deadline-templates')).toHaveCount(0);
});
