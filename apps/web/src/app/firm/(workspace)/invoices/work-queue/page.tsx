import { InvoiceWorkQueueView } from '@firmivra/types';
import type { Metadata } from 'next';
import { WorkQueueScreen } from '../_components/work-queue';

export const metadata: Metadata = { title: 'Billing Work Queue' };

/**
 * Invoices Review 3 R10: drafts, scheduled invoices, overdue balances and failed sends.
 * `?view=SCHEDULED` (or OVERDUE, FAILED_SENDS) opens on that view.
 */
export default async function WorkQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const parsed = InvoiceWorkQueueView.safeParse((await searchParams).view);
  return <WorkQueueScreen initialView={parsed.success ? parsed.data : 'DRAFTS'} />;
}
