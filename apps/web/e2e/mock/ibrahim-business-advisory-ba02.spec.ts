import { expect, test } from '@playwright/test';

// Business Advisory Review 3 BA-02 (Reports and versions), in mock mode as the Owner
// (mocks/business-advisory.ts and mocks/reports.ts): a report opened from a client is filtered on
// that client and opens their plans in central Reports (the Advisory source); the plan list, the
// version history and the client's tab mark the version the client approved and the one pending
// their approval.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}/business-advisory`;
const FIRST = '0199c0f1-a200-7000-8000-000000000001';

test('BA-02: Reports opened from a client counts that client only, and opens their plans in Reports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`${base}/reports?client=${FIRST}`);
  const bar = page.getByTestId('ba-reports');
  await expect(bar.getByLabel('Client')).toHaveValue(FIRST, { timeout: 60_000 });
  await expect(page.getByTestId('report-client-context')).toContainText('only');
  const clientsRing = page.getByRole('region', { name: /Advisory Clients/ }).first();
  await expect(clientsRing).toContainText('1');
  await page.screenshot({
    path: test.info().outputPath('ba02-reports-client.png'),
    fullPage: true,
  });

  // All Clients widens the counts again.
  await bar.getByLabel('Client').selectOption('');
  await expect(page.getByTestId('report-client-context')).toContainText(
    'cover every advisory client',
  );
  await expect(page.getByTestId('advisory-client-in-reports')).toHaveCount(0);

  // The chosen client's plans in central Reports: the Advisory source, filtered on the client.
  await bar.getByLabel('Client').selectOption(FIRST);
  const name = (await bar.getByLabel('Client').locator('option:checked').textContent())!.trim();
  await page.getByTestId('advisory-client-in-reports').click();
  await expect(page).toHaveURL(/\/reports\/builder\?d=/, { timeout: 60_000 });
  await expect(page.getByRole('textbox', { name: /Report name/i })).toHaveValue(
    `Advisory Plans: ${name}`,
    { timeout: 60_000 },
  );
  await expect(page.getByText('Client Approval').first()).toBeVisible();
  await expect(page.locator('input[value="' + name + '"]').first()).toBeVisible();
});

test('BA-02: the plan list and version history mark the approved and the pending versions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(`${base}/plans`);
  const list = page.getByTestId('ba-plans');
  const growth = list.getByRole('row').filter({ hasText: 'Business Growth Plan' }).first();
  await expect(growth.getByTestId('version-approval')).toHaveText('Approved by client', {
    timeout: 60_000,
  });
  await growth.getByRole('button', { name: 'v1' }).click();
  const versions = page.getByTestId('plan-versions');
  await expect(versions.getByTestId('version-approval')).toHaveText('Approved by client');
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // A plan sent for the client's approval is pending: Modify, Submit for Review, then send.
  const ops = () => list.getByRole('row').filter({ hasText: 'Operations Efficiency Plan' });
  await list.getByRole('button', { name: 'Actions for Operations Efficiency Plan' }).click();
  await page.getByRole('menuitem', { name: 'Modify Plan' }).click();
  await page.getByTestId('confirm-action').click();
  await expect(page).toHaveURL(/\/plans\/[0-9a-f-]{36}\/edit/, { timeout: 60_000 });
  // Back to the list in the app (a full page load would start the mock data over).
  await page.getByRole('button', { name: 'Back to Business Advisory & Development' }).click();
  await page.getByRole('tab', { name: 'Business Plans' }).click({ timeout: 60_000 });
  await list.getByRole('button', { name: 'Actions for Operations Efficiency Plan' }).click({
    timeout: 60_000,
  });
  await page.getByRole('menuitem', { name: 'Submit for Review' }).click();
  await page.getByRole('button', { name: 'Change Status' }).click();
  await list.getByRole('button', { name: 'Actions for Operations Efficiency Plan' }).click();
  await page.getByRole('menuitem', { name: 'Send for Client Approval' }).click();
  await page.getByTestId('send-for-approval').click();
  await expect(ops().getByTestId('version-approval')).toHaveText('Pending client approval', {
    timeout: 30_000,
  });
  await page.screenshot({ path: test.info().outputPath('ba02-plans.png'), fullPage: true });
});
