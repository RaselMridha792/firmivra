'use client';

import { useState } from 'react';
import { api } from '../../../../../../../lib/api';

/**
 * Invoices Review 3 R09: Download Receipt. Saves one payment's receipt as a PDF (the firm's, from
 * the API, behind a 5-minute link), apart from the invoice's PDF and from the browser's print.
 */
export function useReceiptDownload(slug: string, invoice: { id: string; number: string }) {
  const [saving, setSaving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const download = async (paymentId: string) => {
    setSaving(paymentId);
    setFailed(false);
    try {
      const link = await api.myInvoices(slug).receiptPdf(invoice.id, paymentId);
      const save = document.createElement('a');
      save.href = link.url;
      save.download = `Receipt-${invoice.number}-${paymentId.replace(/-/g, '').slice(-8).toUpperCase()}.pdf`;
      save.rel = 'noopener';
      save.click();
    } catch {
      setFailed(true);
    } finally {
      setSaving(null);
    }
  };
  return { download, saving, failed };
}

export type ReceiptDownload = ReturnType<typeof useReceiptDownload>;

/** The message when the receipt could not be made; nothing when it was. */
export function ReceiptDownloadError({ receipt }: { receipt: ReceiptDownload }) {
  return receipt.failed ? (
    <p
      role="alert"
      data-testid="receipt-download-error"
      className="text-sm text-danger print:hidden"
    >
      The receipt could not be made just now. Try again shortly.
    </p>
  ) : null;
}
