import { redirect } from 'next/navigation';

/**
 * Client Portal Review 3 R10: the Payment Link of a firm's email template used to end in `/pay`,
 * which had no page. Emails already sent open the invoice, where Pay Now is.
 */
export default async function InvoicePayPage({
  params,
}: {
  params: Promise<{ firmSlug: string; invoiceId: string }>;
}) {
  const { firmSlug, invoiceId } = await params;
  redirect(`/${encodeURIComponent(firmSlug)}/invoices/${encodeURIComponent(invoiceId)}`);
}
