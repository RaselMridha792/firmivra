import { isLiveDocument } from '../../storage/document-records.js';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import {
  type BusinessEntityInvoiceIdentity,
  type FirmInvoicePayment,
  type Invoice,
  type InvoiceRecurrence,
  PaymentTerm,
  type InvoiceListItem,
  type InvoicePayment,
  invoiceDueState,
  isInvoiceOverdue,
  MY_INVOICE_SECTIONS,
  type MyInvoice,
  type MyInvoiceDetail,
  type MyInvoicePayment,
  type PaymentMethodKey,
  myInvoiceStatus,
} from '@firmivra/types';
import { firmTimeZone } from '../../appointments/calendar-data.js';

// Reads and answers shared by the firm and portal invoice routes (R7 step 7). Amounts come from
// the database; this file only sums payments and refunds for the answers.

export const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
export const conflict = (code: string, message: string) => new ConflictException({ code, message });

/** `YYYY-MM-DD` of a `@db.Date` column (stored at midnight UTC). */
export const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
export const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date | null) => d?.toISOString() ?? null;

/** The firm's calendar date now (its time zone), "today" for every invoice rule. */
export async function firmToday(tx: TxClient, businessId: string, at = new Date()) {
  const timeZone = await firmTimeZone(tx, businessId);
  return { timeZone, today: dateIn(timeZone, at) };
}
export const dateIn = (timeZone: string, at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone }).format(at);

/**
 * Invoices Review 3 R16: Invoice Defaults' Default memo (Settings > Payments), which a new invoice
 * starts with as its Notes to Client, so it is printed on it; null when the firm has none, or when
 * the invoice's template has its own memo, which is printed instead.
 */
export async function defaultMemo(
  tx: TxClient,
  businessId: string,
  templateId?: string | null,
): Promise<string | null> {
  if (templateId) {
    const template = await tx.invoiceTemplate.findFirst({
      where: { businessId, id: templateId },
      select: { memo: true },
    });
    if (template?.memo?.trim()) return null;
  }
  const settings = await tx.paymentSettings.findUnique({
    where: { businessId },
    select: { defaultMemo: true },
  });
  return settings?.defaultMemo?.trim() ? settings.defaultMemo : null;
}

/** The firm's Stripe account takes charges (its own row; RLS: this firm only). */
export async function stripeReady(tx: TxClient, businessId: string): Promise<boolean> {
  const account = await tx.stripeAccount.findUnique({
    where: { businessId },
    select: { chargesEnabled: true },
  });
  return account?.chargesEnabled ?? false;
}

/** Pay Now: Stripe takes charges and the firm takes cards (PAY-3). */
export async function paymentsEnabled(tx: TxClient, businessId: string): Promise<boolean> {
  return (await stripeReady(tx, businessId)) && cardsAccepted(tx, businessId);
}

/**
 * PAY-3: the firm takes cards at checkout (Settings > Payments, Accepted Client Payments). A firm
 * that never chose takes them; one that turned them off shows no Pay Now on new payments.
 */
export async function cardsAccepted(tx: TxClient, businessId: string): Promise<boolean> {
  const settings = await tx.paymentSettings.findUnique({
    where: { businessId },
    select: { acceptCard: true },
  });
  return settings?.acceptCard ?? true;
}

/** Q23 (IP-041): Stripe's smallest bank (ACH) payment, in cents. */
export const ACH_MIN_CENTS = 50;

/**
 * Q23 (IP-041): the firm takes bank payments (ACH) now: Settings > Payments has them on and
 * Stripe's ACH Direct Debit capability is active on its account. Never offered otherwise.
 */
export async function achAccepted(
  tx: TxClient,
  businessId: string,
  achPaymentsActive: boolean,
): Promise<boolean> {
  if (!achPaymentsActive) return false;
  const settings = await tx.paymentSettings.findUnique({
    where: { businessId },
    select: { acceptAch: true },
  });
  return settings?.acceptAch ?? false;
}

/** Q22 (I-N05): Settings > Payments' Tipping switch, now (off for a firm that never chose). */
export async function tippingOn(tx: TxClient, businessId: string): Promise<boolean> {
  const settings = await tx.paymentSettings.findUnique({
    where: { businessId },
    select: { tippingEnabled: true },
  });
  return settings?.tippingEnabled ?? false;
}

