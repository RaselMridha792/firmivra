'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { isActive } from '../../../../components/app-shell/types';
import { useFirm } from '../../../../components/firm-context';
import { LeaveGuard } from '../../../../components/leave-guard';

const menu: [label: string, href: string][] = [
  ['Overview', '/settings/overview'],
  // Octavia's settings review (P0, OV-1): Locations, right below Overview.
  ['Locations', '/settings/locations'],
  ['Company Profile', '/settings/profile'],
  ['Branding', '/settings/branding'],
  ['Client portal', '/settings/portal'],
  ['Terms & Privacy', '/settings/legal'],
  ['Availability', '/settings/availability'],
  // Appointments Review 2 (A2): rooms and equipment (Owner and Admin).
  ['Appointment Settings', '/settings/appointments'],
  ['Users & roles', '/settings/users'],
  ['Billing', '/settings/billing'],
  ['Payments', '/settings/payments'],
  ['Communications', '/settings/communications'],
  ['Notifications', '/settings/notifications'],
  ['Forms & documents', '/settings/forms-documents'],
  ['Workflow & automations', '/settings/workflow'],
  ['Security & access', '/settings/security'],
  ['Data & backups', '/settings/data'],
  ['Preferences', '/settings/preferences'],
  ['Dashboard cards', '/settings/dashboard-cards'],
  ['Lead assignment', '/settings/lead-routing'],
  ['Tax statuses', '/settings/tax-statuses'],
  // SA-FRM-F06: Firmivra's requests for information about the firm's account (Owner only).
  ['Requests from Firmivra', '/settings/firmivra-requests'],
];

/**
 * Staff see their own Availability and the tax statuses (read-only: the API lets
 * staff list them but only Owner and Admin change them). The API answers 403 on
 * the other pages.
 */
const STAFF_MENU = new Set(['/settings/availability', '/settings/tax-statuses']);
/** Pages for the Owner alone (the API answers 403 to everyone else). */
const OWNER_MENU = new Set(['/settings/firmivra-requests']);

/** Settings: its own menu next to the page. `/settings` opens Company Profile (settings/route.ts). */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  return (
    <div className="flex min-w-0 flex-col gap-6 xl:flex-row">
      {/* CC-8: every Settings form registers its edits (`useUnsavedChanges`); leaving asks. */}
      <LeaveGuard />
      <nav
        aria-label="Settings"
        className="flex min-w-0 flex-wrap gap-1 xl:w-56 xl:shrink-0 xl:flex-col xl:flex-nowrap"
      >
        {menu
          .filter(([, href]) => manager || STAFF_MENU.has(href))
          .filter(([, href]) => role === 'OWNER' || !OWNER_MENU.has(href))
          .map(([label, href]) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`whitespace-nowrap rounded-control px-3 py-2 text-sm ${active ? 'bg-surface font-semibold text-text' : 'text-muted hover:text-text'}`}
              >
                {label}
              </Link>
            );
          })}
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
