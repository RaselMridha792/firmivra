import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { portalMe } from '../clients/client.js';
import {
  CancelInvoiceRequest,
  CheckoutLink,
  AddInvoiceHistoryRequest,
  CorrectInvoiceRequest,
  CreateInvoiceRequest,
  Invoice,
  InvoiceHistory,
  InvoiceTimeline,
  SendInvoiceRequest,
  InvoiceHistoryItem,
  InvoiceId,
  InvoiceList,
  InvoiceWorkQueue,
  InvoicePdfLink,
  ListPaymentsQuery,
  PaymentPage,
  RecurringInvoiceDetail,
  RecurringInvoiceList,
  UpdateRecurringInvoiceRequest,
  ListInvoicesQuery,
  ListMyInvoicesQuery,
  MyInvoiceDetail,
  MyInvoiceList,
  OfflinePaymentId,
  PaymentMethodsQuery,
  PaymentMethodsSummary,
  PayInvoiceRequest,
  RecordOfflinePaymentRequest,
  PaymentId,
  RefundPaymentRequest,
  UpdateInvoiceRequest,
  type ReceiptFor,
  VoidOfflinePaymentRequest,
} from './schemas.js';
import { RevokedPayLinks } from './pay-link.js';

const BASE = '/business/invoices';
const one = (id: string) => `${BASE}/${parseInput(InvoiceId, id)}`;

/**
 * `api.invoices` (apps/web/src/lib/api.ts): the firm's invoices (the Invoices page and client
 * record > Invoices). Owner and Admin: every client's, every change, and refunds. Staff: only
 * read the invoices of clients assigned to them (others are 404 NOT_FOUND, as is another firm's),
 * and every change is 403 FORBIDDEN. Amounts and totals are computed by the database; preview
 * them with `invoiceTotals()`. Bad input rejects with ApiRequestError(400, 'VALIDATION_FAILED')
 * before anything is sent. Screens show this module's errors with
 * `errorMessage(error, INVOICE_ERRORS)`.
 */
