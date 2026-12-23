import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LegalSettings } from './_components/legal-settings';

export const metadata: Metadata = { title: 'Terms & Privacy' };

export default function TermsPrivacyPage() {
  // LegalSettings reads `?tab=` (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <LegalSettings />
    </Suspense>
  );
}
