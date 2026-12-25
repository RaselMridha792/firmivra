import { expect, test, type Page } from '@playwright/test';

// Issue #67, Services & Pricing Review 3: package checkout (R9, R3/R10, R13). The client's
// checkout in the portal: the totals (base, add-ons, discounts, tax on the taxable part, total), a
// $0 order with no card and no second order that reads "Confirmed — no payment due", and every
// promo code state explained (a code for new clients too) with the entered data kept. The
// firm's Test Checkout on a package: labeled, no charge, counted apart. The portal's checkout API
// is served by route with the API's contract; the firm side runs on the catalog mock. Synthetic
// data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const PACKAGE = '0199c0e0-0f00-7000-8000-000000000001';
const RUSH = '0199c0e0-0e10-7000-8000-000000000091';
const REVIEW = '0199c0e0-0e10-7000-8000-000000000092';
const INVOICE = '0199c0e0-0b00-7000-8000-000000000071';
const BASE = 120_000;
const ADD_ONS = [
  { id: RUSH, name: 'Rush filing', description: 'Filed in 3 days.', priceCents: 7_500 },
  { id: REVIEW, name: 'Extra review', description: null, priceCents: 2_500 },
];
test.use({ viewport: { width: 1440, height: 1000 } });

/** The states a code can be in, as the API names them (R13). */
const CODES: Record<
  string,
  { result: string; percent?: number; startsOn?: string; endsOn?: string }
> = {
  SAVE10: { result: 'APPLIES', percent: 10 },
  FREE100: { result: 'APPLIES', percent: 100 },
  DRAFT10: { result: 'NOT_ACTIVE' },
  SOON10: { result: 'NOT_STARTED', startsOn: '2099-01-15' },
  OLD10: { result: 'EXPIRED', endsOn: '2026-01-31' },
  OTHER10: { result: 'WRONG_PACKAGE' },
  MAXED10: { result: 'USAGE_LIMIT_REACHED' },
  STACK10: { result: 'DOES_NOT_STACK' },
  // The lead's rule, Dec 23: the API decides who is new; the client reads why the code is refused.
  WELCOME10: { result: 'NEW_CLIENTS_ONLY' },
  LOYAL10: { result: 'EXISTING_CLIENTS_ONLY' },
};

type Choice = { addOnIds?: string[]; promoCode?: string | null; idempotencyKey?: string };

/** The part of the package's price that is taxed (all of it unless a test sets a mixed package). */
let taxableBase = BASE;
test.beforeEach(() => {
  taxableBase = BASE;
});

function quoteFor(body: Choice) {
  const addOns = ADD_ONS.filter((a) => body.addOnIds?.includes(a.id)).map(
    ({ id, name, priceCents }) => ({ id, name, priceCents }),
  );
  const subtotalCents = BASE + addOns.reduce((sum, a) => sum + a.priceCents, 0);
  const code = body.promoCode ?? null;
  const known = code ? CODES[code] : undefined;
  const result = code ? (known?.result ?? 'UNKNOWN_CODE') : null;
  const off = result === 'APPLIES' ? Math.round((BASE * (known?.percent ?? 0)) / 100) : 0;
  // As the API: add-ons taxed with an all-taxable package, and the discount's share comes off.
  const taxableCents = taxableBase + (taxableBase === BASE ? subtotalCents - BASE : 0);
  const taxCents = Math.round(
    (taxableCents * (subtotalCents - off) * 800) / (subtotalCents * 10_000),
  );
  return {
    packageId: PACKAGE,
    packageName: 'Small Business Tax Bundle (fake)',
    baseCents: BASE,
    addOns,
    subtotalCents,
    discounts: off ? [{ kind: 'PROMOTION', name: `Promo code ${code}`, code, cents: off }] : [],
    discountCents: off,
    taxRateBps: 800,
    taxableCents,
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
                startsOn: known.startsOn ?? null,
                endsOn: known.endsOn ?? null,
                eligibility: 'ALL_CLIENTS',
                usageLimit: null,
              }
            : null,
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

/** Serves the public package and the checkout API; returns the order requests it received. */
async function serveCheckout(page: Page) {
  const placed: Choice[] = [];
  const orders = new Map<string, object>();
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
    // One order per key, as the API: the same key answers with the same order.
    if (!orders.has(key)) {
      const paid = q.totalCents === 0;
      orders.set(key, {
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
      });
    }
    // Slow enough for a second click to arrive while the first is still on its way.
    await new Promise((done) => setTimeout(done, 400));
    await route.fulfill({ json: orders.get(key) });
  });
  return { placed, orders };
}

