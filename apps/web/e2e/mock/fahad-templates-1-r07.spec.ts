import { expect, test } from '@playwright/test';

// R3-R07: the installed starters are usable as they are. A preview fills every field (nothing
// left as [Field]); a starter waits for the firm to turn Include in Automations on, and a kind
// Automations never send says why; the screens that use a kind offer its starters. Mock API,
// synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
test.use({ viewport: { width: 1440, height: 1000 } });

test('R3-R07: a starter previews with every field filled in', async ({ page }) => {
  await page.goto(app('/templates/library/email'));
  await page.getByRole('button', { name: /^Preview New Client Welcome/ }).click();
  const dialog = page.getByTestId('preview-dialog');
  const body = dialog.locator('iframe[data-testid="preview-body"]').contentFrame();
  await expect(body.locator('body')).toContainText('Welcome to LVP Accounting & Taxes.');
  await expect(body.locator('body')).not.toContainText('[');
});

test('R3-R07: a starter waits for Include in Automations; a notice says why it cannot', async ({
  page,
}) => {
  await page.goto(app('/templates/library/email'));
  await page
    .getByTestId('library-table')
    .getByRole('link', { name: 'New Client Welcome Email' })
    .first()
    .click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  const automations = page.getByLabel('Include in Automations');
  await expect(automations).toBeEnabled();
  await expect(automations).not.toBeChecked();

  await page.goto(app('/templates/library/letter-notice'));
  await page.getByTestId('library-table').getByTestId('template-link').first().click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  await expect(page.getByLabel('Include in Automations')).toBeDisabled();
  await expect(page.getByTestId('automation-ineligible')).toHaveText(
    'This kind of template is started by hand, so automations cannot use it.',
  );
});

test('R3-R07: the invoice screen offers the payment starters', async ({ page }) => {
  await page.goto(app('/invoices/new'));
  await page.locator('[data-testid="use-template"][data-target="Notes to Client"]').click();
  const picker = page.getByTestId('template-picker');
  await expect(picker.getByRole('button', { name: 'Use Invoice Issued' })).toBeVisible();
});
