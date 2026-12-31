import { z } from 'zod';
import { BusinessEntityInvoiceIdentity } from '../business-entities/schemas.js';
import { CalendarDate, MemberRef } from '../clients/schemas.js';
import { SearchText, text } from '../clients/text.js';
import {
  BillingFrequency,
  InvoiceDelivery,
  InvoiceStatus,
  PaymentRefundStatus,
  PaymentStatus,
  RecurringIntervalUnit,
  RecurringInvoiceStatus,
} from '../db-enums.js';
import { PaymentTerm } from './preferences.js';
import { InvoiceRecurrence, InvoiceRecurrenceInput } from './recurring.js';

// Invoices and payments (R7): the firm bills a client with an invoice of lines (client record >
// Invoices, and the firm's Invoices page); the client pays it by card on Stripe's hosted checkout
// from the portal's Receipts & Invoices tab.
// Firm routes: /api/v1/business/invoices. Owner and Admin see and change every invoice of the
// firm and refund payments. Staff only read the invoices of clients assigned to them (any other
// is 404, as in R10's clients) and get 403 FORBIDDEN on every change.
// Portal routes: /api/v1/portal/{firmSlug}/me/invoices: the signed-in client's own invoices, for
// every login of that client (primary or household). Drafts never reach the portal.
// Money is whole cents with a currency ("usd"). The database computes every amount: a line is
// quantity x unit amount rounded to cents, the subtotal is the sum of the lines, the total is the
// subtotal minus the discount. Requests never carry those, and paying carries no amount at all:
// the checkout charges what the database says is due.
// Lifecycle (the database's): DRAFT -> SCHEDULED (opens on its scheduled date) or OPEN -> PAID;
// DRAFT, SCHEDULED and OPEN can be CANCELED; CANCELED is final, and PAID is final except that a
// void can reopen it; nothing is deleted. An
// invoice is PAID only once the money received covers its total: Stripe payments a verified
// webhook confirmed, plus check or cash payments an Owner or Admin recorded (offline payments), so
// nothing the client's browser does (Pay Now included) marks it paid. Refunds go through Stripe
// too and count once its webhook confirms them; a refunded invoice stays PAID and is never owed
// again. Voiding an offline payment that leaves a PAID invoice uncovered reopens it (OPEN).
// Errors come in the order the API checks them: 415 UNSUPPORTED_MEDIA_TYPE and 403
// ORIGIN_NOT_ALLOWED (changes, before sign-in), 401, the tenant guard (400 BUSINESS_REQUIRED and
// 404 on the firm site, 404 for a portal with no place for the caller), 403 BUSINESS_INACTIVE or
// BUSINESS_SETUP_REQUIRED, 403 FORBIDDEN (Staff on a change), 400 VALIDATION_FAILED, 404
// NOT_FOUND, 409 (InvoiceErrorCode), 503 PAYMENT_PROVIDER_UNAVAILABLE.
// Responses are plain objects (a field the API adds later is dropped, so an open page keeps
// working); requests are strict (unknown fields such as businessId or totalCents are refused).

const DateTime = z.iso.datetime({ offset: true });
const Cents = z.number().int().min(0);

/** One invoice's limits. $999,999.99 is also Stripe's largest card payment. */
export const INVOICE_LIMITS = {
  maxLines: 50,
  /** IP-F03: files from the client's documents attached to one invoice. */
  maxAttachments: 10,
  /** Hours or units on one line, with at most 2 decimals. */
  maxQuantity: 10_000,
  /** Any amount, and an invoice's subtotal. */
  maxCents: 99_999_999,
} as const;

/** An open invoice shows "Due Soon" from this many days before its due date (to 2 days before). */
export const DUE_SOON_DAYS = 7;

// ---------- What the client sees ----------
/**
 * The client-facing status, mapped from the invoice's status on the firm's calendar by
 * `myInvoiceStatus()`: SCHEDULED is UPCOMING; OPEN is DUE_SOON when due within DUE_SOON_DAYS or
 * past due (the spec has no "Overdue" label), otherwise PENDING; PAID and CANCELED as they are.
 */
export const MyInvoiceStatus = z.enum(['PENDING', 'DUE_SOON', 'PAID', 'UPCOMING', 'CANCELED']);
export type MyInvoiceStatus = z.infer<typeof MyInvoiceStatus>;

/** The labels of Octavia's Invoices tab spec, for the portal and the firm's "client sees" column. */
export const MY_INVOICE_STATUS_LABELS: Readonly<Record<MyInvoiceStatus, string>> = {
  PENDING: 'Pending',
  DUE_SOON: 'Due Soon',
  PAID: 'Paid',
  UPCOMING: 'Upcoming',
  CANCELED: 'Canceled',
};

/** The portal's invoice filter ("All Invoices" ... "Canceled Invoices"): views of one list. */
export const MyInvoiceView = z.enum(['ALL', 'DUE', 'PAID', 'UPCOMING', 'CANCELED']);
export type MyInvoiceView = z.infer<typeof MyInvoiceView>;
/** The client statuses each view shows. DUE: open ones, still to pay. */
export const MY_INVOICE_VIEWS: Readonly<Record<MyInvoiceView, readonly MyInvoiceStatus[]>> = {
  ALL: MyInvoiceStatus.options,
  DUE: ['PENDING', 'DUE_SOON'],
  PAID: ['PAID'],
  UPCOMING: ['UPCOMING'],
  CANCELED: ['CANCELED'],
};

/** The tab's two tables: CURRENT (open and upcoming) and PAST ("Past Invoices": paid, canceled). */
export const MyInvoiceSection = z.enum(['CURRENT', 'PAST']);
export type MyInvoiceSection = z.infer<typeof MyInvoiceSection>;
export const MY_INVOICE_SECTIONS: Readonly<Record<MyInvoiceSection, readonly MyInvoiceStatus[]>> = {
  CURRENT: ['PENDING', 'DUE_SOON', 'UPCOMING'],
  PAST: ['PAID', 'CANCELED'],
};

/** A calendar date (YYYY-MM-DD) plus `days`. */
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The fields of an invoice the client status depends on (dates as YYYY-MM-DD or ISO). */
interface InvoiceState {
  status: InvoiceStatus;
  dueOn: string | null;
  issuedAt: string | null;
  /**
   * Kept on an invoice canceled while SCHEDULED (the client saw it as Upcoming); the API clears it
   * when it opens an invoice or cancels a DRAFT.
   */
  scheduledFor: string | null;
}

/**
 * What the client sees for an invoice on `today` (YYYY-MM-DD in the firm's time zone), or null
 * when the portal never shows it: a draft, or a draft canceled before it was sent (it was never
 * shown). A canceled invoice the client saw (issued, or Upcoming when canceled) stays in its
 * history as Canceled. The API and the mocks both use this, so they never disagree.
 */
export function myInvoiceStatus(invoice: InvoiceState, today: string): MyInvoiceStatus | null {
  const { status, dueOn, issuedAt, scheduledFor } = invoice;
  if (status === 'DRAFT') return null;
  if (status === 'SCHEDULED') return 'UPCOMING';
  if (status === 'PAID') return 'PAID';
  if (status === 'CANCELED') return issuedAt === null && scheduledFor === null ? null : 'CANCELED';
  return dueOn !== null && dueOn <= addDays(today, DUE_SOON_DAYS) ? 'DUE_SOON' : 'PENDING';
}

/** Open and past its due date on `today` (the firm's calendar). */
export const isInvoiceOverdue = (invoice: InvoiceState, today: string): boolean =>
  invoice.status === 'OPEN' && invoice.dueOn !== null && invoice.dueOn < today;

// ---------- IP-F06: the firm's due rules (Octavia, Oct 27) ----------
/**
 * How near an open invoice with a balance is to its due date, on the firm's calendar: Due Soon
 * 7 to 2 days before, Due Tomorrow the day before, Due Today on the day, Overdue from the next
 * midnight. Earlier than 7 days, and a paid, canceled, draft or scheduled invoice, have none.
 */
export const InvoiceDueState = z.enum(['DUE_SOON', 'DUE_TOMORROW', 'DUE_TODAY', 'OVERDUE']);
export type InvoiceDueState = z.infer<typeof InvoiceDueState>;

