import {
  ApiRequestError,
  AddInvoiceHistoryRequest,
  CancelInvoiceRequest,
  CorrectInvoiceRequest,
  CreateInvoiceRequest,
  type FirmInvoicePayment,
  Invoice,
  type InvoiceHistoryItem,
  type InvoiceTimelineEvent,
  type InvoiceTimelineItem,
  type InvoiceTimelineOutcome,
  type InvoiceWorkQueueItem,
  type InvoiceWorkQueueView,
  InvoiceId,
  INVOICE_LIMITS,
  PayInvoiceRequest,
  type InvoiceListItem,
  type InvoiceRefund,
  type InvoicesClient,
  type InvoiceStatus,
  invoiceDueState,
  isInvoiceOverdue,
  lineAmountCents,
  ListInvoicesQuery,
  ListMyInvoicesQuery,
  ListPaymentsQuery,
  type PaymentRow,
  type MemberRef,
  MY_INVOICE_SECTIONS,
  MY_INVOICE_VIEWS,
  type MyInvoice,
  type MyInvoiceDetail,
  type MyInvoicesClient,
  myInvoiceStatus,
  type OfflinePayment,
  OfflinePaymentId,
  parseInput,
  PaymentId,
  PaymentMethodKey,
  PaymentMethodsQuery,
  RecordOfflinePaymentRequest,
  RefundPaymentRequest,
  SendInvoiceRequest,
  UpdateInvoiceRequest,
  VoidOfflinePaymentRequest,
  type PaymentTerm,
  type InvoiceRecurrence,
  recurrenceLocked,
  recurrenceProblem,
  recurrenceWaiting,
  recurringPeriodOn,
  type InvoiceAttachment,
  invoiceTaxCents,
  invoiceNumber,
  type RecurringInvoiceDetail,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { mockMe } from './appointments';
import lvpLogoLight from './assets/lvp-logo-light.png';
import { clientFixtures, firstClientId, type MockFirmRole, mockStaff } from './clients';
import { engagementFixtures } from './engagements';
import { catalogPackageRef, catalogServiceRef } from './services-pricing';
import { documentFixtures } from './documents';
import {
  mockLiveDepositAccount,
  mockLivePreferences,
  mockLiveTaxRate,
  mockLiveTemplate,
} from './payment-preferences';
import { mockBillingStops } from './service-billing-link';
import { mockOffset } from './tasks';
import { teamFixtures } from './team';
import { settingsFixture } from './settings';

/**
 * Mock data for `api.invoices` (firm) and `api.myInvoices(slug)` (portal), R7. Synthetic data
 * only, on R10's mock clients and services. Same input checks, rules, error codes and error order
 * (403, 400, 404, 409) as the API. Amounts are computed here as the database computes them.
 * `pay` answers a `mock:` checkout link that opens nothing and marks nothing paid; `refund` adds a
 * PENDING refund that stays pending (no Stripe webhook here). `recordPayment` and `voidPayment`
 * keep check and cash payments as the database does (PAID once covered, reopened by a void). Dates follow today, so every client
 * status shows. Nothing is built until the first call.
 */
const DAY = 86_400_000;
/** The mock firm's time zone: "today", Due Soon and overdue follow its calendar, as in the API. */
const FIRM_TIME_ZONE = 'America/New_York';
/** The firm's calendar date of an instant. */
const dateOf = (instant: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: FIRM_TIME_ZONE }).format(new Date(instant));
const today = () => dateOf(new Date());
/** A calendar date `days` after (or before) `date`. */
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** Midday in the firm's time zone on that date (EDT; close enough for a mock). */
const noonOn = (date: string) => `${date}T16:00:00.000Z`;
const now = () => new Date().toISOString();
const invoiceId = (n: number) => `0199b6e1-0000-7000-8000-${String(n).padStart(12, '0')}`;
const lineId = (n: number) => `0199b6e2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const paymentId = (n: number) => `0199b6e3-0000-7000-8000-${String(n).padStart(12, '0')}`;
const refundId = (n: number) => `0199b6e4-0000-7000-8000-${String(n).padStart(12, '0')}`;
const offlineId = (n: number) => `0199b6e5-0000-7000-8000-${String(n).padStart(12, '0')}`;
const recurringId = (n: number) => `0199b6e6-0000-7000-8000-${String(n).padStart(12, '0')}`;

/** A payment as the database keeps it; what is refunded and refundable is computed from it. */
type Payment = Omit<
  FirmInvoicePayment,
  | 'refundedCents'
  | 'refundableCents'
  | 'receiptSentAt'
  | 'tipCents'
  | 'methodType'
  | 'last4'
  | 'disputed'
> & {
  /** Q23: the client disputed it with their bank (left out: no). */
  disputed?: boolean;
  /** Q22: the tip charged with it (none: 0). */
  tipCents?: number;
  /** Q23: how it was paid (left out: a card ending 4242 once it went through). */
  methodType?: string | null;
  last4?: string | null;
};
/** An invoice as the database keeps it: amounts and the client's view are computed from it. */
interface Row {
  id: string;
  number: string;
  clientId: string;
  engagementId: string | null;
  /** I-N01: the Requested engagement an invoice made for a catalog service (as the API's). */
  requested?: { id: string; title: string } | null;
  status: InvoiceStatus;
  lines: {
    id: string;
    description: string;
    quantity: number;
    unitAmountCents: number;
    taxable?: boolean;
    /** R03: the package or plan the line bills, with the name it had then. */
    package?: { id: string; name: string } | null;
  }[];
  discountCents: number;
  discountReason?: string | null;
  scheduledFor: string | null;
  dueOn: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  canceledAt: string | null;
  cancelReason: string | null;
  /** IP-F10: archived, never deleted; left out on the sample rows: none. */
  archivedAt?: string | null;
  createdBy: MemberRef | null;
  /** IP-F02; left out on the sample rows: none. */
  paymentTerms?: PaymentTerm | null;
  notesToClient?: string | null;
  internalNote?: string | null;
  /** IP-F03: the rate as chosen (kept if the firm archives it), staff, template and files. */
  tax?: { id: string; name: string; rateBps: number } | null;
  assignedTo?: MemberRef | null;
  template?: { id: string; name: string } | null;
  attachments?: InvoiceAttachment[];
  /** IP-F04; left out on the sample rows: the email on, the others off. */
  emailClient?: boolean;
  allowTip?: boolean;
  requirePaymentBeforeDue?: boolean;
  /** IP-F05: the schedule it starts; left out on the sample rows: one-time. */
  recurring?: InvoiceRecurrence | null;
  createdAt: string;
  updatedAt: string;
  /** Submitted payments, newest first (checkouts the client left are never kept). */
  payments: Payment[];
  /** Check and cash payments, voided ones included, newest first. */
  offline: OfflinePayment[];
}

let fixtures: { rows: readonly Row[]; invoices: readonly Invoice[] } | undefined;

/**
 * The firm's invoices. Client 1 (the signed-in portal client) has one of each: Pending, Due Soon
 * (one past due), one with a payment processing, Upcoming, four Paid (one partly refunded, one
 * after a failed bank payment, one by check with a voided cash payment), Canceled, one canceled
 * while Upcoming (still shown as Canceled), plus a draft and a draft canceled before it was sent
 * (neither reaches the portal). Client 2 (Sam Staff's) and client 3 (not Sam's) have one open
 * invoice each.
 */
function built() {
  if (fixtures) return fixtures;
  const day = (n: number) => addDays(today(), n);
  const service = (n: number) => engagementFixtures()[n - 1]!.id;
  const client = (n: number) => clientFixtures()[n - 1]!.id;
  let nextLine = 1;
  const lines = (...items: [description: string, quantity: number, unitAmountCents: number][]) =>
    items.map(([description, quantity, unitAmountCents]) => ({
      id: lineId(nextLine++),
      description,
      quantity,
      unitAmountCents,
    }));
  const paid = (n: number, amountCents: number, on: string, refunds: InvoiceRefund[] = []) => ({
    id: paymentId(n),
    amountCents,
    currency: 'usd',
    status: 'SUCCEEDED' as const,
    paidAt: noonOn(on),
    createdAt: noonOn(on),
    failureCode: null,
    refunds,
  });
  const row = (n: number, data: Partial<Row> & Pick<Row, 'number' | 'lines'>): Row => {
    const createdAt = data.issuedAt ?? noonOn(day(-1));
    return {
      id: invoiceId(n),
      clientId: firstClientId,
      engagementId: null,
      status: 'OPEN',
      discountCents: 0,
      discountReason: null,
      scheduledFor: null,
      dueOn: null,
      issuedAt: null,
      paidAt: null,
      canceledAt: null,
      cancelReason: null,
      createdBy: mockMe,
      createdAt,
      updatedAt: createdAt,
      payments: [],
      offline: [],
      ...data,
    };
  };
  const rows = [
    row(1, {
      number: 'INV-2026-0101',
      engagementId: service(2),
      lines: lines(['Monthly bookkeeping, September', 1, 30_000]),
      discountCents: 2_500,
      discountReason: 'Fake early-payment courtesy',
      issuedAt: noonOn(day(-20)),
      dueOn: day(20),
      // Set before I-D01 withdrew it: stored, and shown nowhere.
      requirePaymentBeforeDue: true,
    }),
    row(2, {
      number: 'INV-2026-0102',
      // Q22: offers a tip at Pay Now while Tipping is on.
      allowTip: true,
      engagementId: service(1),
      lines: lines(
        ['Individual tax preparation (Form 1040)', 1, 40_000],
        ['Schedule C, business income', 1, 5_000],
      ),
      issuedAt: noonOn(day(-10)),
      dueOn: day(4),
    }),
    row(3, {
      number: 'INV-2026-0098',
      lines: lines(['Tax planning consultation (hours)', 1.5, 15_000]),
      issuedAt: noonOn(day(-45)),
      dueOn: day(-15),
    }),
    row(4, {
      number: 'INV-2026-0100',
      engagementId: service(2),
      lines: lines(['Catch-up bookkeeping, July and August', 2, 15_000]),
      issuedAt: noonOn(day(-12)),
      dueOn: day(18),
      payments: [
        {
          id: paymentId(4),
          amountCents: 30_000,
          currency: 'usd',
          status: 'PENDING',
          // Q23: a bank debit (ACH) the bank is still settling.
          methodType: 'us_bank_account',
          last4: '6789',
          paidAt: null,
          createdAt: noonOn(day(-1)),
          failureCode: null,
          refunds: [],
        },
      ],
    }),
    row(5, {
      number: 'INV-2026-0106',
      engagementId: service(2),
      status: 'SCHEDULED',
      lines: lines(['Monthly bookkeeping, October', 1, 30_000]),
      scheduledFor: day(12),
      dueOn: day(26),
      createdAt: noonOn(day(-2)),
      updatedAt: noonOn(day(-2)),
    }),
    row(6, {
      number: 'INV-2026-0081',
      engagementId: service(3),
      status: 'PAID',
      lines: lines(['Individual tax preparation (Form 1040)', 1, 25_000]),
      issuedAt: noonOn('2026-03-01'),
      dueOn: '2026-03-15',
      paidAt: noonOn('2026-03-10'),
      // Q22: paid with a 15% tip at Pay Now.
      payments: [{ ...paid(6, 25_000, '2026-03-10'), tipCents: 3_750 }],
    }),
    row(7, {
      number: 'INV-2026-0012',
      engagementId: service(2),
      status: 'PAID',
      lines: lines(['Bookkeeping setup', 1, 15_000]),
      issuedAt: noonOn('2026-01-10'),
      dueOn: '2026-01-25',
      paidAt: noonOn('2026-01-20'),
      // Partly refunded: one confirmed refund.
      payments: [
        paid(7, 15_000, '2026-01-20', [
          {
            id: refundId(1),
            amountCents: 2_500,
            currency: 'usd',
            status: 'SUCCEEDED',
            refundedAt: noonOn('2026-02-03'),
            createdAt: noonOn('2026-02-02'),
          },
        ]),
      ],
    }),
    row(8, {
      number: 'INV-2025-0072',
      status: 'PAID',
      lines: lines(['Business formation (LLC filing and EIN)', 1, 27_500]),
      issuedAt: noonOn('2025-12-05'),
      dueOn: '2025-12-20',
      paidAt: noonOn('2025-12-15'),
      payments: [
        // Q23 (IP-041): paid by bank (ACH), then disputed by the client with their bank.
        {
          ...paid(9, 27_500, '2025-12-15'),
          methodType: 'us_bank_account',
          last4: '6789',
          disputed: true,
        },
        {
          id: paymentId(8),
          amountCents: 27_500,
          currency: 'usd',
          status: 'FAILED',
          paidAt: null,
          createdAt: noonOn('2025-12-08'),
          failureCode: 'insufficient_funds',
          refunds: [],
        },
      ],
    }),
    row(9, {
      number: 'INV-2026-0090',
      engagementId: service(4),
      status: 'CANCELED',
      lines: lines(['Payroll processing, September', 2, 7_500]),
      issuedAt: noonOn('2026-09-01'),
      dueOn: '2026-09-15',
      canceledAt: noonOn('2026-09-05'),
      cancelReason: 'Payroll service ended; billed in error.',
    }),
    row(10, {
      number: 'INV-2026-0107',
      engagementId: service(1),
      status: 'DRAFT',
      lines: lines(['Amended return (Form 1040-X)', 1, 20_000]),
      dueOn: day(30),
    }),
    row(11, {
      number: 'INV-2026-0103',
      status: 'CANCELED',
      lines: lines(['Notary fee', 1, 2_500]),
      dueOn: day(10),
      canceledAt: noonOn(day(-3)),
      cancelReason: 'Created by mistake.',
      createdAt: noonOn(day(-4)),
      updatedAt: noonOn(day(-3)),
    }),
    // Canceled while SCHEDULED: the client saw it as Upcoming, so it stays as Canceled.
    row(14, {
      number: 'INV-2026-0097',
      engagementId: service(2),
      status: 'CANCELED',
      lines: lines(['Monthly bookkeeping, November (prepaid)', 1, 30_000]),
      scheduledFor: day(5),
      dueOn: day(19),
      canceledAt: noonOn(day(-2)),
      cancelReason: 'Client moved to quarterly billing.',
      createdAt: noonOn(day(-6)),
      updatedAt: noonOn(day(-2)),
    }),
    // Paid by check; a cash payment recorded by mistake was voided.
    row(15, {
      number: 'INV-2026-0095',
      engagementId: service(1),
      status: 'PAID',
      lines: lines(['Prior-year return review', 1, 12_000]),
      issuedAt: noonOn(day(-30)),
      dueOn: day(-16),
      paidAt: noonOn(day(-20)),
      offline: [
        {
          id: offlineId(2),
          method: 'CHECK',
          amountCents: 12_000,
          currency: 'usd',
          reference: '1042',
          receivedOn: day(-20),
          note: null,
          recordedBy: mockMe,
          recordedAt: noonOn(day(-20)),
          voidedAt: null,
          voidedBy: null,
          voidReason: null,
          depositAccount: null,
          receiptSentAt: null,
        },
        {
          id: offlineId(1),
          method: 'CASH',
          amountCents: 12_000,
          currency: 'usd',
          reference: null,
          receivedOn: day(-21),
          note: null,
          recordedBy: mockMe,
          recordedAt: noonOn(day(-21)),
          voidedAt: noonOn(day(-21)),
          voidedBy: mockMe,
          voidReason: 'Recorded on the wrong invoice.',
          depositAccount: null,
          receiptSentAt: null,
        },
      ],
    }),
    row(12, {
      number: 'INV-2026-0104',
      clientId: client(2),
      lines: lines(['Quarterly tax planning, Q3', 1, 20_000]),
      issuedAt: noonOn(day(-5)),
      dueOn: day(25),
    }),
    row(13, {
      number: 'INV-2026-0105',
      clientId: client(3),
      lines: lines(['Individual tax preparation (Form 1040)', 1, 35_000]),
      issuedAt: noonOn(day(-3)),
      dueOn: day(27),
    }),
  ];
  // Parsed, so a fixture that breaks the contract fails on first use.
  const invoices = rows.map((r) => Invoice.parse(toInvoice(r, today())));
  fixtures = { rows, invoices };
  return fixtures;
}

/** The fixtures as the firm sees them. Built on first use: importing this file runs nothing. */
export function invoiceFixtures(): readonly Invoice[] {
  return built().invoices;
}

const copy = <T>(value: T): T => structuredClone(value);

/** The day `n` months after `d` (YYYY-MM-DD; the mock's schedules bill on the 1st). */
const plusMonths = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x.toISOString().slice(0, 10);
};
let schedules: Map<string, RecurringInvoiceDetail> | null = null;
/** IP-F18: the mock's recurring invoices (an active monthly one, a paused quarterly one), per page. */
export function mockSchedules(): Map<string, RecurringInvoiceDetail> {
  if (schedules) return schedules;
  const [a, b] = clientFixtures();
  const first = `${today().slice(0, 8)}01`;
  const next = plusMonths(first, 1);
  const base = (
    id: string,
    c: { id: string; displayName: string },
    name: string,
    over: Partial<RecurringInvoiceDetail>,
  ): RecurringInvoiceDetail => ({
    id,
    name,
    client: { id: c.id, displayName: c.displayName },
    frequency: 'MONTHLY',
    interval: null,
    nextSendOn: next,
    status: 'ACTIVE',
    amountCents: 45_000,
    autoSend: false,
    autopay: false,
    startOn: plusMonths(first, -2),
    endOn: null,
    maxOccurrences: null,
    occurrences: 3,
    delivery: 'EMAIL_AND_PORTAL',
    waiting: false,
    timezone: 'America/New_York',
    upcoming: [next, plusMonths(next, 1), plusMonths(next, 2)],
    lines: [
      { description: 'Monthly bookkeeping', quantity: 1, unitAmountCents: 45_000, taxable: false },
    ],
    pausedReason: null,
    taxRateRemoved: false,
    discountCents: 0,
    discountReason: null,
    invoices: [0, 1, 2].map((k) => ({
      id: `0199c3b1-0000-7000-8000-${String(k + 1).padStart(12, '0')}`,
      number: `INV-2026-R${k + 1}`,
      periodOn: plusMonths(first, -k),
      status: k === 0 ? 'OPEN' : 'PAID',
      totalCents: 45_000,
    })),
    history: [{ action: 'started', at: new Date().toISOString(), by: mockMe.name }],
    ...over,
  });
  schedules = new Map(
    [
      base('0199c3b0-0000-7000-8000-000000000001', a!, 'Monthly bookkeeping', {}),
      base('0199c3b0-0000-7000-8000-000000000002', b!, 'Quarterly payroll review', {
        frequency: 'QUARTERLY',
        status: 'PAUSED',
        amountCents: 30_000,
        occurrences: 1,
        upcoming: [],
        lines: [
          {
            description: 'Payroll review',
            quantity: 1,
            unitAmountCents: 30_000,
            taxable: false,
          },
        ],
        invoices: [],
        history: [{ action: 'paused', at: new Date().toISOString(), by: mockMe.name }],
      }),
    ].map((d) => [d.id, d]),
  );
  return schedules;
}
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const notFound = () => fail(404, 'NOT_FOUND', 'Not found');
const sum = (values: number[]) => values.reduce((total, v) => total + v, 0);
const page = <T>(items: T[], query: { cursor?: string | undefined; limit: number }) => {
  const start = mockOffset(query.cursor);
  const next = start + query.limit;
  return { items: items.slice(start, next), nextCursor: next < items.length ? String(next) : null };
};
const processing = (r: Row) => r.payments.some((p) => p.status === 'PENDING');
/** Confirmed refunds of a payment. */
const refunded = (p: Payment) =>
  sum(p.refunds.filter((x) => x.status === 'SUCCEEDED').map((x) => x.amountCents));
/** What a new refund may take: the amount less refunds that are not FAILED, while SUCCEEDED. */
const refundable = (p: Payment) =>
  p.status === 'SUCCEEDED'
    ? // Q22: the tip is refundable with the payment.
      p.amountCents +
      (p.tipCents ?? 0) -
      sum(p.refunds.filter((x) => x.status !== 'FAILED').map((x) => x.amountCents))
    : 0;
/** The firm's view of a payment. */
const firmPayment = (p: Payment): FirmInvoicePayment => {
  // Q23: a payment that went through shows how it was paid (the mock's default: card 4242).
  const done = p.status === 'SUCCEEDED' || p.status === 'REFUNDED';
  return {
    ...p,
    tipCents: p.tipCents ?? 0,
    methodType: p.methodType ?? (done ? 'card' : null),
    last4: p.last4 ?? (done ? '4242' : null),
    disputed: p.disputed ?? false,
    refundedCents: refunded(p),
    refundableCents: refundable(p),
    receiptSentAt: receiptsSent().get(p.id) ?? null,
  };
};
/** IP-F12: the last receipt sent for each payment (Stripe or offline), by payment id. */
let receiptTimes: Map<string, string> | undefined;
const receiptsSent = () => (receiptTimes ??= new Map());

const live = (r: Row) => r.offline.filter((o) => o.voidedAt === null);
/**
 * The amounts the database keeps, and what is still to pay: the money received counts Stripe
 * payments that succeeded (refunded ones in full) and live offline payments, as the database's
 * app_invoice_paid_cents does, so a refund never makes money owed again.
 */
function figures(r: Row) {
  const lines = r.lines.map((l) => ({
    ...l,
    taxable: l.taxable ?? false,
    amountCents: lineAmountCents(l.quantity, l.unitAmountCents),
  }));
  const subtotalCents = sum(lines.map((l) => l.amountCents));
  // IP-F03: as the database computes it.
  const taxableSubtotalCents = sum(lines.filter((l) => l.taxable).map((l) => l.amountCents));
  const taxCents = r.tax
    ? invoiceTaxCents(taxableSubtotalCents, subtotalCents, r.discountCents, r.tax.rateBps)
    : 0;
  const totalCents = subtotalCents - r.discountCents + taxCents;
  const received = r.payments.filter((p) => p.status === 'SUCCEEDED' || p.status === 'REFUNDED');
  const amountPaidCents =
    sum(received.map((p) => p.amountCents)) + sum(live(r).map((o) => o.amountCents));
  const refundedCents = sum(received.map(refunded));
  const unpaid = r.status === 'DRAFT' || r.status === 'SCHEDULED' || r.status === 'OPEN';
  return {
    lines,
    subtotalCents,
    discountCents: r.discountCents,
    discountReason: r.discountReason ?? null,
    tax: r.tax
      ? { name: r.tax.name, rateBps: r.tax.rateBps, taxableSubtotalCents, cents: taxCents }
      : null,
    attachments: r.attachments ?? [],
    requirePaymentBeforeDue: r.requirePaymentBeforeDue ?? false,
    totalCents,
    amountPaidCents,
    refundedCents,
    balanceDueCents: unpaid ? Math.max(0, totalCents - amountPaidCents) : 0,
  };
}

const serviceOf = (r: Row) => {
  const e = engagementFixtures().find((x) => x.id === r.engagementId);
  if (e) return { id: e.id, title: e.title };
  return r.requested && r.requested.id === r.engagementId ? { ...r.requested } : null;
};
const titleOf = (r: Row) => serviceOf(r)?.title ?? r.lines[0]?.description ?? '';

/** R04, as the API: the invoice template's memo, footer and logo switch, on every copy. */
function templateText(r: Row) {
  const t = r.template ? mockLiveTemplate(r.template.id) : undefined;
  return { memo: t?.memo ?? null, footer: t?.footer ?? null, showLogo: t?.showLogo !== false };
}

/**
 * `firmSide`: the firm's screens read the logo from the invoice's issuer (R04), so it carries the
 * firm's uploaded logo or else the mock firm's own, as the workspace's branding does.
 */
/** The mock firm's own logo, as an absolute address on whatever site shows it. */
const mockFirmLogo = () =>
  new URL(
    lvpLogoLight.src,
    typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
  ).href;

function invoiceIssuer(showLogo = true, firmSide = false) {
  const settings = settingsFixture();
  const logoUrl = settings.logoLightUrl ?? settings.logoUrl ?? (firmSide ? mockFirmLogo() : null);
  return {
    legalName: settings.business.legalName ?? settings.name,
    addressLine1: settings.addressLine1,
    addressLine2: settings.addressLine2,
    city: settings.city,
    state: settings.state,
    postalCode: settings.postalCode,
    country: settings.country,
    logoUrl: showLogo ? logoUrl : null,
  };
}

function toListItem(r: Row, day: string): InvoiceListItem {
  const c = clientFixtures().find((x) => x.id === r.clientId);
  const f = figures(r);
  return {
    id: r.id,
    number: r.number,
    client: { id: r.clientId, displayName: c?.displayName ?? '' },
    service: serviceOf(r),
    title: titleOf(r),
    status: r.status,
    clientStatus: myInvoiceStatus(r, day),
    currency: 'usd',
    totalCents: f.totalCents,
    balanceDueCents: f.balanceDueCents,
    scheduledFor: r.scheduledFor,
    dueOn: r.dueOn,
    overdue: isInvoiceOverdue(r, day),
    dueState: invoiceDueState(
      { status: r.status, dueOn: r.dueOn, balanceDueCents: f.balanceDueCents },
      day,
    ),
    // IP-F07: the mock has no email outbox; an invoice that opened was emailed then (IP-F04:
    // unless its email was off).
    sentAt: r.emailClient === false ? null : r.issuedAt,
    issuedAt: r.issuedAt,
    paidAt: r.paidAt,
    canceledAt: r.canceledAt,
    archivedAt: r.archivedAt ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    // I-N10 as the API: how money came in (the mock's Stripe payments are cards).
    paymentMethods: [
      ...new Set([
        ...r.payments
          .filter((p) => p.status === 'SUCCEEDED' || p.status === 'REFUNDED')
          .map(() => 'CARD' as const),
        ...r.offline.filter((o) => !o.voidedAt).map((o) => o.method),
      ]),
    ],
  };
}

function toInvoice(r: Row, day: string): Invoice {
  const { totalCents: _t, balanceDueCents: _b, ...f } = figures(r);
  return copy({
    ...toListItem(r, day),
    ...f,
    issuer: invoiceIssuer(templateText(r).showLogo, true),
    memo: templateText(r).memo,
    footer: templateText(r).footer,
    payments: r.payments.map(firmPayment),
    offlinePayments: r.offline,
    cancelReason: r.cancelReason,
    createdBy: r.createdBy,
    paymentTerms: r.paymentTerms ?? null,
    notesToClient: r.notesToClient ?? null,
    internalNote: r.internalNote ?? null,
    recurring: r.recurring ?? null,
    assignedTo: r.assignedTo ?? null,
    template: r.template ?? null,
    taxRateId: r.tax?.id ?? null,
    emailClient: r.emailClient ?? true,
    allowTip: r.allowTip ?? false,
  });
}

/**
 * Q22: Settings > Payments' Tipping. A portal spec turns it on for its tab with sessionStorage
 * 'firmivra-mock:tipping' = 'on' (the portal runs without the firm's settings page).
 */
function mockTipping(): boolean {
  try {
    if (typeof window !== 'undefined' && sessionStorage.getItem('firmivra-mock:tipping') === 'on')
      return true;
  } catch {
    // No storage: the settings' switch.
  }
  return mockLivePreferences().taxesAndFees.tippingEnabled;
}

/** The client's view; only for invoices the portal shows. */
function toMine(r: Row, day: string, paymentsEnabled: boolean): MyInvoice {
  const status = myInvoiceStatus(r, day);
  if (!status) throw notFound();
  const f = figures(r);
  const paymentProcessing = processing(r);
  // Invoices Review 3 R01: the firm's due rule, as the API.
  const dueState = invoiceDueState(
    { status: r.status, dueOn: r.dueOn, balanceDueCents: f.balanceDueCents },
    day,
  );
  return {
    id: r.id,
    number: r.number,
    service: serviceOf(r),
    title: titleOf(r),
    status,
    section: MY_INVOICE_SECTIONS.CURRENT.includes(status) ? 'CURRENT' : 'PAST',
    currency: 'usd',
    totalCents: f.totalCents,
    balanceDueCents: f.balanceDueCents,
    issuedOn: r.issuedAt ? dateOf(r.issuedAt) : (r.scheduledFor ?? day),
    dueOn: r.dueOn,
    overdue: dueState === 'OVERDUE',
    dueState,
    paidAt: r.paidAt,
    canceledAt: r.canceledAt,
    paymentProcessing,
    canPay: r.status === 'OPEN' && f.balanceDueCents > 0 && !paymentProcessing && paymentsEnabled,
    // Q22: as the API, the invoice allows a tip and Settings > Payments' Tipping is on now.
    tipOffered: !!r.allowTip && mockTipping(),
  };
}

function toMyDetail(r: Row, day: string, paymentsEnabled: boolean): MyInvoiceDetail {
  const { totalCents: _t, balanceDueCents: _b, ...f } = figures(r);
  return copy({
    ...toMine(r, day, paymentsEnabled),
    ...f,
    // R03, as the API: the package reference is the firm's; the client's lines carry none.
    lines: f.lines.map(({ package: _p, ...l }) => l),
    issuer: invoiceIssuer(templateText(r).showLogo),
    memo: templateText(r).memo,
    footer: templateText(r).footer,
    // The client's: never the firm's internal note.
    paymentTerms: r.paymentTerms ?? null,
    notesToClient: r.notesToClient ?? null,
    // No failure codes or refund rows for the client: the page says a payment failed and offers
    // Pay again, and shows what was refunded.
    payments: r.payments.map((p) => {
      const { failureCode: _f, refunds: _r, methodType, last4: _l, disputed: _d, ...rest } = p;
      const method =
        methodType === 'card' ? 'CARD' : methodType === 'us_bank_account' ? 'ACH' : null;
      return { ...rest, method, tipCents: p.tipCents ?? 0, refundedCents: refunded(p) };
    }),
    // Live ones only: method, amount and day (no reference, note or who recorded it).
    offlinePayments: live(r).map(({ id, method, amountCents, currency, receivedOn }) => ({
      id,
      method,
      amountCents,
      currency,
      receivedOn,
    })),
  });
}

/** Each mock keeps its own rows; callers always get copies, like a real API response. */
function store() {
  const rows: Row[] = built().rows.map((r) => structuredClone(r));
  let next = 108;
  let nextLine = 1000;
  let nextRefund = 100;
  let nextOffline = 100;
  let nextRecurring = 100;
  return {
    rows,
    recurringId: () => recurringId(nextRecurring++),
    refundId: () => refundId(nextRefund++),
    offlineId: () => offlineId(nextOffline++),
    /** `{invoiceId}` of each offline payment by its idempotency key (keys are per firm). */
    offlineKeys: new Map<string, string>(),
    /** `{paymentId}:{idempotencyKey}` of the refunds made through this mock (keys are per payment). */
    refunds: new Set<string>(),
    /** R10: the invoices whose emailed links were turned off. */
    endedLinks: new Set<string>(),
    /**
     * The API numbers invoices: Invoices Review 3 R16, `{prefix}{year}-{4 digits}` with the firm's
     * saved prefix (Settings > Payments), after the last number of that prefix and year.
     */
    add: (data: Omit<Row, 'id' | 'number'>): Row => {
      const n = next++;
      const prefix = mockLivePreferences().invoiceDefaults.invoicePrefix;
      const year = today().slice(0, 4);
      const last = Math.max(
        0,
        ...rows.map((x) =>
          x.number.startsWith(`${prefix}${year}-`)
            ? Number(x.number.slice(prefix.length + 5)) || 0
            : 0,
        ),
      );
      const r = { ...data, id: invoiceId(n), number: invoiceNumber(prefix, year, last + 1) };
      rows.unshift(r);
      return r;
    },
    /** A draft's fields from a parsed create or update body. */
    draft: (
      b: ReturnType<typeof UpdateInvoiceRequest.parse>,
      currentReason?: string | null,
      current: Row['lines'] = [],
    ) => ({
      // R03, as the API: a live package of the firm, or the one the invoice already carries.
      lines: b.lines.map(({ packageId, ...l }) => {
        const kept = current.find((c) => c.package?.id === packageId)?.package;
        const found = packageId ? catalogPackageRef(packageId) : undefined;
        if (packageId && !(found?.live || kept)) throw fail(404, 'NOT_FOUND', 'Not found');
        return {
          ...l,
          id: lineId(nextLine++),
          package: packageId
            ? found?.live
              ? { id: found.id, name: found.name }
              : (kept ?? null)
            : null,
        };
      }),
      discountCents: b.discountCents,
      discountReason: b.discountCents === 0 ? null : (b.discountReason ?? currentReason ?? null),
      dueOn: b.dueOn,
      scheduledFor: b.scheduledFor ?? null,
      paymentTerms: b.paymentTerms ?? null,
      notesToClient: b.notesToClient ?? null,
      internalNote: b.internalNote ?? null,
    }),
  };
}

let liveRows: Row[] | null = null;
/**
 * Invoices Review 3 R06 (mock mode): an invoice by id, as the appointments mock links it: its
 * number and client, from the page's own invoices (ones made in this session included).
 */
export function mockInvoiceRef(id: string) {
  const r = (liveRows ?? built().rows).find((x) => x.id === id);
  return r ? { id: r.id, number: r.number, clientId: r.clientId } : undefined;
}

/**
 * An in-memory `api.invoices`. `role: 'STAFF'` is Sam Staff, as in mocks/clients.ts: only the
 * invoices of clients 1 and 2 (assigned to Sam) exist for him, and every change is 403.
 * `paymentsEnabled: false` is a firm whose Stripe account cannot take payments yet.
 */
export function createInvoicesMock(
  options: { role?: MockFirmRole; paymentsEnabled?: boolean } = {},
): InvoicesClient {
  const s = store();
  liveRows = s.rows;
  const staffOnly = options.role === 'STAFF';
  const paymentsEnabled = options.paymentsEnabled ?? true;
  const forbidden = () => fail(403, 'FORBIDDEN', 'This action is not permitted');
  /** Owner and Admin only, before any other check (the API's guard runs first). */
  const manager = () => {
    if (staffOnly) throw forbidden();
  };
  /** The client of the firm the user may reach: 404 for an unknown one or (Staff) not theirs. */
  const reachable = (clientId: string) => {
    const c = clientFixtures().find((x) => x.id === clientId);
    if (!c || (staffOnly && c.assignedTo?.userId !== mockStaff.userId)) throw notFound();
    return c;
  };
  const visible = (r: Row) =>
    !staffOnly ||
    clientFixtures().some((c) => c.id === r.clientId && c.assignedTo?.userId === mockStaff.userId);
  const histories = new Map<string, InvoiceHistoryItem[]>();
  // Invoices Review 3 R07: each invoice's sends (the invoice, reminders, receipts), newest first.
  const timelines = new Map<string, InvoiceTimelineItem[]>();
  /** The client's address, masked as the API masks it. */
  const maskedEmail = (clientId: string) => {
    const email = clientFixtures().find((c) => c.id === clientId)?.email ?? 'client@example.test';
    return `${email[0]}\u2022\u2022\u2022${email.slice(email.lastIndexOf('@'))}`;
  };
  const timelineItem = (
    r: Row,
    event: InvoiceTimelineEvent,
    at: string,
    extra: { automatic?: boolean; outcome?: InvoiceTimelineOutcome } = {},
  ): InvoiceTimelineItem => {
    // As the API: an invoice with its email off reaches the client in the portal only.
    const emailed = (r.emailClient ?? true) || event === 'RECEIPT';
    return {
      id: crypto.randomUUID(),
      event,
      actor: extra.automatic ? null : { userId: mockMe.userId, name: mockMe.name },
      automatic: extra.automatic ?? false,
      at,
      channel: emailed ? 'EMAIL' : 'PORTAL',
      destination: emailed ? maskedEmail(r.clientId) : 'Client portal notice',
      outcome: emailed ? (extra.outcome ?? 'SENT') : 'NOT_EMAILED',
    };
  };
  /** The invoice's timeline: what the fixtures imply (it was sent when issued) until it changes. */
  const timelineOf = (r: Row): InvoiceTimelineItem[] => {
    const known = timelines.get(r.id);
    if (known) return known;
    const items: InvoiceTimelineItem[] = [];
    // Invoices Review 3 R10: INV-2026-0104's invoice email failed (a Failed Sends row).
    if (r.issuedAt)
      items.push(
        timelineItem(r, 'INVOICE_SENT', r.issuedAt, {
          ...(r.id === invoiceId(12) ? { outcome: 'FAILED' as const } : {}),
        }),
      );
    // The overdue fixture (INV-2026-0098) has one of each outcome, oldest first.
    if (r.id === invoiceId(3) && r.dueOn) {
      const sys = { automatic: true };
      items.push(
        timelineItem(r, 'REMINDER', noonOn(addDays(r.dueOn, -3)), sys),
        timelineItem(r, 'OVERDUE_NOTICE', noonOn(addDays(r.dueOn, 1)), {
          ...sys,
          outcome: 'FAILED',
        }),
        {
          ...timelineItem(r, 'OVERDUE_NOTICE', noonOn(addDays(r.dueOn, 8)), sys),
          channel: 'PORTAL',
          destination: 'Client portal notice',
          outcome: 'NOT_EMAILED',
        },
        timelineItem(r, 'OVERDUE_NOTICE', noonOn(addDays(r.dueOn, 15)), {
          ...sys,
          outcome: 'QUEUED',
        }),
      );
    }
    items.reverse();
    timelines.set(r.id, items);
    return items;
  };
  /** A send made here goes on top; the first for the invoice is the send, later ones resends. */
  const addSend = (r: Row, at: string) => {
    const items = timelineOf(r);
    const again = items.some((i) => i.event === 'INVOICE_SENT' || i.event === 'INVOICE_RESENT');
    items.unshift(timelineItem(r, again ? 'INVOICE_RESENT' : 'INVOICE_SENT', at));
  };
  const find = (id: string) => {
    const r = s.rows.find((x) => x.id === id && visible(x));
    if (!r) throw notFound();
    return r;
  };
  /** One of this client's services, or 404. */
  const engagementOf = (clientId: string, engagementId: string | null | undefined) => {
    if (!engagementId) return null;
    const e = engagementFixtures().find((x) => x.id === engagementId && x.clientId === clientId);
    if (!e) throw notFound();
    return e.id;
  };
  /**
   * Invoices Review 2 I-N01, as the API: a catalog service (active, else 404, checked even beside
   * `engagementId`, which then decides) for the client's ACTIVE engagement of it, else its
   * Requested one, made once per client and service and kept only when the save goes through.
   */
  const requested = new Map<string, { id: string; title: string }>();
  const linkOf = (
    clientId: string,
    b: { engagementId?: string | null; serviceId?: string },
  ): { engagementId: string | null; requested: Row['requested']; keep: () => void } => {
    const none = () => undefined;
    if (!b.serviceId) {
      return { engagementId: engagementOf(clientId, b.engagementId), requested: null, keep: none };
    }
    const sv = catalogServiceRef(b.serviceId);
    if (!sv) throw notFound();
    if (b.engagementId) {
      return { engagementId: engagementOf(clientId, b.engagementId), requested: null, keep: none };
    }
    const active = engagementFixtures().find(
      (x) => x.clientId === clientId && x.service.id === sv.id && x.status === 'ACTIVE',
    );
    if (active) return { engagementId: active.id, requested: null, keep: none };
    const key = `${clientId}:${sv.id}`;
    const made = requested.get(key) ?? { id: crypto.randomUUID(), title: `${sv.name} (Requested)` };
    return { engagementId: made.id, requested: made, keep: () => requested.set(key, made) };
  };
  const notDraft = () => fail(409, 'NOT_DRAFT', 'Only a draft can be changed or sent');
  /**
   * IP-F03, as the API: the firm's live rate and template (a draft keeps its own), an active
   * member, and the client's shared, clean files; 404 or 409 otherwise.
   */
  const extras = (
    clientId: string,
    current: Row | null,
    b: ReturnType<typeof UpdateInvoiceRequest.parse>,
  ): Partial<Row> => {
    const rate = b.taxRateId
      ? b.taxRateId === current?.tax?.id
        ? current.tax
        : mockLiveTaxRate(b.taxRateId)
      : null;
    if (b.taxRateId && !rate) throw notFound();
    const template = b.templateId
      ? b.templateId === current?.template?.id
        ? current.template
        : mockLiveTemplate(b.templateId)
      : null;
    if (b.templateId && !template) throw notFound();
    const member = b.assignedUserId
      ? teamFixtures().find((m) => m.user.id === b.assignedUserId && m.status === 'ACTIVE')
      : null;
    if (b.assignedUserId && !member) throw notFound();
    const docs = (b.documentIds ?? []).map((id) =>
      documentFixtures().documents.find((d) => d.id === id && d.clientId === clientId),
    );
    if (docs.some((d) => !d)) throw notFound();
    if (docs.some((d) => d && (d.direction === 'INTERNAL' || d.scanStatus !== 'CLEAN'))) {
      throw fail(409, 'ATTACHMENT_NOT_SHAREABLE', 'The file is internal or not checked yet');
    }
    // IP-F04: the tip while Settings has it on. As the API (I-D01): requirePaymentBeforeDue is
    // accepted and ignored, so a stored one stays as it is.
    const fees = mockLivePreferences().taxesAndFees;
    if (b.allowTip && !current?.allowTip && !fees.tippingEnabled) {
      throw fail(409, 'OPTION_NOT_ENABLED', 'Turn this option on in Settings > Payments first.');
    }
    return {
      ...(b.emailClient === undefined ? {} : { emailClient: b.emailClient }),
      ...(b.allowTip === undefined ? {} : { allowTip: b.allowTip }),
      tax: rate ? { id: rate.id, name: rate.name, rateBps: rate.rateBps } : null,
      template: template ? { id: template.id, name: template.name } : null,
      assignedTo: member ? { userId: member.user.id, name: member.user.name } : null,
      ...(b.documentIds === undefined
        ? {}
        : {
            attachments: docs.flatMap((d) =>
              d
                ? [
                    {
                      documentId: d.id,
                      fileName: d.fileName,
                      contentType: d.contentType,
                      sizeBytes: d.sizeBytes,
                    },
                  ]
                : [],
            ),
          }),
    };
  };
  const endTooSoon = () =>
    fail(409, 'RECURRING_END_TOO_SOON', 'The schedule ends before its second invoice');
  /** IP-F05, as the API: the second invoice's day; 409 when the end comes before it. */
  const nextAfter = (startOn: string, rule: InvoiceRecurrence, endOn: string | null) => {
    const next = recurringPeriodOn(startOn, rule, 1);
    if (endOn !== null && endOn < next) throw endTooSoon();
    return next;
  };
  /** A draft's schedule waits PAUSED, auto-send and AutoPay off; off is none. */
  const waitingSchedule = (
    current: InvoiceRecurrence | null,
    input: ReturnType<typeof UpdateInvoiceRequest.parse>['recurring'],
    scheduledFor: string | null,
  ): InvoiceRecurrence | null => {
    if (!input) return null;
    const custom = input.frequency === 'CUSTOM';
    const day = today();
    const startOn = scheduledFor && scheduledFor > day ? scheduledFor : day;
    const endOn = input.endOn ?? null;
    const rule = {
      id: current?.id ?? s.recurringId(),
      frequency: input.frequency,
      intervalCount: custom ? (input.intervalCount ?? null) : null,
      intervalUnit: custom ? (input.intervalUnit ?? null) : null,
      startOn,
      nextSendOn: null,
      endOn,
      maxOccurrences: endOn === null ? (input.maxOccurrences ?? null) : null,
      occurrences: 0,
      status: 'PAUSED' as const,
      autoSend: false,
      autopay: false,
    };
    return { ...rule, nextSendOn: nextAfter(startOn, rule, endOn) };
  };
  /** R05, as the API: a recurring invoice of $0 is refused before anything is saved. */
  const zeroRecurring = (b: {
    recurring?: unknown;
    lines: { quantity: number; unitAmountCents: number; taxable: boolean }[];
    discountCents: number;
    taxRateId?: string | null;
  }) => {
    if (!b.recurring) return;
    const rateBps = b.taxRateId ? (mockLiveTaxRate(b.taxRateId)?.rateBps ?? 0) : 0;
    const amounts = b.lines.map((l) => ({
      taxable: l.taxable,
      cents: lineAmountCents(l.quantity, l.unitAmountCents),
    }));
    const subtotal = sum(amounts.map((a) => a.cents));
    const taxable = sum(amounts.filter((a) => a.taxable).map((a) => a.cents));
    const totalCents =
      subtotal - b.discountCents + invoiceTaxCents(taxable, subtotal, b.discountCents, rateBps);
    if (totalCents <= 0) {
      throw fail(409, 'RECURRING_ZERO_TOTAL', 'A recurring invoice needs a total above $0');
    }
  };
  /** R05, as the API's list: the schedules of drafts not sent yet, waiting PAUSED. */
  const waitingSchedules = (): RecurringInvoiceDetail[] =>
    s.rows
      .filter((r) => r.status === 'DRAFT' && r.recurring?.status === 'PAUSED')
      .filter((r) => r.recurring!.occurrences === 0 && visible(r))
      .map((r) => {
        const rule = r.recurring!;
        const c = clientFixtures().find((x) => x.id === r.clientId);
        return {
          id: rule.id,
          name: titleOf(r).slice(0, 100),
          client: { id: r.clientId, displayName: c?.displayName ?? '' },
          frequency: rule.frequency,
          interval:
            rule.frequency === 'CUSTOM' && rule.intervalCount && rule.intervalUnit
              ? { count: rule.intervalCount, unit: rule.intervalUnit }
              : null,
          nextSendOn: rule.nextSendOn,
          status: 'PAUSED' as const,
          amountCents: figures(r).totalCents,
          autoSend: false,
          autopay: false,
          startOn: rule.startOn,
          endOn: rule.endOn,
          maxOccurrences: rule.maxOccurrences,
          occurrences: 0,
          delivery: r.emailClient === false ? ('PORTAL' as const) : ('EMAIL_AND_PORTAL' as const),
          waiting: true,
          timezone: 'America/New_York',
          upcoming: [],
          lines: r.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitAmountCents: l.unitAmountCents,
            taxable: l.taxable ?? false,
          })),
          pausedReason: null,
          taxRateRemoved: false,
          discountCents: r.discountCents,
          discountReason: r.discountReason ?? null,
          invoices: [],
          history: [{ action: 'created', at: r.createdAt, by: r.createdBy?.name ?? null }],
        };
      });
  /** Sending starts it from the day the invoice opens. */
  const startSchedule = (r: InvoiceRecurrence | null, openOn: string) =>
    r && recurrenceWaiting(r)
      ? {
          ...r,
          status: 'ACTIVE' as const,
          startOn: openOn,
          nextSendOn: nextAfter(openOn, r, r.endOn),
          occurrences: 1,
        }
      : r;
  const archived = () => fail(409, 'CLIENT_ARCHIVED', 'Restore the client first');
  const isArchived = (r: Row) => !!clientFixtures().find((c) => c.id === r.clientId)?.archivedAt;

  return {
    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(ListInvoicesQuery, query);
      if (q.clientId) reachable(q.clientId);
      const day = today();
      const search = q.search?.toLowerCase();
      const found = s.rows
        .filter(visible)
        .filter((r) => !q.clientId || r.clientId === q.clientId)
        .filter((r) => !q.status || r.status === q.status)
        // IP-F10: archived ones only when asked for.
        .filter((r) =>
          q.archived === 'include' ? true : q.archived === 'only' ? !!r.archivedAt : !r.archivedAt,
        )
        .map((r) => toListItem(r, day))
        .filter(
          (i) =>
            !search ||
            i.number.toLowerCase().includes(search) ||
            i.client.displayName.toLowerCase().includes(search),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.number.localeCompare(a.number));
      return copy({ ...page(found, q), paymentsEnabled, today: day });
    },
    // Invoices Review 3 R10: the billing work queue, as the API builds it: drafts, scheduled
    // invoices, overdue balances and invoices whose newest email failed (never archived,
    // canceled or paid ones; Staff: their own clients).
    workQueue: async () => {
      await mockDelay();
      const day = today();
      const live = s.rows.filter((r) => visible(r) && !r.archivedAt);
      const item = (r: Row) => toListItem(r, day);
      const entry = (
        view: InvoiceWorkQueueView,
        r: Row,
        failedSend: InvoiceWorkQueueItem['failedSend'] = null,
      ): InvoiceWorkQueueItem => ({
        view,
        invoice: item(r),
        nextAction: (
          {
            DRAFTS: 'SEND',
            SCHEDULED: 'WAIT_FOR_SEND',
            OVERDUE: 'REMIND_OR_RECORD',
            FAILED_SENDS: 'RESEND',
          } as const
        )[view],
        failedSend,
      });
      const drafts = live
        .filter((r) => r.status === 'DRAFT')
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((r) => entry('DRAFTS', r));
      const scheduled = live
        .filter((r) => r.status === 'SCHEDULED')
        .sort((a, b) => (a.scheduledFor ?? '9999').localeCompare(b.scheduledFor ?? '9999'))
        .map((r) => entry('SCHEDULED', r));
      const overdue = live
        .filter((r) => r.status === 'OPEN')
        .filter((r) => {
          const i = item(r);
          return i.dueState === 'OVERDUE' && i.balanceDueCents > 0;
        })
        .sort((a, b) => (a.dueOn ?? '').localeCompare(b.dueOn ?? ''))
        .map((r) => entry('OVERDUE', r));
      const failed = live
        .filter((r) => r.status === 'OPEN')
        .flatMap((r) => {
          const last = timelineOf(r).find((i) => i.channel === 'EMAIL');
          return last?.outcome === 'FAILED'
            ? [
                entry('FAILED_SENDS', r, {
                  event:
                    last.event === 'REMINDER'
                      ? 'REMINDER'
                      : last.event === 'OVERDUE_NOTICE'
                        ? 'OVERDUE_NOTICE'
                        : 'INVOICE',
                  at: last.at,
                  destination: last.destination,
                }),
              ]
            : [];
        });
      return copy({
        items: [...drafts, ...scheduled, ...overdue, ...failed],
        counts: {
          DRAFTS: drafts.length,
          SCHEDULED: scheduled.length,
          OVERDUE: overdue.length,
          FAILED_SENDS: failed.length,
        },
        today: day,
      });
    },
    // IP-F20: the money collected by method, as the API sums it (mock Stripe payments are card).
    paymentMethods: async (query = {}) => {
      await mockDelay();
      const q = parseInput(PaymentMethodsQuery, query);
      const now = today();
      const from = q.from ?? `${now.slice(0, 4)}-01-01`;
      const to = q.to ?? now;
      const totals = new Map<PaymentMethodKey, { amountCents: number; count: number }>();
      // R17, as the API: the same money by month, every method together.
      const months = new Map<string, number>();
      // As the API (Dashboard Review 2): a payment on the day paid, a refund off on its own day.
      const add = (method: PaymentMethodKey, cents: number, payments: number, on: string) => {
        const t = totals.get(method) ?? { amountCents: 0, count: 0 };
        totals.set(method, { amountCents: t.amountCents + cents, count: t.count + payments });
        months.set(on.slice(0, 7), (months.get(on.slice(0, 7)) ?? 0) + cents);
      };
      const inRange = (on: string | null): on is string => on !== null && on >= from && on <= to;
      for (const r of s.rows.filter(visible)) {
        for (const p of r.payments) {
          if (p.status !== 'SUCCEEDED') continue;
          const paidOn = p.paidAt ? dateOf(p.paidAt) : null;
          if (inRange(paidOn)) add('CARD', p.amountCents, 1, paidOn);
          for (const x of p.refunds) {
            const refundedOn = x.refundedAt ? dateOf(x.refundedAt) : null;
            if (x.status === 'SUCCEEDED' && inRange(refundedOn))
              add('CARD', -x.amountCents, 0, refundedOn);
          }
        }
        for (const o of live(r))
          if (inRange(o.receivedOn)) add(o.method, o.amountCents, 1, o.receivedOn);
      }
      const items = PaymentMethodKey.options
        .filter((m) => (totals.get(m)?.amountCents ?? 0) > 0)
        .map((method) => ({ method, ...totals.get(method)! }));
      return copy({
        from,
        to,
        items,
        totalCents: items.reduce((n, i) => n + i.amountCents, 0),
        months: [...months]
          .filter(([, amountCents]) => amountCents !== 0)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, amountCents]) => ({ month, amountCents })),
      });
    },
    get: async (id) => {
      await mockDelay();
      return toInvoice(find(parseInput(InvoiceId, id)), today());
    },
    create: async (body) => {
      await mockDelay();
      manager();
      const b = parseInput(CreateInvoiceRequest, body);
      const client = reachable(b.clientId);
      engagementOf(client.id, b.engagementId);
      if (client.archivedAt) throw archived();
      zeroRecurring(b);
      const link = linkOf(client.id, b);
      const at = now();
      const r = s.add({
        clientId: client.id,
        engagementId: link.engagementId,
        requested: link.requested,
        status: 'DRAFT',
        ...s.draft(b),
        // R16, as the API: left out, the note to the client is the firm's Default memo, unless the
        // chosen template has its own.
        notesToClient:
          b.notesToClient !== undefined
            ? b.notesToClient
            : b.templateId && mockLiveTemplate(b.templateId)?.memo?.trim()
              ? null
              : mockLivePreferences().invoiceDefaults.defaultMemo?.trim() || null,
        ...extras(client.id, null, b),
        recurring: waitingSchedule(null, b.recurring, b.scheduledFor ?? null),
        issuedAt: null,
        paidAt: null,
        canceledAt: null,
        cancelReason: null,
        createdBy: mockMe,
        createdAt: at,
        updatedAt: at,
        payments: [],
        offline: [],
      });
      link.keep();
      return toInvoice(r, today());
    },
    update: async (id, body) => {
      await mockDelay();
      manager();
      const key = parseInput(InvoiceId, id);
      const b = parseInput(UpdateInvoiceRequest, body);
      const r = find(key);
      engagementOf(r.clientId, b.engagementId);
      // Invoices Review 2 I-N06 as the API: a draft, a scheduled invoice (it stays scheduled), or
      // a sent one with nothing paid, on the same number; a scheduled or sent one with a reason.
      if (r.status === 'PAID' || r.status === 'CANCELED')
        throw fail(409, 'INVOICE_CLOSED', 'This invoice is paid or canceled');
      if (r.archivedAt) throw fail(409, 'INVOICE_ARCHIVED', 'Restore this invoice first');
      if (isArchived(r)) throw archived();
      // R05, as the API: the same rule for a started schedule and a one-time invoice past its draft.
      const held = { status: r.status, recurring: r.recurring ?? null };
      const locked = recurrenceLocked(held);
      const problem = recurrenceProblem(held, b.recurring);
      if (problem) {
        throw new ApiRequestError(
          400,
          'VALIDATION_FAILED',
          'The request is not valid',
          undefined,
          undefined,
          [{ path: 'recurring', message: problem }],
        );
      }
      const sent = r.status === 'OPEN';
      if (r.status !== 'DRAFT' && !b.reason) {
        throw new ApiRequestError(
          400,
          'VALIDATION_FAILED',
          'The request is not valid',
          undefined,
          undefined,
          [{ path: 'reason', message: 'Say why the invoice changes' }],
        );
      }
      if (r.status === 'SCHEDULED' && (!b.scheduledFor || b.scheduledFor <= today()))
        throw fail(409, 'SCHEDULE_PASSED', 'Choose a send day after today');
      if (sent) {
        if (b.scheduledFor)
          throw fail(409, 'NOT_CORRECTABLE', 'An invoice already sent has no send day to change');
        // A payment Stripe is still settling (the API's PAYMENT_IN_PROGRESS).
        if (r.payments.some((p) => p.status === 'PENDING'))
          throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment is going through on this invoice');
        // Money on it (a payment that went through, refunded or not, or a live check or cash).
        if (
          r.payments.some((p) => p.status === 'SUCCEEDED' || p.status === 'REFUNDED') ||
          r.offline.some((o) => !o.voidedAt)
        )
          throw fail(409, 'HAS_PAYMENTS', 'This invoice has a payment on it');
      }
      if (!locked) zeroRecurring(b);
      const link = linkOf(r.clientId, b);
      const before = figures(r).totalCents;
      const was = { ...r };
      // R07: the earlier sends keep the channel they went by, whatever this edit sets.
      timelineOf(r);
      const change: Partial<Row> = {
        ...s.draft(b, r.discountReason, r.lines),
        ...extras(r.clientId, r, b),
        ...(locked
          ? {}
          : {
              recurring: waitingSchedule(r.recurring ?? null, b.recurring, b.scheduledFor ?? null),
            }),
        engagementId: link.engagementId,
        requested: link.requested ?? r.requested ?? null,
        updatedAt: now(),
      };
      Object.assign(r, change);
      const after = figures(r).totalCents;
      if (r.status !== 'DRAFT' && after <= 0) {
        Object.assign(r, was);
        throw new ApiRequestError(
          400,
          'VALIDATION_FAILED',
          'The request is not valid',
          undefined,
          undefined,
          [
            {
              path: 'lines',
              message: `A ${sent ? 'sent' : 'scheduled'} invoice must leave something to pay`,
            },
          ],
        );
      }
      if (r.status !== 'DRAFT') {
        const usd = (c: number) =>
          new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(c / 100);
        const total = before === after ? '' : ` (total ${usd(before)} to ${usd(after)})`;
        const item = {
          id: crypto.randomUUID(),
          type: 'ACTIVITY_LOGGED' as const,
          // Invoices Review 3 R02: a sent invoice's history says whether the client was told.
          body: `Invoice edited${total}: ${b.reason ?? ''}${
            sent
              ? b.sendUpdate === false
                ? ' (saved only, client not notified)'
                : ' (saved and sent to the client)'
              : ''
          }`,
          actor: { userId: mockMe.userId, name: mockMe.name },
          createdAt: now(),
        };
        histories.set(key, [item, ...(histories.get(key) ?? [])]);
      }
      link.keep();
      // R07: Save & Notify sends the updated invoice again (the API's default for a sent one).
      if (sent && b.sendUpdate !== false) addSend(r, now());
      return toInvoice(r, today());
    },
    // R10: as the API, how many emailed links were turned off (one per invoice here, then none).
    revokePayLinks: async (id) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      const revoked = s.endedLinks.has(r.id) ? 0 : 1;
      s.endedLinks.add(r.id);
      return { revoked };
    },
    resend: async (id) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      const view = toInvoice(r, today());
      if (view.status !== 'OPEN' || view.balanceDueCents <= 0) {
        throw fail(
          409,
          'NOT_RESENDABLE',
          'Only a sent invoice with something still to pay can be sent again',
        );
      }
      if (isArchived(r)) throw archived();
      addSend(r, now());
      return view;
    },
    send: async (id, body = {}) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      // R08: Send to Client (email too) or Publish to Portal (no email), kept on the invoice.
      const channel = parseInput(SendInvoiceRequest, body).emailClient;
      const chosen = channel === undefined ? {} : { emailClient: channel };
      // Q24 (I-N03, Send Now): a scheduled invoice opens now; its schedule keeps its days.
      if (r.status === 'SCHEDULED') {
        if (isArchived(r)) throw archived();
        if (figures(r).totalCents <= 0) {
          throw fail(409, 'ZERO_TOTAL', 'There is nothing to pay on this invoice');
        }
        const day = today();
        if (r.dueOn !== null && r.dueOn < day) {
          throw fail(409, 'DUE_DATE_PASSED', 'The due date has passed; change it first');
        }
        const at = now();
        Object.assign(r, {
          status: 'OPEN',
          issuedAt: at,
          scheduledFor: null,
          updatedAt: at,
          ...chosen,
        });
        timelines.set(r.id, [timelineItem(r, 'INVOICE_SENT', at)]);
        return toInvoice(r, day);
      }
      if (r.status !== 'DRAFT') throw notDraft();
      if (r.archivedAt) throw fail(409, 'INVOICE_ARCHIVED', 'Restore this invoice first');
      if (isArchived(r)) throw archived();
      if (figures(r).totalCents <= 0) {
        throw fail(409, 'ZERO_TOTAL', 'There is nothing to pay on this invoice; cancel it instead');
      }
      const day = today();
      const later = r.scheduledFor !== null && r.scheduledFor > day;
      if (!later && r.dueOn !== null && r.dueOn < day) {
        throw fail(409, 'DUE_DATE_PASSED', 'The due date has passed; change it first');
      }
      const at = now();
      // R05: once started it is a schedule of its own, in Recurring Invoices.
      const waited = waitingSchedules().find((w) => w.id === r.recurring?.id);
      const recurring = startSchedule(r.recurring ?? null, later ? r.scheduledFor! : day);
      if (waited && recurring) {
        const { status, startOn, nextSendOn, occurrences } = recurring;
        mockSchedules().set(waited.id, {
          ...waited,
          status,
          startOn,
          nextSendOn,
          occurrences,
          waiting: false,
          upcoming: nextSendOn ? [nextSendOn] : [],
          invoices: [
            {
              id: r.id,
              number: r.number,
              periodOn: startOn,
              status: later ? 'SCHEDULED' : 'OPEN',
              totalCents: figures(r).totalCents,
            },
          ],
          history: [{ action: 'started', at, by: mockMe.name }, ...waited.history],
        });
      }
      // A scheduled one opens on its day (the API's daily job); otherwise it opens now.
      const change: Partial<Row> = later
        ? { status: 'SCHEDULED', recurring, updatedAt: at, ...chosen }
        : { status: 'OPEN', issuedAt: at, scheduledFor: null, recurring, updatedAt: at, ...chosen };
      Object.assign(r, change);
      if (!later) timelines.set(r.id, [timelineItem(r, 'INVOICE_SENT', at)]);
      return toInvoice(r, day);
    },
    // IP-F17: every payment in the range, as the API lists them (mock Stripe payments are card).
    payments: async (query = {}) => {
      await mockDelay();
      const q = parseInput(ListPaymentsQuery, query);
      const day = today();
      const from = q.from ?? `${day.slice(0, 4)}-01-01`;
      const to = q.to ?? day;
      const rows: PaymentRow[] = [];
      for (const r of s.rows.filter(visible)) {
        if (q.clientId && r.clientId !== q.clientId) continue;
        const client = {
          id: r.clientId,
          displayName: clientFixtures().find((c) => c.id === r.clientId)?.displayName ?? '',
        };
        const invoice = { id: r.id, number: r.number };
        for (const p of r.payments) {
          if (p.status !== 'SUCCEEDED') continue;
          // As the API (Dashboard Review 2): the payment whole on the day paid, and each confirmed
          // refund its own row (a negative amount) on the day it was confirmed.
          const on = p.paidAt ? dateOf(p.paidAt) : null;
          if (on && on >= from && on <= to)
            rows.push({
              id: p.id,
              source: 'STRIPE',
              invoice,
              client,
              method: 'CARD',
              amountCents: p.amountCents,
              receivedOn: on,
              status: 'RECEIVED',
            });
          for (const x of p.refunds) {
            const back = x.refundedAt ? dateOf(x.refundedAt) : null;
            if (x.status !== 'SUCCEEDED' || !back || back < from || back > to) continue;
            rows.push({
              id: x.id,
              source: 'STRIPE',
              invoice,
              client,
              method: 'CARD',
              amountCents: -x.amountCents,
              receivedOn: back,
              status: 'REFUNDED',
            });
          }
        }
        for (const o of r.offline)
          if (o.receivedOn >= from && o.receivedOn <= to)
            rows.push({
              id: o.id,
              source: 'RECORDED',
              invoice,
              client,
              method: o.method,
              amountCents: o.amountCents,
              receivedOn: o.receivedOn,
              status: o.voidedAt ? 'VOIDED' : 'RECEIVED',
            });
      }
      const term = q.search?.toLowerCase();
      const found = rows
        .filter(
          (x) =>
            !term ||
            x.invoice.number.toLowerCase().includes(term) ||
            x.client.displayName.toLowerCase().includes(term),
        )
        .sort((a, b) => b.receivedOn.localeCompare(a.receivedOn));
      return copy({
        items: found.slice((q.page - 1) * q.pageSize, q.page * q.pageSize),
        total: found.length,
        page: q.page,
        pageSize: q.pageSize,
        from,
        to,
        // Received, less the refunds confirmed in the range (never a voided record).
        receivedCents: found
          .filter((x) => x.status !== 'VOIDED')
          .reduce((n, x) => n + x.amountCents, 0),
      });
    },
    // IP-F17: no recurring schedules in mock mode yet (IP-F18 makes them).
    // IP-F18: two schedules to manage in mock mode (the API's come from sent recurring invoices).
    recurring: async () => {
      await mockDelay();
      return copy({
        items: [...mockSchedules().values(), ...waitingSchedules()].map((d) => ({
          id: d.id,
          name: d.name,
          client: d.client,
          frequency: d.frequency,
          interval: d.interval,
          nextSendOn: d.nextSendOn,
          status: d.status,
          amountCents: d.amountCents,
          autoSend: d.autoSend,
          autopay: d.autopay,
          waiting: d.waiting,
        })),
      });
    },
    recurringOne: async (id) => {
      await mockDelay();
      const d = mockSchedules().get(id) ?? waitingSchedules().find((w) => w.id === id);
      if (!d) throw fail(404, 'NOT_FOUND', 'Not found');
      // F13: the billed service's Stop Future Billing (mocks/service-billing-link.ts).
      const stop = mockBillingStops().get(id) ?? null;
      return copy({
        ...d,
        billingStop: stop,
        // A spec removes the schedule's tax rate with 'firmivra-mock:recurring-tax-removed' = 'on'.
        taxRateRemoved: sessionStorage.getItem('firmivra-mock:recurring-tax-removed') === 'on',
        // Its stop day has come, for a spec: 'firmivra-mock:recurring-stop-passed' = 'on'.
        history:
          stop && sessionStorage.getItem('firmivra-mock:recurring-stop-passed') === 'on'
            ? [{ action: 'period_skipped_billing_stopped', at: now(), by: null }, ...d.history]
            : d.history,
        upcoming: stop ? d.upcoming.filter((on) => on < stop.stopsOn) : d.upcoming,
      });
    },
    recurringAction: async (id, action) => {
      await mockDelay();
      manager();
      const state = (m: string) => fail(409, 'RECURRING_STATE', m);
      // R05, as the API: one waiting for its draft can only be ended; the draft stays, one-time.
      const waitingOne = waitingSchedules().find((w) => w.id === id);
      if (waitingOne) {
        if (action !== 'end') throw state('This recurring invoice has not started');
        const draft = s.rows.find((r) => r.recurring?.id === id);
        if (draft) draft.recurring = null;
        const ended: RecurringInvoiceDetail = {
          ...waitingOne,
          status: 'ENDED',
          waiting: false,
          nextSendOn: null,
          upcoming: [],
          history: [{ action: 'ended', at: now(), by: mockMe.name }, ...waitingOne.history],
        };
        mockSchedules().set(id, ended);
        return copy(ended);
      }
      const d = mockSchedules().get(id);
      if (!d) throw fail(404, 'NOT_FOUND', 'Not found');
      if (action === 'send-now') {
        if (d.status !== 'ACTIVE' || !d.nextSendOn) {
          throw state('Only an active recurring invoice can send its next invoice now');
        }
        const k = d.occurrences + 1;
        d.invoices.unshift({
          id: `0199c3b1-0000-7000-8000-${String(100 + k).padStart(12, '0')}`,
          number: `INV-2026-R${k}`,
          periodOn: d.nextSendOn,
          status: 'OPEN',
          totalCents: d.amountCents,
        });
        const next = plusMonths(d.nextSendOn, 1);
        Object.assign(d, {
          occurrences: k,
          nextSendOn: next,
          upcoming: [next, plusMonths(next, 1), plusMonths(next, 2)],
        });
        d.history.unshift({ action: 'invoice_made', at: now(), by: mockMe.name });
        return copy(d);
      }
      if (action === 'pause') {
        if (d.status !== 'ACTIVE') throw state('Only an active recurring invoice can be paused');
        Object.assign(d, { status: 'PAUSED', upcoming: [] });
      } else if (action === 'resume') {
        if (d.status !== 'PAUSED') throw state('Only a paused recurring invoice can resume');
        d.pausedReason = null;
        const next =
          d.nextSendOn && d.nextSendOn >= today() ? d.nextSendOn : plusMonths(today(), 1);
        Object.assign(d, {
          status: 'ACTIVE',
          nextSendOn: next,
          upcoming: [next, plusMonths(next, 1), plusMonths(next, 2)],
        });
      } else {
        if (d.status !== 'ACTIVE' && d.status !== 'PAUSED') {
          throw state('This recurring invoice has already ended');
        }
        Object.assign(d, { status: 'ENDED', nextSendOn: null, upcoming: [] });
      }
      const done = { pause: 'paused', resume: 'resumed', end: 'ended' }[action as 'pause'];
      d.history.unshift({ action: done, at: now(), by: mockMe.name });
      return copy(d);
    },
    updateRecurring: async (id, body) => {
      await mockDelay();
      manager();
      const d = mockSchedules().get(id);
      if (!d) throw fail(404, 'NOT_FOUND', 'Not found');
      if (d.status === 'ENDED' || d.status === 'COMPLETED') {
        throw fail(409, 'RECURRING_STATE', 'This recurring invoice has already ended');
      }
      if (d.autoSend !== body.autoSend) {
        d.autoSend = body.autoSend;
        d.history.unshift({ action: 'updated', at: now(), by: mockMe.name });
      }
      return copy(d);
    },
    // IP-F09: the invoice's firm-only history, and its PDF (a harmless file in mock mode).
    history: async (id) => {
      await mockDelay();
      find(parseInput(InvoiceId, id));
      return copy({ items: histories.get(id) ?? [] });
    },
    timeline: async (id) => {
      await mockDelay();
      const r = find(parseInput(InvoiceId, id));
      const items = timelineOf(r);
      return copy({
        items,
        lastSend:
          items.find((i) => i.event === 'INVOICE_SENT' || i.event === 'INVOICE_RESENT') ?? null,
        recipients: [maskedEmail(r.clientId)],
        emailClient: r.emailClient ?? true,
      });
    },
    addHistory: async (id, body) => {
      await mockDelay();
      manager();
      const b = parseInput(AddInvoiceHistoryRequest, body);
      find(parseInput(InvoiceId, id));
      const item = {
        id: crypto.randomUUID(),
        type: b.type,
        body: b.body,
        actor: { userId: mockMe.userId, name: mockMe.name },
        createdAt: now(),
      };
      histories.set(id, [item, ...(histories.get(id) ?? [])]);
      return copy(item);
    },
    pdf: async (id) => {
      await mockDelay();
      const r = find(parseInput(InvoiceId, id));
      return {
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock invoice ${r.number}`)}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      };
    },
    // IP-F08: the dates of a scheduled or unpaid open invoice, as the API corrects them.
    correct: async (id, body) => {
      await mockDelay();
      manager();
      const b = parseInput(CorrectInvoiceRequest, body);
      const r = find(parseInput(InvoiceId, id));
      const day = today();
      const open = r.status === 'OPEN' && figures(r).balanceDueCents > 0;
      if (r.status !== 'SCHEDULED' && !open)
        throw fail(409, 'NOT_CORRECTABLE', 'Only a scheduled or unpaid open invoice is corrected');
      if (r.status === 'OPEN' && b.scheduledFor !== undefined)
        throw fail(409, 'NOT_CORRECTABLE', 'An invoice already sent has no send day to change');
      if (r.issuedAt && !b.reason)
        throw new ApiRequestError(
          400,
          'VALIDATION_FAILED',
          'The request is not valid',
          undefined,
          undefined,
          [{ path: 'reason', message: 'Say why the sent invoice changes' }],
        );
      if (b.scheduledFor !== undefined && b.scheduledFor <= day)
        throw fail(409, 'SCHEDULE_PASSED', 'Choose a send day after today');
      if (b.dueOn !== undefined && b.dueOn < day)
        throw fail(409, 'DUE_DATE_PASSED', 'Choose today or a later due date');
      const dueOn = b.dueOn ?? r.dueOn;
      const scheduledFor = b.scheduledFor ?? r.scheduledFor;
      if (r.status === 'SCHEDULED' && dueOn && scheduledFor && dueOn < scheduledFor)
        throw fail(409, 'DUE_BEFORE_SEND', 'The due date cannot come before the send day');
      Object.assign(r, { dueOn, scheduledFor, updatedAt: now() });
      return toInvoice(r, day);
    },
    cancel: async (id, body) => {
      await mockDelay();
      manager();
      const key = parseInput(InvoiceId, id);
      const { reason } = parseInput(CancelInvoiceRequest, body);
      const r = find(key);
      if (r.status === 'PAID' || r.status === 'CANCELED') {
        throw fail(409, 'INVOICE_CLOSED', 'This invoice is paid or canceled');
      }
      if (r.archivedAt) throw fail(409, 'INVOICE_ARCHIVED', 'Restore this invoice first');
      if (processing(r)) {
        throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment for this invoice is being processed');
      }
      if (live(r).length > 0 || r.payments.some((p) => p.status === 'SUCCEEDED')) {
        throw fail(409, 'HAS_PAYMENTS', "Void or refund this invoice's payments first");
      }
      const at = now();
      const change: Partial<Row> = {
        status: 'CANCELED',
        canceledAt: at,
        cancelReason: reason,
        // A draft was never shown, so it never reaches the portal; a scheduled one keeps its day
        // (the client saw it as Upcoming) and stays in their history as Canceled.
        ...(r.status === 'DRAFT'
          ? {
              scheduledFor: null,
              // Its waiting schedule ends with it.
              recurring: r.recurring
                ? { ...r.recurring, status: 'ENDED' as const, nextSendOn: null }
                : null,
            }
          : {}),
        updatedAt: at,
      };
      Object.assign(r, change);
      return toInvoice(r, today());
    },
    // IP-F10, as the API: archived, never deleted.
    archive: async (id) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      if (r.status !== 'DRAFT')
        throw fail(409, 'NOT_ARCHIVABLE', 'Only a draft invoice can be archived for now');
      if (!r.archivedAt) Object.assign(r, { archivedAt: now(), updatedAt: now() });
      return toInvoice(r, today());
    },
    deleteDraft: async (id) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      if (r.status !== 'DRAFT' || r.issuedAt)
        throw fail(409, 'NOT_DELETABLE', 'Only a draft that was never sent can be deleted');
      if (!r.archivedAt) Object.assign(r, { archivedAt: now(), updatedAt: now() });
      return toInvoice(r, today());
    },
    restore: async (id) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      if (r.archivedAt) Object.assign(r, { archivedAt: null, updatedAt: now() });
      return toInvoice(r, today());
    },
    refund: async (id, payment, body) => {
      await mockDelay();
      manager();
      const key = parseInput(InvoiceId, id);
      const pid = parseInput(PaymentId, payment);
      const b = parseInput(RefundPaymentRequest, body);
      const r = find(key);
      const p = r.payments.find((x) => x.id === pid);
      if (!p) throw notFound();
      // The same key on the same payment again (a double click, a retry after a timeout or a 503):
      // the first refund stands and the invoice comes back as it is, even once nothing is left
      // to refund. The API finds it through Stripe (see the yaml's Refund rule).
      const retryKey = `${p.id}:${b.idempotencyKey}`;
      if (s.refunds.has(retryKey)) return toInvoice(r, today());
      if (refundable(p) === 0) {
        throw fail(409, 'NOT_REFUNDABLE', 'This payment cannot be refunded');
      }
      if (b.amountCents > refundable(p)) {
        throw fail(409, 'REFUND_TOO_LARGE', 'The refund is more than what is left of the payment');
      }
      // Q23 (IP-041): a bank payment is refunded in full only, once.
      if (
        p.methodType === 'us_bank_account' &&
        (p.refunds.some((x) => x.status !== 'FAILED') || b.amountCents !== refundable(p))
      ) {
        throw fail(409, 'BANK_REFUND_FULL_ONLY', 'A bank payment can only be refunded in full');
      }
      s.refunds.add(retryKey);
      // PENDING until Stripe's webhook confirms it; the mock has no webhook, so it stays so.
      p.refunds.unshift({
        id: s.refundId(),
        amountCents: b.amountCents,
        currency: p.currency,
        status: 'PENDING',
        refundedAt: null,
        createdAt: now(),
      });
      r.updatedAt = now();
      return toInvoice(r, today());
    },
    recordPayment: async (id, body) => {
      await mockDelay();
      manager();
      const key = parseInput(InvoiceId, id);
      const b = parseInput(RecordOfflinePaymentRequest, body);
      if (b.receivedOn > today()) {
        throw fail(400, 'VALIDATION_FAILED', 'The day received cannot be in the future');
      }
      const r = find(key);
      // A retry of a payment already recorded: the invoice as it is now, nothing recorded twice.
      // The key is per firm: one already used on another invoice is 404, as the API answers.
      const recorded = s.offlineKeys.get(b.idempotencyKey);
      if (recorded !== undefined) {
        if (recorded !== r.id) throw notFound();
        return toInvoice(r, today());
      }
      if (r.status !== 'OPEN') throw fail(409, 'NOT_OPEN', 'Only an open invoice takes a payment');
      if (processing(r)) {
        throw fail(409, 'PAYMENT_IN_PROGRESS', 'A payment for this invoice is being processed');
      }
      if (b.amountCents > figures(r).balanceDueCents) {
        throw fail(409, 'AMOUNT_TOO_LARGE', 'The payment is more than the balance due');
      }
      // One live record of a check number per invoice, in any case (R0's unique index).
      const number = b.reference?.toUpperCase();
      if (
        b.method === 'CHECK' &&
        live(r).some((o) => o.method === 'CHECK' && o.reference?.toUpperCase() === number)
      ) {
        throw fail(409, 'DUPLICATE_CHECK_NUMBER', 'This check number is already recorded');
      }
      // IP-F12: Deposit To, one of the firm's live accounts; the receipt when asked.
      const account = b.depositAccountId ? mockLiveDepositAccount(b.depositAccountId) : null;
      if (b.depositAccountId && !account) throw notFound();
      const at = now();
      const oid = s.offlineId();
      const receipt = b.sendReceipt ?? mockLivePreferences().reminders.autoReceipts;
      if (receipt) receiptsSent().set(oid, at);
      s.offlineKeys.set(b.idempotencyKey, r.id);
      r.offline.unshift({
        id: oid,
        method: b.method,
        amountCents: b.amountCents,
        currency: 'usd',
        reference: b.reference ?? null,
        receivedOn: b.receivedOn,
        note: b.note ?? null,
        recordedBy: mockMe,
        recordedAt: at,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
        depositAccount: account ? { id: account.id, name: account.name } : null,
        receiptSentAt: receipt ? at : null,
      });
      if (figures(r).balanceDueCents === 0) Object.assign(r, { status: 'PAID', paidAt: at });
      r.updatedAt = at;
      return toInvoice(r, today());
    },
    voidPayment: async (id, offlinePaymentId, body) => {
      await mockDelay();
      manager();
      const key = parseInput(InvoiceId, id);
      const oid = parseInput(OfflinePaymentId, offlinePaymentId);
      const { reason } = parseInput(VoidOfflinePaymentRequest, body);
      const r = find(key);
      const o = r.offline.find((x) => x.id === oid);
      if (!o) throw notFound();
      if (o.voidedAt) throw fail(409, 'ALREADY_VOIDED', 'This payment is voided already');
      const at = now();
      Object.assign(o, { voidedAt: at, voidedBy: mockMe, voidReason: reason });
      // A PAID invoice the payment no longer covers reopens, as the database does.
      if (r.status === 'PAID') {
        const { totalCents, amountPaidCents } = figures(r);
        if (amountPaidCents < totalCents) Object.assign(r, { status: 'OPEN', paidAt: null });
      }
      r.updatedAt = at;
      return toInvoice(r, today());
    },
    sendReceipt: async (id, b) => {
      await mockDelay();
      manager();
      const r = find(parseInput(InvoiceId, id));
      const at = now();
      if ('offlinePaymentId' in b) {
        const o = r.offline.find((x) => x.id === b.offlinePaymentId);
        if (!o) throw notFound();
        if (o.voidedAt) throw fail(409, 'RECEIPT_NOT_AVAILABLE', 'The payment was voided');
        o.receiptSentAt = at;
      } else {
        const p = r.payments.find((x) => x.id === b.paymentId);
        if (!p) throw notFound();
        if (p.status !== 'SUCCEEDED' && p.status !== 'REFUNDED') {
          throw fail(409, 'RECEIPT_NOT_AVAILABLE', 'The payment has not gone through');
        }
        receiptsSent().set(p.id, at);
      }
      timelineOf(r).unshift(timelineItem(r, 'RECEIPT', at));
      return toInvoice(r, today());
    },
  };
}

