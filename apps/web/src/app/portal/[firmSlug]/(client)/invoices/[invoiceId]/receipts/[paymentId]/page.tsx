import type { Metadata } from 'next';
import { ReceiptDetail } from './_components/receipt-detail';

export const metadata: Metadata = { title: 'Payment Receipt' };

export default function ReceiptPage() {
  return <ReceiptDetail />;
}
