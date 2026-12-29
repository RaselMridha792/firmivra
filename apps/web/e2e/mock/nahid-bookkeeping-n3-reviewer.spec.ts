import { expect, test } from '@playwright/test';

// Bookkeeping Review 3 (Flow-N3, report setup): who reviews the report is a required choice when
// it is set up, with the Choose Reviewer options (a member who may review this client's work, or
// for an Owner or Admin self-review or no review). The client's reviewer is chosen to start with.
// Mock mode, as an Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = `http://app.localhost:${port}`;
const GREEN = '0199c0f0-b100-7000-8000-000000000001';
const shots = 'e2e/screenshots/nahid-bookkeeping-n3';

test('Flow-N3: the report setup asks who reviews it, and the row shows the choice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${app}/bookkeeping/clients/${GREEN}?tab=reports`);
  const reports = page.getByTestId('reports-tab');
  await expect(reports).toBeVisible({ timeout: 60_000 });
  await reports.getByRole('button', { name: 'Generate Report' }).click();
  const setup = page.getByRole('dialog', { name: 'Generate Report' });
  await setup.getByLabel('Report').selectOption({ label: 'Trial Balance' });
  await setup.getByLabel('Due Date (optional)').fill('2031-04-01');
  await setup.getByLabel('Accounting basis').selectOption({ label: 'Cash' });

  const who = setup.getByLabel('Who reviews it');
  const add = setup.getByRole('button', { name: 'Add Report' });
  // The client's reviewer to start with; nothing chosen is refused.
  await expect(who.locator('option:checked')).toHaveText('Mock User');
  await expect(who.locator('option')).toContainText([
    'Choose…',
    'Self-review (I approve my own work)',
    'No review (approved when sent)',
  ]);
  await who.selectOption({ label: 'Choose…' });
  await expect(add).toBeDisabled();
  await who.selectOption({ label: 'No review (approved when sent)' });
  await expect(add).toBeEnabled();
  await page.screenshot({ path: `${shots}/setup-reviewer-1440.png` });
  await add.click();
  await expect(setup).toHaveCount(0);

  const row = reports.getByRole('row').filter({ hasText: 'Trial Balance' }).first();
  await expect(row.getByTestId('report-reviewer')).toHaveText('No review');
});