export function invoiceDueState(
  invoice: { status: InvoiceStatus; dueOn: string | null; balanceDueCents: number },
  today: string,
): InvoiceDueState | null {
  if (invoice.status !== 'OPEN' || invoice.balanceDueCents <= 0 || !invoice.dueOn) return null;
  const days = Math.round(
    (Date.parse(`${invoice.dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
  if (days < 0) return 'OVERDUE';
  if (days === 0) return 'DUE_TODAY';
  if (days === 1) return 'DUE_TOMORROW';
  return days <= DUE_SOON_DAYS ? 'DUE_SOON' : null;
}

/** The words for each due state, the same in the firm's Invoices and in the client portal. */
export const INVOICE_DUE_STATE_LABELS: Readonly<Record<InvoiceDueState, string>> = {
  DUE_SOON: 'Due Soon',
  DUE_TOMORROW: 'Due Tomorrow',
  DUE_TODAY: 'Due Today',
  OVERDUE: 'Overdue',
};

/**
 * Invoices Review 3 R01: the one status the portal shows for an invoice. An open invoice shows
 * the firm's due state (Due Soon 7 to 2 days before, Due Tomorrow, Due Today, Overdue from the
 * next midnight on the firm's calendar), else Pending; Paid, Upcoming and Canceled as they are,
 * so a paid or canceled invoice is never in a due bucket.
 */
export const MyInvoiceShownStatus = z.enum([
  'PENDING',
  'DUE_SOON',
  'DUE_TOMORROW',
  'DUE_TODAY',
  'OVERDUE',
  'PAID',
  'UPCOMING',
  'CANCELED',
]);
export type MyInvoiceShownStatus = z.infer<typeof MyInvoiceShownStatus>;
export const MY_INVOICE_SHOWN_STATUS_LABELS: Readonly<Record<MyInvoiceShownStatus, string>> = {
  ...MY_INVOICE_STATUS_LABELS,
  ...INVOICE_DUE_STATE_LABELS,
};
export function myInvoiceShownStatus(invoice: {
  status: MyInvoiceStatus;
  dueState: InvoiceDueState | null;
}): MyInvoiceShownStatus {
  if (invoice.status !== 'PENDING' && invoice.status !== 'DUE_SOON') return invoice.status;
  return invoice.dueState ?? 'PENDING';
}

// ---------- Amounts (computed by the database; these only preview them) ----------
/** One line's amount: quantity x unit amount, rounded to cents half up, as the database does. */
export function lineAmountCents(quantity: number, unitAmountCents: number): number {
  // Whole hundredths first (quantities have at most 2 decimals), so floats never round wrongly.
  const hundredths = Math.round(quantity * 100);
  return Math.floor((hundredths * unitAmountCents + 50) / 100);
}

/**
 * IP-F03: the tax as the database keeps it: the rate on the taxable lines after the discount's
 * share of them, `round(taxable x (subtotal - discount) x bps / (subtotal x 10000))`, half away
 * from zero (in whole numbers, so large amounts never round wrongly).
 */
export function invoiceTaxCents(
  taxableSubtotalCents: number,
  subtotalCents: number,
  discountCents: number,
  rateBps: number,
): number {
  if (subtotalCents <= 0 || rateBps <= 0 || taxableSubtotalCents <= 0) return 0;
  const num =
    BigInt(taxableSubtotalCents) *
    BigInt(Math.max(0, subtotalCents - discountCents)) *
    BigInt(rateBps);
  const den = BigInt(subtotalCents) * 10_000n;
  return Number((2n * num + den) / (2n * den));
}

/**
 * The amounts the database will keep for these lines, discount and tax rate: the form's running
 * total. `totalCents` goes below 0 when the discount is too large (the request is then refused).
 */
export function invoiceTotals(draft: {
  lines: readonly { quantity?: number; unitAmountCents: number; taxable?: boolean }[];
  discountCents?: number;
  /** IP-F03: the chosen tax rate in basis points (825 is 8.25%); none is 0. */
  taxRateBps?: number;
}): {
  lineAmountsCents: number[];
  subtotalCents: number;
  taxableSubtotalCents: number;
  taxCents: number;
  totalCents: number;
} {
  const lineAmountsCents = draft.lines.map((l) =>
    lineAmountCents(l.quantity ?? 1, l.unitAmountCents),
  );
  const subtotalCents = lineAmountsCents.reduce((sum, cents) => sum + cents, 0);
  const taxableSubtotalCents = lineAmountsCents.reduce(
    (sum, cents, i) => sum + (draft.lines[i]?.taxable ? cents : 0),
    0,
  );
  const discountCents = draft.discountCents ?? 0;
  const taxCents = invoiceTaxCents(
    taxableSubtotalCents,
    subtotalCents,
    discountCents,
    draft.taxRateBps ?? 0,
  );
  return {
    lineAmountsCents,
    subtotalCents,
    taxableSubtotalCents,
    taxCents,
    totalCents: subtotalCents - discountCents + taxCents,
  };
}

// ---------- Shared shapes ----------
export const InvoiceId = z.uuid();

/** The client's service (engagement) an invoice bills: the engagement's id and title. */
const ServiceLink = z.object({ id: z.uuid(), title: z.string() });

/** One line, with the amount the database computed. */
export const InvoiceLine = z.object({
  id: z.uuid(),
  description: z.string(),
  /** Up to 2 decimals. */
  quantity: z.number(),
  unitAmountCents: Cents,
  amountCents: Cents,
  /** IP-F03: the invoice's tax rate applies to this line. */
  taxable: z.boolean(),
  /**
   * Invoices Review 3 R03: the package or plan (Services & Pricing) the line bills, with the name
   * it had when the line was written; a later rename or price change never rewrites the invoice.
   * Null for a service or a custom line.
   */
  package: z.object({ id: z.uuid(), name: z.string() }).nullable().optional(),
});
export type InvoiceLine = z.infer<typeof InvoiceLine>;

/** IP-F03: a file from the client's documents attached to the invoice. */
export const InvoiceAttachment = z.object({
  documentId: z.uuid(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
});
export type InvoiceAttachment = z.infer<typeof InvoiceAttachment>;

/**
 * One payment the client submitted on Stripe's checkout. Checkouts the client opened and left are
 * not listed. No card or bank details exist here (Stripe keeps them).
 */
export const InvoicePayment = z.object({
  id: z.uuid(),
  amountCents: Cents,
  currency: z.string(),
  /**
   * PENDING: submitted, waiting for Stripe's confirmation (a bank debit can take days);
   * SUCCEEDED; FAILED (the invoice stays open); REFUNDED: refunds cover all of it.
   */
  status: PaymentStatus,
  /**
   * Q22 (I-N05, R1-4): the tip the client added at Pay Now, charged with `amountCents` (total
   * charged = amount + tip). It never pays the invoice: the paid total and balance use the amount.
   */
  tipCents: Cents.default(0),
  /** Confirmed refunds of this payment ("Refunded $x"). The invoice stays PAID. */
  refundedCents: Cents,
  paidAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type InvoicePayment = z.infer<typeof InvoicePayment>;

/** One refund of a payment, as the firm sees it. */
export const InvoiceRefund = z.object({
  id: z.uuid(),
  amountCents: Cents,
  currency: z.string(),
  /**
   * PENDING: asked of Stripe, waiting for its confirmation; SUCCEEDED (counted in
   * `refundedCents`); FAILED (Stripe could not return the money; it never counts).
   */
  status: PaymentRefundStatus,
  refundedAt: DateTime.nullable(),
  createdAt: DateTime,
});
export type InvoiceRefund = z.infer<typeof InvoiceRefund>;

/**
 * A payment on the firm's invoice detail: the client's view plus Stripe's failure code and the
 * refunds (refunds the firm made in its own Stripe dashboard show here too, once confirmed).
 */
export const FirmInvoicePayment = InvoicePayment.extend({
  /** FAILED ones: Stripe's short code (e.g. "card_declined"); otherwise null. */
  failureCode: z.string().nullable(),
  /**
   * Q23 (IP-041): how the client paid, once Stripe says: "card" or "us_bank_account" (ACH), and
   * the last 4 digits; null before the checkout completes (and for older payments).
   */
  methodType: z.string().nullable().default(null),
  last4: z.string().nullable().default(null),
  /**
   * Q23 (IP-041): the client disputed the charge with their bank (Stripe's charge.dispute.created).
   * The invoice stays PAID; the firm answers the dispute in Stripe. Kept once it closes (the
   * firm's notice and the audit log say it closed).
   */
  disputed: z.boolean().default(false),
  /** Newest first. */
  refunds: z.array(InvoiceRefund),
  /**
   * What a new refund may still take: the amount and its tip less every refund that is not FAILED
   * (pending ones included), while SUCCEEDED; 0 for any other status.
   */
  refundableCents: Cents,
  /** IP-F12: the last time a receipt for it went to the client; null: never. */
  receiptSentAt: DateTime.nullable(),
});
export type FirmInvoicePayment = z.infer<typeof FirmInvoicePayment>;

/**
 * How an offline payment arrived: a check or cash, or (R36) a bank transfer, a card terminal or
 * another way the firm received outside Stripe and records by hand. Card and bank payments made on
 * the invoice go through Stripe (`payments`). The same values as the database's
 * OfflinePaymentMethod.
 */
const OfflineMethod = z.enum(['CHECK', 'CASH', 'ACH', 'CARD', 'OTHER']);

/**
 * A check or cash payment the firm recorded on the invoice (Owner or Admin). It never changes; a
 * mistake is voided with a reason and then no longer counts (record it again if needed).
 */
export const OfflinePayment = z.object({
  id: z.uuid(),
  method: OfflineMethod,
  amountCents: Cents,
  currency: z.string(),
  /** The check number, or a cash receipt number; null for cash without one. */
  reference: z.string().nullable(),
  /** The day the firm received the money (its calendar). */
  receivedOn: CalendarDate,
  /** The firm's note; never shown to the client. */
  note: z.string().nullable(),
  recordedBy: MemberRef,
  recordedAt: DateTime,
  /** Voided: it no longer counts. All three are set together, once. */
  voidedAt: DateTime.nullable(),
  voidedBy: MemberRef.nullable(),
  voidReason: z.string().nullable(),
  /** IP-F12: where the firm deposited it (kept when the account is archived later). */
  depositAccount: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /** IP-F12: the last time a receipt for it went to the client; null: never. */
  receiptSentAt: DateTime.nullable(),
});
export type OfflinePayment = z.infer<typeof OfflinePayment>;

/** An offline payment on the client's "View": live ones only, method, amount and day. */
export const MyOfflinePayment = OfflinePayment.pick({
  id: true,
  method: true,
  amountCents: true,
  currency: true,
  receivedOn: true,
});
export type MyOfflinePayment = z.infer<typeof MyOfflinePayment>;

/**
 * A card or bank payment on the client's "View" (Client Portal Review 3 R10, the lead's Dec 13
 * review): how they paid, so a bank debit's receipt is not labelled Card. CARD or ACH once Stripe
 * says; null before the checkout completes (and for older payments). Never the last 4 digits.
 */
export const MyInvoicePayment = InvoicePayment.extend({
  method: z.enum(['CARD', 'ACH']).nullable().default(null),
});
export type MyInvoicePayment = z.infer<typeof MyInvoicePayment>;

/** Amounts on an invoice's detail, both sides. */
const AmountDetail = {
  lines: z.array(InvoiceLine).max(INVOICE_LIMITS.maxLines),
  subtotalCents: Cents,
  discountCents: Cents,
  /** The client's explanation for the discount, or null when there is no discount reason. */
  discountReason: z.string().nullable().default(null),
  /**
   * IP-F03: the tax the database computed from the firm's rate (copied while the invoice is a
   * draft or scheduled) on the taxable lines after the discount's share; null without a rate.
   * The total is the subtotal less the discount plus this.
   */
  tax: z
    .object({
      name: z.string(),
      rateBps: z.number().int().min(0).max(10_000),
      taxableSubtotalCents: Cents,
      cents: Cents,
    })
    .nullable(),
  /** IP-F03: files from the client's documents (shared with the client, clean), oldest first. */
  attachments: z.array(InvoiceAttachment).max(INVOICE_LIMITS.maxAttachments),
  /**
   * IP-F04, withdrawn by Invoices Review 2 I-D01: whether an older invoice was set to ask for
   * payment before the due date. Shown nowhere now; it never blocked anything or sent an email.
   */
  requirePaymentBeforeDue: z.boolean(),
  /**
   * Money received: Stripe payments that succeeded (refunded ones in full) plus live offline
   * payments. The balance due is the total less this.
   */
  amountPaidCents: Cents,
  /** Confirmed refunds of those payments. */
  refundedCents: Cents,
};

/** How money came in: Stripe's card and bank (ACH) payments and the firm's recorded ones. */
export const PaymentMethodKey = z.enum(['CARD', 'ACH', 'CASH', 'CHECK', 'OTHER']);

// ---------- Firm side ----------
/** One row of the firm's invoice lists. */
export const InvoiceListItem = z.object({
  id: z.uuid(),
  /** Given by the API, unique in the firm, never changes (e.g. INV-2026-0042). */
  number: z.string(),
  client: z.object({ id: z.uuid(), displayName: z.string() }),
  service: ServiceLink.nullable(),
  /** What it is for: the service's title, or else the first line's description. */
  title: z.string(),
  status: InvoiceStatus,
  /**
   * What the client sees; null while the portal does not show it (a draft, or a draft canceled
   * before it was sent).
   */
  clientStatus: MyInvoiceStatus.nullable(),
  currency: z.string(),
  totalCents: Cents,
  /**
   * Still to pay: the total less the money received (`amountPaidCents`: a refund never makes money
   * owed again; never below 0) while DRAFT, SCHEDULED or OPEN; 0 once PAID or CANCELED.
   */
  balanceDueCents: Cents,
  /**
   * SCHEDULED: the day it opens (it shows as Upcoming until then). Kept when a SCHEDULED invoice
   * is canceled (the client then sees it as Canceled); null once it opens or a draft is canceled.
   */
  scheduledFor: CalendarDate.nullable(),
  dueOn: CalendarDate.nullable(),
  /** Open and past its due date (the firm's calendar). */
  overdue: z.boolean(),
  /** IP-F06: Due Soon, Due Tomorrow, Due Today or Overdue on the firm's calendar, or null. */
  dueState: InvoiceDueState.nullable(),
  /**
   * IP-F07: when the invoice was actually dispatched: its email went to the client (the email's
   * sent time). Null until then: pressing Send, or a scheduled day, is not a dispatch. Kept once
   * set, whatever the invoice becomes (paid, overdue).
   */
  sentAt: DateTime.nullable(),
  /** When it opened (sent, or its scheduled day came). */
  issuedAt: DateTime.nullable(),
  paidAt: DateTime.nullable(),
  canceledAt: DateTime.nullable(),
  /**
   * IP-F10 (Rasel, Nov 7): archived, never deleted. Out of the lists unless asked for; the money it
   * took still counts. Null while it is not archived.
   */
  archivedAt: DateTime.nullable(),
  createdAt: DateTime,
  updatedAt: DateTime,
  /**
   * Invoices Review 2 I-N10: how money came in on it (the list's Payment Method filter): a Stripe
   * payment that went through (card or ACH) and each live recorded one, each method once.
   */
  paymentMethods: z.array(PaymentMethodKey),
});
export type InvoiceListItem = z.infer<typeof InvoiceListItem>;

/** GET /business/invoices/{id} and the answer of every change: lines, totals and payments. */
export const Invoice = InvoiceListItem.extend({
  ...AmountDetail,
  /** The invoice's legal issuer; payment methods and payment accounts stay firm-wide. */
  issuer: BusinessEntityInvoiceIdentity.nullable().default(null),
  /** Newest first. */
  payments: z.array(FirmInvoicePayment),
  /** Check and cash payments, voided ones included; newest first. */
  offlinePayments: z.array(OfflinePayment),
  /** The firm's reason; never shown to the client. */
  cancelReason: z.string().nullable(),
  createdBy: MemberRef.nullable(),
  paymentTerms: PaymentTerm.nullable(),
  notesToClient: z.string().nullable(),
  /** The firm's own note: only firm routes return it. */
  internalNote: z.string().nullable(),
  /** IP-F03: Assigned Staff. */
  assignedTo: MemberRef.nullable(),
  /** IP-F03: the invoice template it uses. */
  template: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  /**
   * Invoices Review 3 R04: the template's memo and footer, as the client's invoice, its PDF and
   * the firm's previews all print them; null without a template or without that text.
   */
  memo: z.string().nullable().optional(),
  footer: z.string().nullable().optional(),
  /** IP-F03: the chosen tax rate's id (the amounts are in `tax`). */
  taxRateId: z.uuid().nullable(),
  /** IP-F04: the client gets the email when the invoice opens (the portal shows it either way). */
  emailClient: z.boolean(),
  /** IP-F04: the client may add a tip at Pay Now, while Settings > Payments' Tipping is on (Q22). */
  allowTip: z.boolean(),
  /** IP-F05: the schedule this invoice starts or was made by; null for a one-time invoice. */
  recurring: InvoiceRecurrence.nullable(),
});
export type Invoice = z.infer<typeof Invoice>;

/**
 * GET /business/invoices: newest first, one page at a time. `clientId` is the client record's
 * Invoices tab (a client Staff may not see is 404); search matches the invoice number or the
 * client's name.
 */
export const ListInvoicesQuery = z.strictObject({
  clientId: z.uuid().optional(),
  status: InvoiceStatus.optional(),
  /**
   * IP-F10: archived invoices. `exclude` (the default) leaves them out; `only` lists them alone;
   * `include` lists every invoice (the overview, whose cards count all the money).
   */
  archived: z.enum(['exclude', 'only', 'include']).optional().default('exclude'),
  search: SearchText.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type ListInvoicesQuery = z.input<typeof ListInvoicesQuery>;

// ---------- IP-F20: Payment Methods (Octavia, Oct 27) ----------

export type PaymentMethodKey = z.infer<typeof PaymentMethodKey>;
export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethodKey, string>> = {
  CARD: 'Card',
  ACH: 'ACH',
  CASH: 'Cash',
  CHECK: 'Check',
  OTHER: 'Other',
};

/** GET /business/invoices/payment-methods: both days included, the firm's calendar; this year by default. */
export const PaymentMethodsQuery = z
  .strictObject({ from: CalendarDate.optional(), to: CalendarDate.optional() })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'The start date is after the end date',
    path: ['to'],
  });
export type PaymentMethodsQuery = z.input<typeof PaymentMethodsQuery>;

/**
 * The money collected in the range, by method: Stripe payments that succeeded, less their
 * confirmed refunds, and recorded payments that were not voided. Staff: their clients only. A
 * method with nothing is left out.
 */
export const PaymentMethodsSummary = z.object({
  from: CalendarDate,
  to: CalendarDate,
  items: z.array(
    z.object({ method: PaymentMethodKey, amountCents: z.number().int(), count: z.number().int() }),
  ),
  totalCents: z.number().int(),
  /**
   * Invoices Review 3 R17: all of the money by month of the firm's calendar (`2026-12`), payments
   * in and refunds out on their own day, every method together, as All Payments totals it; months
   * with none are left out. A method that refunds leave at or below zero is in no item and not in
   * `totalCents`, but its money is counted here. The overview's Paid This Month and Invoice
   * Activity read it.
   */
  months: z.array(
    z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), amountCents: z.number().int() }),
  ),
});
export type PaymentMethodsSummary = z.infer<typeof PaymentMethodsSummary>;

export const InvoiceList = z.object({
  items: z.array(InvoiceListItem).max(100),
  /** Null on the last page. */
  nextCursor: z.string().nullable(),
  /**
   * The firm's Stripe account takes charges now. False: clients cannot pay online yet (the
   * portal hides Pay Now); say so on the Invoices page. Invoices can still be created and sent.
   */
  paymentsEnabled: z.boolean(),
  /** IP-F06: the firm's calendar date now: every date rule on the screens counts from it. */
  today: CalendarDate,
});
export type InvoiceList = z.infer<typeof InvoiceList>;

// ---------- Invoices Review 3 R10: the billing work queue ----------

/**
 * The work queue's views: drafts not sent yet, invoices scheduled to go out, overdue balances,
 * and invoices whose latest email to the client failed.
 */
export const InvoiceWorkQueueView = z.enum(['DRAFTS', 'SCHEDULED', 'OVERDUE', 'FAILED_SENDS']);
export type InvoiceWorkQueueView = z.infer<typeof InvoiceWorkQueueView>;
export const INVOICE_WORK_QUEUE_LABELS: Readonly<Record<InvoiceWorkQueueView, string>> = {
  DRAFTS: 'Drafts',
  SCHEDULED: 'Scheduled',
  OVERDUE: 'Overdue Balances',
  FAILED_SENDS: 'Failed Sends',
};

/** What to do next on a row of the queue. */
export const InvoiceNextAction = z.enum(['SEND', 'WAIT_FOR_SEND', 'REMIND_OR_RECORD', 'RESEND']);
export type InvoiceNextAction = z.infer<typeof InvoiceNextAction>;
export const INVOICE_NEXT_ACTION_LABELS: Readonly<Record<InvoiceNextAction, string>> = {
  SEND: 'Review and send',
  WAIT_FOR_SEND: 'Check before it sends',
  REMIND_OR_RECORD: 'Send a reminder or record a payment',
  RESEND: 'Check the email address and resend',
};

/** The email that failed: which one, when and to which address (masked). */
export const InvoiceFailedSend = z.object({
  event: z.enum(['INVOICE', 'REMINDER', 'OVERDUE_NOTICE']),
  at: DateTime,
  destination: z.string(),
});
export type InvoiceFailedSend = z.infer<typeof InvoiceFailedSend>;

export const InvoiceWorkQueueItem = z.object({
  view: InvoiceWorkQueueView,
  /** The invoice as the list shows it: its status, balance, due and send days. */
  invoice: InvoiceListItem,
  nextAction: InvoiceNextAction,
  /** FAILED_SENDS only: the email that failed. */
  failedSend: InvoiceFailedSend.nullable(),
});
export type InvoiceWorkQueueItem = z.infer<typeof InvoiceWorkQueueItem>;

/**
 * GET /business/invoices/work-queue: every row of the four views (at most `limit` per view,
 * oldest work first), with the full count of each. Staff see their own clients' invoices only;
 * archived and canceled invoices are never work.
 */
export const InvoiceWorkQueue = z.object({
  items: z.array(InvoiceWorkQueueItem),
  counts: z.object({
    DRAFTS: z.number().int(),
    SCHEDULED: z.number().int(),
    OVERDUE: z.number().int(),
    FAILED_SENDS: z.number().int(),
  }),
  /** The firm's calendar date now (IP-F06): overdue days count from it. */
  today: CalendarDate,
});
export type InvoiceWorkQueue = z.infer<typeof InvoiceWorkQueue>;

const Amount = z
  .number()
  .int('Use whole cents')
  .min(0, 'An amount cannot be negative')
  .max(INVOICE_LIMITS.maxCents, 'Use at most $999,999.99');

/** One line of a draft; the database computes its amount. */
const LineInput = z.strictObject({
  description: text(200, 'one', 'Describe the line'),
  /** More than 0, at most 2 decimals; 1 when left out. */
  quantity: z
    .number()
    .positive('The quantity must be more than 0')
    .max(INVOICE_LIMITS.maxQuantity, `Use a quantity of at most ${INVOICE_LIMITS.maxQuantity}`)
    .multipleOf(0.01, 'Use at most 2 decimals in the quantity')
    .optional()
    .default(1),
  unitAmountCents: Amount,
  /** IP-F03: the invoice's tax rate applies to it; not taxable when left out. */
  taxable: z.boolean().optional().default(false),
  /**
   * Invoices Review 3 R03: one of the firm's packages or plans (Services & Pricing), for any
   * client: active and not archived (404 otherwise, though a line keeps the one it already has).
   * The line keeps the reference and the package's name; its description and price stay the
   * line's own. Null or left out: a service or a custom line.
   */
  packageId: z.uuid().nullable().optional(),
});

/** A note on an invoice: up to 1,000 characters; empty is none. */
const InvoiceNote = z
  .string()
  .trim()
  .max(1000, 'Use 1,000 characters or fewer')
  .transform((v) => v || null)
  .nullable();

/** A client-visible explanation for a discount: up to 200 characters; empty is none. */
const DiscountReason = z
  .string()
  .trim()
  .max(200, 'Use 200 characters or fewer')
  .transform((v) => v || null)
  .nullable();

/** A draft's fields: what create takes (with the client) and what update replaces. */
const DraftFields = {
  /** One of this client's services (an engagement id from api.engagements); null or left out: none. */
  engagementId: z.uuid().nullable().optional(),
  /**
   * Invoices Review 2 I-N01: a service from the firm's catalog instead (Services & Pricing), for
   * a client not enrolled in it: saving adds it as a PENDING "Requested" engagement (one per
   * client and service, reused) and the invoice is for it; enrolled, its active engagement is
   * used. 404 for another firm's, an inactive, a draft or an archived service. With
   * `engagementId` too, both are checked and the client's own engagement decides.
   */
  serviceId: z.uuid().optional(),
  /** I-N01: the plan chosen for a Requested engagement, by name (one of the service's plans). */
  servicePackage: z.string().trim().max(100).nullable().optional(),
  lines: z
    .array(LineInput)
    .min(1, 'Add at least one line')
    .max(INVOICE_LIMITS.maxLines, `Use at most ${INVOICE_LIMITS.maxLines} lines`),
  discountCents: Amount.optional().default(0),
  /** Shown beside the discount on the invoice, in its PDF and in the client portal. */
  discountReason: DiscountReason.optional(),
  dueOn: z.iso.date('Choose a due date'),
  /** A later day makes `send` schedule it (Upcoming) to open that day; left out, it opens when sent. */
  scheduledFor: CalendarDate.nullable().optional(),
  /**
   * IP-F02: the terms shown to the client (the due date stays the one sent): a standard one or one
   * of the firm's own (409 TERMS_NOT_OFFERED for one the firm doesn't offer; a draft keeps its own).
   */
  paymentTerms: PaymentTerm.nullable().optional(),
  /** IP-F02: shown to the client on the invoice. */
  notesToClient: InvoiceNote.optional(),
  /** IP-F02: the firm's own; never in the client's invoice, PDF, email or portal. */
  internalNote: InvoiceNote.optional(),
  /**
   * IP-F03: one of the firm's live tax rates (Settings > Payments; 404 otherwise, though a draft
   * keeps a rate archived since); null or left out: no tax.
   */
  taxRateId: z.uuid().nullable().optional(),
  /** IP-F03: Assigned Staff, an active member of the firm (404 otherwise). */
  assignedUserId: z.uuid().nullable().optional(),
  /** IP-F03: one of the firm's live invoice templates (404 otherwise; a draft keeps its own). */
  templateId: z.uuid().nullable().optional(),
  /**
   * IP-F03: files from this client's documents, replacing the draft's: shared with the client
   * and clean (409 ATTACHMENT_NOT_SHAREABLE otherwise), never trashed or archived (404).
   */
  documentIds: z
    .array(z.uuid())
    .max(INVOICE_LIMITS.maxAttachments, `Attach at most ${INVOICE_LIMITS.maxAttachments} files`)
    .refine((ids) => new Set(ids).size === ids.length, 'Attach each file once')
    .optional(),
  /**
   * IP-F04: email the client when the invoice opens; off, it opens in their portal without one.
   * Left out: kept on update, and on create the email goes as before (Create Invoice always sends
   * it, unchecked to start).
   */
  emailClient: z.boolean().optional(),
  /**
   * IP-F04: the client may add a tip, while Settings > Payments' Tipping is on (409
   * OPTION_NOT_ENABLED otherwise; a draft keeps its own). Left out: kept, off on create.
   */
  allowTip: z.boolean().optional(),
  /**
   * Invoices Review 2 I-D01: withdrawn. Still accepted, because requests are strict and an older
   * screen sends it, but ignored: the invoice's stored value never changes.
   */
  requirePaymentBeforeDue: z.boolean().optional(),
  /**
   * IP-F05: repeat this invoice; null or left out keeps it one-time (and ends a schedule the
   * draft had). The schedule starts from the day the invoice opens, when it is sent. Once it
   * started, or once a one-time invoice is scheduled or sent, an edit can't change it (Invoices
   * Review 3 R05): left out or the same values pass, anything else is refused (recurrenceProblem).
   */
  recurring: InvoiceRecurrenceInput.nullable().optional(),
};

type DraftBody = {
  lines: readonly unknown[];
  discountCents?: unknown;
  dueOn?: unknown;
  scheduledFor?: string | null;
  recurring?: { endOn?: string | null } | null;
};
const isLine = (l: unknown): l is { quantity: number; unitAmountCents: number } =>
  typeof l === 'object' &&
  l !== null &&
  typeof (l as { quantity?: unknown }).quantity === 'number' &&
  typeof (l as { unitAmountCents?: unknown }).unitAmountCents === 'number';

/** Rules across fields: the subtotal's limit, a discount within it, due on or after the schedule. */
const draftRules = (body: DraftBody, ctx: z.RefinementCtx) => {
  const lines = body.lines.filter(isLine);
  // A line of the wrong shape has its own issue already.
  if (lines.length !== body.lines.length) return;
  const { subtotalCents } = invoiceTotals({ lines });
  if (subtotalCents > INVOICE_LIMITS.maxCents) {
    ctx.addIssue({
      code: 'custom',
      path: ['lines'],
      message: 'An invoice can be at most $999,999.99',
    });
  }
  if (typeof body.discountCents === 'number' && body.discountCents > subtotalCents) {
    ctx.addIssue({
      code: 'custom',
      path: ['discountCents'],
      message: 'The discount cannot be more than the subtotal',
    });
  }
  if (typeof body.dueOn === 'string' && body.scheduledFor && body.dueOn < body.scheduledFor) {
    ctx.addIssue({
      code: 'custom',
      path: ['dueOn'],
      message: 'The due date must be on or after the scheduled date',
    });
  }
  const endOn = body.recurring?.endOn;
  if (endOn && body.scheduledFor && endOn <= body.scheduledFor) {
    ctx.addIssue({
      code: 'custom',
      path: ['recurring', 'endOn'],
      message: 'The schedule must end after the first invoice',
    });
  }
};

/**
 * POST /business/invoices (Owner and Admin): a DRAFT for one of the firm's clients, numbered by the
 * API. 404 for a client or service that isn't the firm's (or the service isn't this client's); 409
 * CLIENT_ARCHIVED.
 */
export const CreateInvoiceRequest = z
  .strictObject({ clientId: z.uuid(), ...DraftFields })
  .superRefine(draftRules);
export type CreateInvoiceRequest = z.input<typeof CreateInvoiceRequest>;

/**
 * PUT /business/invoices/{id} (Owner and Admin): the whole invoice again, lines included; what is
 * sent replaces it, on the same number. A DRAFT; a SCHEDULED one (it stays scheduled); and
 * (Invoices Review 2 I-N06) a sent one with nothing paid: no payment, refund or check on it (409
 * HAS_PAYMENTS; 409 PAYMENT_IN_PROGRESS while one settles), its open Pay Now links ended first so
 * the client pays the new amount; it has no send day. Paid or canceled: 409 INVOICE_CLOSED. A
 * client archived: 409 CLIENT_ARCHIVED; the client never changes.
 */
export const UpdateInvoiceRequest = z
  .strictObject({
    ...DraftFields,
    /**
     * I-N06: why a scheduled or sent invoice changes (required for them, 400 at `reason`; a draft
     * needs none). Kept in the audit with the changed amounts and ids, and in its history.
     */
    reason: z.string().trim().min(1, 'Say why the invoice changes').max(500).optional(),
    /** I-N06: a sent invoice's update goes to the client too (the usual invoice email); default on. */
    sendUpdate: z.boolean().optional(),
  })
  .superRefine(draftRules);

/**
 * POST /business/invoices/{id}/correct (IP-F08, Octavia Oct 27): the dates of an invoice already
 * on its way, on the same invoice number. A scheduled one: its send day (after today) and due
 * date. An open one with something still to pay: its due date (today or later). A sent one needs
 * a reason, which goes in its history (the audit). Amounts and paid invoices stay as they are.
 */
export const CorrectInvoiceRequest = z
  .strictObject({
    dueOn: CalendarDate.optional(),
    scheduledFor: CalendarDate.optional(),
    reason: text(500, 'many', 'Say why the invoice changes').optional(),
  })
  .refine((b) => b.dueOn !== undefined || b.scheduledFor !== undefined, 'Change a date');
export type CorrectInvoiceRequest = z.input<typeof CorrectInvoiceRequest>;

// ---------- IP-F09: an invoice's history and its PDF ----------
/** What the firm writes in an invoice's history by hand: a note, or an activity it logged. */
export const InvoiceHistoryKind = z.enum(['NOTE', 'ACTIVITY_LOGGED']);
export type InvoiceHistoryKind = z.infer<typeof InvoiceHistoryKind>;

/** One entry of an invoice's history (firm only; never on the PDF, the email or the portal). */
export const InvoiceHistoryItem = z.object({
  id: z.uuid(),
  type: z.string(),
  body: z.string().nullable(),
  actor: MemberRef.nullable(),
  createdAt: DateTime,
});
export type InvoiceHistoryItem = z.infer<typeof InvoiceHistoryItem>;

/** GET /business/invoices/{id}/history: newest first, at most 100. */
export const InvoiceHistory = z.object({ items: z.array(InvoiceHistoryItem) });
export type InvoiceHistory = z.infer<typeof InvoiceHistory>;

/** POST /business/invoices/{id}/history: Add Note or Log Activity. */
export const AddInvoiceHistoryRequest = z.strictObject({
  type: InvoiceHistoryKind,
  body: text(2000, 'many', 'Write the note'),
});
export type AddInvoiceHistoryRequest = z.input<typeof AddInvoiceHistoryRequest>;

// ---------- Invoices Review 3 R07: the invoice's activity timeline ----------
/** What went to the client: the invoice, the same invoice again, a reminder, or a receipt. */
export const InvoiceTimelineEvent = z.enum([
  'INVOICE_SENT',
  'INVOICE_RESENT',
  'REMINDER',
  'OVERDUE_NOTICE',
  'RECEIPT',
]);
export type InvoiceTimelineEvent = z.infer<typeof InvoiceTimelineEvent>;
export const INVOICE_TIMELINE_EVENT_LABELS: Readonly<Record<InvoiceTimelineEvent, string>> = {
  INVOICE_SENT: 'Invoice sent',
  INVOICE_RESENT: 'Invoice resent',
  REMINDER: 'Payment reminder',
  OVERDUE_NOTICE: 'Overdue notice',
  RECEIPT: 'Receipt',
};

/**
 * What became of it. QUEUED: the email waits to go out. SENT: the email was handed to the mail
 * service (never "delivered": the mail service does not confirm that to us). FAILED: the email
 * could not be sent. NOT_EMAILED: no email was made for it (email is off for the invoice, the
 * client turned the email off, or nobody could be reached).
 */
export const InvoiceTimelineOutcome = z.enum(['QUEUED', 'SENT', 'FAILED', 'NOT_EMAILED']);
export type InvoiceTimelineOutcome = z.infer<typeof InvoiceTimelineOutcome>;
export const INVOICE_TIMELINE_OUTCOME_LABELS: Readonly<Record<InvoiceTimelineOutcome, string>> = {
  QUEUED: 'Queued',
  SENT: 'Sent',
  FAILED: 'Failed',
  NOT_EMAILED: 'Not emailed',
};

/** Where it went: an email address (masked), or only the notice in the client's portal. */
export const InvoiceTimelineChannel = z.enum(['EMAIL', 'PORTAL']);
export type InvoiceTimelineChannel = z.infer<typeof InvoiceTimelineChannel>;

/** One send to one recipient (firm only). */
export const InvoiceTimelineItem = z.object({
  id: z.uuid(),
  event: InvoiceTimelineEvent,
  /** Who did it; null with `automatic` for the system (a schedule, a reminder), else not recorded. */
  actor: MemberRef.nullable(),
  automatic: z.boolean(),
  at: DateTime,
  channel: InvoiceTimelineChannel,
  /** A masked email address (`j•••@example.test`), or words for a portal-only notice. */
  destination: z.string(),
  outcome: InvoiceTimelineOutcome,
});
export type InvoiceTimelineItem = z.infer<typeof InvoiceTimelineItem>;

/**
 * GET /business/invoices/{id}/timeline: every invoice, reminder and receipt send, newest first
 * (at most 200), the latest send of the invoice itself (shown before a resend), or null, and where
 * a send would go now (shown before any send).
 */
export const InvoiceTimeline = z.object({
  items: z.array(InvoiceTimelineItem),
  lastSend: InvoiceTimelineItem.nullable(),
  /**
   * Who a send reaches now: the masked address of each of the client's active primary portal
   * logins. Empty: the client has no login to notify, so a send reaches nobody yet.
   */
  recipients: z.array(z.string()).default([]),
  /** The invoice's "Send email notification to client": false, a send is a portal notice only. */
  emailClient: z.boolean().default(true),
});
export type InvoiceTimeline = z.infer<typeof InvoiceTimeline>;

// ---------- IP-F17: View All Payments and Recurring Invoices ----------
/** GET /business/invoices/payments: both days included, the firm's calendar; this year by default. */
export const ListPaymentsQuery = z
  .strictObject({
    /** Clients Review 2 (G11): one client's payments (a client out of reach lists none). */
    clientId: z.uuid().optional(),
    /**
     * Dashboard Review 2 (C4): the payments on invoices of this service's engagements, as Service
     * Breakdown adds them up; NONE: invoices of no engagement (its "Other").
     */
    serviceId: z.union([z.uuid(), z.literal('NONE')]).optional(),
    from: CalendarDate.optional(),
    to: CalendarDate.optional(),
    search: SearchText.optional(),
    page: z.coerce.number().int().min(1).max(100_000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: 'The start date is after the end date',
    path: ['to'],
  });
export type ListPaymentsQuery = z.input<typeof ListPaymentsQuery>;

/**
 * One payment of any invoice: Stripe's (once its webhook confirmed it; less confirmed refunds) or
 * one the firm recorded by hand (a voided one stays listed as Voided).
 */
export const PaymentRow = z.object({
  id: z.uuid(),
  source: z.enum(['STRIPE', 'RECORDED']),
  invoice: z.object({ id: z.uuid(), number: z.string() }),
  client: z.object({ id: z.uuid(), displayName: z.string() }),
  method: PaymentMethodKey,
  /** Negative on a REFUNDED row: a confirmed refund (its id is the refund's). */
  amountCents: z.number().int(),
  /** The day the money came in (a refund: the day it was confirmed), on the firm's calendar. */
  receivedOn: CalendarDate,
  /** RECEIVED: a payment; REFUNDED: a refund of one, on its own day; VOIDED: a voided record. */
  status: z.enum(['RECEIVED', 'REFUNDED', 'VOIDED']),
});
export type PaymentRow = z.infer<typeof PaymentRow>;

export const PaymentPage = z.object({
  items: z.array(PaymentRow),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  from: CalendarDate,
  to: CalendarDate,
  /**
   * Money received in the range, less the refunds confirmed in it (never a voided record): the
   * dashboard's revenue for the same days.
   */
  receivedCents: z.number().int(),
});
export type PaymentPage = z.infer<typeof PaymentPage>;

/**
 * GET /business/invoices/recurring: the firm's recurring invoice schedules (read only: they are
 * made with IP-F18). `amountCents`: each invoice's lines before discount and tax.
 */
export const RecurringInvoiceRow = z.object({
  id: z.uuid(),
  name: z.string(),
  client: z.object({ id: z.uuid(), displayName: z.string() }),
  frequency: BillingFrequency,
  /** CUSTOM only: every `count` weeks, months or years (R1, Oct 28); null for the others. */
  interval: z.object({ count: z.number().int().min(1), unit: RecurringIntervalUnit }).nullable(),
  nextSendOn: CalendarDate.nullable(),
  status: RecurringInvoiceStatus,
  amountCents: z.number().int(),
  autoSend: z.boolean(),
  autopay: z.boolean(),
  /**
   * Invoices Review 3 R05: it only waits for its draft invoice to be sent: nothing was made yet.
   * It can be ended (the draft stays, as a one-time invoice) but not paused or resumed.
   */
  waiting: z.boolean().optional(),
});
export type RecurringInvoiceRow = z.infer<typeof RecurringInvoiceRow>;
export const RecurringInvoiceList = z.object({ items: z.array(RecurringInvoiceRow) });
export type RecurringInvoiceList = z.infer<typeof RecurringInvoiceList>;

/**
 * GET /business/invoices/recurring/{id} (IP-F18): one schedule with what it bills, the invoices it
 * made, its next send days in the firm's time zone (none while paused or ended) and its history.
 * Staff see their clients' schedules; the history names who acted, never amounts or lines.
 */
export const RecurringInvoiceDetail = RecurringInvoiceRow.extend({
  startOn: CalendarDate,
  endOn: CalendarDate.nullable(),
  maxOccurrences: z.number().int().nullable(),
  /** Invoices made so far, the first one included. */
  occurrences: z.number().int(),
  delivery: InvoiceDelivery,
  /** True while it only waits for its draft invoice to be sent (R05: it can only be ended). */
  waiting: z.boolean(),
  /** The firm's time zone, the one the send days are in. */
  timezone: z.string(),
  /** The next send days; Payroll Review 3 F13: none on or after `billingStop.stopsOn`. */
  upcoming: z.array(CalendarDate).max(3),
  /**
   * Payroll Review 3 F13: the service this schedule bills had its billing stopped (Service &
   * Billing): no invoice is made for a period on or after `stopsOn` until billing resumes there.
   * Null while the service is billed, or when the schedule bills no service.
   */
  billingStop: z
    .object({ engagementId: z.uuid(), service: z.string(), stopsOn: CalendarDate })
    .nullable()
    .optional(),
  /**
   * Why it is paused, when nobody pressed Pause: its client was archived. Restoring the client does
   * not resume it. Null when it is not paused, or when someone paused it.
   */
  pausedReason: z.enum(['CLIENT_ARCHIVED']).nullable().default(null),
  /** R13: its tax rate was removed, so each invoice is made as a draft without tax to complete. */
  taxRateRemoved: z.boolean().default(false),
  lines: z.array(
    z.object({
      description: z.string(),
      quantity: z.number(),
      unitAmountCents: z.number().int(),
      taxable: z.boolean(),
      /** R03: the package or plan the line bills, as on the invoice it started from. */
      package: z.object({ id: z.uuid(), name: z.string() }).nullable().optional(),
    }),
  ),
  discountCents: Cents.default(0),
  /** Copied to each invoice the schedule creates. */
  discountReason: z.string().nullable().default(null),
  invoices: z.array(
    z.object({
      id: z.uuid(),
      number: z.string(),
      periodOn: CalendarDate,
      status: InvoiceStatus,
      totalCents: z.number().int(),
    }),
  ),
  history: z.array(z.object({ action: z.string(), at: DateTime, by: z.string().nullable() })),
});
export type RecurringInvoiceDetail = z.infer<typeof RecurringInvoiceDetail>;

/** PATCH /business/invoices/recurring/{id} (Owner and Admin): whether its invoices go out by themselves. */
export const UpdateRecurringInvoiceRequest = z.strictObject({ autoSend: z.boolean() });
export type UpdateRecurringInvoiceRequest = z.input<typeof UpdateRecurringInvoiceRequest>;

/** GET /business/invoices/{id}/pdf: a 5-minute link to the invoice as a PDF. */
export const InvoicePdfLink = z.object({ url: z.string(), expiresAt: DateTime });
export type InvoicePdfLink = z.infer<typeof InvoicePdfLink>;
export type UpdateInvoiceRequest = z.input<typeof UpdateInvoiceRequest>;

/**
 * POST /business/invoices/{id}/send (Owner and Admin). Invoices Review 3 R08: the send names its
 * channel. `emailClient: true` is Send to Client (the email and the portal notice); `false` is
 * Publish to Portal (the portal notice only, no email). It is kept on the invoice, so a scheduled
 * send and the later reminders follow it. Left out: the invoice's own setting, as before.
 */
export const SendInvoiceRequest = z.strictObject({ emailClient: z.boolean().optional() });
export type SendInvoiceRequest = z.input<typeof SendInvoiceRequest>;

/** POST /business/invoices/{id}/cancel (Owner and Admin). The reason stays with the firm. */
export const CancelInvoiceRequest = z.strictObject({
  reason: text(500, 'many', 'Say why the invoice is canceled'),
});
export type CancelInvoiceRequest = z.input<typeof CancelInvoiceRequest>;

export const PaymentId = z.uuid();

/**
 * POST /business/invoices/{id}/payments/{paymentId}/refunds (Owner and Admin): returns part or
 * all of a SUCCEEDED payment to the client's card or account through Stripe. The refund is
 * PENDING until Stripe's webhook confirms it; the invoice stays PAID. A bank payment (ACH) is
 * refunded in full only (Q23 IP-041), confirmed once Stripe's refund.updated says it succeeded.
 * 409 NOT_REFUNDABLE, REFUND_TOO_LARGE or BANK_REFUND_FULL_ONLY; 503 PAYMENT_PROVIDER_UNAVAILABLE.
 */
export const RefundPaymentRequest = z.strictObject({
  /** At most the payment's `refundableCents`. */
  amountCents: Amount.min(1, 'Refund at least $0.01'),
  /**
   * A new random id each time the refund dialog opens (`crypto.randomUUID()`), sent again
   * unchanged on a retry: the API passes it to Stripe as the idempotency key, so a double click
   * or a retry after a timeout or a 503 refunds once. A retry of a refund already made answers the
   * invoice as it is (200, no second refund), even once that refund has used up the payment.
   */
  idempotencyKey: z.uuid(),
});
export type RefundPaymentRequest = z.input<typeof RefundPaymentRequest>;

export const OfflinePaymentId = z.uuid();

/**
 * IP-F12: the payment a receipt is for, a Stripe one or a recorded (offline) one: POST
 * /business/invoices/{id}/payments/{paymentId}/receipts or
 * /business/invoices/{id}/offline-payments/{offlinePaymentId}/receipts (Owner and Admin).
 */
export type ReceiptFor = { paymentId: string } | { offlinePaymentId: string };

/**
 * POST /business/invoices/{id}/offline-payments (Owner and Admin): records a check or cash payment
 * on an OPEN invoice, at most its balance due; the invoice turns PAID when the money received
 * covers the total. The API first ends an open Pay Now checkout the client left (409
 * PAYMENT_IN_PROGRESS when the client already paid on it). 409 NOT_OPEN, AMOUNT_TOO_LARGE,
 * DUPLICATE_CHECK_NUMBER or PAYMENT_IN_PROGRESS; 400 for a day after the firm's today.
 */
export const RecordOfflinePaymentRequest = z
  .strictObject({
    method: OfflineMethod,
    amountCents: Amount.min(1, 'Record at least $0.01'),
    /**
     * The check number (required for a check) or a cash receipt number: up to 20 letters, digits
     * and hyphens, starting with a letter or digit. Left out when there is none (empty is 400).
     */
    reference: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/,
        'Use up to 20 letters, digits or hyphens, starting with a letter or digit',
      )
      .optional(),
    /** The day the money arrived: from 2000-01-01, and not after the firm's today. */
    receivedOn: CalendarDate.refine((d) => d >= '2000-01-01', 'Enter a date from 2000 on'),
    /** For the firm only. Left out when there is none (empty is 400). */
    note: text(500, 'many', 'Add a note').optional(),
    /** IP-F12: Deposit To, one of the firm's live deposit accounts (404 otherwise). */
    depositAccountId: z.uuid().optional(),
    /**
     * IP-F12: email the client a receipt once the payment is recorded. Left out: the firm's
     * Automatic Receipts setting decides. The firm's own notice goes either way.
     */
    sendReceipt: z.boolean().optional(),
    /**
     * A new random id each time the dialog opens, sent again unchanged on a retry: a retry of a
     * payment already recorded answers the invoice as it is (200, nothing recorded twice).
     */
    idempotencyKey: z.uuid(),
  })
  .superRefine((body, ctx) => {
    if (body.method === 'CHECK' && !body.reference) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'Enter the check number' });
    }
  });
export type RecordOfflinePaymentRequest = z.input<typeof RecordOfflinePaymentRequest>;

/**
 * POST /business/invoices/{id}/offline-payments/{offlinePaymentId}/void (Owner and Admin): the
 * payment no longer counts; a PAID invoice it no longer covers reopens (OPEN). 409 ALREADY_VOIDED, or PAYMENT_IN_PROGRESS (retry)
 * while another payment or cancel holds the invoice.
 */
export const VoidOfflinePaymentRequest = z.strictObject({
  reason: text(500, 'many', 'Say why the payment is voided'),
});
export type VoidOfflinePaymentRequest = z.input<typeof VoidOfflinePaymentRequest>;

// ---------- Portal (the signed-in client) ----------
/** One of the client's invoices (Receipts & Invoices). Never a draft. */
export const MyInvoice = z.object({
  id: z.uuid(),
  number: z.string(),
  service: ServiceLink.nullable(),
  /** The Service column: the service's title, or else the first line's description. */
  title: z.string(),
  status: MyInvoiceStatus,
  section: MyInvoiceSection,
  currency: z.string(),
  /** Past Invoices show this (the amount billed). */
  totalCents: Cents,
  /** Current invoices show this (what is left to pay); 0 once paid or canceled. */
  balanceDueCents: Cents,
  /** The day it was issued, or (Upcoming, or canceled while Upcoming) its scheduled day. */
  issuedOn: CalendarDate,
  dueOn: CalendarDate.nullable(),
  /** Open with a balance and past its due date on the firm's calendar (`dueState` OVERDUE). */
  overdue: z.boolean(),
  /**
   * Invoices Review 3 R01: Due Soon, Due Tomorrow, Due Today or Overdue on the firm's calendar,
   * by the same rule as the firm's Invoices (`invoiceDueState`); null when none applies.
   */
  dueState: InvoiceDueState.nullable().default(null),
  paidAt: DateTime.nullable(),
  canceledAt: DateTime.nullable(),
  /** A payment was submitted and waits for Stripe's confirmation: show "Processing", not Paid. */
  paymentProcessing: z.boolean(),
  /**
   * Pay Now shows: open, something left to pay, nothing processing, and the firm takes online
   * payments. Upcoming, paid and canceled invoices are never payable.
   */
  canPay: z.boolean(),
  /**
   * Q22 (I-N05): Pay Now offers a tip: the invoice allows one and Settings > Payments' Tipping is
   * on now. Only meaningful while `canPay`.
   */
  tipOffered: z.boolean().default(false),
});
export type MyInvoice = z.infer<typeof MyInvoice>;

/** GET /portal/{firmSlug}/me/invoices/{id} ("View"): lines, totals and the payment history. */
export const MyInvoiceDetail = MyInvoice.extend({
  ...AmountDetail,
  /** The invoice's legal issuer; payment methods and payment accounts stay firm-wide. */
  issuer: BusinessEntityInvoiceIdentity.nullable().default(null),
  /** The firm's terms and notes for the client (IP-F02); the firm's internal note never comes. */
  paymentTerms: PaymentTerm.nullable(),
  notesToClient: z.string().nullable(),
  /** Invoices Review 3 R04: the invoice template's memo and footer, as on the firm's PDF. */
  memo: z.string().nullable().optional(),
  footer: z.string().nullable().optional(),
  /** Newest first. */
  payments: z.array(MyInvoicePayment),
  /** Check and cash payments the firm recorded, live ones only; newest first. */
  offlinePayments: z.array(MyOfflinePayment),
});
export type MyInvoiceDetail = z.infer<typeof MyInvoiceDetail>;

/**
 * GET /portal/{firmSlug}/me/invoices. The view, the status filter and the search work together on
 * one list. Search matches the invoice number and the Service column. `section` gives one of the
 * two tables (left out: both, CURRENT first). CURRENT: soonest due date first (none last); PAST:
 * newest first (paid or canceled).
 */
export const ListMyInvoicesQuery = z.strictObject({
  view: MyInvoiceView.optional().default('ALL'),
  status: MyInvoiceStatus.optional(),
  search: SearchText.optional(),
  section: MyInvoiceSection.optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type ListMyInvoicesQuery = z.input<typeof ListMyInvoicesQuery>;

export const MyInvoiceList = z.object({
  items: z.array(MyInvoice).max(100),
  nextCursor: z.string().nullable(),
  /**
   * The firm takes online payments now (its Stripe account can take charges). False: no Pay
   * Now anywhere; say "Contact the firm to pay".
   */
  paymentsEnabled: z.boolean(),
  /**
   * Q23 (IP-041): Pay Now also takes a U.S. bank account (ACH, instant verification only): the
   * firm turned bank payments on and Stripe's ACH is active for it.
   */
  bankPayments: z.boolean().default(false),
});
export type MyInvoiceList = z.infer<typeof MyInvoiceList>;

/**
 * POST /portal/{firmSlug}/me/invoices/{id}/checkout ("Pay Now"). The amount, currency and invoice
 * come from the database, so a body with any other field (an amount, say) is 400. Q22 (R1-4): an
 * optional tip in whole cents, only where `tipOffered` (409 TIP_NOT_OFFERED otherwise). It may be
 * at most the balance due, and balance + tip at most `INVOICE_LIMITS.maxCents` (400 otherwise).
 */
export const PayInvoiceRequest = z.strictObject({
  tipCents: z
    .number()
    .int('Use whole cents for the tip')
    .min(0, 'The tip cannot be negative')
    .max(INVOICE_LIMITS.maxCents, 'The tip is too large')
    .optional(),
});
export type PayInvoiceRequest = z.input<typeof PayInvoiceRequest>;

/**
 * Stripe's hosted checkout only: https, the host exactly checkout.stripe.com, no port and no user
 * part. So a bug or a tampered answer can never send a client to a lookalike payment page. A
 * custom checkout domain, if Rasel ever wants one, is added here.
 */
const StripeCheckoutUrl = z
  .url({ protocol: /^https$/, hostname: /^checkout\.stripe\.com$/ })
  .refine((url) => {
    const u = new URL(url);
    return u.port === '' && u.username === '' && u.password === '';
  }, 'Not a Stripe checkout link');

/** Mock mode's link: it opens nothing, so the page stays where it is. */
const MockCheckoutUrl = z.string().regex(/^mock:checkout\//, 'Not a checkout link');

/** Where to send the browser: Stripe's hosted checkout for this invoice, until `expiresAt`. */
export const CheckoutLink = z.object({
  url: z.union([StripeCheckoutUrl, MockCheckoutUrl]),
  expiresAt: DateTime,
});
export type CheckoutLink = z.infer<typeof CheckoutLink>;

/**
 * Stripe sends the client back to /{firmSlug}/invoices with `?checkout=success&invoice={id}` or
 * `?checkout=canceled&invoice={id}`. Success is not Paid yet: the invoice shows Paid (or
 * processing) once the webhook confirms it, usually within seconds, so refetch. Parse the page's
 * search params with this; anything else reads as no return.
 */
export const CheckoutReturn = z.object({
  checkout: z.enum(['success', 'canceled']).optional().catch(undefined),
  invoice: z.uuid().optional().catch(undefined),
});
export type CheckoutReturn = z.infer<typeof CheckoutReturn>;

/** Stable `error.code` values of this module, besides the generic ones in ApiError. */
export const InvoiceErrorCode = z.enum([
  /** 409: only a draft can be changed or sent. */
  'NOT_DRAFT',
  /** 409: a draft with nothing to pay (a zero total) cannot be sent; cancel it instead. */
  'ZERO_TOTAL',
  /** 409: the due date is before the day the invoice would open; change it first. */
  'DUE_DATE_PASSED',
  /** 409: the invoice is paid or canceled, which is final. */
  'INVOICE_CLOSED',
  /**
   * 409 (cancel): the invoice holds money (a live offline payment, or a Stripe payment not refunded
   * in full): void or refund it first.
   */
  'HAS_PAYMENTS',
  /**
   * 409 (offline payment): only an open invoice takes a payment (not a draft, upcoming, paid or
   * canceled).
   */
  'NOT_OPEN',
  /** 409 (offline payment): more than the balance due. */
  'AMOUNT_TOO_LARGE',
  /**
   * 409 (offline payment): this check number (any case) is already recorded on a live payment of
   * this invoice; void that one first, or check the number.
   */
  'DUPLICATE_CHECK_NUMBER',
  /** 409 (void): the offline payment is voided already. */
  'ALREADY_VOIDED',
  /** 409: the client is archived; restore the client first (as in api.clients). */
  'CLIENT_ARCHIVED',
  /** 409 (Pay Now): not open for payment: upcoming, paid, canceled, or nothing left to pay. */
  'NOT_PAYABLE',
  /**
   * 409: a submitted payment waits for Stripe's confirmation: no second payment, and the firm
   * cannot cancel the invoice until it settles.
   */
  'PAYMENT_IN_PROGRESS',
  /** 409 (Pay Now): the firm cannot take online payments yet (no Stripe account taking charges). */
  'PAYMENTS_NOT_SET_UP',
  /**
   * 409 (Pay Now, Q22): a tip on an invoice that does not offer one (the invoice does not allow
   * it, or Settings > Payments' Tipping is off now).
   */
  'TIP_NOT_OFFERED',
  /** 409 (refund): the payment is not SUCCEEDED (pending, failed, or refunded in full already). */
  'NOT_REFUNDABLE',
  /** 409 (refund): more than the payment's `refundableCents`. */
  'REFUND_TOO_LARGE',
  /** 409 (refund, Q23 IP-041): a bank payment (ACH) is refunded in full only. */
  'BANK_REFUND_FULL_ONLY',
  /**
   * 409 (IP-F03, create or update): a file to attach is internal, still being checked for viruses,
   * or blocked; share it with the client in Documents, or wait for its check.
   */
  'ATTACHMENT_NOT_SHAREABLE',
  /**
   * 409 (IP-F04, create or update): a tip or payment-before-due option the firm has not turned on
   * in Settings > Payments; turn it on there first.
   */
  'OPTION_NOT_ENABLED',
  /**
   * 409 (IP-F12, Send Receipt): the payment has not succeeded (or was voided), so there is nothing
   * to give a receipt for.
   */
  'RECEIPT_NOT_AVAILABLE',
  /**
   * 409 (IP-F05, save or send): the schedule's end date comes before its second invoice, which
   * then would never be made; choose a later end date or turn Recurring off.
   */
  'RECURRING_END_TOO_SOON',
  /**
   * 409 (Invoices Review 3 R05, create or update with Recurring on): the invoice's total is $0, so
   * a schedule would bill nothing. Nothing is saved: no invoice and no schedule. Add an amount,
   * or turn Recurring off to keep a $0 draft.
   */
  'RECURRING_ZERO_TOTAL',
  /**
   * 409 (create, update): the payment terms are neither standard nor in the firm's own list (nor
   * the draft's current terms); choose other terms.
   */
  'TERMS_NOT_OFFERED',
  /**
   * 409 (IP-F10, Resend): only an open invoice with something still to pay can be sent again; a
   * draft is sent, a scheduled one waits for its day, a paid or canceled one is done.
   */
  'NOT_RESENDABLE',
  /**
   * 409 (IP-F18, pause, resume, end): the schedule is not in a state that allows it (resume a
   * paused one, pause an active one, end either); one waiting for its draft can only be ended
   * (R05), and is otherwise changed through that draft.
   */
  'RECURRING_STATE',
  /**
   * 503 (Pay Now, refund): Stripe did not answer; nothing was charged or refunded. Try again in a
   * moment (a refund with the same `idempotencyKey`).
   */
  'PAYMENT_PROVIDER_UNAVAILABLE',
  /**
   * 409 (IP-F10, archive): only a draft is archived for now. Paid and canceled ones follow once the
   * database lets their `archived_at` change (R1); an open or upcoming one is still owed.
   */
  'NOT_ARCHIVABLE',
  /** 409 (IP-F10, delete): only a draft never sent is deleted (archived); archive any other. */
  'NOT_DELETABLE',
  /** 409 (IP-F10): the invoice is archived; restore it first. */
  'INVOICE_ARCHIVED',
]);
export type InvoiceErrorCode = z.infer<typeof InvoiceErrorCode>;

/**
 * What users see for this module's codes: `errorMessage(error, INVOICE_ERRORS)` on the firm's
 * invoice pages and the portal's Receipts & Invoices. errorMessage() alone
 * (apps/web/src/lib/errors.ts) knows only the generic codes.
 */
export const INVOICE_ERRORS = {
  NOT_DRAFT: 'This invoice has been sent, so it can no longer be changed. Reload to see it.',
  ZERO_TOTAL: 'There is nothing to pay on this invoice. Cancel it instead.',
  DUE_DATE_PASSED: 'The due date has passed. Choose a later due date, then send it.',
  INVOICE_CLOSED: 'This invoice is paid or canceled, so it can no longer be changed.',
  RECURRING_STATE: 'This recurring invoice cannot do that now. Reload to see its status.',
  NOT_RESENDABLE:
    'Only a sent invoice with something still to pay can be sent again. Reload to see it.',
  HAS_PAYMENTS:
    'This invoice has payments. Void its check or cash payments and refund its card payments first.',
  NOT_OPEN: 'Only an open invoice can take a payment. Reload to see its status.',
  AMOUNT_TOO_LARGE: 'The payment is more than the balance due on this invoice.',
  DUPLICATE_CHECK_NUMBER: 'This check number is already recorded on this invoice.',
  ALREADY_VOIDED: 'This payment is voided already. Reload to see it.',
  NOT_ARCHIVABLE: 'Only a draft invoice can be archived for now.',
  NOT_DELETABLE: 'Only a draft that was never sent can be deleted. Archive this one instead.',
  INVOICE_ARCHIVED: 'This invoice is archived. Restore it first.',
  CLIENT_ARCHIVED: 'This client is archived. Restore the client first.',
  NOT_PAYABLE: 'This invoice is not open for payment. Reload to see its status.',
  PAYMENT_IN_PROGRESS:
    'A payment for this invoice is being processed. It will show here once it is confirmed.',
  PAYMENTS_NOT_SET_UP: 'Online payment is not available yet. Please contact the firm to pay.',
  TIP_NOT_OFFERED: 'A tip cannot be added to this invoice. Pay without a tip.',
  NOT_REFUNDABLE: 'This payment cannot be refunded. Reload to see its status.',
  REFUND_TOO_LARGE: 'The refund is more than what is left of this payment.',
  BANK_REFUND_FULL_ONLY: 'A bank payment can only be refunded in full.',
  ATTACHMENT_NOT_SHAREABLE:
    'A file can be attached once it is shared with the client and has passed its virus check.',
  OPTION_NOT_ENABLED: 'Turn this option on in Settings > Payments first.',
  RECEIPT_NOT_AVAILABLE: 'A receipt can be sent once the payment has gone through.',
  RECURRING_END_TOO_SOON:
    'The schedule ends before its second invoice. Choose a later end date or turn Recurring off.',
  RECURRING_ZERO_TOTAL:
    'A recurring invoice needs a total above $0.00. Nothing was saved. Add an amount, or turn Recurring off to save a $0.00 draft.',
  TERMS_NOT_OFFERED:
    "These payment terms are not in your firm's list. Choose other terms, or add them in Settings > Payments.",
  PAYMENT_PROVIDER_UNAVAILABLE:
    'The payment service is not answering. Nothing was charged or refunded. Try again in a moment.',
} as const satisfies Record<InvoiceErrorCode, string>;
