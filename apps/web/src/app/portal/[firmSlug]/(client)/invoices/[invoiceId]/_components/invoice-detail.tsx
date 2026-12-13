'use client';

import { type MyInvoiceDetail, paymentTermLabel } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { openLinkInNewTab } from '../../../../../../../lib/open-link';
import { FirmLogo } from '../../../_components/firm-logo';
import { useApiQuery } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';
import {
  InvoiceStatus,
  PayButton,
  PayError,
  day,
  money,
  usePay,
} from '../../../(tabs)/invoices/_components/invoice-parts';

/**
 * One invoice ("View"): lines, totals and payments. Download PDF (Client Portal Review 3 R10) saves
 * the firm's PDF of the invoice from the API; Print is the browser's print of this page, without
 * the portal's menus and footer.
 */
export function InvoiceDetail() {
  const { firmSlug: slug, invoiceId } = useParams<{ firmSlug: string; invoiceId: string }>();
  const invoice = useApiQuery(['my-invoices', slug, 'detail', invoiceId], () =>
    api.myInvoices(slug).get(invoiceId),
  );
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
  const m = (cents: number) => money(cents, i.currency);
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
          {/* Client Portal Review 3 R10: the firm's logo heads its invoice. */}
          <div className="mb-2 text-lg font-bold text-firm-text" data-testid="invoice-firm-logo">
            <FirmLogo className="h-14 w-auto max-w-full object-contain" />
          </div>
          <p className="text-sm text-muted">{business.name}</p>
          <h1 className="font-display text-3xl font-bold text-heading">Invoice {i.number}</h1>
          <p className="text-text">{i.title}</p>
        </div>
        <InvoiceStatus invoice={i} />
      </header>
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
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-sm">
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
        {totals.map(([label, cents]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold text-heading">{m(cents)}</dd>
          </div>
        ))}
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
      {i.payments.length > 0 ? (
        <section aria-labelledby="payments" className="grid gap-2">
          <h2 id="payments" className="font-display text-xl font-bold text-heading">
            Payments
          </h2>
          <ul className="grid gap-1 text-sm">
            {i.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2">
                <span>{day(p.paidAt ?? p.createdAt)}</span>
                <span>
                  {money(p.amountCents, p.currency)}
                  {/* Q22: the tip charged with the payment. */}
                  {p.tipCents > 0 ? ` + ${money(p.tipCents, p.currency)} tip` : ''}
                  {p.status === 'PENDING' ? ' (processing)' : ''}
                  {p.status === 'FAILED' ? ' (failed)' : ''}
                  {p.refundedCents > 0 ? `, refunded ${money(p.refundedCents, p.currency)}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <PayError pay={pay} />
      {saveFailed ? (
        <p role="alert" className="text-sm text-danger print:hidden">
          The PDF could not be made just now. Try again shortly.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 print:hidden">
        {i.canPay ? <PayButton invoice={i} pay={pay} /> : null}
        <Button
          variant="secondary"
          onClick={() => void downloadPdf()}
          disabled={saving}
          className="cursor-pointer"
        >
          <Download aria-hidden className="size-4" /> {saving ? 'Preparing PDF…' : 'Download PDF'}
        </Button>
        <Button variant="secondary" onClick={() => window.print()} className="cursor-pointer">
          <Printer aria-hidden className="size-4" /> Print or save as PDF
        </Button>
      </div>
    </Card>
  );
}
