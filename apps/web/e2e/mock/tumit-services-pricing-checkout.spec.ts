import { expect, test } from '@playwright/test';

// Issue #67, Services & Pricing Review 3, the three checkout rows after the first checkout PR:
// R9 (Test Checkout starts from Preview as Client; test orders have their own filter and their
// promotion uses are counted apart), R3/R10 (a placed order keeps its final pricing and status at
// its own address: a reload never makes a second order, and a $0 order always reads "Confirmed —
// no payment due") and R13 (a code that has not started or has expired says the date and the time
// in the firm's zone, and every refused code says what the client can do in this checkout). The
// portal's checkout API is served by route with the API's contract; the firm side runs on the
// catalog mock. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const PACKAGE = '0199c0e0-0f00-7000-8000-000000000001';
test.use({ viewport: { width: 1440, height: 1000 } });

test('R9: Test Checkout starts from Preview as Client, and test orders have their own filter and promo count', async ({
  page,
}) => {
  // Promotions: a test order's use of a code is shown apart from the real redemptions.
  await page.goto(app('/services-pricing/promotions'));
  const early = page.locator('tr', { hasText: 'Early Bird Tax Season' });
  await expect(early).toContainText('14 / 100', { timeout: 60_000 });
  await expect(early.getByTestId('promotion-test-uses')).toHaveText('+ 2 in test orders');
  await expect(
    early.locator('[aria-label="14 of 100 redemptions; 2 in test orders, not counted"]'),
  ).toBeVisible();
  await expect(
    page.locator('tr', { hasText: 'Payroll Switch Offer' }).getByTestId('promotion-test-uses'),
  ).toHaveCount(0);
  // The seeded all-client offer does not stack; end it so EARLY10 applies to the package.
  await page
    .locator('tr', { hasText: 'New Client Welcome' })
    .getByRole('button', { name: 'End New Client Welcome' })
    .click();
  await page.getByRole('link', { name: 'Package Builder', exact: true }).click();
  await page.locator(`a[href="/services-pricing/packages/${PACKAGE}"]`).first().click();

  const panel = page.getByTestId('test-checkout');
  await expect(panel).toContainText('Test mode', { timeout: 60_000 });
  const salesTab = panel.getByRole('tab', { name: /^Orders/ });
  const testTab = panel.getByRole('tab', { name: /^Test orders/ });
  // The normal list is sales only, and says where test orders are.
  await expect(salesTab).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByTestId('package-orders-empty')).toHaveText(
    'No orders yet. Test orders are never listed here; they are under Test orders.',
  );
  await expect(page.getByTestId('promo-uses-real')).toHaveText('0');
  await expect(page.getByTestId('promo-uses-test')).toHaveText('0');

  // Preview as Client carries a labeled Test Checkout.
  await page
    .getByTestId('detail-preview')
    .getByRole('button', { name: 'Preview as Client' })
    .click();
  const preview = page.getByRole('dialog', { name: 'Package Preview (Client View)' });
  await expect(preview.getByTestId('preview-test-checkout')).toContainText('Test mode');
  await expect(preview.getByTestId('preview-test-checkout')).toContainText(
    'No charge is made and the client is not told.',
  );
  await preview.getByTestId('preview-test-checkout-open').click();
  await expect(preview).toBeHidden();
  const dialog = page.getByRole('dialog', { name: 'Test Checkout' });
  await expect(dialog).toContainText(
    'Test mode: nothing here charges a card, makes an invoice or uses a promotion.',
  );
  await dialog.getByLabel('Order as client').selectOption({ label: 'Jamie Sample' });
  await dialog.getByLabel('Promo code').fill('early10');
  await dialog.getByTestId('test-apply-code').click();
  await expect(dialog.getByTestId('test-promo-state')).toHaveAttribute('data-state', 'APPLIES');
  await dialog.getByTestId('test-order-place').click();
  await expect(page.getByTestId('test-order-done')).toContainText(
    'No charge was made, nothing was sent to the client, and it is not counted in sales.',
  );
  await page.getByRole('button', { name: 'Done' }).click();

  // The test order is under its own filter, labeled, with the code it tried.
  await expect(testTab).toHaveAttribute('aria-selected', 'true');
  const list = panel.getByTestId('package-orders');
  await expect(list).toHaveAttribute('data-kind', 'TEST');
  await expect(list.getByTestId('package-order')).toHaveCount(1);
  await expect(list.getByTestId('package-order')).toContainText('Test');
  await expect(list.getByTestId('package-order')).toContainText('Jamie Sample');
  await expect(list.getByTestId('package-order')).toContainText('Code EARLY10 · Test, no charge');
  // Counted apart: no sale, no real promotion use; one test order with one test use.
  await expect(page.getByTestId('orders-real')).toHaveText('0 · $0.00');
  await expect(page.getByTestId('orders-test')).toHaveText(/^1 · \$/);
  await expect(page.getByTestId('promo-uses-real')).toHaveText('0');
  await expect(page.getByTestId('promo-uses-test')).toHaveText('1');
  // The sales list still holds no test order.
  await salesTab.click();
  await expect(panel.getByTestId('package-orders-empty')).toBeVisible();
  await expect(panel.getByTestId('package-order')).toHaveCount(0);
  await testTab.click();
  await expect(list.getByTestId('package-order')).toHaveCount(1);

  // The panel fits a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(list.getByTestId('package-order')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 1000 });

  // The promotion's real redemptions did not move (back to the catalog, without a reload).
  await page.goBack();
  await page.getByRole('link', { name: 'Discounts & Promotions', exact: true }).click();
  await expect(page.locator('tr', { hasText: 'Early Bird Tax Season' })).toContainText('14 / 100');
});
