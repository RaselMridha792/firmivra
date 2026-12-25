import { expect, test, type Page } from '@playwright/test';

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
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const PACKAGE = '0199c0e0-0f00-7000-8000-000000000001';
const RUSH = '0199c0e0-0e10-7000-8000-000000000091';
const INVOICE = '0199c0e0-0b00-7000-8000-000000000071';
const BASE = 120_000;
const ZONE = 'America/New_York';
const ADD_ONS = [
  { id: RUSH, name: 'Rush filing', description: 'Filed in 3 days.', priceCents: 7_500 },
];
test.use({ viewport: { width: 1440, height: 1000 } });

/** The states a code can be in, as the API names them, with the exact start or end it sends. */
const CODES: Record<
  string,
  { result: string; percent?: number; startsAt?: string; endsAt?: string }
> = {
  SAVE10: { result: 'APPLIES', percent: 10 },
  FREE100: { result: 'APPLIES', percent: 100 },
  DRAFT10: { result: 'NOT_ACTIVE' },
  // 10:30 AM in New York on Jan 15.
  SOON10: { result: 'NOT_STARTED', startsAt: '2099-01-15T15:30:00.000Z' },
  // 11:59 PM in New York on Jan 31: already Feb 1 in UTC, so the firm's zone decides the day.
  OLD10: { result: 'EXPIRED', endsAt: '2026-02-01T04:59:00.000Z' },
  OTHER10: { result: 'WRONG_PACKAGE' },
  MAXED10: { result: 'USAGE_LIMIT_REACHED' },
  STACK10: { result: 'DOES_NOT_STACK' },
};

type Choice = { addOnIds?: string[]; promoCode?: string | null; idempotencyKey?: string };
type Order = { id: string; status: string; paidAt: string | null } & Record<string, unknown>;

function quoteFor(body: Choice) {
  const addOns = ADD_ONS.filter((a) => body.addOnIds?.includes(a.id)).map(
    ({ id, name, priceCents }) => ({ id, name, priceCents }),
  );
  const subtotalCents = BASE + addOns.reduce((sum, a) => sum + a.priceCents, 0);
  const code = body.promoCode ?? null;
  const known = code ? CODES[code] : undefined;
  const result = code ? (known?.result ?? 'UNKNOWN_CODE') : null;
  const off = result === 'APPLIES' ? Math.round((BASE * (known?.percent ?? 0)) / 100) : 0;
  const taxCents = Math.round(((subtotalCents - off) * 800) / 10_000);
  return {
    packageId: PACKAGE,
    packageName: 'Small Business Tax Bundle (fake)',
    baseCents: BASE,
    addOns,
    subtotalCents,
    discounts: off ? [{ kind: 'PROMOTION', name: `Promo code ${code}`, code, cents: off }] : [],
    discountCents: off,
    taxRateBps: 800,
    taxableCents: subtotalCents,
    taxCents,
    totalCents: subtotalCents - off + taxCents,
    promo: code
      ? {
          code,
          result,
          promotion: known
            ? {
                id: '0199c0e0-0d00-7000-8000-000000000001',
                name: code,
                startsOn: known.startsAt?.slice(0, 10) ?? null,
                endsOn: known.endsAt?.slice(0, 10) ?? null,
                eligibility: 'ALL_CLIENTS',
                usageLimit: null,
                startsAt: known.startsAt ?? null,
                endsAt: known.endsAt ?? null,
              }
            : null,
          timeZone: ZONE,
          priceCents: BASE,
          discountCents: result === 'APPLIES' ? off : null,
          conflict:
            result === 'DOES_NOT_STACK'
              ? { id: '0199c0e0-0d00-7000-8000-000000000002', name: 'another discount' }
              : null,
          scope: [],
        }
      : null,
    paymentRequired: subtotalCents - off + taxCents > 0,
  };
}

