'use client';

import type { MyInvoiceDetail } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageState } from '../../../../../../../../../components/page-state';
import { api } from '../../../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../../../lib/query';
import { FirmLogo } from '../../../../../_components/firm-logo';
import { useSupportRecord } from '../../../../../_components/support-record';
import { usePortal } from '../../../../../../layout';
import { day, money } from '../../../../../(tabs)/invoices/_components/invoice-parts';
import { ReceiptDownloadError, useReceiptDownload } from '../../../_components/receipt-download';
import { receiptFor } from '../../../_components/receipts';

/**
 * Client Portal Review 3 R10: one payment's receipt, apart from the invoice. Invoices Review 3 R09:
 * Download Receipt saves the firm's receipt PDF from the API; Print is the browser's print of this
 * page, without the portal's menus.
 */
export function ReceiptDetail() {
  const {
    firmSlug: slug,
    invoiceId,
    paymentId,
  } = useParams<{
    firmSlug: string;
    invoiceId: string;
    paymentId: string;
  }>();
  const invoice = useApiQuery(['my-invoices', slug, 'detail', invoiceId], () =>
    api.myInvoices(slug).get(invoiceId),
  );
  useSupportRecord(invoice.data ? `the receipt for Invoice ${invoice.data.number}` : null);
  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <Link
        href={`/${slug}/invoices/${invoiceId}`}
        className="inline-flex items-center gap-2 text-firm-text underline print:hidden"
      >
        <ArrowLeft aria-hidden className="size-4" /> Back to Invoice
      </Link>
      <PageState query={invoice}>
        {(i) => <ReceiptCard slug={slug} invoice={i} paymentId={paymentId} />}
      </PageState>
    </div>
  );
}

function ReceiptCard({
  slug,
  invoice: i,
  paymentId,
}: {
  slug: string;
  invoice: MyInvoiceDetail;
  paymentId: string;
}) {
  const { business } = usePortal();
  const receipt = receiptFor(i, paymentId);
  const receiptPdf = useReceiptDownload(slug, i);
  if (!receipt) {
    return (
      <Card>
        <p role="status" data-testid="receipt-missing" className="text-text">
          This payment has no receipt. A card payment gets one once it goes through. Your firm can
          help if you think this is wrong.
        </p>
      </Card>
    );
  }
  const m = (cents: number) => money(cents, receipt.currency);
  const rows: [string, string][] = [
    ['Invoice', i.number],
    ['Service', i.title],
    ['Paid on', day(receipt.paidOn)],
    ['Payment method', receipt.method],
    ['Amount paid', m(receipt.amountCents)],
    ...(receipt.tipCents > 0 ? [['Tip', m(receipt.tipCents)] as [string, string]] : []),
    ...(receipt.tipCents > 0
      ? [['Total charged', m(receipt.amountCents + receipt.tipCents)] as [string, string]]
      : []),
    ...(receipt.refundedCents > 0
      ? [['Refunded', m(receipt.refundedCents)] as [string, string]]
      : []),
    ['Invoice total', money(i.totalCents, i.currency)],
    ['Balance due now', money(i.balanceDueCents, i.currency)],
  ];
  return (
    <Card className="grid min-w-0 gap-6" data-testid="payment-receipt">
      <header>
        <div className="mb-2 text-lg font-bold text-firm-text">
          <FirmLogo className="h-14 w-auto max-w-full object-contain" />
        </div>
        <p className="text-sm text-muted">{business.name}</p>
        <h1 className="font-display text-3xl font-bold text-heading">Payment Receipt</h1>
        <p className="text-sm text-muted">
          Receipt for payment {receipt.id.replace(/-/g, '').slice(-8).toUpperCase()}
        </p>
      </header>
      <dl className="grid gap-2 text-sm">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-border pb-2"
          >
            <dt className="text-muted">{label}</dt>
            <dd className="min-w-0 font-semibold break-words text-heading">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-text">Thank you for your payment.</p>
      <ReceiptDownloadError receipt={receiptPdf} />
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button
          onClick={() => void receiptPdf.download(receipt.id)}
          disabled={receiptPdf.saving !== null}
          className="cursor-pointer"
        >
          <Download aria-hidden className="size-4" />{' '}
          {receiptPdf.saving ? 'Preparing receipt…' : 'Download Receipt'}
        </Button>
        <Button variant="secondary" onClick={() => window.print()} className="cursor-pointer">
          <Printer aria-hidden className="size-4" /> Print or save as PDF
        </Button>
      </div>
    </Card>
  );
}
