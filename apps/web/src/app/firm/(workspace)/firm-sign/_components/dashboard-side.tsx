import type { EsignAccessRole } from '@firmivra/types';
import { Card } from '@firmivra/ui';
import {
  CircleHelp,
  FilePlus,
  Layers,
  type LucideIcon,
  Monitor,
  Settings,
  Upload,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { canCreate, isOwnerOrAdmin } from '../../../../../components/esign/esign-role';

interface Action {
  label: string;
  icon: LucideIcon;
  href: string;
  /** Who sees it: creating needs more than view access; settings are Owner and Admin. */
  who: 'create' | 'managers';
  /** Its screen isn't there yet: shown, not a link. */
  soon?: true;
}

const ACTIONS: Action[] = [
  // A template starts as a prepared request, saved with Save as template.
  {
    label: 'Create Template',
    icon: FilePlus,
    href: '/firm-sign/new?start=new-template',
    who: 'create',
  },
  {
    label: 'Upload a Template',
    icon: Upload,
    href: '/firm-sign/new?start=new-template',
    who: 'create',
  },
  { label: 'Manage Templates', icon: Layers, href: '/firm-sign/templates', who: 'create' },
  { label: 'Bulk Send', icon: Users, href: '/firm-sign/bulk', who: 'create' },
  // In-person signing shortcut (FS-C06): routes to requests list to select or launch signing.
  {
    label: 'In-Person Signing',
    icon: Monitor,
    href: '/firm-sign/requests',
    who: 'create',
  },
  {
    label: 'Signing Settings',
    icon: Settings,
    href: '/firm-sign/settings',
    who: 'managers',
  },
];

const visible = (a: Action, role: EsignAccessRole | null) =>
  (a.who === 'create' && canCreate(role)) || (a.who === 'managers' && isOwnerOrAdmin(role));

/** The mockup's Quick Actions and Need Help panels. */
export function QuickActions({ role }: { role: EsignAccessRole | null }) {
  const actions = ACTIONS.filter((a) => visible(a, role));
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="firm-sign-quick-actions">
      {/* A Viewer has nothing to start: no empty card. */}
      {actions.length > 0 && (
        <Card className="p-3!">
          <h2 className="mb-3 font-display text-lg font-semibold text-heading">Quick Actions</h2>
          <ul className="flex flex-col gap-1">
            {actions.map(({ label, icon: Icon, href, soon }) => {
              const body = (
                <>
                  <Icon aria-hidden className="size-5 text-brand-700" />
                  <span className="min-w-0 flex-1">{label}</span>
                </>
              );
              const look =
                'flex min-h-11 items-center gap-2 rounded-control bg-brand-50 px-2 text-xs font-medium text-heading';
              if (soon) {
                return (
                  <li key={label}>
                    <div className={look} aria-disabled="true">
                      {body}
                    </div>
                  </li>
                );
              }
              return (
                <li key={label}>
                  <Link
                    href={href}
                    className={`${look} hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-focus`}
                  >
                    {body}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <Card className="bg-brand-50 p-3!">
        <div className="flex gap-3">
          <CircleHelp aria-hidden className="size-8 shrink-0 text-platform-navy" />
          <div className="flex flex-col gap-1">
            <h2 className="font-semibold text-heading">Need Help?</h2>
            <p className="text-xs text-muted">View guides or contact support.</p>
          </div>
        </div>
      </Card>
    </div>
  );
}

const STEPS = [
  { title: 'Choose Document', text: 'Upload or use a template' },
  { title: 'Add Recipients', text: 'Auto-fill from client data' },
  { title: 'Prepare & Send', text: 'Add fields, set order, review' },
  { title: 'Track & Complete', text: "Stay informed until it's signed" },
];

/** The mockup's four steps. */
export function HowItWorks() {
  return (
    <Card className="p-4!" data-testid="firm-sign-how-it-works">
      <h2 className="mb-4 font-display text-lg font-semibold text-heading">How It Works</h2>
      <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex flex-col items-center gap-2 text-center">
            <span
              aria-hidden="true"
              className={`flex size-10 items-center justify-center rounded-pill text-lg font-semibold ${
                i % 2 ? 'bg-warning-soft text-heading' : 'bg-brand-100 text-heading'
              }`}
            >
              {i + 1}
            </span>
            <span className="text-sm font-semibold text-heading">{s.title}</span>
            <span className="max-w-40 text-sm text-muted">{s.text}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