/** Q22: Pay Now offers a tip only while the invoice allows one and Tipping is on now. */
export async function tipOffered(
  tx: TxClient,
  businessId: string,
  allowTip: boolean,
): Promise<boolean> {
  return allowTip && tippingOn(tx, businessId);
}

/** IP-F12: a payment's latest receipt to the client (RECEIPT_SENT invoice events). */
const lastReceipt = {
  where: { type: 'RECEIPT_SENT' },
  orderBy: { createdAt: 'desc' },
  take: 1,
  select: { createdAt: true },
} satisfies Prisma.InvoiceEventFindManyArgs;

const paymentSelect = {
  id: true,
  amountCents: true,
  // Q22: the tip charged with it, apart from what pays the invoice.
  tipCents: true,
  currency: true,
  status: true,
  // I-N10: card or bank (ACH), for the list's Payment Method filter.
  methodType: true,
  // Q23: its last 4 digits, for the firm.
  last4: true,
  failureCode: true,
  paidAt: true,
  refundReservedCents: true,
  createdAt: true,
  // Only a completed checkout means Stripe is still settling it (a bank debit); a declined card's
  // payment_intent.payment_failed never blocks Pay Now.
  _count: { select: { events: { where: { type: 'checkout.session.completed' } } } },
  // Q23 (IP-041): the client disputed it with their bank (the firm's "Disputed").
  events: { where: { type: 'charge.dispute.created' }, select: { id: true }, take: 1 },
  refunds: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      amountCents: true,
      currency: true,
      status: true,
      refundedAt: true,
      createdAt: true,
    },
  },
  invoiceEvents: lastReceipt,
} satisfies Prisma.PaymentSelect;
type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

const memberRef = { select: { userId: true, user: { select: { name: true } } } } as const;
const offlineSelect = {
  id: true,
  method: true,
  amountCents: true,
  currency: true,
  reference: true,
  receivedOn: true,
  note: true,
  recordedAt: true,
  voidedAt: true,
  voidReason: true,
  recordedBy: memberRef,
  voidedBy: memberRef,
  // IP-F12
  depositAccount: { select: { id: true, name: true } },
  invoiceEvents: lastReceipt,
} satisfies Prisma.OfflinePaymentSelect;
type OfflineRow = Prisma.OfflinePaymentGetPayload<{ select: typeof offlineSelect }>;

/** IP-F05: the schedule an invoice starts or was made by (invoice-recurrence.ts). */
const recurringSelect = {
  id: true,
  frequency: true,
  intervalCount: true,
  intervalUnit: true,
  startOn: true,
  nextSendOn: true,
  endOn: true,
  maxOccurrences: true,
  occurrences: true,
  status: true,
  autoSend: true,
  autopay: true,
  discountReason: true,
} satisfies Prisma.RecurringInvoiceSelect;
type RecurringRow = Prisma.RecurringInvoiceGetPayload<{ select: typeof recurringSelect }>;

export const invoiceSelect = {
  id: true,
  entityId: true,
  clientId: true,
  number: true,
  status: true,
  currency: true,
  subtotalCents: true,
  discountCents: true,
  discountReason: true,
  totalCents: true,
  scheduledFor: true,
  dueOn: true,
  issuedAt: true,
  paidAt: true,
  canceledAt: true,
  cancelReason: true,
  // IP-F10.
  archivedAt: true,
  paymentTerms: true,
  notesToClient: true,
  internalNote: true,
  recurring: { select: recurringSelect },
  // IP-F04
  emailClient: true,
  allowTip: true,
  requirePaymentBeforeDue: true,
  // IP-F03
  taxRateId: true,
  taxRateBps: true,
  taxableSubtotalCents: true,
  taxCents: true,
  taxRate: { select: { name: true } },
  assignedTo: { select: { userId: true, user: { select: { name: true } } } },
  // R04: the template's memo, footer and logo switch print on every client-facing copy.
  template: { select: { id: true, name: true, memo: true, footer: true, showLogo: true } },
  attachments: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      document: {
        select: {
          id: true,
          fileName: true,
          contentType: true,
          sizeBytes: true,
          direction: true,
          scanStatus: true,
          trashedAt: true,
          archivedAt: true,
          supersededAt: true,
        },
      },
    },
  },
  createdAt: true,
  updatedAt: true,
  client: { select: { id: true, displayName: true } },
  engagement: { select: { id: true, title: true } },
  businessEntity: {
    select: {
      id: true,
      legalName: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      state: true,
      postalCode: true,
      country: true,
      logoKey: true,
      logoLightKey: true,
    },
  },
  createdBy: { select: { userId: true, user: { select: { name: true } } } },
  lines: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      description: true,
      quantity: true,
      unitAmountCents: true,
      amountCents: true,
      taxable: true,
      // R03: the package or plan the line bills, and the name it had then.
      packageId: true,
      itemName: true,
    },
  },
  payments: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: paymentSelect },
  offlinePayments: { orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }], select: offlineSelect },
} satisfies Prisma.InvoiceSelect;
export type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;

