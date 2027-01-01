import type { Metadata } from 'next';
import { IntegrationRequests } from './_components/integration-requests';

export const metadata: Metadata = { title: 'Integration requests' };

export default async function AdminIntegrationRequestsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // An open request in the address (?request=…), so a link from the audit trail opens it.
  const address = await searchParams;
  const request = typeof address['request'] === 'string' ? address['request'] : null;
  return <IntegrationRequests initialRequest={request} />;
}
