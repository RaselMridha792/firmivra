import type { Metadata } from 'next';
import { PayLinkScreen } from './_components/pay-link-screen';

/** An invoice email's link: never listed by a search engine. */
export const metadata: Metadata = { title: 'Your invoice', robots: { index: false } };

export default function PayLinkPage() {
  return <PayLinkScreen />;
}