/**
 * Payments shown to anyone: a checkout the client opened and left (PENDING with no event yet, or
 * expired unpaid) is not a payment. PENDING with a recorded event waits for Stripe (a bank debit).
 */
const shown = (p: PaymentRow) =>
  p.status === 'PENDING' ? p._count.events > 0 : p.failureCode !== 'checkout_expired';
export const processing = (row: InvoiceRow) =>
  row.payments.some((p) => p.status === 'PENDING' && p._count.events > 0);

const confirmedRefunds = (p: PaymentRow) =>
  p.refunds.filter((r) => r.status === 'SUCCEEDED').reduce((s, r) => s + r.amountCents, 0);

const live = (row: InvoiceRow) => row.offlinePayments.filter((o) => o.voidedAt === null);

/**
 * Received, confirmed refunds, and what is still to pay. Received is the database's
 * app_invoice_paid_cents: SUCCEEDED and REFUNDED Stripe payments in full (a refund never makes
 * money owed again) plus live offline payments.
 */
export function money(row: InvoiceRow) {
  const received = row.payments.filter((p) => p.status === 'SUCCEEDED' || p.status === 'REFUNDED');
  const amountPaidCents =
    received.reduce((s, p) => s + p.amountCents, 0) +
    live(row).reduce((s, o) => s + o.amountCents, 0);
  const refundedCents = received.reduce((s, p) => s + confirmedRefunds(p), 0);
  const closed = row.status === 'PAID' || row.status === 'CANCELED';
  const balanceDueCents = closed ? 0 : Math.max(0, row.totalCents - amountPaidCents);
  return { amountPaidCents, refundedCents, balanceDueCents };
}

/** The money paid toward an invoice now, by the database's one formula (for the PAID step). */
export async function paidCents(tx: TxClient, invoiceId: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ paid: string }[]>`
    SELECT app_invoice_paid_cents(${invoiceId}::uuid)::text AS paid`;
  return Number(row?.paid ?? 0);
}

/** The invoice holds money: a live offline payment or a SUCCEEDED Stripe payment (no cancel). */
export const holdsMoney = (row: InvoiceRow) =>
  live(row).length > 0 || row.payments.some((p) => p.status === 'SUCCEEDED');

const ref = (m: { userId: string; user: { name: string } }) => ({
  userId: m.userId,
  name: m.user.name,
});
const toOffline = (o: OfflineRow) => ({
  id: o.id,
  method: o.method,
  amountCents: o.amountCents,
  currency: o.currency,
  reference: o.reference,
  receivedOn: day(o.receivedOn) ?? '',
  note: o.note,
  recordedBy: ref(o.recordedBy),
  recordedAt: o.recordedAt.toISOString(),
  voidedAt: iso(o.voidedAt),
  voidedBy: o.voidedBy ? ref(o.voidedBy) : null,
  voidReason: o.voidReason,
  depositAccount: o.depositAccount,
  receiptSentAt: iso(o.invoiceEvents[0]?.createdAt ?? null),
});

/** The invoice's state as `myInvoiceStatus()` reads it. */
export const stateOf = (row: InvoiceRow) => ({
  status: row.status,
  dueOn: day(row.dueOn),
  issuedAt: iso(row.issuedAt),
  scheduledFor: day(row.scheduledFor),
});

export const titleOf = (row: InvoiceRow) =>
  row.engagement?.title ?? row.lines[0]?.description ?? row.number;

const lineOf = (l: InvoiceRow['lines'][number]) => ({
  id: l.id,
  description: l.description,
  quantity: Number(l.quantity.toString()),
  unitAmountCents: l.unitAmountCents,
  amountCents: l.amountCents,
  taxable: l.taxable,
});

