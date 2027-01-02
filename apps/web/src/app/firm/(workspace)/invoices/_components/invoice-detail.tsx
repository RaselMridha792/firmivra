'use client';

import {
  INVOICE_ERRORS,
  type Invoice,
  type InvoiceRecurrence,
  paymentTermLabel,
  recurrenceLabel,
} from '@firmivra/types';
import { Button, Input, Modal } from '@firmivra/ui';
import {
  ArrowLeft,
  BellRinging,
  ChatText,
  Clock,
  FileMagnifyingGlass,
  FilePdf,
  Globe,
  Invoice as InvoiceIcon,
  LinkBreak,
  LinkSimple,
  PaperPlaneTilt,
  PencilSimple,
  Prohibit,
  Receipt,
  Copy,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type MouseEvent, useEffect, useState } from 'react';
import { RequireRole } from '../../../../../components/require-role';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { listReturnHref, markReturning } from '../../../../../lib/list-return';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiQuery } from '../../../../../lib/query';
import { InvoiceCancelForm } from './invoice-cancel-form';
import { ReceiptButton } from './receipt-button';
import {
  card,
  dayText,
  INV_KEY,
  INVOICE_LIST_KEY,
  useFirmToday,
  money,
  OFFLINE_METHOD,
  canEditInvoice,
  outlined,
  paidCents,
  primary,
  quiet,
  toCents,
  ViewPill,
} from './inv-shared';
import { clearSaved, savedText } from './invoice-flash';
import { InvoiceHistoryCard } from './invoice-history';
import { type SendAction, SendInvoiceDialog } from './invoice-send-dialog';
import { InvoiceTimelineCard, ResendDialog } from './invoice-timeline';
import { downloadInvoicePdf, InvoicePreviewDialog } from './invoice-preview';
import { NewMessageDialog } from '../../messages/_components/messages-screen';
import { InvoiceMessageDialog } from './invoice-message';
import { invoiceMessagePurposes } from './invoice-message-purposes';

/** Q23 (IP-041): how the client paid, once Stripe says: "card ••4242" or "bank ••6789". */
const methodText = (p: { methodType: string | null; last4: string | null }) => {
  const kind =
    p.methodType === 'us_bank_account' ? 'bank (ACH)' : p.methodType === 'card' ? 'card' : null;
  if (!kind) return '';
  return p.last4 ? `, ${kind} ••${p.last4}` : `, ${kind}`;
};

/** Q23 (IP-041): a bank payment (ACH), refunded in full only. */
const bankPayment = (p: { methodType: string | null }) => p.methodType === 'us_bank_account';

const PAYMENT_STATUS: Record<string, string> = {
  // Q23 (IP-041): the firm's word for a payment Stripe is still settling (a bank debit).
  PENDING: 'Payment pending',
  SUCCEEDED: 'Paid',
  FAILED: 'Failed',
  REFUNDED: 'Refunded',
};

/**
 * Invoices Review 3 R03: the package or plan a line bills, by the name it had then, opening it in
 * Services & Pricing. For the firm only: the client's copy shows the line as written.
 */
function LinePackage({ line }: { line: Invoice['lines'][number] }) {
  if (!line.package) return null;
  return (
    <span className="mt-1 block text-xs font-normal text-muted" data-testid="line-package">
      Package:{' '}
      <Link href={`/services-pricing/packages/${line.package.id}`} className="text-link">
        {line.package.name}
      </Link>
    </span>
  );
}

