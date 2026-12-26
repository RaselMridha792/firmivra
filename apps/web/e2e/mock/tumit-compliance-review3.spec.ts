import { expect, test } from '@playwright/test';

// Compliance & Deadlines Review 3 (firmivra-team #91, part 1) on mock data, as an Owner.
// The seeded "Annual Report" deadline (id ...020) is completed with confirmation CONF-1019.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const base = `http://app.localhost:${port}`;
const ANNUAL_REPORT = '0199c0f0-2d00-7000-8000-000000000020';

test('R06: a reopened deadline shows the filing record it kept, with its values', async ({
  page,
}) => {
  await page.goto(`${base}/compliance/${ANNUAL_REPORT}`);
  const dates = page.getByTestId('detail-dates');
  await expect(dates).toContainText('Confirmation');
  await expect(dates).toContainText('CONF-1019');
  await page.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByText('Deadline reopened.')).toBeVisible();
  await expect(dates).toContainText('Filed on (kept)');
  await expect(dates).toContainText('Confirmation (kept)');
  await expect(dates).toContainText('CONF-1019');
  await expect(page.getByTestId('detail-retained')).toContainText(
    'the filing record from the earlier completion was kept',
  );
  await expect(page.getByTestId('detail-retained')).toContainText('confirmation CONF-1019');
});