/**
 * IP-F03: the attached files the client may still see: one the firm has since trashed or
 * archived (or one a later scan blocked) is left out for both sides.
 */
const shownAttachments = (row: InvoiceRow) =>
  row.attachments
    .map((a) => a.document)
    .filter(
      (d) =>
        d.direction !== 'INTERNAL' &&
        d.scanStatus === 'CLEAN' &&
        // CP-PT-03: LIVE_DOCUMENT (an older, replaced version neither).
        isLiveDocument(d),
    )
    .map((d) => ({
      documentId: d.id,
      fileName: d.fileName,
      contentType: d.contentType,
      sizeBytes: d.sizeBytes,
    }));

export function toPayment(p: PaymentRow): InvoicePayment {
  return {
    id: p.id,
    amountCents: p.amountCents,
    tipCents: p.tipCents,
    currency: p.currency,
    status: p.status,
    refundedCents: confirmedRefunds(p),
    paidAt: iso(p.paidAt),
    createdAt: p.createdAt.toISOString(),
  };
}

/** R10: the client's payment, with how they paid (card or bank), never the last 4 digits. */
function toMyPayment(p: PaymentRow): MyInvoicePayment {
  const method =
    p.methodType === 'card' ? 'CARD' : p.methodType === 'us_bank_account' ? 'ACH' : null;
  return { ...toPayment(p), method };
}

function toFirmPayment(p: PaymentRow): FirmInvoicePayment {
  return {
    ...toPayment(p),
    failureCode: p.status === 'FAILED' ? p.failureCode : null,
    methodType: p.methodType,
    last4: p.last4,
    disputed: p.events.length > 0,
    refunds: p.refunds.map((r) => ({
      id: r.id,
      amountCents: r.amountCents,
      currency: r.currency,
      status: r.status,
      refundedAt: iso(r.refundedAt),
      createdAt: r.createdAt.toISOString(),
    })),
    // Q22: the tip is refundable with the payment (the database caps refunds at amount + tip).
    refundableCents:
      p.status === 'SUCCEEDED' ? p.amountCents + p.tipCents - p.refundReservedCents : 0,
    receiptSentAt: iso(p.invoiceEvents[0]?.createdAt ?? null),
  };
}

export const shownPayments = (row: InvoiceRow) => row.payments.filter(shown);
export const amountDetail = (row: InvoiceRow) => ({
  lines: row.lines.map(lineOf),
  subtotalCents: row.subtotalCents,
  discountCents: row.discountCents,
  discountReason: row.discountReason,
  tax:
    row.taxRateId === null
      ? null
      : {
          name: row.taxRate?.name ?? 'Tax',
          rateBps: row.taxRateBps,
          taxableSubtotalCents: row.taxableSubtotalCents,
          cents: row.taxCents,
        },
  attachments: shownAttachments(row),
  requirePaymentBeforeDue: row.requirePaymentBeforeDue,
  amountPaidCents: money(row).amountPaidCents,
  refundedCents: money(row).refundedCents,
});

