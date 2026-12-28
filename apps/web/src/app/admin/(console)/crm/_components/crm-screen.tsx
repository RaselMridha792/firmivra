'use client';

import { Tabs } from '@firmivra/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ConsentPanel } from './consent-panel';
import { DemosPanel } from './demos-panel';
import { JourneysPanel } from './journeys-panel';
import { WebsiteInquiriesPanel } from './website-inquiries-panel';

type CrmTab = 'journeys' | 'demos' | 'inquiries' | 'consent';

const TABS: { id: CrmTab; label: string }[] = [
  { id: 'journeys', label: 'Nurture Journeys' },
  { id: 'demos', label: 'Demo Requests & Bookings' },
  { id: 'inquiries', label: 'Website Inquiries' },
  { id: 'consent', label: 'Lead Consent & Suppression' },
];

export function CrmScreen() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initial = (searchParams.get('tab') as CrmTab) || 'journeys';
  const [tab, setTab] = useState<CrmTab>(() =>
    TABS.some((t) => t.id === initial) ? initial : 'journeys',
  );

  const handleTabChange = (next: string) => {
    const valid = next as CrmTab;
    setTab(valid);
    router.replace(`/crm?tab=${valid}`, { scroll: false });
  };

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="admin-crm-screen">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-heading">Leads &amp; CRM</h1>
        <p className="text-sm text-muted">
          Platform acquisition CRM: manage contact consent, automated email nurture sequences, and
          sales demo bookings.
        </p>
      </div>

      <div className="border-b border-divider">
        <Tabs
          items={TABS}
          value={tab}
          onChange={handleTabChange}
          label="CRM Navigation"
          variant="underline"
        />
      </div>

      <main className="min-w-0">
        {tab === 'journeys' && <JourneysPanel />}
        {tab === 'demos' && <DemosPanel />}
        {tab === 'inquiries' && <WebsiteInquiriesPanel />}
        {tab === 'consent' && <ConsentPanel />}
      </main>
    </div>
  );
}
