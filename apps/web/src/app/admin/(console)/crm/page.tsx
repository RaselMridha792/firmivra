import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CrmScreen } from './_components/crm-screen';

export const metadata: Metadata = {
  title: 'Leads & CRM | Super Admin',
};

export default function AdminCrmPage() {
  return (
    <Suspense fallback={null}>
      <CrmScreen />
    </Suspense>
  );
}
