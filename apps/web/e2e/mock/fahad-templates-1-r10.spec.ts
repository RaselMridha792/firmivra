import { expect, test } from '@playwright/test';

// R3-R10: sent history and dependencies. Restoring an older version of a template an active
// automation uses changes what that automation sends, so it asks first: Keep Current Version
// changes nothing, Restore Anyway makes the older text a new version. The editor shows each
// version with who saved it and when. Mock API, synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const library = `http://app.localhost:${port}/templates/library/email`;
test.use({ viewport: { width: 1440, height: 1000 } });

test('R3-R10: a rollback that changes what an automation sends asks first', async ({ page }) => {
  await page.goto(library);
  await page.getByRole('link', { name: 'Tax Season Reminder (2026)', exact: true }).first().click();
  await expect(page.getByTestId('template-editor')).toBeVisible();
  const original = 'It’s almost tax season – let’s get prepared!';
  await expect(page.getByLabel('Subject Line')).toHaveValue(original);

  // A change of text: the automation warning, then version 2.
  await page.getByLabel('Subject Line').fill('A new subject (test)');
  await page.getByTestId('save-template').click();
  await page.getByRole('button', { name: 'Save Anyway' }).click();
  const versions = page.getByTestId('versions');
  await expect(versions).toContainText('Version 2');

  // Back to version 1: asked first; keeping the current one changes nothing.
  await page.getByRole('button', { name: /Restore version 1/ }).click();
  const warning = page.getByTestId('restore-automation-warning');
  await expect(warning).toContainText('1 active automation uses this template.');
  await expect(warning).toContainText(
    'Restoring an older version changes what those automations send.',
  );
  await page.getByRole('button', { name: 'Keep Current Version' }).click();
  await expect(warning).toHaveCount(0);
  await expect(page.getByLabel('Subject Line')).toHaveValue('A new subject (test)');
  await expect(versions).not.toContainText('Version 3');

  // Restore Anyway: the older text comes back as a new version; nothing is lost.
  await page.getByRole('button', { name: /Restore version 1/ }).click();
  await page.getByRole('button', { name: 'Restore Anyway' }).click();
  await expect(page.getByText('Version 1 restored as a new version.')).toBeVisible();
  await expect(page.getByLabel('Subject Line')).toHaveValue(original);
  await expect(versions).toContainText('Version 3');
  await expect(versions).toContainText('Version 2');
});
