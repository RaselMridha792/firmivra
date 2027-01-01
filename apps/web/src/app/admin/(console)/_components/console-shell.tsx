'use client';

import {
  Bell,
  Building2,
  CreditCard,
  FileChartColumn,
  FileText,
  Globe,
  Headset,
  House,
  MessageCircleMore,
  Plug,
  ReceiptText,
  Settings,
  ShieldCheck,
  SquareUser,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { AppShell } from '../../../../components/app-shell/app-shell';
import type { NavSections } from '../../../../components/app-shell/types';
import { api } from '../../../../lib/api';
import { useApiQuery } from '../../../../lib/query';
import { ADMIN_SEARCH_LABEL, AdminSearch } from './admin-search';
import { AdminNotificationBell } from '../notifications/_components/notification-bell';

/** The count query runs inside SignedIn, so the sidebar never guesses a pending total. */
export function ConsoleShell({ children }: { children: ReactNode }) {
  const counts = useApiQuery(['firm-applications', 'counts'], () => api.firmApplications.counts());
  // SA-APP-Y04: the work on Firmivra's side, Pending and In Review, the Dashboard's figure too
  // (Awaiting Information waits on the applicant).
  const pending =
    counts.isError || !counts.data ? undefined : counts.data.pendingReview + counts.data.inReview;
  const sections: NavSections = [
    [
      { label: 'Dashboard', icon: House, href: '/' },
      {
        label: 'Firm Applications',
        icon: FileText,
        href: '/applications',
        badge: pending ? pending : undefined,
      },
      { label: 'Firms', icon: Building2, href: '/firms' },
    ],
    // The modules, in the order of firmivra-sidebar-states-mockup.jpg. Leads / CRM has no route
    // of its own yet (the pipeline holds the leads), so it stays a "Soon" item.
    [
      { label: 'Sales Center', icon: TrendingUp, href: '/sales' },
      { label: 'Leads / CRM', icon: SquareUser, href: '/crm' },
      { label: 'Pipeline', icon: TrendingUp, href: '/sales/pipeline' },
      { label: 'Website Management', icon: Globe, href: '/website' },
      { label: 'Team', icon: Users, href: '/team' },
      { label: 'Communications', icon: MessageCircleMore, href: '/communications' },
      { label: 'Subscriptions', icon: CreditCard, href: '/subscriptions' },
      { label: 'Billing', icon: ReceiptText, href: '/billing' },
      { label: 'Support', icon: Headset, href: '/support' },
      { label: 'Reports & Analytics', icon: FileChartColumn, href: '/reports' },
      { label: 'Notifications', icon: Bell, href: '/notifications' },
      { label: 'Integrations', icon: Plug, href: '/integrations' },
      { label: 'Audit & Security', icon: ShieldCheck, href: '/audit-security' },
      { label: 'System Settings', icon: Settings, href: '/system-settings' },
    ],
  ];

  return (
    <AppShell
      subtitle="Super Admin Portal"
      sections={sections}
      roleLabel="Super Admin"
      collapsibleSidebar
      bell={<AdminNotificationBell />}
      // SA-DSH-F01: firms and applications, never people.
      search={`${ADMIN_SEARCH_LABEL}...`}
      headerStart={<AdminSearch />}
    >
      {children}
    </AppShell>
  );
}