/** Serves the public package, the checkout API and the client's own orders. */
async function serveCheckout(page: Page) {
  const placed: Choice[] = [];
  const orders = new Map<string, Order>();
  const reads: string[] = [];
  await page.route(`**/api/v1/portal/lvp/packages/${PACKAGE}`, (route) =>
    route.fulfill({
      json: {
        id: PACKAGE,
        state: 'LIVE',
        details: {
          name: 'Small Business Tax Bundle (fake)',
          shortDescription: 'Essential tax and compliance services for new businesses.',
          category: 'Business Tax',
          packagePriceCents: BASE,
          savingsCents: 30_000,
          included: [{ name: 'Business tax return' }, { name: 'Quarterly estimates' }],
          notIncluded: [],
          bookingTypeId: null,
          addOns: ADD_ONS,
        },
      },
    }),
  );
  await page.route(`**/api/v1/portal/lvp/me/packages/${PACKAGE}/checkout/quote`, (route) =>
    route.fulfill({ json: quoteFor(route.request().postDataJSON() as Choice) }),
  );
  await page.route(`**/api/v1/portal/lvp/me/packages/${PACKAGE}/orders`, async (route) => {
    const body = route.request().postDataJSON() as Choice;
    placed.push(body);
    const q = quoteFor(body);
    const key = body.idempotencyKey ?? '';
    const existing = [...orders.values()].find((o) => o['key'] === key);
    if (existing) return route.fulfill({ json: existing });
    const paid = q.totalCents === 0;
    const order: Order = {
      id: `0199c0e0-0c00-7000-8000-${String(orders.size + 1).padStart(12, '0')}`,
      packageId: PACKAGE,
      packageName: q.packageName,
      addOns: q.addOns.map((a) => ({ name: a.name, priceCents: a.priceCents })),
      subtotalCents: q.subtotalCents,
      discountCents: q.discountCents,
      discountReason: q.discounts[0]?.name ?? null,
      taxCents: q.taxCents,
      totalCents: q.totalCents,
      status: paid ? 'PAID' : 'AWAITING_PAYMENT',
      isTest: false,
      // A $0 order's invoice is the firm's own record: the client's order never names it.
      invoiceId: paid ? null : INVOICE,
      invoiceNumber: paid ? null : 'INV-2026-0042',
      createdAt: '2026-12-22T10:00:00.000Z',
      paidAt: paid ? '2026-12-22T10:00:00.000Z' : null,
    };
    orders.set(order.id, { ...order, key });
    return route.fulfill({ json: order });
  });
  await page.route('**/api/v1/portal/lvp/me/package-orders/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    reads.push(id);
    const found = orders.get(id);
    if (!found) {
      return route.fulfill({
        status: 404,
        json: { error: { code: 'NOT_FOUND', message: 'Not found' } },
      });
    }
    const { key: _key, ...order } = found;
    return route.fulfill({ json: order });
  });
  return { placed, orders, reads };
}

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