const total = (page: Page, row: string) => page.getByTestId(`total-${row}`);

test('R3/R10: the package page offers Buy, and checkout shows base, add-ons, discount, tax and total', async ({
  page,
}) => {
  const { placed } = await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}`));
  const buy = page.getByTestId('package-buy');
  await expect(buy).toHaveText(/Buy This Package/, { timeout: 60_000 });
  await expect(buy).toHaveAttribute('href', `/lvp/packages/${PACKAGE}/checkout`);
  // Asking the firm stays possible beside it.
  await expect(page.getByRole('link', { name: 'Ask About This Package' })).toBeVisible();
  await buy.click();

  const checkout = page.getByTestId('package-checkout');
  await expect(checkout.getByRole('heading', { name: 'Checkout' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId('checkout-package')).toHaveText('Small Business Tax Bundle (fake)');
  await expect(total(page, 'base')).toContainText('$1,200.00');
  await expect(total(page, 'add-on')).toHaveCount(0);
  await expect(total(page, 'subtotal')).toContainText('$1,200.00');
  await expect(total(page, 'tax')).toContainText('Tax (8%)');
  await expect(total(page, 'tax')).toContainText('$96.00');
  // Everything is taxed: no note about a taxable part.
  await expect(page.getByTestId('total-taxable')).toHaveCount(0);
  await expect(total(page, 'total')).toContainText('$1,296.00');

  await page.getByLabel('Rush filing').check();
  await expect(total(page, 'add-on')).toContainText('Add-on: Rush filing');
  await expect(total(page, 'add-on')).toContainText('$75.00');
  await expect(total(page, 'subtotal')).toContainText('$1,275.00');

  await page.getByLabel('Promo code (optional)').fill('save10');
  await page.getByTestId('checkout-apply-code').click();
  await expect(page.getByTestId('checkout-promo-state')).toHaveAttribute('data-state', 'APPLIES');
  await expect(page.getByTestId('checkout-promo-state')).toContainText(
    'Applies: $120.00 off $1,200.00 with "SAVE10".',
  );
  await expect(total(page, 'discount')).toContainText('Discount: Promo code SAVE10');
  await expect(total(page, 'discount')).toContainText('−$120.00');
  await expect(total(page, 'tax')).toContainText('$92.40');
  await expect(total(page, 'total')).toContainText('$1,247.40');
  // Something to pay: the invoice is paid on the next page, nothing is charged here.
  await expect(page.getByTestId('checkout-next')).toContainText('nothing is charged here');
  await expect(page.getByTestId('checkout-no-card')).toHaveCount(0);

  await page.getByTestId('checkout-place').click();
  const done = page.getByTestId('checkout-placed');
  await expect(done.getByRole('heading', { name: 'Order Placed' })).toBeVisible();
  await expect(done).toContainText('Pay invoice INV-2026-0042 for $1,247.40');
  await expect(done.getByRole('link', { name: 'Pay the Invoice' })).toHaveAttribute(
    'href',
    `/lvp/invoices/${INVOICE}`,
  );
  // The request carries the choice and a key, never a price.
  expect(placed).toHaveLength(1);
  expect(Object.keys(placed[0]!).sort()).toEqual(['addOnIds', 'idempotencyKey', 'promoCode']);
  expect(placed[0]).toMatchObject({ addOnIds: [RUSH], promoCode: 'SAVE10' });
});

test('R3/R10: a $0 order needs no card and a second click makes no second order', async ({
  page,
}) => {
  const { placed, orders } = await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await page.getByLabel('Promo code (optional)').fill('FREE100');
  await page.getByTestId('checkout-apply-code').click();
  await expect(total(page, 'discount')).toContainText('−$1,200.00', { timeout: 60_000 });
  await expect(total(page, 'tax')).toContainText('$0.00');
  await expect(total(page, 'total')).toContainText('$0.00');
  await expect(page.getByTestId('checkout-no-card')).toHaveText(
    'Nothing to pay. No card is needed: place the order to complete it.',
  );
  await expect(page.getByTestId('checkout-next')).toHaveCount(0);

  const place = page.getByTestId('checkout-place');
  await expect(place).toHaveText('Complete $0 Order');
  // Two clicks in a row: the button is busy after the first, and the key is the same anyway.
  await place.dblclick();
  const done = page.getByTestId('checkout-placed');
  await expect(done.getByRole('heading', { name: 'Order Confirmed' })).toBeVisible();
  // The lead's wording (Dec 23): never "Canceled", never an invoice to open.
  await expect(done.getByTestId('order-status')).toHaveText('Confirmed — no payment due');
  await expect(done).toContainText('there was nothing to pay and no card was needed');
  await expect(done).not.toContainText(/cancel/i);
  await expect(done).not.toContainText('INV-');
  await expect(done.getByRole('link', { name: 'Pay the Invoice' })).toHaveCount(0);
  await expect(done.getByRole('link', { name: 'Go to My Services' })).toBeVisible();
  expect(new Set(placed.map((p) => p.idempotencyKey)).size).toBe(1);
  expect(orders.size).toBe(1);
});

test('R13: each promo state is named with what to do, and the code and add-ons are kept', async ({
  page,
}) => {
  const { placed } = await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await page.getByLabel('Rush filing').check({ timeout: 60_000 });
  const code = page.getByLabel('Promo code (optional)');
  const state = page.getByTestId('checkout-promo-state');
  const states: [string, string, string][] = [
    ['NOPE99', 'UNKNOWN_CODE', 'No promotion uses this code. Check the spelling or ask the firm'],
    ['DRAFT10', 'NOT_ACTIVE', '"DRAFT10" is not active. Ask the firm'],
    ['SOON10', 'NOT_STARTED', '"SOON10" has not started yet; it starts on Jan 15, 2099. Try again'],
    ['OLD10', 'EXPIRED', '"OLD10" has expired; it ended on Jan 31, 2026. Ask the firm'],
    ['OTHER10', 'WRONG_PACKAGE', '"OTHER10" is for other packages. Choose an eligible package'],
    ['MAXED10', 'USAGE_LIMIT_REACHED', '"MAXED10" has reached its usage limit. Ask the firm'],
    ['STACK10', 'DOES_NOT_STACK', '"STACK10" cannot combine with "another discount"'],
    [
      'WELCOME10',
      'NEW_CLIENTS_ONLY',
      '"WELCOME10" is for new clients. Remove the code to continue',
    ],
    [
      'LOYAL10',
      'EXISTING_CLIENTS_ONLY',
      '"LOYAL10" is for existing clients. Remove the code to continue',
    ],
  ];
  for (const [typed, result, words] of states) {
    await code.fill(typed);
    await page.getByTestId('checkout-apply-code').click();
    await expect(state, result).toHaveAttribute('data-state', result);
    await expect(state, result).toHaveAttribute('role', 'alert');
    await expect(state, result).toContainText(words);
    await expect(state, result).toContainText('Your add-ons and the code you typed are kept.');
    // Kept: the typed code, the add-on, and the totals without a discount.
    await expect(code, result).toHaveValue(typed);
    await expect(page.getByLabel('Rush filing'), result).toBeChecked();
    await expect(total(page, 'discount'), result).toHaveCount(0);
    await expect(total(page, 'total'), result).toContainText('$1,377.00');
  }

  // Place Order with a code that does not apply: stopped beside the code, nothing sent.
  await page.getByTestId('checkout-place').click();
  await expect(
    page.getByText('Remove this code or enter another one to place the order.'),
  ).toBeVisible();
  await expect(code).toBeFocused();
  await expect(code).toHaveValue('LOYAL10');
  expect(placed).toHaveLength(0);

  // An empty code asks for one; Remove Code clears the state and the order goes through.
  await code.fill('');
  await page.getByTestId('checkout-apply-code').click();
  await expect(page.getByText('Enter the code.')).toBeVisible();
  await page.getByTestId('checkout-remove-code').click();
  await expect(state).toHaveCount(0);
  await expect(page.getByLabel('Rush filing')).toBeChecked();
  await page.getByTestId('checkout-place').click();
  await expect(page.getByTestId('checkout-placed')).toBeVisible();
  expect(placed).toHaveLength(1);
  expect(placed[0]).toMatchObject({ addOnIds: [RUSH], promoCode: null });
});

test('tax is on the taxable services only, and the order says which part was taxed', async ({
  page,
}) => {
  await serveCheckout(page);
  // $900.00 of the $1,200.00 package is its taxable services' share.
  taxableBase = 90_000;
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await expect(total(page, 'subtotal')).toContainText('$1,200.00', { timeout: 60_000 });
  await expect(total(page, 'tax')).toContainText('Tax (8%)');
  await expect(page.getByTestId('total-taxable')).toHaveText(
    'On the taxable services only: $900.00 of this order before discounts.',
  );
  // 8% of $900.00, not of $1,200.00.
  await expect(total(page, 'tax')).toContainText('$72.00');
  await expect(total(page, 'total')).toContainText('$1,272.00');
  // A discount takes its share of the taxable part: 10% off leaves $810.00 taxed.
  await page.getByLabel('Promo code (optional)').fill('SAVE10');
  await page.getByTestId('checkout-apply-code').click();
  await expect(total(page, 'discount')).toContainText('−$120.00');
  await expect(total(page, 'tax')).toContainText('$64.80');
  await expect(total(page, 'total')).toContainText('$1,144.80');
});

test('a code for new clients is refused to an existing client, at the quote and at the order', async ({
  page,
}) => {
  await serveCheckout(page);
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  const code = page.getByLabel('Promo code (optional)');
  await code.fill('welcome10', { timeout: 60_000 });
  await page.getByTestId('checkout-apply-code').click();
  const state = page.getByTestId('checkout-promo-state');
  await expect(state).toHaveAttribute('data-state', 'NEW_CLIENTS_ONLY');
  await expect(state).toHaveAttribute('role', 'alert');
  await expect(state).toContainText('"WELCOME10" is for new clients.');
  await expect(total(page, 'discount')).toHaveCount(0);
  await expect(total(page, 'total')).toContainText('$1,296.00');
  // The server refuses the order too (a stale page, a second tab): its plain message is shown.
  await page.unroute(`**/api/v1/portal/lvp/me/packages/${PACKAGE}/checkout/quote`);
  await page.route(`**/api/v1/portal/lvp/me/packages/${PACKAGE}/checkout/quote`, (route) =>
    route.fulfill({ json: quoteFor({ promoCode: 'SAVE10' }) }),
  );
  await page.unroute(`**/api/v1/portal/lvp/me/packages/${PACKAGE}/orders`);
  await page.route(`**/api/v1/portal/lvp/me/packages/${PACKAGE}/orders`, (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: {
          code: 'PROMO_NOT_APPLICABLE',
          message:
            '"SAVE10" is for new clients. Remove the code to continue, or ask the firm for a code you can use.',
        },
      },
    }),
  );
  await code.fill('SAVE10');
  await page.getByTestId('checkout-apply-code').click();
  await expect(state).toHaveAttribute('data-state', 'APPLIES');
  await page.getByTestId('checkout-place').click();
  await expect(page.getByTestId('checkout-error')).toHaveText(
    '"SAVE10" is for new clients. Remove the code to continue, or ask the firm for a code you can use. Your add-ons and the code you typed are kept.',
  );
  await expect(code).toHaveValue('SAVE10');
  await expect(page.getByTestId('checkout-placed')).toHaveCount(0);
});

test('R3/R10: a package the firm does not sell online has no checkout', async ({ page }) => {
  await page.route(`**/api/v1/portal/lvp/packages/${PACKAGE}`, (route) =>
    route.fulfill({ json: { id: PACKAGE, state: 'HIDDEN', details: null } }),
  );
  await page.goto(portal(`/lvp/packages/${PACKAGE}/checkout`));
  await expect(page.getByTestId('checkout-unavailable')).toContainText(
    'This package is not offered online right now.',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('checkout-place')).toHaveCount(0);
});

test('R9: Test Checkout on a package is labeled, charges nothing and is counted apart', async ({
  page,
}) => {
  await page.goto(app(`/services-pricing/packages/${PACKAGE}`));
  const panel = page.getByTestId('test-checkout');
  await expect(panel).toContainText('Test mode', { timeout: 60_000 });
  await expect(panel).toContainText(
    'A test order makes no charge, sends nothing to the client and is not counted in sales.',
  );
  await expect(page.getByTestId('orders-test')).toHaveText('0 · $0.00');
  await page.getByTestId('test-checkout-open').click();

  const dialog = page.getByRole('dialog', { name: 'Test Checkout' });
  await expect(dialog).toContainText(
    'Test mode: nothing here charges a card, makes an invoice or uses a promotion.',
  );
  // A client is needed: the order is placed as one of the firm's clients.
  await dialog.getByTestId('test-order-place').click();
  await expect(dialog.getByText('Choose a client.')).toBeVisible();
  await dialog.getByLabel('Order as client').selectOption({ label: 'Jamie Sample' });
  await expect(dialog.getByTestId('test-total')).not.toBeEmpty();
  const full = await dialog.getByTestId('test-total').innerText();

  // R13 in the sandbox: a code that does not apply is named, and the code stays typed.
  await dialog.getByLabel('Promo code').fill('NOPE-0000');
  await dialog.getByTestId('test-apply-code').click();
  await expect(dialog.getByTestId('test-promo-state')).toHaveAttribute(
    'data-state',
    'UNKNOWN_CODE',
  );
  await expect(dialog.getByLabel('Promo code')).toHaveValue('NOPE-0000');
  await expect(dialog.getByTestId('test-total')).toHaveText(full);
  await dialog.getByTestId('test-order-place').click();
  await expect(dialog.getByText('Remove this code or enter another one.')).toBeVisible();

  // A code and the staff member's own discount together: refused as a double discount.
  await dialog.getByLabel('Your own discount').selectOption('PERCENTAGE');
  await dialog.getByLabel('Percent off').fill('100');
  await expect(dialog.getByTestId('test-quote-error')).toHaveText(
    'Use a promo code or your own discount, not both on one order.',
  );
  await dialog.getByLabel('Promo code').fill('');
  await dialog.getByTestId('test-apply-code').click();
  // A full discount is allowed: a $0 test order.
  await expect(dialog.getByTestId('test-total')).toHaveText('$0.00');
  // More than the order costs would go below $0.
  await dialog.getByLabel('Your own discount').selectOption('FIXED');
  await dialog.getByLabel('Amount off ($)').fill('999999');
  await expect(dialog.getByTestId('test-quote-error')).toContainText(
    'the total cannot go below $0',
  );
  await dialog.getByLabel('Your own discount').selectOption('PERCENTAGE');
  await dialog.getByLabel('Percent off').fill('100');
  await expect(dialog.getByTestId('test-total')).toHaveText('$0.00');

  await dialog.getByTestId('test-order-place').click();
  await expect(dialog.getByText('Enter the reason for the discount.')).toBeVisible();
  await dialog.getByLabel('Reason for the discount').fill('Fake test of a free order');
  await dialog.getByTestId('test-order-place').click();

  const done = page.getByTestId('test-order-done');
  await expect(done).toContainText('Test');
  await expect(done).toContainText('$0.00');
  await expect(done).toContainText(
    'No charge was made, nothing was sent to the client, and it is not counted in sales.',
  );
  await page.getByRole('button', { name: 'Done' }).click();
  // Counted apart: sales stay as they were; the test order is listed with its label.
  await expect(page.getByTestId('orders-test')).toHaveText('1 · $0.00');
  await expect(page.getByTestId('orders-real')).toHaveText('0 · $0.00');
  await expect(page.getByTestId('package-orders')).toHaveAttribute('data-kind', 'TEST');
  await expect(page.getByTestId('package-order')).toContainText('Jamie Sample');
  await expect(page.getByTestId('package-order')).toContainText('Test');
});
