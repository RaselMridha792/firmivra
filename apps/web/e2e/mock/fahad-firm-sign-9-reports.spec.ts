import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

// Firm Sign FS-N14 / FS-C03: the signing report shows the expiring-soon count beside volume,
// status, sender, pending signers, completion and delivery failures, and its CSV export adds up
// to the filtered totals on screen. Mock mode (mocks/esign-extras.ts).
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

const total = (page: import('@playwright/test').Page, label: string) =>
  page
    .getByTestId('report-totals')
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator('xpath=following-sibling::dd');

async function exported(page: import('@playwright/test').Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  return (await readFile(await (await download).path())).toString('utf8').split('\n');
}

test('the export matches the filtered report: its filters, a row per sender and the totals', async ({
  page,
}) => {
  await page.goto(app('/firm-sign/reports'));
  // The mock's requests were sent in early October 2026.
  await page.getByLabel('From', { exact: true }).fill('2026-09-01');
  await page.getByLabel('To', { exact: true }).fill('2026-10-31');
  const table = page.getByRole('table', { name: 'Activity by sender' });
  await expect(table.getByRole('columnheader', { name: 'Expiring soon' })).toBeVisible();
  await expect(total(page, 'Expiring soon')).toHaveText(/^\d+$/);
  const sent = Number(await total(page, 'Sent').textContent());
  const pending = Number(await total(page, 'Pending signers').textContent());
  expect(sent).toBeGreaterThan(0);

  let lines = await exported(page);
  expect(lines.slice(0, 3)).toEqual([
    'Sent between,2026-09-01 and 2026-10-31',
    'Status,Any',
    'Sender,Everyone',
  ]);
  expect(lines[4]).toContain('Expiring soon,Delivery failures,Declined,Expired,Voided');
  const all = lines.at(-1)!.split(',');
  expect(all[0]).toBe('All senders');
  expect([Number(all[1]), Number(all[6])]).toEqual([sent, pending]);
  // The sender rows add up to the All senders row.
  const senders = lines.slice(5, -1).map((l) => Number(l.split(',').at(-11)));
  expect(senders.reduce((a, b) => a + b, 0)).toBe(sent);

  // Filtered by status, the export says so and carries the filtered totals.
  await page.getByLabel('Status').selectOption('COMPLETED');
  await expect(total(page, 'Outstanding')).toHaveText('0');
  const completed = Number(await total(page, 'Sent').textContent());
  lines = await exported(page);
  expect(lines[1]).toBe('Status,Completed');
  expect(Number(lines.at(-1)!.split(',')[1])).toBe(completed);
});