export function createInvoicesClient(request: ApiRequest) {
  return {
    /**
     * One page, newest first; pass `nextCursor` back as `cursor`. `clientId`: one client's.
     * `paymentsEnabled` says whether clients can pay online yet.
     */
    list: async (query: ListInvoicesQuery = {}): Promise<InvoiceList> =>
      request(InvoiceList, `${BASE}${toQuery(parseInput(ListInvoicesQuery, query))}`),
    /** Lines, totals and payments. */
    get: async (id: string): Promise<Invoice> => request(Invoice, one(id)),
    /**
     * IP-F08: the dates of a scheduled or unpaid open invoice. 409 NOT_CORRECTABLE, SCHEDULE_PASSED,
     * DUE_DATE_PASSED, DUE_BEFORE_SEND; a sent invoice without a reason is 400.
     */
    correct: async (id: string, body: CorrectInvoiceRequest): Promise<Invoice> =>
      request(Invoice, `${one(id)}/correct`, {
        method: 'POST',
        body: parseInput(CorrectInvoiceRequest, body),
      }),
    /**
     * Invoices Review 3 R10: the billing work queue: drafts, scheduled invoices, overdue
     * balances and failed sends, each row with its next action.
     */
    workQueue: async (): Promise<InvoiceWorkQueue> =>
      request(InvoiceWorkQueue, `${BASE}/work-queue`),
    /** IP-F17: every payment of every invoice in the range (View All Payments), newest first. */
    payments: async (query: ListPaymentsQuery = {}): Promise<PaymentPage> =>
      request(PaymentPage, `${BASE}/payments${toQuery(parseInput(ListPaymentsQuery, query))}`),
    /** IP-F17: the firm's recurring invoice schedules (read only). */
    recurring: async (): Promise<RecurringInvoiceList> =>
      request(RecurringInvoiceList, `${BASE}/recurring`),
    /** IP-F18: one schedule, its invoices, next sends and history. 404 when not the caller's to see. */
    recurringOne: async (id: string): Promise<RecurringInvoiceDetail> =>
      request(RecurringInvoiceDetail, `${BASE}/recurring/${encodeURIComponent(id)}`),
    /**
     * IP-F18 (Owner and Admin): pause, resume or end a schedule, or Send Now (its next period's
     * invoice made and sent now). 409 RECURRING_STATE.
     */
    recurringAction: async (
      id: string,
      action: 'pause' | 'resume' | 'end' | 'send-now',
    ): Promise<RecurringInvoiceDetail> =>
      request(RecurringInvoiceDetail, `${BASE}/recurring/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        body: {},
      }),
    /** IP-F18 (Owner and Admin): Auto-send on or off. */
    updateRecurring: async (
      id: string,
      body: UpdateRecurringInvoiceRequest,
    ): Promise<RecurringInvoiceDetail> =>
      request(RecurringInvoiceDetail, `${BASE}/recurring/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: parseInput(UpdateRecurringInvoiceRequest, body),
      }),
    /** IP-F09: the invoice's history (notes and logged activity), newest first. Firm only. */
    history: async (id: string): Promise<InvoiceHistory> =>
      request(InvoiceHistory, `${one(id)}/history`),
    /**
     * Invoices Review 3 R07: every invoice, reminder and receipt send with who, when, where to
     * and what became of it, newest first; and the latest send, for the resend step. Firm only.
     */
    timeline: async (id: string): Promise<InvoiceTimeline> =>
      request(InvoiceTimeline, `${one(id)}/timeline`),
    /** IP-F09: Add Note or Log Activity (Owner and Admin). */
    addHistory: async (id: string, body: AddInvoiceHistoryRequest): Promise<InvoiceHistoryItem> =>
      request(InvoiceHistoryItem, `${one(id)}/history`, {
        method: 'POST',
        body: parseInput(AddInvoiceHistoryRequest, body),
      }),
    /** IP-F09: the invoice as a PDF, behind a 5-minute link. */
    pdf: async (id: string): Promise<InvoicePdfLink> => request(InvoicePdfLink, `${one(id)}/pdf`),
    /** IP-F20: the money collected in the range by method (the overview's Payment Methods). */
    paymentMethods: async (query: PaymentMethodsQuery = {}): Promise<PaymentMethodsSummary> =>
      request(
        PaymentMethodsSummary,
        `${BASE}/payment-methods${toQuery(parseInput(PaymentMethodsQuery, query))}`,
      ),
    /** A new DRAFT, numbered by the API. 409 CLIENT_ARCHIVED. */
    create: async (body: CreateInvoiceRequest): Promise<Invoice> =>
      request(Invoice, BASE, { method: 'POST', body: parseInput(CreateInvoiceRequest, body) }),
    /** Replaces the whole draft, lines included. 409 NOT_DRAFT or CLIENT_ARCHIVED. */
    update: async (id: string, body: UpdateInvoiceRequest): Promise<Invoice> =>
      request(Invoice, one(id), { method: 'PUT', body: parseInput(UpdateInvoiceRequest, body) }),
    /**
     * Sends a draft to the client: OPEN now, or SCHEDULED (Upcoming) when its scheduled day is
     * later. Q24 (I-N03, Send Now): a SCHEDULED invoice opens now instead of on its day. 409
     * NOT_DRAFT (sent, paid or canceled), CLIENT_ARCHIVED, ZERO_TOTAL or DUE_DATE_PASSED.
     * Invoices Review 3 R08: `emailClient` true sends the email too (Send to Client), false is a
     * portal notice only (Publish to Portal); left out, the invoice's own setting.
     */
    send: async (id: string, body: SendInvoiceRequest = {}): Promise<Invoice> =>
      request(Invoice, `${one(id)}/send`, {
        method: 'POST',
        body: parseInput(SendInvoiceRequest, body),
      }),
    /**
     * IP-F10: an open invoice with something still to pay goes to the client again (its email and
     * bell item, as on Send). Owner and Admin. 409 NOT_RESENDABLE or CLIENT_ARCHIVED.
     */
    resend: async (id: string): Promise<Invoice> =>
      request(Invoice, `${one(id)}/resend`, { method: 'POST', body: {} }),
    /**
     * Client Portal Review 3 R10: turns off every View or Pay link emailed for this invoice that
     * still works. Owner and Admin. Resend emails a new one.
     */
    revokePayLinks: async (id: string): Promise<RevokedPayLinks> =>
      request(RevokedPayLinks, `${one(id)}/pay-links/revoke`, { method: 'POST', body: {} }),
    /**
     * IP-F10: archived, never deleted: a draft leaves the lists (paid and canceled ones once R1's
     * database change lands). 409 NOT_ARCHIVABLE otherwise. Again: no change.
     */
    archive: async (id: string): Promise<Invoice> =>
      request(Invoice, `${one(id)}/archive`, { method: 'POST', body: {} }),
    /** IP-F10: Delete on a draft that was never sent archives it. 409 NOT_DELETABLE otherwise. */
    deleteDraft: async (id: string): Promise<Invoice> =>
      request(Invoice, one(id), { method: 'DELETE' }),
    /** IP-F10: back in the lists as it was. */
    restore: async (id: string): Promise<Invoice> =>
      request(Invoice, `${one(id)}/restore`, { method: 'POST', body: {} }),
    /** Draft, scheduled or open. 409 INVOICE_CLOSED, PAYMENT_IN_PROGRESS or HAS_PAYMENTS. */
    cancel: async (id: string, body: CancelInvoiceRequest): Promise<Invoice> =>
      request(Invoice, `${one(id)}/cancel`, {
        method: 'POST',
        body: parseInput(CancelInvoiceRequest, body),
      }),
    /**
     * Refunds part or all of one of its SUCCEEDED payments through Stripe. Answers the invoice
     * with the refund PENDING (it counts once Stripe confirms it). 409 NOT_REFUNDABLE or
     * REFUND_TOO_LARGE; 503 PAYMENT_PROVIDER_UNAVAILABLE (retry with the same idempotencyKey). A
     * retry of a refund already made answers the invoice as it is (no second refund).
     */
    refund: async (id: string, paymentId: string, body: RefundPaymentRequest): Promise<Invoice> =>
      request(Invoice, `${one(id)}/payments/${parseInput(PaymentId, paymentId)}/refunds`, {
        method: 'POST',
        body: parseInput(RefundPaymentRequest, body),
      }),
    /**
     * Records a check or cash payment on an OPEN invoice (at most its balance due); it turns PAID
     * once covered. 409 NOT_OPEN, AMOUNT_TOO_LARGE, DUPLICATE_CHECK_NUMBER (that check number is
     * live on this invoice already) or PAYMENT_IN_PROGRESS. A retry with the same idempotencyKey
     * answers the invoice as it is (nothing recorded twice); a key used on another invoice is 404.
     */
    recordPayment: async (id: string, body: RecordOfflinePaymentRequest): Promise<Invoice> =>
      request(Invoice, `${one(id)}/offline-payments`, {
        method: 'POST',
        body: parseInput(RecordOfflinePaymentRequest, body),
      }),
    /**
     * Voids a recorded check or cash payment; a PAID invoice it no longer covers reopens. 409
     * ALREADY_VOIDED, or PAYMENT_IN_PROGRESS (retry) while another payment or cancel holds the
     * invoice.
     */
    voidPayment: async (
      id: string,
      offlinePaymentId: string,
      body: VoidOfflinePaymentRequest,
    ): Promise<Invoice> =>
      request(
        Invoice,
        `${one(id)}/offline-payments/${parseInput(OfflinePaymentId, offlinePaymentId)}/void`,
        { method: 'POST', body: parseInput(VoidOfflinePaymentRequest, body) },
      ),
    /**
     * IP-F12: Send Receipt or Resend Receipt for one payment, a SUCCEEDED or REFUNDED Stripe one
     * or a live offline one; every call sends one. 409 RECEIPT_NOT_AVAILABLE otherwise.
     */
    sendReceipt: async (id: string, payment: ReceiptFor): Promise<Invoice> =>
      request(
        Invoice,
        'paymentId' in payment
          ? `${one(id)}/payments/${parseInput(PaymentId, payment.paymentId)}/receipts`
          : `${one(id)}/offline-payments/${parseInput(OfflinePaymentId, payment.offlinePaymentId)}/receipts`,
        { method: 'POST', body: {} },
      ),
  };
}

