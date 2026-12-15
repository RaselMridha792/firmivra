'use client';

import {
  INTAKE_EDITABLE_STATUSES,
  INTAKE_STATUS_LABELS,
  type IntakeFormKey,
} from '@firmivra/types';
import { Button, Card, IconCircle, type PortalTint } from '@firmivra/ui';
import {
  ArrowRight,
  BriefcaseBusiness,
  Calculator,
  ChartColumn,
  ChartNoAxesColumn,
  ClipboardCheck,
  CloudUpload,
  CreditCard,
  FileText,
  Lightbulb,
  ListChecks,
  type LucideIcon,
  UserRound,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ButtonLink } from '../../../../(public)/_components/button-link';
import { cardAction } from './card-action';
import { serviceCounts, servicesUnderWay } from '../../../services/_components/service-groups';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';

/** Each card's icon and circle colour, measured from Intake form tab.png (R61). */
const CARD_ICONS: Record<IntakeFormKey, { icon: LucideIcon; tint: PortalTint }> = {
  ANNUAL_TAX: { icon: UserRound, tint: 'blue' },
  QUARTERLY_TAX: { icon: BriefcaseBusiness, tint: 'peach' },
  TAX_PLANNING: { icon: ChartNoAxesColumn, tint: 'mint' },
  BOOKKEEPING: { icon: Calculator, tint: 'lavender' },
  PAYROLL: { icon: Users, tint: 'rose' },
  BUSINESS_DEVELOPMENT: { icon: Lightbulb, tint: 'blue' },
};

const primaryButton = 'min-h-9! px-2! py-1! text-xs! bg-firm-button! hover:bg-firm-button-hover!';
// IF-N3: a submitted form's View Submission is a quiet, outlined action.
const quietButton =
  'min-h-9! px-2! py-1! text-xs! bg-surface! text-firm-text! border! border-folder-border! hover:bg-folder-surface!';

const nextSteps: { icon: LucideIcon; title: string; action: string; path: string }[] = [
  { icon: FileText, title: 'Complete Intake Form', action: 'Get Started', path: 'intake' },
  {
    icon: CloudUpload,
    title: 'Upload Requested Documents',
    action: 'Upload Now',
    path: 'documents',
  },
  // Client Portal Review 3 R01: View Items opens every pending item (All first, with a filter).
  { icon: ListChecks, title: 'Review Pending Items', action: 'View Items', path: 'pending-items' },
  {
    icon: CreditCard,
    title: 'Pay Outstanding Invoice',
    action: 'Make a Payment',
    path: 'invoices',
  },
];

/**
 * "Select an Intake Form" (docs/mockups/client-portal/Intake form tab.png, N06): one card per
 * service. Each opens the form's frame; the form itself (autosave, submit, the signature) comes
 * with the portal intake API.
 */
export function IntakeCards() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  return (
    <div className="grid min-w-0 gap-4">
      <SentForms slug={slug} />
      <Card className="grid min-w-0 gap-4 bg-folder-surface!">
        <header className="flex flex-col gap-4 md:flex-row md:items-start">
          <IconCircle icon={FileText} tint="blue" size="lg" />
          <div className="flex-1">
            <h1 className="font-display text-4xl font-bold text-heading md:text-5xl">
              Select an Intake Form
            </h1>
            <p className="text-lg leading-relaxed text-text">
              Choose the intake form for the service you need. This helps us gather the information
              needed for providing accurate services and the best possible support.
            </p>
          </div>
        </header>
        {/* Intake Review 2 ACCESS-02e (lead, Nov 17): only the forms the firm published to the
            portal, no fixed cards. */}
        <PublishedForms slug={slug} />
      </Card>
      <IntakeOverview slug={slug} />
    </div>
  );
}

const stampDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const dueDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

/**
 * The forms the firm sent this client (Intake Forms Review Two, ACCESS-01), each opening that
 * exact form: open ones first, then the sent ones. Nothing shows until the firm sends one.
 */
