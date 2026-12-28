'use client';

import { type MyInvoiceDetail, paymentTermLabel } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { ArrowLeft, CircleCheck, Download, Printer, ReceiptText, Share2 } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { openLinkInNewTab } from '../../../../../../../lib/open-link';
import { useApiQuery } from '../../../../../../../lib/query';
import { FirmLogo } from '../../../_components/firm-logo';
import { useSupportRecord } from '../../../_components/support-record';
import { usePortal } from '../../../../layout';
import {
  InvoiceStatus,
  PayButton,
  PayError,
  day,
  money,
  usePay,
} from '../../../(tabs)/invoices/_components/invoice-parts';
import { ReceiptDownloadError, useReceiptDownload } from './receipt-download';
import { alreadyPaid, pendingMethod, receiptsOf } from './receipts';
import { useSharePdf } from './share-pdf';

/**
 * One invoice ("View"): lines, totals and payments. Download PDF (Client Portal Review 3 R10) saves
 * the firm's PDF of the invoice from the API; Share PDF (where the browser can) hands that file to
 * another app; Print is the browser's print of this page, without
 * the portal's menus and footer.
 */
export function InvoiceDetail() {
  const { firmSlug: slug, invoiceId } = useParams<{ firmSlug: string; invoiceId: string }>();
  const invoice = useApiQuery(['my-invoices', slug, 'detail', invoiceId], () =>
    api.myInvoices(slug).get(invoiceId),
  );
  useSupportRecord(invoice.data ? `Invoice ${invoice.data.number}` : null);
  return (
    <div className="mx-auto grid max-w-4xl gap-4">
      <Link
        href={`/${slug}/invoices`}
        className="inline-flex items-center gap-2 text-firm-text underline print:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" /> Back to Receipts &amp; Invoices
      </Link>
      <PageState query={invoice}>{(i) => <InvoiceCard slug={slug} invoice={i} />}</PageState>
    </div>
  );
}