test('R3/R10: a $0 order keeps "Confirmed — no payment due" and its final pricing after a reload', async ({
  page,
}) => {
  const { placed, orders, reads } = await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await page.getByLabel('Promo code (optional)').fill('FREE100', { timeout: 60_000 });
  await page.getByTestId('checkout-apply-code').click();
  await expect(page.getByTestId('checkout-no-card')).toBeVisible();
  await page.getByTestId('checkout-place').click();

  const done = page.getByTestId('checkout-placed');
  const check = async () => {
    await expect(done.getByRole('heading', { name: 'Order Confirmed' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(done.getByTestId('order-status')).toHaveText('Confirmed — no payment due');
    // The final pricing: base, subtotal, the full discount, tax and the $0 total.
    await expect(done.getByTestId('order-base')).toContainText('$1,200.00');
    await expect(done.getByTestId('order-subtotal')).toContainText('$1,200.00');
    await expect(done.getByTestId('order-discount')).toContainText('Discount: Promo code FREE100');
    await expect(done.getByTestId('order-discount')).toContainText('−$1,200.00');
    await expect(done.getByTestId('order-tax')).toContainText('$0.00');
    await expect(done.getByTestId('order-total')).toContainText('$0.00');
    await expect(done).not.toContainText(/cancel/i);
    await expect(done).not.toContainText('INV-');
    await expect(done.getByRole('link', { name: 'Pay the Invoice' })).toHaveCount(0);
  };
  await check();
  const [order] = [...orders.values()];
  // The order has its own address, which the confirmation email opens too.
  await expect(page).toHaveURL(portal(`/lvp/packages/${PACKAGE}/checkout?order=${order!.id}`));

  // A reload shows the same order, read from the API: no second order is placed.
  await page.reload();
  await check();
  expect(reads).toContain(order!.id);
  expect(placed).toHaveLength(1);
  expect(orders.size).toBe(1);
  await expect(page.getByTestId('checkout-place')).toHaveCount(0);

  // 390 px: nothing runs off the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('R3/R10: an order with something to pay shows its final pricing and follows its invoice', async ({
  page,
}) => {
  const { placed, orders } = await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await page.getByLabel('Rush filing').check({ timeout: 60_000 });
  await page.getByLabel('Promo code (optional)').fill('SAVE10');
  await page.getByTestId('checkout-apply-code').click();
  await expect(page.getByTestId('total-total')).toContainText('$1,247.40');
  await page.getByTestId('checkout-place').click();

  const done = page.getByTestId('checkout-placed');
  await expect(done.getByRole('heading', { name: 'Order Placed' })).toBeVisible();
  await expect(done.getByTestId('order-status')).toHaveText('Awaiting payment');
  await expect(done.getByTestId('order-base')).toContainText('$1,200.00');
  await expect(done.getByTestId('order-add-on')).toContainText('Add-on: Rush filing');
  await expect(done.getByTestId('order-add-on')).toContainText('$75.00');
  await expect(done.getByTestId('order-subtotal')).toContainText('$1,275.00');
  await expect(done.getByTestId('order-discount')).toContainText('Discount: Promo code SAVE10');
  await expect(done.getByTestId('order-discount')).toContainText('−$120.00');
  await expect(done.getByTestId('order-tax')).toContainText('$92.40');
  await expect(done.getByTestId('order-total')).toContainText('$1,247.40');
  await expect(done.getByRole('link', { name: 'Pay the Invoice' })).toHaveAttribute(
    'href',
    `/lvp/invoices/${INVOICE}`,
  );
  const [order] = [...orders.values()];

  // Once its invoice is paid, the same address reads Paid and offers nothing more to pay.
  order!.status = 'PAID';
  order!.paidAt = '2026-12-22T11:00:00.000Z';
  await page.reload();
  await expect(done.getByTestId('order-status')).toHaveText('Paid', { timeout: 60_000 });
  await expect(done).toContainText('Invoice INV-2026-0042 for $1,247.40 is paid.');
  await expect(done.getByTestId('order-total')).toContainText('$1,247.40');
  await expect(done.getByRole('link', { name: 'Pay the Invoice' })).toHaveCount(0);

  // An order whose invoice the firm canceled says so, and never asks for payment.
  order!.status = 'CANCELLED';
  order!.paidAt = null;
  await page.reload();
  await expect(done.getByRole('heading', { name: 'Order Canceled' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(done.getByTestId('order-status')).toHaveText('Canceled');
  await expect(done.getByRole('link', { name: 'Pay the Invoice' })).toHaveCount(0);
  expect(placed).toHaveLength(1);

  // Someone else's order, or one that does not exist, is not shown.
  await page.goto(
    portal(`/lvp/packages/${PACKAGE}/checkout?order=0199c0e0-0c00-7000-8000-00000000ffff`),
  );
  await expect(page.getByTestId('checkout-order-error')).toHaveText(
    'This order is not available. Check the link, or contact the firm.',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('checkout-placed')).toHaveCount(0);
});

test('R13: a refused code says when it starts or ended in the firm zone and what to do in this checkout', async ({
  page,
}) => {
  const { placed } = await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await page.getByLabel('Rush filing').check({ timeout: 60_000 });
  const code = page.getByLabel('Promo code (optional)');
  const state = page.getByTestId('checkout-promo-state');
  const states: [string, string, string][] = [
    ['NOPE99', 'UNKNOWN_CODE', 'No promotion uses this code. Check the spelling'],
    ['DRAFT10', 'NOT_ACTIVE', '"DRAFT10" is not active.'],
    // The date and the time, in the firm's zone, with the zone named.
    [
      'SOON10',
      'NOT_STARTED',
      '"SOON10" has not started yet; it starts on Jan 15, 2099, 10:30 AM EST. Try again after it starts',
    ],
    // Feb 1 in UTC, Jan 31 for the firm: the firm's day is the one shown.
    ['OLD10', 'EXPIRED', '"OLD10" has expired; it ended on Jan 31, 2026, 11:59 PM EST.'],
    ['OTHER10', 'WRONG_PACKAGE', '"OTHER10" is for other packages.'],
    ['MAXED10', 'USAGE_LIMIT_REACHED', '"MAXED10" has reached its usage limit.'],
    ['STACK10', 'DOES_NOT_STACK', '"STACK10" cannot combine with "another discount"'],
  ];
  for (const [typed, result, words] of states) {
    await code.fill(typed);
    await page.getByTestId('checkout-apply-code').click();
    await expect(state, result).toHaveAttribute('data-state', result);
    await expect(state, result).toContainText(words);
    // What the client can do here, whatever the state, and that nothing they entered is lost.
    await expect(state, result).toContainText(
      'You can also place the order without the code, at the regular price. Your add-ons and the code you typed are kept.',
    );
    await expect(code, result).toHaveValue(typed);
    await expect(page.getByLabel('Rush filing'), result).toBeChecked();
    await expect(page.getByTestId('total-discount'), result).toHaveCount(0);
    await expect(page.getByTestId('total-total'), result).toContainText('$1,377.00');
  }
  expect(placed).toHaveLength(0);

  // Doing what the message says: without the code the order goes through at the regular price.
  await page.getByTestId('checkout-remove-code').click();
  await expect(state).toHaveCount(0);
  await page.getByTestId('checkout-place').click();
  await expect(page.getByTestId('checkout-placed').getByTestId('order-total')).toContainText(
    '$1,377.00',
  );
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ addOnIds: [RUSH], promoCode: null });
});
