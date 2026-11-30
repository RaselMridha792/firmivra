import type { Metadata } from 'next';
import { PaymentIssuesScreen } from './_components/payment-issues-screen';

export const metadata: Metadata = {
  title: 'Payment Issues & Disputes',
};

export default function PaymentIssuesPage() {
  return <PaymentIssuesScreen />;
}