function InvoiceCard({ slug, invoice: i }: { slug: string; invoice: MyInvoiceDetail }) {
  const { business } = usePortal();
  const pay = usePay(slug);
  // Invoices Review 3 R09: each recorded payment's receipt as its own PDF.
  const receiptPdf = useReceiptDownload(slug, i);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  // R10: the PDF behind a 5-minute link that saves it under the invoice's number.
  const downloadPdf = async () => {
    setSaving(true);
    setSaveFailed(false);
    try {
      const link = await api.myInvoices(slug).pdf(i.id);
      const save = document.createElement('a');
      save.href = link.url;
      save.download = i.number + '.pdf';
      save.rel = 'noopener';
      save.click();
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };
  const pdfShare = useSharePdf(`${i.number}.pdf`, () => api.myInvoices(slug).pdf(i.id));
  const m = (cents: number) => money(cents, i.currency);
  const receipts = receiptsOf(i);
  const paid = alreadyPaid(i);
  const issuerAddress = i.issuer
    ? [
        i.issuer.addressLine1,
        i.issuer.addressLine2,
        [i.issuer.city, i.issuer.state, i.issuer.postalCode].filter(Boolean).join(', '),
        i.issuer.country,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const totals: [string, number][] = [
    ['Subtotal', i.subtotalCents],
    ...(i.discountCents > 0 ? [['Discount', -i.discountCents] as [string, number]] : []),
    ...(i.tax ? [[`Tax (${i.tax.rateBps / 100}%)`, i.tax.cents] as [string, number]] : []),
    ['Total', i.totalCents],
    ['Paid', i.amountPaidCents],
    ...(i.refundedCents > 0 ? [['Refunded', i.refundedCents] as [string, number]] : []),
    ['Balance due', i.balanceDueCents],
  ];
  return (
    <Card className="grid min-w-0 gap-6">
      <header className="flex flex-wrap items-start gap-4">
        <div className="flex-1">
          <div className="mb-2" data-testid="invoice-firm-logo">
            {i.issuer?.logoUrl ? (
              <Image
                unoptimized
                src={i.issuer.logoUrl}
                alt={`${i.issuer.legalName} logo`}
                width={224}
                height={56}
                className="h-auto max-h-14 max-w-full object-contain object-left"
              />
            ) : i.issuer ? null : (
              <FirmLogo className="h-auto max-h-14 w-auto max-w-full object-contain object-left" />
            )}
          </div>
          <p className="text-sm font-medium text-heading" data-testid="invoice-issuer-name">
            {i.issuer?.legalName ?? business.name}
          </p>
          {issuerAddress ? (
            <p className="text-sm text-muted" data-testid="invoice-issuer-address">
              {issuerAddress}
            </p>
          ) : null}
          <h1 className="font-display text-3xl font-bold text-heading">Invoice {i.number}</h1>
          <p className="text-text">{i.title}</p>
        </div>
        <InvoiceStatus invoice={i} />
      </header>
      {paid ? (
        // client-portal-N1: a paid invoice says so and offers its receipt; it never asks to pay.
        <div
          role="status"
          data-testid="already-paid"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-success-soft p-3 text-sm text-heading"
        >
          <CircleCheck aria-hidden className="size-5 text-success" />
          <span className="min-w-0 flex-1">
            Already paid{i.paidAt ? ` on ${day(i.paidAt)}` : ''}. Nothing more is due on this
            invoice.
          </span>
          {receipts[0] ? (
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Link
                href={`/${slug}/invoices/${i.id}/receipts/${receipts[0].id}`}
                className="inline-flex items-center gap-1 font-semibold text-link underline"
              >
                <ReceiptText aria-hidden className="size-4" /> View Receipt
              </Link>
              <button
                type="button"
                data-testid="already-paid-download-receipt"
                onClick={() => void receiptPdf.download(receipts[0]!.id)}
                disabled={receiptPdf.saving !== null}
                className="inline-flex cursor-pointer items-center gap-1 font-semibold text-link underline disabled:text-muted print:hidden"
              >
                <Download aria-hidden className="size-4" />
                {receiptPdf.saving === receipts[0].id ? 'Preparing receipt…' : 'Download Receipt'}
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-3">
        <div>
          <dt className="text-muted">Issue Date</dt>
          <dd className="text-heading">{day(i.issuedOn)}</dd>
        </div>
        <div>
          <dt className="text-muted">Due Date</dt>
          <dd className={i.overdue ? 'font-semibold text-danger' : 'text-heading'}>
            {i.dueOn ? day(i.dueOn) : 'N/A'}
          </dd>
        </div>
        {i.paymentTerms ? (
          <div>
            <dt className="text-muted">Payment Terms</dt>
            <dd className="text-heading">{paymentTermLabel(i.paymentTerms)}</dd>
          </div>
        ) : null}
        {i.paidAt ? (
          <div>
            <dt className="text-muted">Paid</dt>
            <dd className="text-heading">{day(i.paidAt)}</dd>
          </div>
        ) : null}
      </dl>
      <div className="min-w-0">
        <ul className="grid gap-3 md:hidden" aria-label="Invoice lines">
          {i.lines.map((l) => (
            <li key={l.id} className="rounded-lg border border-border p-3">
              <p className="break-words text-sm font-semibold text-heading">{l.description}</p>
              <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-muted">Qty</dt>
                  <dd className="text-heading">{l.quantity}</dd>
                </div>
                <div>
                  <dt className="text-muted">Price</dt>
                  <dd className="text-heading">{m(l.unitAmountCents)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Amount</dt>
                  <dd className="text-heading">{m(l.amountCents)}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden min-w-0 overflow-x-auto md:block">
          <table className="w-full min-w-[32rem] text-sm">
            <caption className="sr-only">Invoice lines</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted">
                <th className="py-2">Description</th>
                <th className="py-2 text-right">Qty</th>
                <th className="py-2 text-right">Price</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {i.lines.map((l) => (
                <tr key={l.id} className="border-b border-border">
                  <td className="py-2 text-heading">{l.description}</td>
                  <td className="py-2 text-right">{l.quantity}</td>
                  <td className="py-2 text-right">{m(l.unitAmountCents)}</td>
                  <td className="py-2 text-right">{m(l.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {i.attachments.length > 0 ? (
          <div data-testid="invoice-attachments">
            <p className="text-sm font-semibold text-heading">Attached files</p>
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {i.attachments.map((a) => (
                <li key={a.documentId}>
                  <button
                    type="button"
                    className="text-link underline"
                    onClick={() =>
                      void openLinkInNewTab(() =>
                        api.myDocuments(slug).download(a.documentId),
                      ).catch(() => undefined)
                    }
                  >
                    {a.fileName}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <dl className="ml-auto grid w-full max-w-xs gap-1 text-sm">
        {totals.flatMap(([label, cents]) => [
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold text-heading">{m(cents)}</dd>
          </div>,
          ...(label === 'Discount' && i.discountCents > 0 && i.discountReason
            ? [
                <div key={`${label}-reason`} className="grid gap-0.5 text-right text-xs text-muted">
                  <dt className="sr-only">Discount reason</dt>
                  <dd data-testid="discount-reason" className="whitespace-pre-line break-words">
                    <span className="font-semibold">Reason: </span>
                    {i.discountReason}
                  </dd>
                </div>,
              ]
            : []),
        ])}
      </dl>
      {i.notesToClient ? (
        <p
          data-testid="notes-to-client"
          className="rounded-lg bg-canvas p-3 text-sm whitespace-pre-line"
        >
          <span className="block text-xs text-muted">Notes</span>
          {i.notesToClient}
        </p>
      ) : null}
      {/* Invoices Review 3 R04: the invoice template's memo and footer, as on the PDF. */}
      {i.memo ? (
        <p data-testid="invoice-memo" className="text-sm whitespace-pre-line text-text">
          {i.memo}
        </p>
      ) : null}
      {i.footer ? (
        <p
          data-testid="invoice-footer"
          className="border-t border-divider pt-2 text-xs whitespace-pre-line text-muted"
        >
          {i.footer}
        </p>
      ) : null}
      {i.payments.length + i.offlinePayments.length > 0 ? (
        <section aria-labelledby="payments" className="grid gap-2">
          <h2 id="payments" className="font-display text-xl font-bold text-heading">
            Payments
          </h2>
          <ul className="grid gap-2 text-sm" data-testid="invoice-payments">
            {i.payments
              .filter((p) => p.status === 'PENDING' || p.status === 'FAILED')
              .map((p) => (
                <li key={p.id} className="flex flex-wrap justify-between gap-2">
                  <span>
                    {day(p.paidAt ?? p.createdAt)} · {pendingMethod(p)}
                  </span>
                  <span>
                    {money(p.amountCents, p.currency)}
                    {p.status === 'PENDING' ? ' (processing)' : ' (failed)'}
                  </span>
                </li>
              ))}
            {/* R10: every payment that went through, card or recorded by the firm, has a receipt. */}
            {receipts.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {day(r.paidOn)} · {r.method}
                </span>
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    {money(r.amountCents, r.currency)}
                    {/* Q22: the tip charged with the payment. */}
                    {r.tipCents > 0 ? ` + ${money(r.tipCents, r.currency)} tip` : ''}
                    {r.refundedCents > 0 ? `, refunded ${money(r.refundedCents, r.currency)}` : ''}
                  </span>
                  <Link
                    href={`/${slug}/invoices/${i.id}/receipts/${r.id}`}
                    className="text-link underline print:hidden"
                    aria-label={`Receipt for the ${money(r.amountCents, r.currency)} payment on ${day(r.paidOn)}`}
                  >
                    Receipt
                  </Link>
                  {/* R09: this payment's receipt as a PDF, apart from the invoice's. */}
                  <button
                    type="button"
                    onClick={() => void receiptPdf.download(r.id)}
                    disabled={receiptPdf.saving !== null}
                    className="inline-flex cursor-pointer items-center gap-1 text-link underline disabled:text-muted print:hidden"
                    aria-label={`Download Receipt for the ${money(r.amountCents, r.currency)} payment on ${day(r.paidOn)}`}
                  >
                    <Download aria-hidden className="size-3.5" />
                    {receiptPdf.saving === r.id ? 'Preparing…' : 'Download Receipt'}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <PayError pay={pay} />
      <ReceiptDownloadError receipt={receiptPdf} />
      {pdfShare.state === 'ready' ? (
        <p role="status" className="text-sm text-text print:hidden">
          The PDF is ready. Select Share PDF again to choose where to send it.
        </p>
      ) : pdfShare.state === 'failed' ? (
        <p role="alert" className="text-sm text-danger print:hidden">
          The PDF could not be shared just now. Try again, or use Download PDF.
        </p>
      ) : null}
      {saveFailed ? (
        <p role="alert" className="text-sm text-danger print:hidden">
          The PDF could not be made just now. Try again shortly.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 print:hidden">
        {i.canPay && !paid ? <PayButton invoice={i} pay={pay} /> : null}
        <Button
          variant="secondary"
          onClick={() => void downloadPdf()}
          disabled={saving}
          className="cursor-pointer"
        >
          <Download aria-hidden className="size-4" /> {saving ? 'Preparing PDF…' : 'Download PDF'}
        </Button>
        {pdfShare.supported ? (
          <Button
            variant="secondary"
            onClick={() => void pdfShare.share()}
            disabled={pdfShare.state === 'preparing'}
            className="cursor-pointer"
          >
            <Share2 aria-hidden className="size-4" />{' '}
            {pdfShare.state === 'preparing' ? 'Preparing PDF…' : 'Share PDF'}
          </Button>
        ) : null}
        <Button variant="secondary" onClick={() => window.print()} className="cursor-pointer">
          <Printer aria-hidden className="size-4" /> Print or save as PDF
        </Button>
      </div>
    </Card>
  );
}
