import { expect, test } from '@playwright/test';

// Clients Review 3 (the lead's Documents note): a client's document dates are the firm's days, not
// the device's. The mock firm is in America/New_York; this browser is in UTC+14, where the mock's
// W-2 (uploaded Sep 11, 2026 at 15:00 UTC, 11 AM in New York) would read Sep 12. Synthetic data.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const docs = `http://app.localhost:${port}/clients/0199b6a1-0000-7000-8000-000000000001/documents`;

test.use({ timezoneId: 'Pacific/Kiritimati' });
test.describe.configure({ timeout: 180_000 });

test("document dates are the firm's day whatever the device's time zone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(docs);
  const row = page.getByRole('row').filter({ hasText: 'W-2_2025.pdf' }).first();
  await expect(row).toContainText('Sep 11, 2026', { timeout: 60_000 });
  await expect(row).not.toContainText('Sep 12, 2026');
});
