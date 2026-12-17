import { expect, test } from '@playwright/test';

// Automations Review 3 (Tumit, firmivra-team #81) in mock mode (playwright.mock.config.ts, as an
// Owner; the mock answers as the API): R06 a Partial run's details, R24 importing a template from
// a file, R25 log exports as CSV and PDF, R26 the log retention range. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/automations`;

test('R06: a Partial run opens, with what each action did and whether retrying is safe', async ({
  page,
}) => {
  await page.goto(`${base}/logs`);
  // The Failed tab over all time lists failed and Partial runs, so a Partial run is on its first
  // page however the seeded runs fall.
  await page
    .getByRole('tablist', { name: 'Activity' })
    .getByRole('tab', { name: 'Failed' })
    .click({ timeout: 60_000 });
  await page.getByRole('combobox', { name: 'Date range' }).selectOption({ label: 'All Time' });
  const row = page.getByRole('row').filter({ hasText: 'Partial' }).first();
  await row.getByRole('button', { name: /^View / }).click();
  const details = page.getByTestId('log-details');
  await expect(details.getByText('Partial', { exact: true }).first()).toBeVisible();
  await expect(details.getByTestId('run-action-counts')).toContainText(/succeeded, 1 failed\.$/);
  await expect(
    details.getByTestId('action-retry').filter({ hasText: 'Safe to retry' }),
  ).toHaveCount(1);
  await expect(
    details.getByTestId('action-retry').filter({ hasText: 'Done: Re-run never repeats it.' }),
  ).not.toHaveCount(0);
  await expect(details.getByTestId('rerun')).toBeVisible();
});

test('R24: a template file is read and checked like pasted text, and never turns a rule on', async ({
  page,
}) => {
  await page.goto(`${base}/templates`);
  await page.getByRole('button', { name: 'Export Payroll Tax Filing Workflow' }).click();
  const exported = JSON.parse(await page.getByTestId('exported').locator('pre').innerText());
  await expect(page.getByTestId('download-exported')).toBeVisible();
  await page.getByRole('button', { name: 'Import Template' }).click();
  const dialog = page.getByTestId('import-form');
  await expect(dialog).toContainText('It never turns a rule on');
  const upload = async (name: string, body: string) =>
    dialog.getByTestId('import-file').setInputFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(body),
    });
  const importButton = page.getByRole('button', { name: 'Import', exact: true });
  const problem = dialog.getByTestId('import-error');
  // Not JSON, another file's JSON, and another version: each says why.
  await upload('notes.json', 'not a template');
  await importButton.click();
  await expect(problem).toHaveText(
    'This is not a template file: it is not the text Firmivra exports.',
  );
  await upload('other.json', JSON.stringify({ hello: 'world' }));
  await importButton.click();
  await expect(problem).toContainText('This is not a Firmivra automation template.');
  await upload('newer.json', JSON.stringify({ ...exported, schemaVersion: 2 }));
  await importButton.click();
  await expect(problem).toContainText('another version of Firmivra (version 2)');
  // The exported file itself imports, as a template only.
  exported.template.name = 'Imported from a file';
  await upload('firmivra-automation-template.json', JSON.stringify(exported));
  await expect(dialog.getByTestId('import-file-name')).toHaveText(
    'Read from firmivra-automation-template.json.',
  );
  await expect(dialog.getByLabel('Template file')).toHaveValue(/Imported from a file/);
  await importButton.click();
  await expect(page.getByText('Imported from a file imported.')).toBeVisible();
  await expect(page.getByTestId('template-table')).toContainText('Imported from a file');
});

test('R25: the logs download as CSV and as PDF, for the runs as filtered', async ({ page }) => {
  await page.goto(`${base}/logs`);
  await page
    .getByRole('tab', { name: /Failed/ })
    .first()
    .click();
  const csv = page.waitForEvent('download');
  await page.getByTestId('export-logs').click();
  const file = await csv;
  expect(file.suggestedFilename()).toBe('automation-logs.csv');
  const text = (await file.createReadStream())
    .toArray()
    .then((parts) => Buffer.concat(parts as Buffer[]).toString('utf8'));
  const lines = (await text).split('\r\n');
  expect(lines[0]).toBe('"Rule","Status","Client","Run ID"');
  expect(lines.slice(1).every((l) => /"(Failed|Partial)"/.test(l))).toBe(true);
  await expect(page.getByText(/automation-logs\.csv: \d+ runs? exported\./)).toBeVisible();
  const pdf = page.waitForEvent('download');
  await page.getByTestId('export-logs-pdf').click();
  expect((await pdf).suggestedFilename()).toBe('automation-logs.pdf');
  await expect(page.getByText(/automation-logs\.pdf: \d+ runs? exported\./)).toBeVisible();
});

test('R26: log retention takes 90 to 3,650 days, as the database does', async ({ page }) => {
  await page.goto(`${base}/logs`);
  await page.getByRole('button', { name: 'View Automation Settings' }).click();
  const days = page.getByLabel('Keep logs (days)');
  const save = page.getByRole('button', { name: 'Save Settings' });
  await expect(page.getByText('Between 90 and 3,650 days.')).toBeVisible();
  for (const bad of ['29', '89', '3651', '']) {
    await days.fill(bad);
    await expect(save).toBeDisabled();
    await expect(page.getByText('Enter a whole number of days from 90 to 3,650.')).toBeVisible();
  }
  await days.fill('90');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
});
