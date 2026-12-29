import { expect, test } from '@playwright/test';

// Reports Review 3 R-N01: the library's Saved Reports filter by how a report is shared (Only Me,
// Selected People, Everyone), apart from whose it is. Synthetic data, mock mode.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/reports`;

test('Saved Reports filter by Only Me and Everyone, kept in the address (R-N01)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (const [name, who] of [
    ['Mine Alone', 'PRIVATE'],
    ['For Everyone', 'COMPANY'],
  ] as const) {
    await page.goto(`${base}/new-clients-month`);
    await page.getByTestId('report-actions').getByRole('button', { name: 'Save Report' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Report name').fill(name);
    await dialog.getByLabel('Who can open it').selectOption(who);
    await dialog.getByRole('button', { name: 'Save Report' }).click();
    await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  }
  await page.goto(`${base}/library?tab=saved`);
  const table = page.getByRole('table', { name: 'Saved reports' });
  const sharing = page.getByTestId('library-filters').getByLabel('Sharing', { exact: true });
  await expect(table).toContainText('Mine Alone');
  await expect(table).toContainText('For Everyone');

  await sharing.selectOption({ label: 'Only Me' });
  await expect(table).not.toContainText('For Everyone');
  await expect(table).toContainText('Mine Alone');
  await expect(page).toHaveURL(/sharing=PRIVATE/);

  await sharing.selectOption({ label: 'Everyone' });
  await expect(table).toContainText('For Everyone');
  await expect(table).not.toContainText('Mine Alone');

  // Beside the ownership filter, not instead of it; a reload keeps both.
  await page
    .getByTestId('library-filters')
    .getByLabel('Show', { exact: true })
    .selectOption('mine');
  await page.reload();
  await expect(sharing).toHaveValue('COMPANY');
  await expect(table).toContainText('For Everyone');
  await sharing.selectOption({ label: 'Selected People' });
  await expect(page.getByTestId('reports-library')).toContainText('No reports match these filters');

  // Another tab drops it, and nothing scrolls sideways on a phone.
  await page.getByRole('tab', { name: 'Recent Reports' }).click();
  await expect(page).not.toHaveURL(/sharing=/);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${base}/library?tab=saved&sharing=COMPANY`);
  await expect(sharing).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
