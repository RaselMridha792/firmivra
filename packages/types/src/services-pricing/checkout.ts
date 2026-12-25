import { z } from 'zod';
import { type ApiRequest, parseInput } from '../client.js';
import { PackageOrderStatus } from '../db-enums.js';
import { FirmSlug } from '../schemas.js';
import { PromotionCodeCheck, ServicePackageId } from './schemas.js';

// Services & Pricing Review 3 (R9, R3/R10, R13): package checkout. A client buys one package, with
// the add-ons the firm offers and one promo code. The totals are always worked out by the API from
// the catalog: the request never carries a price. A $0 total completes with no card. A test order
// (firm only) completes with no invoice, charge, client notice or promotion use.

export const PackageOrderId = z.uuid();

const PromoCode = z
  .string()
  .trim()
  .min(1, 'Enter the code')
  .max(30, 'Use at most 30 characters')
  .transform((code) => code.toUpperCase());

const AddOnIds = z.array(z.uuid()).max(50).default([]);

/** What the client chose: the package's add-ons and, if any, one promo code. */
export const PackageCheckoutRequest = z.strictObject({
  addOnIds: AddOnIds,
  promoCode: PromoCode.nullish(),
});
export type PackageCheckoutRequest = z.input<typeof PackageCheckoutRequest>;

/** The same choice with the key that makes a repeated Place Order one order. */
export const PlacePackageOrderRequest = PackageCheckoutRequest.extend({
  idempotencyKey: z.uuid(),
});
export type PlacePackageOrderRequest = z.input<typeof PlacePackageOrderRequest>;

/** A staff discount on a test order: basis points for PERCENTAGE, cents for FIXED. */
export const TestOrderDiscount = z.strictObject({
  type: z.enum(['PERCENTAGE', 'FIXED']),
  value: z.number().int(),
  reason: z.string().trim().min(1, 'Enter the reason').max(200, 'Use at most 200 characters'),
});
export type TestOrderDiscount = z.infer<typeof TestOrderDiscount>;

/** R9: the firm's test checkout. The client is one of the firm's; they are never told. */
export const TestCheckoutRequest = PackageCheckoutRequest.extend({
  clientId: z.uuid(),
  discount: TestOrderDiscount.nullish(),
});
export type TestCheckoutRequest = z.input<typeof TestCheckoutRequest>;

export const PlaceTestOrderRequest = TestCheckoutRequest.extend({
  idempotencyKey: z.uuid(),
});
export type PlaceTestOrderRequest = z.input<typeof PlaceTestOrderRequest>;

export const CheckoutDiscount = z.object({
  /** A promotion (by code or by itself) or, on a test order, the staff member's own discount. */
  kind: z.enum(['PROMOTION', 'MANUAL']),
  name: z.string(),
  code: z.string().nullable(),
  cents: z.number().int().nonnegative(),
});
export type CheckoutDiscount = z.infer<typeof CheckoutDiscount>;

/** R3/R10: the totals as they will be charged: base, add-ons, discounts, tax and the total. */
export const PackageCheckoutQuote = z.object({
  packageId: ServicePackageId,
  packageName: z.string(),
  baseCents: z.number().int().nonnegative(),
  addOns: z.array(
    z.object({ id: z.uuid(), name: z.string(), priceCents: z.number().int().nonnegative() }),
  ),
  /** The base and the chosen add-ons. */
  subtotalCents: z.number().int().nonnegative(),
  discounts: z.array(CheckoutDiscount),
  /** Never more than the subtotal: the total cannot go below $0. */
  discountCents: z.number().int().nonnegative(),
  taxRateBps: z.number().int().nonnegative(),
  /**
   * The part of the subtotal that is taxed, before any discount: the taxable services' share of
   * the package's price (split by their list prices) and the taxable add-ons. 0 with no tax.
   */
  taxableCents: z.number().int().nonnegative(),
  taxCents: z.number().int().nonnegative(),
  totalCents: z.number().int().nonnegative(),
  /**
   * R13: what became of the entered code (null when none was entered). Anything but APPLIES
   * leaves the totals without it; the client's choices are kept.
   */
  promo: PromotionCodeCheck.extend({ code: z.string() }).nullable(),
  /** False at $0: the order completes with no card. */
  paymentRequired: z.boolean(),
});
export type PackageCheckoutQuote = z.infer<typeof PackageCheckoutQuote>;

export const PackageOrder = z.object({
  id: PackageOrderId,
  packageId: ServicePackageId,
  packageName: z.string(),
  addOns: z.array(z.object({ name: z.string(), priceCents: z.number().int() })),
  subtotalCents: z.number().int(),
  discountCents: z.number().int(),
  discountReason: z.string().nullable(),
  taxCents: z.number().int(),
  totalCents: z.number().int(),
  status: PackageOrderStatus,
  isTest: z.boolean(),
  /**
   * The invoice to pay (AWAITING_PAYMENT). Null on a test order, and for the client on a $0
   * order: its invoice has nothing to collect and is not one of the client's invoices.
   */
  invoiceId: z.uuid().nullable(),
  invoiceNumber: z.string().nullable(),
  createdAt: z.iso.datetime({ offset: true }),
  paidAt: z.iso.datetime({ offset: true }).nullable(),
});
export type PackageOrder = z.infer<typeof PackageOrder>;

/** A $0 order is complete with nothing to collect. The client never reads "Canceled" for it. */
export const NO_PAYMENT_DUE_LABEL = 'Confirmed — no payment due';

/**
 * What an order's status is called on screens and in emails. An order that cost nothing is
 * "Confirmed — no payment due": its closed $0 invoice is the firm's own record.
 */