let myMocks: Map<string, MyInvoicesClient> | undefined;

/** `api.myInvoices(slug)` in mock mode: one mock per firm (by lower-cased slug), kept for the page. */
export function myInvoicesMock(firmSlug: string): MyInvoicesClient {
  myMocks ??= new Map();
  const slug = firmSlug.toLowerCase();
  let mock = myMocks.get(slug);
  if (!mock) {
    mock = createMyInvoicesMock();
    myMocks.set(slug, mock);
  }
  return mock;
}

/** Current first (soonest due date, none last), then past ones newest first. */
const portalOrder = (a: MyInvoice, b: MyInvoice) => {
  if (a.section !== b.section) return a.section === 'CURRENT' ? -1 : 1;
  const order =
    a.section === 'CURRENT'
      ? (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31')
      : (b.paidAt ?? b.canceledAt ?? '').localeCompare(a.paidAt ?? a.canceledAt ?? '');
  return order || a.number.localeCompare(b.number);
};

/**
 * An in-memory `api.myInvoices(slug)` for the signed-in portal client (client 1).
 * `paymentsEnabled: false` is a firm whose Stripe account cannot take payments yet.
 */
export function createMyInvoicesMock(
  options: { paymentsEnabled?: boolean } = {},
): MyInvoicesClient {
  const s = store();
  const paymentsEnabled = options.paymentsEnabled ?? true;
  // Never a draft or a draft canceled before it was sent; never another client's.
  const mine = (day: string) =>
    s.rows.filter((r) => r.clientId === firstClientId && myInvoiceStatus(r, day) !== null);
  const findMine = (id: string, day: string) => {
    const r = mine(day).find((x) => x.id === id);
    if (!r) throw notFound();
    return r;
  };

  return {
    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(ListMyInvoicesQuery, query);
      const day = today();
      const shown = MY_INVOICE_VIEWS[q.view];
      const search = q.search?.toLowerCase();
      const found = mine(day)
        .map((r) => toMine(r, day, paymentsEnabled))
        .filter((m) => shown.includes(m.status))
        .filter((m) => !q.status || m.status === q.status)
        .filter((m) => !q.section || m.section === q.section)
        .filter(
          (m) =>
            !search ||
            m.number.toLowerCase().includes(search) ||
            m.title.toLowerCase().includes(search),
        )
        .sort(portalOrder);
      // R10: 'firmivra-mock:portal-invoices' = 'many' adds 120 older paid invoices to the list.
      try {
        const paidOne = found.find((m) => m.status === 'PAID');
        if (paidOne && sessionStorage.getItem('firmivra-mock:portal-invoices') === 'many') {
          for (let n = 1; n <= 120; n++) {
            found.push({
              ...paidOne,
              id: invoiceId(9_000 + n),
              number: `INV-2020-${String(n).padStart(4, '0')}`,
            });
          }
        }
      } catch {
        // No storage: only the usual invoices.
      }
      // Q23: a spec turns the firm's bank payments on with sessionStorage 'firmivra-mock:ach'.
      let bankPayments = false;
      try {
        bankPayments = paymentsEnabled && sessionStorage.getItem('firmivra-mock:ach') === 'active';
      } catch {
        // No storage: cards only.
      }
      return copy({ ...page(found, q), paymentsEnabled, bankPayments });
    },
    get: async (id) => {
      await mockDelay();
      const day = today();
      const detail = toMyDetail(findMine(parseInput(InvoiceId, id), day), day, paymentsEnabled);
      // R03 entity rollout: let portal specs model an older server response with no issuer field.
      try {
        if (sessionStorage.getItem('firmivra-mock:legacy-invoice-issuer') === 'active') {
          return { ...detail, issuer: null };
        }
      } catch {
        // No storage: return the current response.
      }
      return detail;
    },
    // R10: as the API, a link to the invoice's PDF; one not shown to this client is 404.
    pdf: async (id) => {
      await mockDelay();
      const r = findMine(parseInput(InvoiceId, id), today());
      return {
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock invoice ${r.number}`)}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      };
    },
    // Invoices Review 3 R09: as the API, one payment's receipt PDF: a card payment that went
    // through or one the firm recorded, on one of this client's invoices; any other is 404.
    receiptPdf: async (id, paymentId) => {
      await mockDelay();
      const day = today();
      const d = toMyDetail(findMine(parseInput(InvoiceId, id), day), day, paymentsEnabled);
      const wanted = paymentId.toLowerCase();
      const has =
        d.payments.some(
          (p) => p.id === wanted && (p.status === 'SUCCEEDED' || p.status === 'REFUNDED'),
        ) || d.offlinePayments.some((p) => p.id === wanted);
      if (!has) throw notFound();
      const short = wanted.replace(/-/g, '').slice(-8).toUpperCase();
      return {
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock receipt ${short} for ${d.number}`)}`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      };
    },
    pay: async (id, body = {}) => {
      await mockDelay();
      const day = today();
      const { tipCents = 0 } = parseInput(PayInvoiceRequest, body);
      const r = findMine(parseInput(InvoiceId, id), day);
      const m = toMine(r, day, paymentsEnabled);
      if (r.status !== 'OPEN' || m.balanceDueCents === 0) {
        throw fail(409, 'NOT_PAYABLE', 'This invoice is not open for payment');
      }
      if (m.paymentProcessing) {
        throw fail(409, 'PAYMENT_IN_PROGRESS', 'Your payment for this invoice is being processed');
      }
      if (!paymentsEnabled) {
        throw fail(409, 'PAYMENTS_NOT_SET_UP', 'Online payment is not available yet');
      }
      // Q22, as the API: a tip only where one is offered, at most the balance.
      if (tipCents > 0 && !m.tipOffered) {
        throw fail(409, 'TIP_NOT_OFFERED', 'A tip cannot be added to this invoice');
      }
      if (tipCents > m.balanceDueCents || m.balanceDueCents + tipCents > INVOICE_LIMITS.maxCents) {
        throw fail(400, 'VALIDATION_FAILED', 'The tip can be at most the balance due');
      }
      // A spec reads what Pay Now sent (there is no Stripe to look at).
      try {
        sessionStorage.setItem(
          'firmivra-mock:last-checkout',
          JSON.stringify({ invoice: r.number, tipCents }),
        );
      } catch {
        // No storage: nothing to read back.
      }
      // No Stripe behind it: the link opens nothing, and nothing is charged or marked paid. The
      // API's Checkout Sessions last 60 minutes.
      return {
        url: `mock:checkout/${r.id}`,
        expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      };
    },
  };
}
