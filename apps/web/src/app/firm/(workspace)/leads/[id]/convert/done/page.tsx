import type { Metadata } from 'next';
import { ConvertLeadCompleteScreen } from './_components/convert-lead-complete-screen';

export const metadata: Metadata = { title: 'Convert lead: Complete' };

export default async function LeadsIdConvertDonePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ConvertLeadCompleteScreen leadId={id} />;
}