export function packageOrderStatusLabel(
  order: Pick<PackageOrder, 'status' | 'totalCents'>,
): string {
  if (order.status === 'CANCELLED') return 'Canceled';
  if (order.status === 'AWAITING_PAYMENT') return 'Awaiting payment';
  return order.totalCents === 0 ? NO_PAYMENT_DUE_LABEL : 'Paid';
}

/**
 * R9: real and test orders are counted apart; a test order is never part of sales. `promoUses` is
 * the orders of that kind that used a promotion: a test order's use is counted here only, never
 * as a redemption. Default keeps older API servers compatible.
 */
const OrderCount = z.object({
  count: z.number().int(),
  totalCents: z.number().int(),
  promoUses: z.number().int().default(0),
});
export const PackageOrderSummary = z.object({
  real: OrderCount,
  test: OrderCount,
  recentTest: z.array(PackageOrder.extend({ clientName: z.string() })),
});
export type PackageOrderSummary = z.infer<typeof PackageOrderSummary>;

/** R9: the firm's list of a package's orders is one kind at a time; test orders have their own. */
export const PackageOrderKind = z.enum(['REAL', 'TEST']);
export type PackageOrderKind = z.infer<typeof PackageOrderKind>;

export const PackageOrderListQuery = z.strictObject({ kind: PackageOrderKind.default('REAL') });
export type PackageOrderListQuery = z.input<typeof PackageOrderListQuery>;

/** One order as the firm lists it: who it is for and the promo code it used, if any. */
export const PackageOrderRow = PackageOrder.extend({
  clientId: z.uuid(),
  clientName: z.string(),
  promoCode: z.string().nullable(),
  promotionName: z.string().nullable(),
});
export type PackageOrderRow = z.infer<typeof PackageOrderRow>;

/** The latest orders of one kind (at most 50), newest first, and how many there are in all. */
export const PackageOrderList = z.object({
  kind: PackageOrderKind,
  total: z.number().int(),
  items: z.array(PackageOrderRow),
});
export type PackageOrderList = z.infer<typeof PackageOrderList>;

export const PackageCheckoutErrorCode = z.enum([
  /** 409: the package is not offered online now (hidden, a draft, inactive or archived). */
  'PACKAGE_NOT_AVAILABLE',
  /** 409: the package has no price yet (an included service is quoted). */
  'QUOTE_REQUIRED',
  /**
   * 409: the code does not apply; `details[0].message` is the named state (R13). A code for new
   * clients entered by a client who is not new to the firm is one of them.
   */
  'PROMO_NOT_APPLICABLE',
  /** 400: a promo code and a staff discount on one order. */
  'DOUBLE_DISCOUNT',
  /** 400: a discount that would take the total below $0, or is negative or over 100%. */
  'INVALID_DISCOUNT',
  /** 409: the key was already used for a different order. */
  'IDEMPOTENCY_KEY_REUSED',
]);
export type PackageCheckoutErrorCode = z.infer<typeof PackageCheckoutErrorCode>;

/** `api.packageCheckout(slug)`: the signed-in client's checkout of one of the firm's packages. */
export function createPackageCheckoutClient(request: ApiRequest, firmSlug: string) {
  const base = () => `/portal/${parseInput(FirmSlug, firmSlug)}/me`;
  const pkg = (id: string) => `${base()}/packages/${parseInput(ServicePackageId, id)}`;
  return {
    /** The totals for the client's choice. Saves nothing; a code that does not apply is named. */
    quote: async (id: string, body: PackageCheckoutRequest): Promise<PackageCheckoutQuote> =>
      request(PackageCheckoutQuote, `${pkg(id)}/checkout/quote`, {
        method: 'POST',
        body: parseInput(PackageCheckoutRequest, body),
      }),
    /** Places the order once per key. $0 completes here; otherwise its invoice is paid next. */
    placeOrder: async (id: string, body: PlacePackageOrderRequest): Promise<PackageOrder> =>
      request(PackageOrder, `${pkg(id)}/orders`, {
        method: 'POST',
        body: parseInput(PlacePackageOrderRequest, body),
      }),
    order: async (orderId: string): Promise<PackageOrder> =>
      request(PackageOrder, `${base()}/package-orders/${parseInput(PackageOrderId, orderId)}`),
  };
}
export type PackageCheckoutClient = ReturnType<typeof createPackageCheckoutClient>;

/** `api.packageTestCheckout`: R9, the firm's labeled test checkout (Owner and Admin). */
export function createPackageTestCheckoutClient(request: ApiRequest) {
  const pkg = (id: string) => `/business/catalog/packages/${parseInput(ServicePackageId, id)}`;
  return {
    quote: async (id: string, body: TestCheckoutRequest): Promise<PackageCheckoutQuote> =>
      request(PackageCheckoutQuote, `${pkg(id)}/test-checkout/quote`, {
        method: 'POST',
        body: parseInput(TestCheckoutRequest, body),
      }),
    placeOrder: async (id: string, body: PlaceTestOrderRequest): Promise<PackageOrder> =>
      request(PackageOrder, `${pkg(id)}/test-orders`, {
        method: 'POST',
        body: parseInput(PlaceTestOrderRequest, body),
      }),
    /** The package's orders, real and test counted apart. */
    summary: async (id: string): Promise<PackageOrderSummary> =>
      request(PackageOrderSummary, `${pkg(id)}/orders/summary`),
    /** The package's latest orders of one kind: sales, or (their own filter) test orders. */
    orders: async (id: string, kind: PackageOrderKind): Promise<PackageOrderList> =>
      request(PackageOrderList, `${pkg(id)}/orders?kind=${parseInput(PackageOrderKind, kind)}`),
  };
}
export type PackageTestCheckoutClient = ReturnType<typeof createPackageTestCheckoutClient>;