export type InvoicesClient = ReturnType<typeof createInvoicesClient>;

/**
 * `api.myInvoices(firmSlug)`: the signed-in client's invoices at one firm (Receipts & Invoices).
 * Never drafts, never another client's (404). Pay Now:
 *   const { url } = await api.myInvoices(slug).pay(invoice.id);
 *   window.location.assign(url); // Stripe's checkout; a `mock:` link (mock mode) opens nothing
 * Stripe sends the client back with `?checkout=...` (see `CheckoutReturn`).
 */
export function createMyInvoicesClient(request: ApiRequest, firmSlug: string) {
  const base = () => `${portalMe(firmSlug)}/invoices`;
  const mine = (id: string) => `${base()}/${parseInput(InvoiceId, id)}`;
  return {
    /** One page of one view; pass `nextCursor` back as `cursor`. */
    list: async (query: ListMyInvoicesQuery = {}): Promise<MyInvoiceList> =>
      request(MyInvoiceList, `${base()}${toQuery(parseInput(ListMyInvoicesQuery, query))}`),
    /** "View": lines, totals and the payment history. */
    get: async (id: string): Promise<MyInvoiceDetail> => request(MyInvoiceDetail, mine(id)),
    /**
     * Download PDF (Client Portal Review 3 R10): the invoice as a PDF behind a 5-minute link.
     * 503 FILE_STORE_UNAVAILABLE when it could not be saved.
     */
    pdf: async (id: string): Promise<InvoicePdfLink> => request(InvoicePdfLink, `${mine(id)}/pdf`),
    /**
     * Download Receipt (Invoices Review 3 R09): one payment's receipt as a PDF behind a 5-minute
     * link, apart from the invoice's PDF. `paymentId` is a card payment that went through or a
     * payment the firm recorded; 404 for any other. 503 FILE_STORE_UNAVAILABLE when not saved.
     */
    receiptPdf: async (id: string, paymentId: string): Promise<InvoicePdfLink> =>
      request(InvoicePdfLink, `${mine(id)}/receipts/${parseInput(PaymentId, paymentId)}/pdf`),
    /**
     * A Stripe checkout for what is due on this invoice, plus the tip when one is given (Q22); it
     * marks nothing paid. 409 NOT_PAYABLE, PAYMENT_IN_PROGRESS, PAYMENTS_NOT_SET_UP or
     * TIP_NOT_OFFERED; 400 for a tip over the limit; 503 PAYMENT_PROVIDER_UNAVAILABLE.
     */
    pay: async (id: string, body: PayInvoiceRequest = {}): Promise<CheckoutLink> =>
      request(CheckoutLink, `${mine(id)}/checkout`, {
        method: 'POST',
        body: parseInput(PayInvoiceRequest, body),
      }),
  };
}

export type MyInvoicesClient = ReturnType<typeof createMyInvoicesClient>;
