import { expect, test } from '@playwright/test';

// Firm Sign FS-R34 / FS-D03, the lead's #71 items 7 and 8 (mock mode, as an Owner): coming back
// from a request keeps the list's page and quick filter as well as its other filters, and each
// row shows its next valid action.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

test('the quick filter and the page survive opening a request and coming back', async ({
  page,
}) => {
  await page.goto(app('/firm-sign/requests'));
  const quick = page.getByRole('group', { name: 'Quick filters' });
  await quick.getByRole('button', { name: /^Awaiting signature/ }).click();
  await expect(quick.getByRole('button', { name: /^Awaiting signature/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const table = page.getByRole('table', { name: 'Signature requests' });
  await table.getByRole('row').nth(1).getByRole('link').first().click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+$/);
  await page.goBack();
  await expect(quick.getByRole('button', { name: /^Awaiting signature/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // The page: the mock's cursor is the row offset, so page 2 starts at the second row here.
  await quick.getByRole('button', { name: 'All', exact: true }).click();
  await page.evaluate(() => {
    const key = 'firmivra-esign-request-filters-page';
    const kept = JSON.parse(sessionStorage.getItem(key)!) as object;
    sessionStorage.setItem(key, JSON.stringify({ ...kept, cursors: [null, '1'] }));
  });
  await page.reload();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await table.getByRole('row').nth(1).getByRole('link').first().click();
  await expect(page).toHaveURL(/\/firm-sign\/requests\/[0-9a-f-]+$/);
  await page.goBack();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled();
  // A new search starts over at page 1 (and forgets the kept page).
  await page.reload();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search documents', exact: true }).fill('zzz-none');
  await expect(page.getByText('Page 2', { exact: true })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('firmivra-esign-request-filters-page')))
    .toContain('"cursors":[null]');
});

test('a kept page is not used for another list: a dashboard counter opens page 1', async ({
  page,
}) => {
  await page.goto(app('/firm-sign/requests'));
  await expect(page.getByRole('table', { name: 'Signature requests' })).toBeVisible();
  await page.evaluate(() => {
    const key = 'firmivra-esign-request-filters-page';
    const kept = JSON.parse(sessionStorage.getItem(key)!) as object;
    sessionStorage.setItem(key, JSON.stringify({ ...kept, cursors: [null, '1'] }));
  });
  await page.reload();
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible();
  await page.goto(app('/firm-sign'));
  await page
    .getByRole('link', { name: /Completed/ })
    .first()
    .click();
  await expect(page).toHaveURL(/status=COMPLETED/);
  await expect(page.getByLabel('Status', { exact: true })).toHaveValue('COMPLETED');
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeDisabled();
});

test('each row shows its next valid action', async ({ page }) => {
  await page.goto(app('/firm-sign/requests'));
  const table = page.getByRole('table', { name: 'Signature requests' });
  await expect(table.getByRole('columnheader', { name: 'Next Step' })).toBeVisible();
  const steps = table.getByTestId('row-next-step');
  await expect(steps.first()).toBeVisible();
  const labels = await steps.allInnerTexts();
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels)
    expect(['Continue preparing', 'Review for approval', 'Remind', 'Download', 'View']).toContain(
      label.trim(),
    );

  // Remind acts right in the row, as on the request's page.
  const remind = table.getByRole('button', { name: /^Remind: / }).first();
  await expect(remind).toBeVisible();
  await remind.click();
  await expect(table.getByTestId('row-next-done').first()).toHaveText('Reminder sent');

  // A draft continues preparing.
  await page
    .getByRole('group', { name: 'Quick filters' })
    .getByRole('button', { name: 'All', exact: true })
    .click();
  await page.getByLabel('Status').selectOption('DRAFT');
  const prep = table.getByRole('link', { name: 'Continue preparing' }).first();
  await expect(prep).toHaveAttribute('href', /\/firm-sign\/requests\/[0-9a-f-]+\/prepare$/);
});
