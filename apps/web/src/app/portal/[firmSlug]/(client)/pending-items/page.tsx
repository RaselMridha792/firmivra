import type { Metadata } from 'next';
import { PendingItems } from './_components/pending-items';

export const metadata: Metadata = { title: 'Pending Items' };

export default function PendingItemsPage() {
  return <PendingItems />;
}