export function toListItem(
  row: InvoiceRow,
  today: string,
  sentAt: string | null = null,
): InvoiceListItem {
  const state = stateOf(row);
  return {
    id: row.id,
    number: row.number,
    client: { id: row.client.id, displayName: row.client.displayName },
    service: row.engagement ? { id: row.engagement.id, title: row.engagement.title } : null,
    title: titleOf(row),
    status: row.status,
    clientStatus: myInvoiceStatus(state, today),
    currency: row.currency,
    totalCents: row.totalCents,
    balanceDueCents: money(row).balanceDueCents,
    scheduledFor: state.scheduledFor,
    dueOn: state.dueOn,
    overdue: isInvoiceOverdue(state, today),
    dueState: invoiceDueState(
      { status: row.status, dueOn: state.dueOn, balanceDueCents: money(row).balanceDueCents },
      today,
    ),
    sentAt,
    issuedAt: state.issuedAt,
    paidAt: iso(row.paidAt),
    canceledAt: iso(row.canceledAt),
    archivedAt: iso(row.archivedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    paymentMethods: methodsOf(row),
  };
}

/** I-N10: each way money came in on the invoice, once: card or ACH at Stripe, or as recorded. */
function methodsOf(row: InvoiceRow): PaymentMethodKey[] {
  const out = new Set<PaymentMethodKey>();
  for (const p of row.payments) {
    if (p.status !== 'SUCCEEDED' && p.status !== 'REFUNDED') continue;
    out.add(
      p.methodType === 'card' ? 'CARD' : p.methodType === 'us_bank_account' ? 'ACH' : 'OTHER',
    );
  }
  for (const o of row.offlinePayments) if (o.voidedAt === null) out.add(o.method);
  return [...out];
}

export function toInvoice(
  row: InvoiceRow,
  today: string,
  sentAt: string | null = null,
): Omit<Invoice, 'issuer'> {
  return {
    ...toListItem(row, today, sentAt),
    ...amountDetail(row),
    // R03: the package or plan each line bills, for the firm only (the client's copy and the PDF
    // print the line as written).
    lines: row.lines.map((l) => ({
      ...lineOf(l),
      package: l.packageId ? { id: l.packageId, name: l.itemName ?? l.description } : null,
    })),
    payments: shownPayments(row).map(toFirmPayment),
    offlinePayments: row.offlinePayments.map(toOffline),
    cancelReason: row.cancelReason,
    createdBy: row.createdBy
      ? { userId: row.createdBy.userId, name: row.createdBy.user.name }
      : null,
    paymentTerms: termOf(row.paymentTerms),
    notesToClient: row.notesToClient,
    internalNote: row.internalNote,
    recurring: toRecurrence(row.recurring),
    assignedTo: row.assignedTo ? ref(row.assignedTo) : null,
    template: row.template ? { id: row.template.id, name: row.template.name } : null,
    memo: row.template?.memo ?? null,
    footer: row.template?.footer ?? null,
    taxRateId: row.taxRateId,
    emailClient: row.emailClient,
    allowTip: row.allowTip,
  };
}

function toRecurrence(r: RecurringRow | null): InvoiceRecurrence | null {
  if (!r || r.frequency === 'ONE_TIME') return null;
  return {
    id: r.id,
    frequency: r.frequency,
    intervalCount: r.intervalCount,
    intervalUnit: r.intervalUnit,
    startOn: r.startOn.toISOString().slice(0, 10),
    nextSendOn: day(r.nextSendOn),
    endOn: day(r.endOn),
    maxOccurrences: r.maxOccurrences,
    occurrences: r.occurrences,
    status: r.status,
    autoSend: r.autoSend,
    autopay: r.autopay,
  };
}

/** A stored terms code the contract knows, or null (an older or unknown one shows none). */
const termOf = (code: string | null) => PaymentTerm.safeParse(code).data ?? null;

/** The client's view of an invoice, or null when the portal never shows it (a draft). */
export function toMyInvoice(
  row: InvoiceRow,
  today: string,
  timeZone: string,
  paymentsOn: boolean,
  /** Q22: Settings > Payments' Tipping is on now. */
  tipsOn: boolean,
): MyInvoice | null {
  const state = stateOf(row);
  const status = myInvoiceStatus(state, today);
  if (status === null) return null;
  const { balanceDueCents } = money(row);
  const isProcessing = processing(row);
  // Invoices Review 3 R01: the firm's due rule, so staff and the portal never disagree.
  const dueState = invoiceDueState(
    { status: row.status, dueOn: state.dueOn, balanceDueCents },
    today,
  );
  const issuedOn = row.issuedAt ? dateIn(timeZone, row.issuedAt) : state.scheduledFor;
  return {
    id: row.id,
    number: row.number,
    service: row.engagement ? { id: row.engagement.id, title: row.engagement.title } : null,
    title: titleOf(row),
    status,
    section: MY_INVOICE_SECTIONS.PAST.includes(status) ? 'PAST' : 'CURRENT',
    currency: row.currency,
    totalCents: row.totalCents,
    balanceDueCents,
    issuedOn: issuedOn ?? dateIn(timeZone, row.createdAt),
    dueOn: state.dueOn,
    overdue: dueState === 'OVERDUE',
    dueState,
    paidAt: iso(row.paidAt),
    canceledAt: iso(row.canceledAt),
    paymentProcessing: isProcessing,
    canPay: row.status === 'OPEN' && balanceDueCents > 0 && !isProcessing && paymentsOn,
    tipOffered: row.allowTip && tipsOn,
  };
}

export function toMyInvoiceDetail(
  row: InvoiceRow,
  mine: MyInvoice,
  issuer: BusinessEntityInvoiceIdentity,
): MyInvoiceDetail {
  return {
    ...mine,
    ...amountDetail(row),
    issuer,
    // The client's: the terms and the note to them. Never `internalNote`.
    paymentTerms: termOf(row.paymentTerms),
    notesToClient: row.notesToClient,
    memo: row.template?.memo ?? null,
    footer: row.template?.footer ?? null,
    payments: shownPayments(row).map(toMyPayment),
    // Live ones only, and only their method, amount and day.
    offlinePayments: live(row).map((o) => ({
      id: o.id,
      method: o.method,
      amountCents: o.amountCents,
      currency: o.currency,
      receivedOn: day(o.receivedOn) ?? '',
    })),
  };
}

/**
 * IP-F07: when each invoice was actually dispatched: the first time its `invoice.sent` email to
 * the client was sent (the outbox's sent time). Invoices never dispatched are left out.
 */
export async function dispatchTimes(
  tx: TxClient,
  businessId: string,
  invoiceIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (invoiceIds.length === 0) return out;
  const sent = await tx.notificationDelivery.findMany({
    where: {
      businessId,
      channel: 'EMAIL',
      // Clients Review 3 R01: a sent email later becomes DELIVERED or BOUNCED; it was dispatched.
      status: { in: ['SENT', 'DELIVERED', 'BOUNCED'] },
      sentAt: { not: null },
      notification: { type: 'invoice.sent', entityType: 'invoice', entityId: { in: invoiceIds } },
    },
    select: { sentAt: true, notification: { select: { entityId: true } } },
  });
  for (const d of sent) {
    const at = d.sentAt!.toISOString();
    const known = out.get(d.notification.entityId);
    if (!known || at < known) out.set(d.notification.entityId, at);
  }
  return out;
}

/** The invoice as the firm sees it, with its dispatch time. */
export async function invoiceOf(
  tx: TxClient,
  businessId: string,
  row: InvoiceRow,
  today: string,
): Promise<Invoice> {
  const sentAt = (await dispatchTimes(tx, businessId, [row.id])).get(row.id) ?? null;
  return { ...toInvoice(row, today, sentAt), issuer: await invoiceIssuer(tx, businessId, row) };
}

/** Resolves the current legal identity for this invoice; payment settings are never entity-scoped. */
export async function invoiceIssuer(
  tx: TxClient,
  businessId: string,
  row: InvoiceRow,
): Promise<BusinessEntityInvoiceIdentity> {
  const [business, settings] = await Promise.all([
    tx.business.findUniqueOrThrow({
      where: { id: businessId },
      select: { name: true, legalName: true, slug: true },
    }),
    row.businessEntity
      ? Promise.resolve(null)
      : tx.businessSettings.findUnique({
          where: { businessId },
          select: {
            addressLine1: true,
            addressLine2: true,
            city: true,
            state: true,
            postalCode: true,
            country: true,
            logoKey: true,
            logoLightKey: true,
          },
        }),
  ]);
  const entity = row.businessEntity;
  // R04: a template set to "No logo" prints the issuer's name alone, on every copy.
  const withLogo = row.template?.showLogo !== false;
  if (entity) {
    const hasLogo = withLogo && Boolean(entity.logoLightKey || entity.logoKey);
    return {
      legalName: entity.legalName,
      addressLine1: entity.addressLine1,
      addressLine2: entity.addressLine2,
      city: entity.city,
      state: entity.state,
      postalCode: entity.postalCode,
      country: entity.country,
      logoUrl: hasLogo
        ? `/api/v1/portal/${business.slug}/entities/${entity.id}/logo?variant=${entity.logoLightKey ? 'light' : 'dark'}`
        : null,
    };
  }
  return {
    legalName: business.legalName ?? business.name,
    addressLine1: settings?.addressLine1 ?? null,
    addressLine2: settings?.addressLine2 ?? null,
    city: settings?.city ?? null,
    state: settings?.state ?? null,
    postalCode: settings?.postalCode ?? null,
    country: settings?.country ?? 'US',
    logoUrl:
      withLogo && (settings?.logoLightKey || settings?.logoKey)
        ? `/api/v1/portal/${business.slug}/logo?variant=${settings.logoLightKey ? 'light' : 'dark'}`
        : null,
  };
}
