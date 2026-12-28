import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PlanDocumentView } from '../../../_components/plan-document';

export const metadata: Metadata = { title: 'Document View' };

/** Tax Planning Review 3 (R02): the plan's Word-style document view (`?version=N` for a kept one). */
export default async function Page({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = await params;
  return (
    <Suspense fallback={null}>
      <PlanDocumentView planId={planId} />
    </Suspense>
  );
}
