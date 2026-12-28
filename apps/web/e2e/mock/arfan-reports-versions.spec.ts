import { expect, test } from '@playwright/test';

// Reports Review 3 row 14: a saved report's earlier definitions: preview what would change, and
// restore one on the same report. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Previews and restores an earlier definition on the same report', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/new-clients-month`);
  await page.getByTestId('report-actions').getByRole('button', { name: 'Save Report' }).click();
  await page.getByRole('dialog').getByLabel('Report name').fill('Versioned Clients');
  await page.getByRole('dialog').getByRole('button', { name: 'Save Report' }).click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop()!;

  // Change the grouping, through the builder; every step after stays in the app.
  await page.getByRole('link', { name: 'Edit Definition' }).click();
  const group = page.getByTestId('step-4').getByLabel('Group By');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Versioned Clients');
  const was = await group.locator('option:checked').innerText();
  await group.selectOption({ label: 'Status' });
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Reports', exact: true })
    .click();
  await page.getByRole('dialog', { name: 'Unsaved changes' }).getByTestId('unsaved-save').click();
  await page.waitForURL(/\/reports$/);
  await page
    .getByTestId('scheduled')
    .getByRole('link', { name: /View all/i })
    .click();
  await page.getByRole('tab', { name: 'Saved Reports' }).click();

  const open = async () => {
    await page.getByRole('button', { name: 'Actions for Versioned Clients' }).click();
    await page.getByRole('menuitem', { name: 'Version History' }).click();
    const dialog = page.getByRole('dialog', { name: 'Version History' });
    await expect(dialog.getByRole('list', { name: 'Versions' })).toBeVisible();
    return dialog;
  };
  let dialog = await open();
  let rows = dialog.getByRole('list', { name: 'Versions' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Version 2');
  await expect(rows.nth(0)).toContainText('Current');
  await expect(rows.nth(1)).toContainText(/Saved by Mock User on/);
  await dialog.getByRole('button', { name: 'Preview changes of version 1' }).click();
  const change = dialog.getByRole('list', { name: 'Changes' }).getByRole('listitem');
  await expect(change).toHaveCount(1);
  await expect(change).toContainText('Now: Status');
  await expect(change).toContainText(`After: ${was}`);
  await expect(dialog).toContainText('keeps its name, schedules and sharing');
  await page.screenshot({ path: test.info().outputPath('version-preview.png') });
  await dialog.getByRole('button', { name: 'Restore Version 1' }).click();
  await expect(
    page.getByText('Version 1 restored. Schedules and sharing are unchanged.'),
  ).toBeVisible();

  // The same report, with the restore as a version of its own.
  dialog = await open();
  rows = dialog.getByRole('list', { name: 'Versions' }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Restored from version 1');
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.locator(`a[href*="/reports/${id}"]`).first()).toBeVisible();
});
