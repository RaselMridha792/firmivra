'use client';

import { notificationLink, type NotificationItem } from '@firmivra/types';
import { Card, portalIconTones } from '@firmivra/ui';
import {
  ArrowRight,
  BriefcaseBusiness,
  CalendarDays,
  ClipboardCheck,
  CloudUpload,
  CreditCard,
  FileText,
  Megaphone,
  MessageSquareText,
  NotebookPen,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { usePortalTimezone } from '../../appointments/_components/shared';
import { usePortal } from '../../../layout';
import { activityWhen } from './activity-time';

type ActivityGlyph =
  | 'file'
  | 'return'
  | 'document'
  | 'intake'
  | 'message'
  | 'note'
  | 'appointment'
  | 'invoice'
  | 'service'
  | 'person'
  | 'account'
  | 'announcement';

/**
 * Each event's icon and colour. Intake form tab.png and Messages and notes.png colour four of them
 * (R61): an upload green, a message blue, a submitted form magenta, a tax return orange.
 */
function activityIcon(item: NotificationItem): { glyph: ActivityGlyph; color: string } {
  if (
    item.target.kind === 'message_thread' &&
    item.title.toLocaleLowerCase().includes('new message')
  ) {
    return { glyph: 'file', color: portalIconTones.blue };
  }

  switch (item.target.kind) {
    case 'document':
    case 'document_request':
      return { glyph: 'document', color: portalIconTones.green };
    case 'intake':
      return { glyph: 'intake', color: portalIconTones.magenta };
    case 'message_thread':
      return { glyph: 'message', color: portalIconTones.blue };
    case 'client_note_reminder':
      return { glyph: 'note', color: 'text-firm-text' };
    case 'appointment':
      return { glyph: 'appointment', color: 'text-firm-text' };
    case 'invoice':
      return { glyph: 'invoice', color: 'text-success' };
    case 'tax_return':
      return { glyph: 'return', color: portalIconTones.orange };
    // 'automation_run', 'project_deadline', 'task', 'task_series', 'tax_plan', 'advisory_plan' and
    // 'blocked_time' are staff-only (an automation's notice, a member's deadline, a task reminder, a series that
    // failed, a client's request or approval of a plan): never in the portal.
    case 'engagement':
    case 'automation_run':
    case 'project_deadline':
    case 'task':
    case 'task_series':
    case 'tax_plan':
    case 'advisory_plan':
    case 'blocked_time':
      return { glyph: 'service', color: 'text-firm-text' };
    // A completed signature request is the firm's: never in the portal. So is a firm's integration
    // request (Integrations Review 3, R07); a scheduled report is the firm's too.
    case 'esign_request':
    case 'integration_request':
    case 'report_run':
      return { glyph: 'service', color: 'text-firm-text' };
    // Compliance Review 3: a deadline's reminder from the firm.
    case 'compliance_deadline':
      return { glyph: 'service', color: 'text-firm-text' };
    // 'bookkeeping_client' (BK-CP3: a client's answer to its terms) is the firm's: never here.
    // R15: a client record (a client turned off their portal) is the firm's: never here.
    case 'client':
    case 'client_account':
    case 'membership':
    case 'bookkeeping_client':
      return { glyph: 'person', color: 'text-purple' };
    case 'user':
      return { glyph: 'account', color: 'text-firm-text' };
    // CP-3d: the firm posted an announcement.
    case 'announcement':
      return { glyph: 'announcement', color: 'text-firm-text' };
  }
}

function ActivityIcon({ item }: { item: NotificationItem }) {
  const { glyph, color } = activityIcon(item);
  const className = `mt-0.5 size-7 shrink-0 ${color}`;

  switch (glyph) {
    case 'file':
    case 'return':
      return <FileText aria-hidden className={className} />;
    case 'document':
      return <CloudUpload aria-hidden className={className} />;
    case 'intake':
      return <ClipboardCheck aria-hidden className={className} />;
    case 'message':
      return <MessageSquareText aria-hidden className={className} />;
    case 'note':
      return <NotebookPen aria-hidden className={className} />;
    case 'appointment':
      return <CalendarDays aria-hidden className={className} />;
    case 'invoice':
      return <CreditCard aria-hidden className={className} />;
    case 'service':
      return <BriefcaseBusiness aria-hidden className={className} />;
    case 'person':
      return <UserRound aria-hidden className={className} />;
    case 'account':
      return <ShieldCheck aria-hidden className={className} />;
    case 'announcement':
      return <Megaphone aria-hidden className={className} />;
  }
}

/**
 * "Recent Activity" next to Quick Links: the client's 5 newest notifications (client-visible
 * events only), each opening its page; View All goes to the Notification Center.
 */
export function RecentActivity({
  slug,
  blueAccents = false,
}: {
  slug: string;
  blueAccents?: boolean;
}) {
  const recent = useApiQuery(['my-notifications', slug, 'recent'], () =>
    api.myNotifications(slug).list({ limit: 5 }),
  );
  const items = recent.data?.items ?? [];
  // R16: the date over the time, at the row's right (Intake form tab.png), in the client's zone.
  const portal = usePortal();
  const { clientTimezone } = usePortalTimezone(slug, portal.timezone || undefined);
  return (
    <Card>
      <div className="mb-2 flex items-baseline gap-2">
        <h2 className="flex-1 font-display text-2xl font-bold text-heading">Recent Activity</h2>
        <Link
          className={`inline-flex items-center gap-1 text-sm underline ${blueAccents ? 'text-firm-text' : 'text-link'}`}
          href={`/${slug}/notifications`}
        >
          View All <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">{recent.isPending ? 'Loading…' : 'Nothing yet.'}</p>
      ) : (
        <ul aria-label="Recent activity" className="divide-y divide-border">
          {items.map((item) => {
            const when = activityWhen(item.createdAt, clientTimezone);
            return (
              <li key={item.id}>
                <Link
                  href={
                    notificationLink(item.target, { site: 'portal', firmSlug: slug }) ??
                    `/${slug}/notifications`
                  }
                  className="flex items-start gap-x-3 py-1.5 hover:bg-folder-surface"
                >
                  <ActivityIcon item={item} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block text-sm font-semibold text-heading">{item.title}</span>
                    <span className="block truncate text-xs text-text">{item.body}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs leading-tight text-text">
                    <span className="block">{when.day}</span>
                    <span className="block">{when.time}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