/** /invoices/[invoiceId]: one invoice with its lines, totals and every payment. */
export function InvoiceDetail({
  invoiceId,
  portalBase = '',
}: {
  invoiceId: string;
  /** Q24 (I-N03): the client portal's address, for Copy Payment Link. */
  portalBase?: string;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const { firm } = useFirm();
  // Invoices Review 3 R19: Back opens the list as it was left (tab, filters, search, page), scrolled
  // back to where it was.
  const backToList = (event: MouseEvent<HTMLAnchorElement>) => {
    const last = listReturnHref(INVOICE_LIST_KEY, '/invoices');
    markReturning(INVOICE_LIST_KEY);
    if (last !== '/invoices') {
      event.preventDefault();
      router.push(last);
    }
  };
  // Invoices R17: dates of moments (issued, paid, canceled) on the firm's calendar.
  const zone = useFirmZone();
  // A draft whose Send On day is after the firm's today is scheduled (the firm's calendar).
  const firmToday = useFirmToday();
  const q = useApiQuery([...INV_KEY, 'one', invoiceId], () => api.invoices.get(invoiceId));
  const [canceling, setCanceling] = useState(false);
  // I-N08: Preview on screen.
  const [previewing, setPreviewing] = useState(false);
  const [refunding, setRefunding] = useState<Invoice['payments'][number]>();
  const [voiding, setVoiding] = useState<Invoice['offlinePayments'][number]>();
  const [failure, setFailure] = useState('');
  const i = q.data;
  const refresh = () => qc.invalidateQueries({ queryKey: [...INV_KEY] });
  // Invoices Review 3 R02: what the edit form just saved, said once (invoice-flash.ts).
  const [notice, setNotice] = useState(() => savedText(invoiceId));
  useEffect(() => clearSaved(), []);
  const [reminding, setReminding] = useState(false);
  // Templates M07: a message about this invoice from an Invoice & Payment template.
  const [messaging, setMessaging] = useState(false);
  const may = useMyGrants();
  // Client Portal Review 3 R10: turning off the View or Pay links in emails already sent.
  const [endingLinks, setEndingLinks] = useState(false);
  const [ending, setEnding] = useState(false);
  const endLinks = async () => {
    setEnding(true);
    setFailure('');
    setNotice('');
    try {
      const { revoked } = await api.invoices.revokePayLinks(invoiceId);
      setNotice(
        revoked === 0
          ? 'No emailed link was still working.'
          : `${revoked} emailed ${revoked === 1 ? 'link' : 'links'} turned off. Resend emails a new one.`,
      );
    } catch (e) {
      setFailure(errorMessage(e, INVOICE_ERRORS));
    }
    setEndingLinks(false);
    setEnding(false);
  };
  // Invoices Review 3 R08: every send asks first (SendInvoiceDialog): where, how and when.
  const [sending, setSending] = useState<SendAction | null>(null);
  // Q24 (I-N03): the list's Resend, Send Reminder and Copy Payment Link on the invoice page too.
  // Invoices Review 3 R07: Resend first shows the last send and its recipient (ResendDialog).
  const [resending, setResending] = useState(false);
  // A send or resend step is open: the other send buttons wait for it.
  const busy = sending !== null || resending;
  // Invoices R05: a $0.00 draft can be kept but never sent, published or scheduled.
  const zeroDraft = i?.status === 'DRAFT' && i.totalCents <= 0;
  const payLink =
    portalBase && firm ? `${portalBase.replace(/\/$/, '')}/${firm.slug}/invoices/${invoiceId}` : '';
  // Invoices Review 3 R04: the client-facing PDF; the button waits while the file is fetched.
  const [downloading, setDownloading] = useState(false);
  const downloadPdf = async (invoice: Invoice) => {
    setDownloading(true);
    setFailure('');
    setNotice('');
    try {
      await downloadInvoicePdf(invoice);
      setNotice(`${invoice.number} saved as a PDF.`);
    } catch (e) {
      setFailure(errorMessage(e, INVOICE_ERRORS));
    }
    setDownloading(false);
  };
  const copyLink = async () => {
    setFailure('');
    try {
      await navigator.clipboard.writeText(payLink);
      setNotice(`Payment link copied. It opens the invoice in the client's portal, after sign-in.`);
    } catch {
      setNotice('');
      setFailure('The link could not be copied. Use the Payment Link Generator.');
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="invoice-detail">
      <Link
        href="/invoices"
        onClick={backToList}
        className="inline-flex items-center gap-2 text-sm text-link"
      >
        <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Invoices &amp; Payments
      </Link>
      {q.isError ? (
        <p role="alert" className={quiet}>
          This invoice is not available right now.
        </p>
      ) : null}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action sm:size-20"
          >
            <InvoiceIcon weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1
              data-testid="page-title"
              className="font-display text-3xl font-bold text-heading sm:text-4xl"
            >
              {i?.number ?? 'Invoice'}
            </h1>
            <p className="flex flex-wrap items-center gap-2 text-base text-muted">
              {i ? (
                <>
                  {i.client.displayName} · {i.title}{' '}
                  <span data-testid="invoice-detail-status">
                    <ViewPill invoice={i} />
                  </span>
                </>
              ) : (
                'Loading…'
              )}
            </p>
          </div>
        </div>
        {i ? (
          <div className="flex flex-wrap gap-2">
            <RequireRole roles={['OWNER', 'ADMIN']}>
              {i.status === 'SCHEDULED' ? (
                <button
                  type="button"
                  className={primary}
                  disabled={busy}
                  onClick={() => setSending('SEND_NOW')}
                >
                  <PaperPlaneTilt aria-hidden weight="fill" className="size-5" />{' '}
                  {/* Q24 (I-N03): a scheduled invoice can go now instead of on its day. */}
                  Send Now
                </button>
              ) : null}
              {/* R08: a draft with a later send day is scheduled; any other is sent or published. */}
              {i.status === 'DRAFT' &&
              i.scheduledFor &&
              firmToday !== undefined &&
              i.scheduledFor > firmToday ? (
                <button
                  type="button"
                  className={primary}
                  disabled={busy || zeroDraft}
                  onClick={() => setSending('SCHEDULE')}
                >
                  <Clock aria-hidden weight="fill" className="size-5" /> Schedule Send
                </button>
              ) : i.status === 'DRAFT' ? (
                <>
                  <button
                    type="button"
                    className={primary}
                    disabled={busy || zeroDraft}
                    onClick={() => setSending('SEND')}
                  >
                    <PaperPlaneTilt aria-hidden weight="fill" className="size-5" /> Send to Client
                  </button>
                  <button
                    type="button"
                    className={outlined}
                    disabled={busy || zeroDraft}
                    onClick={() => setSending('PUBLISH')}
                  >
                    <Globe aria-hidden weight="fill" className="size-5 text-action" /> Publish to
                    Portal
                  </button>
                </>
              ) : null}
              {/* Q24 (I-N03): as in the list, for a sent invoice with something still to pay. */}
              {i.status === 'OPEN' && i.balanceDueCents > 0 ? (
                <>
                  <button
                    type="button"
                    className={outlined}
                    disabled={busy}
                    onClick={() => setResending(true)}
                  >
                    <PaperPlaneTilt aria-hidden weight="fill" className="size-5 text-action" />{' '}
                    Resend
                  </button>
                  <button type="button" className={outlined} onClick={() => setReminding(true)}>
                    <BellRinging aria-hidden weight="fill" className="size-5 text-action" /> Send
                    Reminder
                  </button>
                  {payLink ? (
                    <button type="button" className={outlined} onClick={() => void copyLink()}>
                      <LinkSimple aria-hidden weight="bold" className="size-5 text-action" /> Copy
                      Payment Link
                    </button>
                  ) : null}
                </>
              ) : null}
              {i.status !== 'DRAFT' && i.status !== 'SCHEDULED' ? (
                <button type="button" className={outlined} onClick={() => setEndingLinks(true)}>
                  <LinkBreak aria-hidden weight="bold" className="size-5 text-action" /> Turn Off
                  Email Links
                </button>
              ) : null}
            </RequireRole>
            {/* Templates M07: a message about this invoice, for those who may send messages. */}
            {may('MESSAGES', 'CREATE') && invoiceMessagePurposes(i).length > 0 ? (
              <button type="button" className={outlined} onClick={() => setMessaging(true)}>
                <ChatText aria-hidden weight="fill" className="size-5 text-action" /> Message Client
              </button>
            ) : null}
            {/* Q24: everyone who can open the invoice can preview it (Staff too). */}
            <button type="button" className={outlined} onClick={() => setPreviewing(true)}>
              <FileMagnifyingGlass aria-hidden weight="fill" className="size-5 text-action" />{' '}
              Preview
            </button>
            {/* Invoices Review 3 R04: the client-facing PDF, its own action beside the pay link. */}
            <button
              type="button"
              className={outlined}
              disabled={busy || downloading}
              onClick={() => void downloadPdf(i)}
            >
              <FilePdf aria-hidden weight="fill" className="size-5 text-action" /> Download PDF
            </button>
            <RequireRole roles={['OWNER', 'ADMIN']}>
              {/* I-N06: a draft, a scheduled invoice, or a sent one with nothing paid. */}
              {canEditInvoice(i) ? (
                <Link href={`/invoices/${i.id}/edit`} className={outlined}>
                  <PencilSimple aria-hidden weight="fill" className="size-5 text-action" /> Edit
                </Link>
              ) : null}
              {i.status === 'OPEN' ? (
                <Link href={`/invoices/record-payment?invoice=${i.id}`} className={primary}>
                  <Receipt aria-hidden weight="fill" className="size-5" /> Record Payment
                </Link>
              ) : null}
              <Link href={`/invoices/new?copyFrom=${i.id}`} className={outlined}>
                <Copy aria-hidden weight="fill" className="size-5 text-action" /> Duplicate
              </Link>
              {(i.status === 'DRAFT' || i.status === 'SCHEDULED' || i.status === 'OPEN') &&
              paidCents(i) === 0 ? (
                <button type="button" className={outlined} onClick={() => setCanceling(true)}>
                  <Prohibit aria-hidden weight="fill" className="size-5 text-danger" /> Cancel
                  Invoice
                </button>
              ) : null}
            </RequireRole>
          </div>
        ) : null}
      </header>
      {failure ? (
        <p role="alert" className="text-sm text-danger">
          {failure}
        </p>
      ) : null}
      {zeroDraft ? (
        <p role="status" className="text-sm text-muted" data-testid="zero-draft-note">
          This invoice totals $0.00, so it can&apos;t be sent, published or scheduled. Edit it to
          add an amount first.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success" data-testid="invoice-notice">
          {notice}
        </p>
      ) : null}

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <section className={card} aria-labelledby="inv-facts">
            <h2 id="inv-facts" className="sr-only">
              Invoice details
            </h2>
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {[
                [
                  'Client',
                  i ? (
                    <Link key="c" href={`/clients/${i.client.id}`} className="text-link">
                      {i.client.displayName}
                    </Link>
                  ) : (
                    '—'
                  ),
                ],
                ['Service', i?.service?.title ?? '—'],
                ['Invoice Date', dayText(i?.issuedAt ?? i?.createdAt, zone)],
                ['Due Date', dayText(i?.dueOn)],
                ...(i?.paymentTerms
                  ? [['Payment Terms', paymentTermLabel(i.paymentTerms)] as const]
                  : []),
                ...(i?.recurring ? [['Recurring', recurringText(i.recurring)] as const] : []),
                ...(i?.scheduledFor ? [['Opens On', dayText(i.scheduledFor)] as const] : []),
                ...(i?.paidAt ? [['Paid On', dayText(i.paidAt, zone)] as const] : []),
                ...(i?.canceledAt ? [['Canceled On', dayText(i.canceledAt, zone)] as const] : []),
                ['Created By', i?.createdBy?.name ?? '—'],
                ['Assigned Staff', i?.assignedTo?.name ?? 'Unassigned'],
                ['Template', i?.template?.name ?? "Your firm's branding"],
                // IP-F04
                ['Email to Client', i && !i.emailClient ? 'Off: portal only' : 'On'],
                ...(i?.allowTip ? [['Tips', 'Allowed (not added to Pay Now yet)'] as const] : []),
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <dt className="text-muted">{label}</dt>
                  <dd className="font-semibold text-heading">{value}</dd>
                </div>
              ))}
            </dl>
            {i?.cancelReason ? (
              <p className="mt-3 rounded-lg bg-canvas p-3 text-sm">
                <span className="font-semibold">Why it was canceled:</span> {i.cancelReason}
              </p>
            ) : null}
            {i?.notesToClient ? (
              <p className="mt-3 rounded-lg bg-canvas p-3 text-sm whitespace-pre-line">
                <span className="font-semibold">Notes to Client:</span> {i.notesToClient}
              </p>
            ) : null}
            {i?.internalNote ? (
              <p
                data-testid="internal-note"
                className="mt-3 rounded-lg border border-warning bg-warning-soft p-3 text-sm whitespace-pre-line"
              >
                <span className="font-semibold">Internal Note (your firm only):</span>{' '}
                {i.internalNote}
              </p>
            ) : null}
            {i && i.attachments.length > 0 ? (
              <div className="mt-3" data-testid="invoice-attachments">
                <p className="text-sm font-semibold text-heading">Attachments</p>
                <ul className="mt-1 flex flex-col gap-1 text-sm">
                  {i.attachments.map((a) => (
                    <li key={a.documentId}>
                      <button
                        type="button"
                        className="text-link underline"
                        onClick={() =>
                          void api.documents
                            .download(a.documentId)
                            .then((link) => window.open(link.url, '_blank', 'noopener'))
                        }
                      >
                        {a.fileName}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <section className={card} aria-labelledby="inv-lines">
            <h2 id="inv-lines" className="mb-3 font-display text-xl font-bold text-heading">
              Line Items
            </h2>
            {!i ? (
              <p className={quiet}>No line items to show.</p>
            ) : (
              <div className="min-w-0">
                <ul className="grid gap-3 md:hidden" aria-label="Invoice lines">
                  {i.lines.map((l) => (
                    <li key={l.id} className="rounded-lg border border-divider p-3">
                      <p className="wrap-anywhere text-sm font-semibold text-heading">
                        {l.description}
                      </p>
                      <LinePackage line={l} />
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <dt className="text-muted">Qty</dt>
                          <dd className="text-heading">{l.quantity}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">Rate</dt>
                          <dd className="text-heading">{money(l.unitAmountCents, i.currency)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted">Amount</dt>
                          <dd className="text-heading">{money(l.amountCents, i.currency)}</dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[32rem] text-left text-sm">
                    <thead className="bg-canvas text-xs text-heading">
                      <tr>
                        <th className="p-2">Description</th>
                        <th className="p-2 text-right">Qty</th>
                        <th className="p-2 text-right">Rate</th>
                        <th className="p-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {i.lines.map((l) => (
                        <tr key={l.id} className="border-b border-divider">
                          <td className="p-2 wrap-anywhere">
                            {l.description}
                            <LinePackage line={l} />
                          </td>
                          <td className="p-2 text-right">{l.quantity}</td>
                          <td className="p-2 text-right">{money(l.unitAmountCents, i.currency)}</td>
                          <td className="p-2 text-right">{money(l.amountCents, i.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          <section className={card} aria-labelledby="payments-title" id="payments">
            <h2 id="payments-title" className="mb-3 font-display text-xl font-bold text-heading">
              Payments
            </h2>
            {!i || (i.payments.length === 0 && i.offlinePayments.length === 0) ? (
              <p className={quiet}>No payments yet.</p>
            ) : (
              <ul className="flex flex-col gap-2" data-testid="invoice-payments">
                {i.payments.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider p-3 text-sm"
                  >
                    <span>
                      <span className="font-semibold text-heading">
                        {money(p.amountCents, p.currency)}
                      </span>
                      {/* Q22: the client's tip, charged with it; it never pays the invoice. */}
                      {p.tipCents > 0 ? ` + ${money(p.tipCents, p.currency)} tip` : ''} · Online
                      (Stripe{methodText(p)}) · {PAYMENT_STATUS[p.status] ?? p.status} ·{' '}
                      {dayText(p.paidAt ?? p.createdAt, zone)}
                      {p.refundedCents > 0
                        ? ` · Refunded ${money(p.refundedCents, p.currency)}`
                        : ''}
                      {p.refunds.some((r) => r.status === 'PENDING') ? ' · Refund pending' : ''}
                      {p.failureCode ? ` · ${p.failureCode}` : ''}
                      {/* Q23 (IP-041): the client disputed it with their bank; the invoice stays paid. */}
                      {p.disputed ? (
                        <span className="font-semibold text-danger" data-testid="payment-disputed">
                          {' '}
                          · Disputed
                        </span>
                      ) : null}
                    </span>
                    {p.status === 'SUCCEEDED' || p.status === 'REFUNDED' ? (
                      <ReceiptButton
                        invoiceId={i.id}
                        payment={{ paymentId: p.id }}
                        sentAt={p.receiptSentAt}
                      />
                    ) : null}
                    {p.refundableCents > 0 ? (
                      <RequireRole roles={['OWNER', 'ADMIN']}>
                        <button
                          type="button"
                          className={`${outlined} min-h-9!`}
                          onClick={() => setRefunding(p)}
                        >
                          Issue Refund
                        </button>
                      </RequireRole>
                    ) : null}
                  </li>
                ))}
                {i.offlinePayments.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-divider p-3 text-sm"
                  >
                    <span className={p.voidedAt ? 'text-muted line-through' : ''}>
                      <span className="font-semibold text-heading">
                        {money(p.amountCents, p.currency)}
                      </span>{' '}
                      · {OFFLINE_METHOD[p.method] ?? p.method}
                      {p.reference ? ` #${p.reference}` : ''} · {dayText(p.receivedOn)} · Recorded
                      by {p.recordedBy.name}
                      {p.depositAccount ? ` · Deposited to ${p.depositAccount.name}` : ''}
                    </span>
                    {p.voidedAt ? (
                      <span className="text-xs text-muted">Voided: {p.voidReason}</span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        <ReceiptButton
                          invoiceId={i.id}
                          payment={{ offlinePaymentId: p.id }}
                          sentAt={p.receiptSentAt}
                        />
                        <RequireRole roles={['OWNER', 'ADMIN']}>
                          <button
                            type="button"
                            className={`${outlined} min-h-9!`}
                            onClick={() => setVoiding(p)}
                          >
                            Void
                          </button>
                        </RequireRole>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* IP-F09: the firm's notes and logged activity. */}
          {i ? <InvoiceTimelineCard invoiceId={i.id} /> : null}
          {i ? <InvoiceHistoryCard invoiceId={i.id} /> : null}
        </div>

        <aside
          className={`${card} h-fit`}
          aria-labelledby="inv-totals"
          data-testid="invoice-totals"
        >
          <h2 id="inv-totals" className="mb-3 font-display text-xl font-bold text-heading">
            Invoice Summary
          </h2>
          <dl className="flex flex-col gap-2 text-sm">
            {[
              ['Subtotal', i?.subtotalCents],
              ['Discount', i?.discountCents],
              ...(i?.tax
                ? [[`Tax (${i.tax.name} ${i.tax.rateBps / 100}%)`, i.tax.cents] as const]
                : []),
            ].flatMap(([label, v]) => [
              <div key={String(label)} className="flex justify-between">
                <dt>{label}</dt>
                <dd>{typeof v === 'number' ? money(v, i?.currency) : '—'}</dd>
              </div>,
              ...(label === 'Discount' &&
              i?.discountCents &&
              i.discountCents > 0 &&
              i.discountReason
                ? [
                    <div
                      key={`${String(label)}-reason`}
                      className="grid gap-0.5 text-right text-xs text-muted"
                    >
                      <dt className="sr-only">Discount reason</dt>
                      <dd data-testid="discount-reason" className="whitespace-pre-line break-words">
                        <span className="font-semibold">Reason: </span>
                        {i.discountReason}
                      </dd>
                    </div>,
                  ]
                : []),
            ])}
            <div className="flex justify-between rounded-lg bg-info-soft p-3 text-lg font-bold text-heading">
              <dt>Total</dt>
              <dd>{i ? money(i.totalCents, i.currency) : '—'}</dd>
            </div>
            <div className="flex justify-between px-3">
              <dt>Amount Paid</dt>
              <dd className="font-semibold text-success">
                {i ? money(i.amountPaidCents, i.currency) : '—'}
              </dd>
            </div>
            {i && i.refundedCents > 0 ? (
              <div className="flex justify-between px-3">
                <dt>Refunded</dt>
                <dd>{money(i.refundedCents, i.currency)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between rounded-lg bg-warning-soft p-3 text-lg font-bold text-heading">
              <dt>Balance Due</dt>
              <dd data-testid="invoice-balance">
                {i ? money(i.balanceDueCents, i.currency) : '—'}
              </dd>
            </div>
          </dl>
        </aside>
      </div>
      {messaging && i ? (
        <InvoiceMessageDialog
          invoice={i}
          onClose={() => setMessaging(false)}
          onSent={(text) => {
            setMessaging(false);
            setFailure('');
            setNotice(text);
          }}
        />
      ) : null}
      {reminding && i ? (
        // Q24 (I-N03): the list's reminder composer, the same subject.
        <NewMessageDialog
          clientId={i.client.id}
          clientName={i.client.displayName}
          subject={`Reminder: invoice ${i.number}, ${money(i.balanceDueCents, i.currency)} due${
            i.dueOn ? ` ${dayText(i.dueOn)}` : ''
          }`}
          onClose={() => setReminding(false)}
          onSent={() => {
            setReminding(false);
            setFailure('');
            setNotice('Reminder sent.');
          }}
        />
      ) : null}
      {sending && i ? (
        <SendInvoiceDialog
          invoice={{
            id: i.id,
            number: i.number,
            clientName: i.client.displayName,
            sendOn: i.scheduledFor,
          }}
          action={sending}
          onClose={() => setSending(null)}
          onDone={(_what, text) => {
            setSending(null);
            setFailure('');
            setNotice(text);
            void refresh();
          }}
        />
      ) : null}
      {resending && i ? (
        <ResendDialog
          invoice={i}
          onClose={() => setResending(false)}
          onDone={(text) => {
            setFailure('');
            setNotice(text);
            void refresh();
          }}
        />
      ) : null}
      {previewing && i ? (
        <InvoicePreviewDialog invoiceId={i.id} onClose={() => setPreviewing(false)} />
      ) : null}
      {endingLinks && i ? (
        <Modal
          open
          title="Turn Off Email Links"
          onClose={() => setEndingLinks(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEndingLinks(false)}>
                Keep Links
              </Button>
              <Button disabled={ending} onClick={() => void endLinks()}>
                Turn Off Links
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">
            Every View or Pay link already emailed for {i.number} stops working now. The client can
            still sign in to the portal, and Resend emails a new link.
          </p>
        </Modal>
      ) : null}
      {canceling && i ? (
        <InvoiceCancelForm invoice={i} onClose={() => setCanceling(false)} />
      ) : null}
      {refunding && i ? (
        <ReasonDialog
          title={`Refund ${money(refunding.amountCents, refunding.currency)} payment`}
          label={
            bankPayment(refunding)
              ? 'Amount to refund'
              : `Amount to refund (at most ${money(refunding.refundableCents, refunding.currency)})`
          }
          initial={(refunding.refundableCents / 100).toFixed(2)}
          // Q23 (IP-041): a bank payment is refunded in full only, and takes a few business days.
          {...(bankPayment(refunding)
            ? {
                readOnly: true,
                hint: 'A bank payment can only be refunded in full. The money reaches the client’s bank in a few business days.',
              }
            : {})}
          action="Issue Refund"
          onClose={() => setRefunding(undefined)}
          onSubmit={async (value, key) => {
            const cents = toCents(value);
            if (Number.isNaN(cents)) throw new Error('Enter an amount like 125.50');
            await api.invoices.refund(i.id, refunding.id, {
              amountCents: cents,
              idempotencyKey: key,
            });
            await refresh();
          }}
        />
      ) : null}
      {voiding && i ? (
        <ReasonDialog
          title={`Void ${money(voiding.amountCents, voiding.currency)} payment`}
          label="Why is this payment voided?"
          initial=""
          action="Void Payment"
          onClose={() => setVoiding(undefined)}
          onSubmit={async (value) => {
            await api.invoices.voidPayment(i.id, voiding.id, { reason: value });
            await refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/** One field and one button: a refund's amount or a void's reason. Retries keep the same key. */
function ReasonDialog({
  title,
  label,
  initial,
  readOnly = false,
  hint,
  action,
  onClose,
  onSubmit,
}: {
  title: string;
  label: string;
  initial: string;
  /** The value cannot be changed (a bank payment's full refund). */
  readOnly?: boolean;
  hint?: string;
  action: string;
  onClose: () => void;
  onSubmit: (value: string, idempotencyKey: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial);
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title={title} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) {
            setError('This is required');
            return;
          }
          setBusy(true);
          onSubmit(value.trim(), key)
            .then(onClose)
            .catch((err: unknown) => {
              setError(
                err instanceof Error && !('code' in err)
                  ? err.message
                  : errorMessage(err, INVOICE_ERRORS),
              );
              setBusy(false);
            });
        }}
      >
        <Input
          label={label}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          readOnly={readOnly}
          {...(hint ? { hint } : {})}
          error={error}
        />
        <Button type="submit" disabled={busy}>
          {action}
        </Button>
      </form>
    </Modal>
  );
}

/** IP-F05: "Every 3 weeks · next 11/18/2026", or where the schedule stands. */
function recurringText(r: InvoiceRecurrence): string {
  const state =
    r.status === 'PAUSED' && r.occurrences === 0
      ? 'starts when this invoice is sent'
      : r.status === 'ACTIVE'
        ? `next ${dayText(r.nextSendOn)}`
        : r.status === 'PAUSED'
          ? 'paused'
          : 'ended';
  return `${recurrenceLabel(r)} · ${state}`;
}