function SentForms({ slug }: { slug: string }) {
  const list = useApiQuery(['portal', slug, 'intakes', 'list'], () => api.myIntakes(slug).list());
  const items = list.data ?? [];
  if (!items.length) return null;
  return (
    <Card className="grid min-w-0 gap-3" data-testid="sent-intakes">
      <h2 className="font-display text-2xl font-bold text-heading">Forms from your firm</h2>
      <ul className="grid gap-2">
        {items.map((item) => {
          const action = cardAction(item.status, item.version);
          const submitted =
            item.submittedAt && ['SUBMITTED', 'UNDER_REVIEW', 'COMPLETED'].includes(item.status);
          return (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-3 rounded-card border border-folder-border bg-surface p-3"
              data-testid="sent-intake"
            >
              <FileText aria-hidden className="size-5 shrink-0 text-firm-text" />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-heading">{item.title}</span>
                <span className="block text-sm text-muted">
                  {item.service.title} ·{' '}
                  {submitted
                    ? `Submitted ${stampDay(item.submittedAt!)}`
                    : INTAKE_STATUS_LABELS[item.status]}
                  {item.dueOn && !submitted ? ` · Due ${dueDay(item.dueOn)}` : ''}
                </span>
                {item.status === 'NEEDS_CORRECTION' && item.correction ? (
                  <span
                    className="mt-1 block text-sm text-text"
                    data-testid="revision-instructions"
                  >
                    <strong>What to change:</strong> {item.correction.note}
                  </span>
                ) : null}
              </span>
              <ButtonLink
                href={`/${slug}/intake/${item.id}`}
                className={action.tone === 'primary' ? primaryButton : quietButton}
                aria-label={`${action.label}: ${item.title}`}
              >
                {/* R03: ButtonLink draws the arrow; a second one doubled it. */}
                {action.label}
              </ButtonLink>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/**
 * INTAKE-ACCESS-02 part B: the forms the firm published in the client portal, beside the standard
 * ones, for every client whatever their services. Start makes the client's own form of it (a
 * service request the firm reviews) and opens it; Continue opens the one already started. Only the
 * primary login starts one (the API answers 403 otherwise, said here).
 */
function PublishedForms({ slug }: { slug: string }) {
  const router = useRouter();
  const forms = useApiQuery(['portal', slug, 'intake-forms'], () => api.myIntakes(slug).forms());
  const start = useApiMutation((templateId: string) => api.myIntakes(slug).startForm(templateId), {
    invalidate: ['portal', slug],
  });
  const items = forms.data ?? [];
  if (forms.isPending) return <p className="text-sm text-muted">Loading your firm&apos;s forms…</p>;
  if (forms.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        Your firm&apos;s forms can&apos;t be shown right now. Try again in a moment.
      </p>
    );
  if (!items.length)
    return (
      <p className="text-base text-text" data-testid="no-portal-forms">
        Your firm hasn&apos;t published any forms yet.
      </p>
    );
  return (
    <ul aria-label="Intake forms" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((f) => {
        const { icon, tint } = CARD_ICONS[f.form];
        return (
          <li
            key={f.templateId}
            data-testid="portal-form"
            className="col-span-full flex min-w-0 flex-col items-center gap-2 rounded-card border border-folder-border bg-surface p-3 text-center shadow-card sm:col-span-1"
          >
            <IconCircle icon={icon} tint={tint} />
            <h2 className="flex-1 font-display text-base font-bold leading-tight text-heading">
              {f.title}
            </h2>
            {f.intakeId ? (
              <ButtonLink
                href={`/${slug}/intake/${f.intakeId}`}
                aria-label={`Continue ${f.title}`}
                className={primaryButton}
              >
                Continue Form
              </ButtonLink>
            ) : (
              <Button
                aria-label={`Start ${f.title}`}
                disabled={start.isPending}
                className={`w-full ${primaryButton}`}
                onClick={() =>
                  start.mutate(f.templateId, {
                    onSuccess: (intake) => router.push(`/${slug}/intake/${intake.id}`),
                  })
                }
              >
                Start Form <ArrowRight aria-hidden className="size-4" />
              </Button>
            )}
            {start.isError && start.variables === f.templateId ? (
              <p role="alert" className="text-xs text-danger">
                {errorMessage(start.error, {
                  FORBIDDEN: 'Only the main account holder can start a form.',
                })}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The panels from the Intake tab mockup; Get Started opens the open form when there is one. */
function IntakeOverview({ slug }: { slug: string }) {
  // R02: "Get Started" opens the first form the firm sent that is still open, not the list.
  const sent = useApiQuery(['portal', slug, 'intakes', 'list'], () => api.myIntakes(slug).list());
  const open = sent.data?.find((i) =>
    (INTAKE_EDITABLE_STATUSES as readonly string[]).includes(i.status),
  );
  const hrefOf = (path: string) =>
    path === 'intake' && open ? `/${slug}/intake/${open.id}` : `/${slug}/${path}`;
  return (
    <div className="grid gap-4 xl:grid-cols-2 2xl:grid-cols-4">
      <Card className="min-w-0 p-4! 2xl:col-span-2">
        <div className="mb-3 flex items-center gap-2">
          <ClipboardCheck aria-hidden className="size-6 text-action" />
          <h2 className="flex-1 font-display text-lg font-bold text-heading">Your Next Steps</h2>
          <Link
            className="inline-flex items-center text-sm text-firm-accent underline"
            href={`/${slug}/pending-items`}
          >
            View All <ArrowRight aria-hidden className="inline size-4" />
          </Link>
        </div>
        <ul className="grid grid-cols-2 gap-2 2xl:grid-cols-4">
          {nextSteps.map(({ icon: Icon, title, action, path }) => (
            <li
              key={title}
              className="flex min-w-0 flex-col items-center gap-2 rounded-card border border-border bg-surface p-2 text-center shadow-card"
            >
              <Icon aria-hidden className="size-6 text-firm-text" />
              <span className="flex-1 text-xs font-semibold leading-tight text-heading">
                {title}
              </span>
              <Link
                href={hrefOf(path)}
                className="inline-flex items-center gap-1 text-xs text-firm-accent underline"
              >
                {action} <ArrowRight aria-hidden className="size-3" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="min-w-0 p-4!">
        <div className="mb-3 flex items-center gap-2">
          <ChartColumn aria-hidden className="size-6 text-action" />
          <h2 className="flex-1 font-display text-lg font-bold text-heading">Service Progress</h2>
          <Link
            className="inline-flex items-center text-sm text-firm-accent underline"
            href={`/${slug}/services`}
          >
            View All <ArrowRight aria-hidden className="inline size-4" />
          </Link>
        </div>
        <ServiceProgress slug={slug} />
      </Card>
      <Card className="min-w-0 p-4! xl:col-span-2 2xl:col-span-1">
        <div className="mb-3 flex items-center gap-2">
          <CreditCard aria-hidden className="size-6 text-firm-text" />
          <h2 className="flex-1 font-display text-lg font-bold text-heading">Payments</h2>
          <Link
            className="inline-flex items-center text-sm text-firm-accent underline"
            href={`/${slug}/invoices`}
          >
            View All <ArrowRight aria-hidden className="inline size-4" />
          </Link>
        </div>
        <p className="grid min-h-24 place-items-center text-center text-sm text-muted">
          Invoice and payment details are managed in Receipts &amp; Invoices.
        </p>
        <Link
          href={`/${slug}/invoices`}
          className="mt-2 inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-control bg-firm-button px-3 py-2 text-sm font-semibold text-on-firm-button hover:bg-firm-button-hover"
        >
          Make a Payment <ArrowRight aria-hidden className="size-4" />
        </Link>
      </Card>
    </div>
  );
}

/**
 * R03: the client's services as My Services counts them (the same query and the same tabs), never
 * a fixed "No active services yet" beside a My Services page that lists some.
 */
function ServiceProgress({ slug }: { slug: string }) {
  const services = useApiQuery(['my-services', slug], () => api.myServices(slug).list());
  if (services.isPending) return <p className="text-sm text-muted">Loading your services…</p>;
  if (services.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        Your services can&apos;t be shown right now. Try again in a moment.
      </p>
    );
  const items = services.data;
  const counts = serviceCounts(items);
  const underWay = servicesUnderWay(items);
  if (counts.active + counts.recurring === 0)
    return (
      <div
        className="grid min-h-36 content-center justify-items-center gap-2 rounded-card bg-folder-surface px-4 py-5 text-center"
        data-testid="service-progress-empty"
      >
        <span className="grid size-11 place-items-center rounded-full bg-surface text-firm-text">
          <ChartColumn aria-hidden className="size-6" />
        </span>
        <h3 className="font-semibold text-heading">No active services yet</h3>
        <p className="max-w-xs text-sm text-muted">
          Service milestones and updates will be ready once work gets underway.
        </p>
      </div>
    );
  return (
    <div className="grid gap-2" data-testid="service-progress">
      <p className="text-sm text-text">
        <strong>Active Services ({counts.active})</strong>
        {counts.recurring ? <> · Recurring ({counts.recurring})</> : null}
      </p>
      {underWay.length ? (
        <ul className="grid gap-2">
          {underWay.slice(0, 3).map((s) => (
            <li key={s.id} className="min-w-0 rounded-card bg-folder-surface px-3 py-2">
              <span className="block truncate font-semibold text-heading">{s.title}</span>
              <span className="block text-sm text-muted">{s.stage}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          Service milestones and updates will be ready once work gets underway.
        </p>
      )}
    </div>
  );
}
