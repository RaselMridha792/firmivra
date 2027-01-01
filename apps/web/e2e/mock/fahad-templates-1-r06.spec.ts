import { expect, test } from '@playwright/test';

// Templates R3-R06: a Document Request template stands for one of the firm's request lists. The
// firm had no page to make one, so the editor showed an empty list and sent staff to "its
// module". Now a request list is set up right in the editor, chosen at once, and the saved
// template reads it back. Task and Intake point to their own pages. Mock mode, as an Owner.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/templates`;

test('a request list made in the editor is chosen, saved and read back', async ({ page }) => {
  await page.goto(`${base}/new?kind=document-request`);
  const panel = page.getByTestId('structure-panel');
  await panel.getByTestId('request-list-new').click();
  const setup = panel.getByTestId('request-list-setup');
  const save = setup.getByRole('button', { name: 'Save request list' });
  await expect(save).toBeDisabled();
  await setup.getByLabel('Request list name').fill('Rental property documents');
  await setup
    .getByLabel('Documents to request, one per line')
    .fill('Lease agreements\nProperty tax bill\nRepair receipts (optional)');
  await save.click();

  await expect(setup).toHaveCount(0);
  const list = panel.getByLabel('Requested documents');
  await expect(list.locator('option:checked')).toHaveText('Rental property documents');
  const steps = panel.getByTestId('structure-steps');
  await expect(steps).toContainText('Property tax bill');
  await expect(steps).toContainText('Repair receipts (optional)');

  await page.getByLabel('Template Name *').fill('Rental property request');
  await page
    .getByTestId('editor-main')
    .locator('[contenteditable="true"]')
    .fill('Please upload the documents below.');
  await page.getByTestId('save-draft').click();
  await page.waitForURL(/\/templates\/[^/]+\/edit$/);
  await expect(panel.getByLabel('Requested documents').locator('option:checked')).toHaveText(
    'Rental property documents',
  );
  await expect(panel.getByTestId('structure-steps')).toContainText('Lease agreements');
});
