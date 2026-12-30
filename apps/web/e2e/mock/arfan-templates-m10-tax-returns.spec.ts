import { expect, type Page, test } from '@playwright/test';

// Templates Review 3 M10: a return's organizer, its preparation and review checklists, its
// missing-information request and its status notice, each from the firm's templates and from the
// return itself. Mock mode as the Owner. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const shots = 'e2e/screenshots/arfan-templates-m10';

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1440, height: 1000 } });

async function openReturn(page: Page) {
  await page.goto(app('/tax-returns'));
  await page
    .getByTestId('tr-filters')
    .getByLabel('Status', { exact: true })
    .selectOption('IN_PREPARATION', { timeout: 60_000 });
  await page.getByTestId('return-link').first().click();
  await expect(page.getByTestId('return-progress')).toBeVisible({ timeout: 60_000 });
}

const useTemplate = async (page: Page, target: string, name: string) => {
  await page.locator(`[data-testid="use-template"][data-target="${target}"]`).click();
  await page
    .getByTestId('template-picker')
    .getByRole('button', { name: `Use ${name}`, exact: true })
    .click();
};

test('a Tax Workflow template fills the return’s own checklists, each with its section', async ({
  page,
}) => {
  await openReturn(page);
  await page.getByRole('tab', { name: 'Preparation' }).click();
  const list = page.getByTestId('checklist-preparation');
  await expect(list.getByRole('checkbox')).toHaveCount(3);
  await useTemplate(page, 'Preparation Checklist', 'Form 1040 Workflow');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Section')).toHaveValue('0');
  await expect(dialog.getByLabel('Steps, one on each line')).toHaveValue(/Check dependents/);
  // The step the list already has is named, and not added twice.
  await expect(page.getByTestId('steps-repeated')).toContainText('1 step is already');
  await page.screenshot({ path: `${shots}/steps.png` });
  await dialog.getByRole('button', { name: 'Add Steps' }).click();
  await expect(page.getByText('Steps added to the Preparation Checklist.')).toBeVisible();
  await expect(list.getByRole('checkbox')).toHaveCount(5);
  await expect(list.getByRole('checkbox', { name: 'Check dependents' })).not.toBeChecked();
  await expect(list.getByRole('checkbox', { name: 'Enter W-2 income' })).toBeChecked();
  await page.screenshot({ path: `${shots}/preparation.png`, fullPage: true });

  await page.getByRole('tab', { name: 'Review', exact: true }).click();
  await useTemplate(page, 'Reviewer Checklist', 'Form 1040 Workflow');
  await expect(page.getByRole('dialog').getByLabel('Section')).toHaveValue('1');
  await page.getByRole('dialog').getByRole('button', { name: 'Add Steps' }).click();
  await expect(
    page.getByTestId('checklist-review').getByRole('checkbox', { name: 'Read every note' }),
  ).toBeVisible();
});

test('the organizer sent from a return is worded with its year', async ({ page }) => {
  await openReturn(page);
  await page.getByRole('tab', { name: 'Intake & Documents' }).click();
  await page
    .getByTestId('intake-form')
    .getByRole('link', { name: /^Send (an Intake|Another) Form$/ })
    .click();
  await expect(page.getByTestId('send-for-return')).toContainText(/^For the \d{4} .+ Tax/, {
    timeout: 60_000,
  });
  await useTemplate(page, 'Form Invite', 'Tax Organizer Ready');
  // The template has the year open; the return it was opened from fills it.
  await expect(page.getByTestId('template-review')).toContainText('[Tax Year]');
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(page.getByRole('textbox', { name: /^Subject/ })).toHaveValue(
    /^Your \d{4} tax organizer is ready$/,
  );
  await expect(page.getByRole('textbox', { name: /^Message/ })).toHaveValue(
    /^Hello Morgan,\nYour \d{4} tax organizer/,
  );
  await page.screenshot({ path: `${shots}/organizer.png`, fullPage: true });
});

test('the missing-information request comes from the return', async ({ page }) => {
  await openReturn(page);
  await page.getByRole('tab', { name: 'Intake & Documents' }).click();
  const card = page.getByTestId('missing-information');
  await expect(card.getByRole('button', { name: 'Request Missing Information' })).toBeEnabled();
  await expect(page.getByTestId('intake-form')).not.toContainText('Loading');
  await page.screenshot({ path: `${shots}/documents.png`, fullPage: true });
  await card.getByRole('button', { name: 'Request Missing Information' }).click();
  const form = page.getByTestId('return-missing');
  await expect(form.getByLabel('Subject')).toHaveValue(/^Information needed for your \d{4} .+/);
  await useTemplate(page, 'Return Missing Information', 'Missing Documents Follow-Up');
  await page.getByRole('button', { name: 'Use these words' }).click();
  await expect(form.getByLabel('Message')).toHaveValue(/^Hello Morgan,/);
  await page.screenshot({ path: `${shots}/missing.png` });
  await form.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByText('Request sent to the client.')).toBeVisible();
});

test('the status notice says what the client’s own page says, never the internal step', async ({
  page,
}) => {
  await openReturn(page);
  await page.getByRole('button', { name: 'Send Status Notice' }).click();
  const form = page.getByTestId('return-status-notice');
  await expect(form).toContainText('In Progress');
  await form.getByRole('button', { name: 'Add This Status' }).click();
  await expect(form.getByLabel('Message')).toHaveValue(/^Your \d{4} .+: In Progress\.$/);
  await expect(form).not.toContainText('In Preparation');
  await page.screenshot({ path: `${shots}/status.png` });
  await form.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByText('Status notice sent to the client.')).toBeVisible();
});
