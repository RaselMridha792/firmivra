import { expect, test } from '@playwright/test';

// FS-D05: Firm Sign dates follow the firm's saved zone (the mock firm: America/New_York), never
// the viewer's browser. The browser here is in Dhaka (UTC+6), so a late-evening New York instant
// falls on the next calendar day for the browser.
test.use({ timezoneId: 'Asia/Dhaka', locale: 'en-US' });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

/** The mock's declined request: its signer declined at 2026-08-30T00:00Z (8:00 PM EDT, Aug 29). */
const DECLINED = '0199b6e0-0000-7000-8000-000000000092';

test("FS-D05: a recipient card's date shows in the firm's zone, not the browser's", async ({
  page,
}) => {
  await page.goto(app(`/firm-sign/requests/${DECLINED}`));
  await expect(page.getByTestId('page-title')).toBeVisible();
  const card = page.getByTestId('recipient').first();
  // New York: Aug 29. The browser's own zone (Dhaka) would say Aug 30.
  await expect(card).toContainText('Declined Aug 29, 2026');
  await expect(card).not.toContainText('Aug 30, 2026');
});
