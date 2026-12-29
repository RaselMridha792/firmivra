'use client';

import {
  ESIGN_COUNTERS,
  ESIGN_STATUS_LABELS,
  type EsignAccessRole,
  type EsignCounter,
} from '@firmivra/types';
import {
  AlarmClock,
  CircleCheck,
  CircleMinus,
  Clock,
  CloudUpload,
  Eye,
  File,
  FileText,
  type LucideIcon,
  PenLine,
  Plus,
  Send,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { EsignGate } from '../../../../../components/esign/esign-gate';
import { canCreate } from '../../../../../components/esign/esign-role';
import { STATUS_TONE } from '../../../../../components/esign/status-badge';
import { PageState } from '../../../../../components/page-state';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { HowItWorks, QuickActions } from './dashboard-side';
import { RecentDocuments } from './recent-documents';

/** The Firm Sign dashboard (/firm-sign), from Octavia's mockup. */
export function FirmSignDashboard() {
  return <EsignGate>{(role) => <Dashboard role={role} />}</EsignGate>;
}

function Dashboard({ role }: { role: EsignAccessRole | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="firm-sign-dashboard">
      <Hero />
      <StartTiles role={role} />
      <Counters />
      <div className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-4">
        <div className="min-w-0 xl:col-span-3">
          <RecentDocuments />
        </div>
        <QuickActions role={role} />
      </div>
      <HowItWorks />
    </div>
  );
}

function Hero() {
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-border bg-gradient-to-r from-surface via-subtle to-brand-50 px-6 py-4 shadow-card">
      <div className="flex max-w-lg flex-col gap-2">
        <h1
          data-testid="page-title"
          className="font-display text-3xl font-bold text-heading sm:text-4xl"
        >
          Firm Sign
        </h1>
        <span aria-hidden="true" className="h-0.5 w-24 rounded-pill bg-warning" />
        <p className="font-display text-xl font-semibold text-heading">
          Send. Sign. Secure. All in One Place.
        </p>
        <p className="max-w-sm text-sm text-muted">
          Create, send, and track documents for e-signature with a simple, secure, and professional
          experience.
        </p>
      </div>
      <p
        aria-hidden="true"
        className="hidden text-sm font-semibold tracking-eyebrow text-heading uppercase sm:block"
      >
        Documents
        <br />
        People
        <br />
        Progress
      </p>
    </section>
  );
}

interface Tile {
  title: string;
  text: string;
  icon: LucideIcon;
  href: string;
  primary?: true;
  /** Its screen isn't there yet: shown, not a link. */
  soon?: true;
}

/** The mockup's five ways to start with distinct labels and short explanations (FS-D02). */
const TILES: Tile[] = [
  {
    title: 'New Signature Request',
    text: 'Start fresh with custom files and recipients',
    icon: Plus,
    href: '/firm-sign/new',
    primary: true,
  },
  {
    title: 'Upload Document',
    text: 'Upload PDF or Word files to send for signature',
    icon: Upload,
    href: '/firm-sign/new?start=upload',
  },
  {
    title: 'Use Template',
    text: 'Send a document from your saved firm templates',
    icon: FileText,
    href: '/firm-sign/templates',
  },
  {
    title: 'Upload a Template',
    text: 'Prepare a document to save as a reusable template',
    icon: CloudUpload,
    href: '/firm-sign/new?start=new-template',
  },
  // Client record entry point (FS-003): keyboard-accessible route to client selection.
  {
    title: 'Send from Client Record',
    text: 'Select an existing client to prepare documents',
    icon: Users,
    href: '/clients',
  },
];

function StartTiles({ role }: { role: EsignAccessRole | null }) {
  if (!canCreate(role)) {
    return (
      <p data-testid="view-only" className="text-sm text-muted">
        You can view signature requests. Ask your firm&apos;s Owner or Admin if you need to send
        them.
      </p>
    );
  }
  return (
    <div
      role="group"
      aria-label="Start a request"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5"
    >
      {TILES.map(({ title, text, icon: Icon, href, primary, soon }) => {
        const body = (
          <>
            <span
              className={`rounded-pill p-2 ${primary ? 'bg-white text-platform-navy' : 'bg-surface text-brand-700'}`}
            >
              <Icon aria-hidden className="size-5" />
            </span>
            <span className="text-sm font-semibold">{title}</span>
            <span className={`text-xs ${primary ? 'text-white' : 'text-muted'}`}>{text}</span>
          </>
        );
        const look = `flex min-w-0 flex-col items-center gap-1 rounded-card border px-3 py-3 text-center shadow-card ${
          primary
            ? 'border-platform-navy bg-gradient-to-b from-platform-navy-raised to-platform-navy text-white'
            : 'border-border bg-brand-50 text-heading'
        }`;
        if (soon) {
          return (
            <div key={title} className={look} aria-disabled="true">
              {body}
            </div>
          );
        }
        return (
          <Link
            key={title}
            href={href}
            className={`${look} focus-visible:outline-2 focus-visible:outline-focus ${primary ? 'hover:bg-platform-navy-raised' : 'hover:bg-brand-100'}`}
          >
            {body}
          </Link>
        );
      })}
    </div>
  );
}

const COUNTER_ICON: Record<EsignCounter, LucideIcon> = {
  DRAFT: File,
  NEEDS_APPROVAL: Clock,
  SENT: Send,
  VIEWED: Eye,
  PARTIALLY_SIGNED: PenLine,
  COMPLETED: CircleCheck,
  DECLINED: CircleMinus,
  EXPIRED: AlarmClock,
  VOIDED: Trash2,
};

/**
 * Each counter's colours: the status's tone (the mockup's tinted tiles). Teal text on its soft tint
 * is under 4.5:1, so Partially Signed's words are dark and only its icon is teal.
 */
const TONE_CLASS = {
  neutral: 'border-border bg-surface text-muted',
  info: 'border-info-soft bg-info-soft text-info',
  accent: 'border-accent-soft bg-accent-soft text-heading',
  success: 'border-success-soft bg-success-soft text-success',
  warning: 'border-warning-soft bg-warning-soft text-warning',
  danger: 'border-danger-soft bg-danger-soft text-danger',
};

/** The 9 counters (Delivered counts as Sent). Each opens All requests with that status. */
function Counters() {
  const summary = useApiQuery(['esign', 'requests', 'summary'], () => api.esign.summary());
  return (
    <PageState query={summary} isEmpty={() => false}>
      {(s) => (
        <nav aria-label="Requests by status">
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 xl:grid-cols-9">
            {ESIGN_COUNTERS.map((key) => {
              const Icon = COUNTER_ICON[key];
              const label = ESIGN_STATUS_LABELS[key];
              return (
                <li key={key}>
                  <Link
                    href={`/firm-sign/requests?status=${key}`}
                    data-testid={`counter-${key}`}
                    aria-label={`${s.counts[key]} ${label}`}
                    className={`flex h-full min-w-0 flex-col items-center gap-1 rounded-card border px-2 py-3 text-center focus-visible:outline-2 focus-visible:outline-focus ${
                      // The mockup's Voided tile is grey.
                      key === 'VOIDED'
                        ? 'border-border bg-disabled text-muted'
                        : TONE_CLASS[STATUS_TONE[key]]
                    }`}
                  >
                    <Icon
                      aria-hidden
                      className={`size-5 ${STATUS_TONE[key] === 'accent' ? 'text-accent' : ''}`}
                    />
                    <span className="text-sm font-semibold">{s.counts[key]}</span>
                    <span className="text-xs">{label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </PageState>
  );
}
