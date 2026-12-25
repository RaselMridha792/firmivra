import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { Invoice, InvoicePdfLink } from '@firmivra/types';
import type { ReportFiles } from '../../reports/report-files.js';
import type { PdfLogo } from './invoice-logo.js';
import { renderInvoicePdf } from './invoice-pdf.js';

/**
 * IP-F09: the invoice as a PDF under the firm's own reports prefix, behind a 5-minute link, saved
 * under the invoice's number. The firm's Download PDF and the portal's (Client Portal Review 3
 * R10) both use it, after each has checked that the caller may see this invoice.
 */
export async function invoicePdfLink(
  files: ReportFiles,
  businessId: string,
  invoice: Invoice,
  firmName: string,
  logo: PdfLogo | null = null,
): Promise<InvoicePdfLink> {
  const bytes = await renderInvoicePdf(invoice, firmName, logo);
  return savePdfLink(
    files,
    businessId,
    bytes,
    'invoice',
    `${invoice.number.replace(/[^A-Za-z0-9-]+/g, '-')}.pdf`,
  );
}

/**
 * A PDF under the firm's own reports prefix (`<kind>-<uuid>.pdf`), behind a 5-minute link that
 * saves it as `fileName`. Invoices Review 3 R09's receipt uses it too.
 */
export async function savePdfLink(
  files: ReportFiles,
  businessId: string,
  bytes: Uint8Array,
  kind: 'invoice' | 'receipt',
  fileName: string,
): Promise<InvoicePdfLink> {
  const key = `tenant/${businessId}/reports/${kind}-${randomUUID()}.pdf`;
  try {
    await files.put(key, bytes, 'application/pdf');
    const url = await files.presignDownload({ key, fileName, contentType: 'application/pdf' });
    return { url, expiresAt: new Date(Date.now() + 300_000).toISOString() };
  } catch {
    throw new HttpException(
      {
        code: 'FILE_STORE_UNAVAILABLE',
        message: 'The file could not be saved. Try again shortly.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
