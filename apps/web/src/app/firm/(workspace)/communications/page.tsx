import type { Metadata } from 'next';
import { readListQuery } from '../../../../lib/list-query';
import { CommunicationsScreen } from './_components/communications-screen';
import { COMMS_VIEW } from './_components/comms-view';

export const metadata: Metadata = { title: 'Communications' };

/**
 * Communications Review 3 R07: opened with its tab and list from the address, so Back from a
 * communication's results returns to that exact list (its search, filters and page).
 */
export default async function CommunicationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <CommunicationsScreen initial={readListQuery(await searchParams, COMMS_VIEW)} />;
}
