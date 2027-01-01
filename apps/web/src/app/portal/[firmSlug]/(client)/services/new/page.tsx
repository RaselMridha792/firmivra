import type { Metadata } from 'next';
import { RequestServiceScreen } from './_components/request-service-screen';

export const metadata: Metadata = { title: 'Request a New Service' };

export default function RequestServicePage() {
  return <RequestServiceScreen />;
}
