import type { Metadata } from 'next';
import { Suspense } from 'react';
import { FinancialAnalysis } from '../_components/financials-screen';

export const metadata: Metadata = { title: 'Business advisory: Financial analysis' };

export default function BusinessAdvisoryFinancialAnalysisPage() {
  return (
    <Suspense fallback={null}>
      <FinancialAnalysis />
    </Suspense>
  );
}
