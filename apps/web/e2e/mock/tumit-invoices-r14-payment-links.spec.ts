import { expect, test } from '@playwright/test';

// Invoices Review 3 R14: client-only payment links. The Payment Link Generator gives the open
// invoice's address in the firm's portal and says only that client's login opens it. In the
// portal (mock client 1, Jamie Sample) another client's invoice link shows nothing of it, and a
// canceled invoice shows Canceled with no Pay Now. Mock data (mocks/invoices.ts): INV-2026-0104 is
// Acme Widgets LLC's open invoice, INV-2026-0090 is client 1's canceled one. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;

const ACME_OPEN = '0199b6e1-0000-7000-8000-000000000012';
const MINE_CANCELED = '0199b6e1-0000-7000-8000-000000000009';
const MINE_OPEN = '0199b6e1-0000-7000-8000-000000000001';

test.describe.configure({ timeout: 180_000 });

for (const width of [1440, 390]) {
  test(`the generator links an open invoice to its own client's portal login (${width} px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(app('/invoices/payment-links'));
    const invoice = page.getByRole('combobox', { name: 'Invoice', exact: true });
    await expect(invoice.locator('option', { hasText: 'INV-2026-0104' })).toHaveCount(1, {
      timeout: 60_000,
    });
    // Only open invoices with a balance: never a canceled or paid one.
    await expect(invoice.locator('option', { hasText: 'INV-2026-0090' })).toHaveCount(0);
    await invoice.selectOption({ label: 'INV-2026-0104 · Acme Widgets LLC (fake) · $200.00' });
    await expect(page.getByTestId('payment-link')).toHaveValue(
      new RegExp(`/lvp/invoices/${ACME_OPEN}$`),
    );
    await expect(page.getByTestId('payment-links')).toContainText(
      "Only Acme Widgets LLC (fake)'s portal login opens it; anyone else sees the sign-in page.",
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("another client's link shows nothing of that invoice", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(portal(`/lvp/invoices/${ACME_OPEN}`));
  await expect(page.getByTestId('page-not-found')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('main')).not.toContainText('INV-2026-0104');
  await expect(page.locator('main')).not.toContainText('Acme');
  await expect(page.locator('main')).not.toContainText('$200.00');
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);
});

test('a canceled link shows Canceled and offers no payment; an open one of mine offers Pay Now', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(portal(`/lvp/invoices/${MINE_CANCELED}`));
  await expect(page.getByRole('heading', { name: 'Invoice INV-2026-0090' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator('main')).toContainText('Canceled');
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0);

  await page.goto(portal(`/lvp/invoices/${MINE_OPEN}`));
  await expect(page.getByRole('heading', { name: /^Invoice INV-/ })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole('button', { name: /^Pay INV-.+ now$/ })).toBeVisible();
});
