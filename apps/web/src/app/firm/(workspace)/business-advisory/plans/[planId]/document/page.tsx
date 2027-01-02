import type { Metadata } from 'next';
import { PlanDocumentScreen } from '../../../_components/plan-document/plan-document-screen';

export const metadata: Metadata = { title: 'Business plan document' };

export default async function BusinessAdvisoryPlansPlanIdDocumentPage({
  params,
}: {
  params: Promise<{ planId: string }>;
}) {
  const { planId } = await params;
  return <PlanDocumentScreen planId={planId} />;
}
