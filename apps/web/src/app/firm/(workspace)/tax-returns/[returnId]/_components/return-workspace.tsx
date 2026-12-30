'use client';

import type {
  TaxReturnDetail,
  TaxReturnDocumentKind,
  TaxReturnWorkflowStatus,
} from '@firmivra/types';
import { ActionMenu, Avatar, Badge, Drawer, Tabs, Toast } from '@firmivra/ui';
import {
  Archive,
  ArrowLeft,
  CalendarBlank,
  CalendarPlus,
  ChatCircleDots,
  CheckCircle,
  ClockCounterClockwise,
  FileArrowUp,
  IdentificationBadge,
  ListChecks,
  UserCircle,
  UsersThree,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { BusinessIdentityCard } from './business-identity-card';
import { ScheduleForm } from '../../../calendar/_components/schedule-form';
import { IntakeFormCard } from './intake-form-card';
import { MissingInformationCard, StatusNotice } from './return-messages';
import {
  AssignDialog,
  DetailsDialog,
  ExtensionDialog,
  RejectDialog,
  StatusDialog,
  isBackward,
  useAct,
  type Notice,
} from '../../_components/return-actions';
import {
  ApprovalsPanel,
  EfilePanel,
  Panel,
  SignaturesPanel,
  SummaryPanel,
  ValidationPanel,
  textButton,
} from '../../_components/review-panels';
import { IssuesPanel } from '../../_components/issues-panel';
import {
  BLOCKER_LABEL,
  FILING_STATUS_LABEL,
  STATUS_LABEL,
  TR_KEY,
  card,
  dayText,
  money,
  outlined,
  primary,
  quiet,
  returnTitle,
  shortName,
} from '../../_components/tr-shared';
import { UnavailableReturn } from '../../_components/unavailable';
import { OriginLink } from '../../../../../../components/origin-link';
import { ORIGIN_PARAM, safeOrigin } from '../../../../../../lib/origin';
import { ServiceDocumentsProvider } from '../../../../../../components/service-documents';
import { NewThreadDialog } from '../../../clients/[id]/messages/_components/thread-dialogs';
import {
  ActivityPanel,
  ChecklistPanel,
  DOC_KIND,
  DocumentChecklist,
  NotesPanel,
  ReturnDocumentsPanel,
  UpcomingTasks,
  WorkflowStepper,
} from '../../_components/work-panels';

/** TX-F08: what an upload from the return can be, as Link Document names them. */
const RETURN_ROLES = Object.entries(DOC_KIND).map(([value, k]) => ({ value, label: k.label }));

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'documents', label: 'Intake & Documents' },
  { id: 'preparation', label: 'Preparation' },
  { id: 'review', label: 'Review' },
  { id: 'signatures', label: 'E-Signatures' },
  { id: 'efile', label: 'E-File' },
  { id: 'payments', label: 'Payments & Refunds' },
  { id: 'notes', label: 'Notes' },
  { id: 'activity', label: 'Activity' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** The workflow's next step from here: the primary button of the action bar. */
const NEXT: Partial<
  Record<TaxReturnWorkflowStatus, { to: TaxReturnWorkflowStatus; label: string }>
> = {
  WAITING_ON_CLIENT: { to: 'IN_PREPARATION', label: 'Resume Preparation' },
  IN_PREPARATION: { to: 'READY_FOR_REVIEW', label: 'Mark as Ready for Review' },
  READY_FOR_REVIEW: { to: 'READY_FOR_SIGNATURE', label: 'Mark Ready for Signature' },
  READY_FOR_SIGNATURE: { to: 'READY_TO_FILE', label: 'Mark as Ready to File' },
  ACCEPTED: { to: 'CLOSED', label: 'Close Return' },
};
const daysUntil = (day: string) =>
  Math.round((Date.parse(`${day}T12:00:00Z`) - Date.now()) / 86_400_000);

/**
 * /tax-returns/{id} (Frame 2, Client Tax Return Workspace): the client and return header, the
 * deadline, extension, people, filing status and prior-year cards, nine tabs, and the action bar.
 */
/**
 * Tax Returns Review 3 F03: the list this return was opened from, with its tab, search, filters,
 * queue, sort and page (the row link carries it as `from`); the plain list when there is none.
 */
export function useListHref(): string {
  const from = safeOrigin(useSearchParams().get(ORIGIN_PARAM));
  return from && /^\/tax-returns(\?|$)/.test(from) ? from : '/tax-returns';
}

/** A return page's address that keeps the way back to the list (F03), before any #part. */
export function keepFrom(href: string, params: { get(name: string): string | null }): string {
  const from = params.get(ORIGIN_PARAM);
  if (!from) return href;
  const [path, hash] = href.split('#');
  const kept = `${path}${path!.includes('?') ? '&' : '?'}${ORIGIN_PARAM}=${encodeURIComponent(from)}`;
  return hash === undefined ? kept : `${kept}#${hash}`;
}

/** keepFrom with this page's address: Full Review and back keep the list's way back. */
export function useKeepFrom(): (href: string) => string {
  const params = useSearchParams();
  return (href) => keepFrom(href, params);
}

export function ReturnWorkspace({ returnId }: { returnId: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab = (
    TABS.some((t) => t.id === params.get('tab')) ? params.get('tab') : 'overview'
  ) as TabId;
  const q = useApiQuery([...TR_KEY, 'detail', returnId], () =>
    api.taxReturnWorkspace.get(returnId),
  );
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const notice: Notice = (text, tone) => setMessage({ text, tone });
  const r = q.data;
  const setTab = (id: string) =>
    router.replace(
      keepFrom(`/tax-returns/${returnId}${id === 'overview' ? '' : `?tab=${id}`}`, params),
      { scroll: false },
    );

  // F08-S (R61's live check): only when there is no return to show. A failed background
  // refresh (one 503 under load) keeps the page, and any dialog open on it, as it was.
  if (q.isError && !r) {
    return (
      <div className="flex flex-col gap-4" data-testid="return-workspace">
        <Crumbs />
        <UnavailableReturn error={q.error} frame={2} onRetry={() => void q.refetch()} />
        <BackLink />
      </div>
    );
  }
  // SH3 (TX-F08 to F10): Upload and Request open here, for this client's return and its year.
  const docTarget = r?.engagement
    ? {
        clientId: r.client.id,
        clientName: r.client.name,
        engagementId: r.engagement.id,
        service: 'Tax Returns',
        period: `Tax year ${r.taxYear}`,
        taxYear: r.taxYear,
        // TR-2: a request made here names this return and its year.
        taxReturnId: r.id,
        // Review 2 (TX-F08): the file can be one of this return's own documents.
        linkTo: {
          label: `Link to the ${r.taxYear} return as`,
          roles: RETURN_ROLES,
          // Review 2 (TR-3): started from the return, the file is the return's by default.
          defaultRole: RETURN_ROLES[0]?.value,
          link: (documentId: string, kind: string) =>
            api.taxReturnWorkspace.linkDocument(r.id, {
              documentId,
              kind: kind as TaxReturnDocumentKind,
            }),
        },
      }
    : undefined;
  return (
    <ServiceDocumentsProvider target={docTarget} onDone={(text) => notice(text, 'success')}>
      <div className="flex min-w-0 flex-col gap-4" data-testid="return-workspace">
        <Crumbs detail={r} />
        {message ? (
          <Toast
            message={message.text}
            tone={message.tone}
            onDismiss={() => setMessage(undefined)}
          />
        ) : null}
        {r ? (
          <Header detail={r} onNotice={notice} />
        ) : (
          <div className={`${card} h-32 animate-pulse`} aria-label="Loading" />
        )}
        {r?.archivedAt ? <ArchivedNotice detail={r} onNotice={notice} /> : null}
        {r ? <InfoCards detail={r} onNotice={notice} /> : null}
        {r ? (
          <div className="min-w-0 [&_[role=tablist]]:justify-between [&_[role=tab]]:text-base">
            <Tabs
              label="Return sections"
              variant="underline"
              value={tab}
              onChange={setTab}
              items={TABS.map((t) => ({
                id: t.id,
                label: t.label,
                ...(t.id === tab
                  ? { content: <TabBody tab={tab} detail={r} onNotice={notice} /> }
                  : {}),
              }))}
            />
          </div>
        ) : null}
        {r ? <ActionBar detail={r} onNotice={notice} /> : <BackLink />}
      </div>
    </ServiceDocumentsProvider>
  );
}

function Crumbs({ detail }: { detail?: TaxReturnDetail }) {
  const list = useListHref();
  return (
    <nav aria-label="Breadcrumb" className="text-sm">
      <ol className="flex flex-wrap items-center gap-2 text-heading">
        <li>
          <Link href={list} className="text-link hover:underline">
            Tax Returns
          </Link>
        </li>
        {detail ? (
          <>
            <li aria-hidden>›</li>
            <li>
              <Link href={`/clients/${detail.client.id}`} className="text-link hover:underline">
                {detail.client.name}
              </Link>
            </li>
            <li aria-hidden>›</li>
            <li aria-current="page">
              {detail.taxYear} {returnTitle(detail)}
            </li>
          </>
        ) : null}
      </ol>
    </nav>
  );
}

const BackLink = () => (
  <div>
    <Link href={useListHref()} className={outlined}>
      <ArrowLeft aria-hidden weight="bold" className="size-5" /> Back to Returns
    </Link>
  </div>
);

/** The client, masked ID and contact; the year, return and status boxes on the right. */
function Header({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const router = useRouter();
  const params = useSearchParams();
  const act = useAct(onNotice);
  const client = useApiQuery([...TR_KEY, 'client', detail.client.id], () =>
    api.clients.get(detail.client.id),
  );
  const siblings = useApiQuery([...TR_KEY, 'siblings', detail.client.id], () =>
    api.taxReturns.listForClient(detail.client.id),
  );
  const [statusTo, setStatusTo] = useState<TaxReturnWorkflowStatus>();
  const [rejecting, setRejecting] = useState(false);
  const years = [...new Set((siblings.data ?? []).map((s) => s.taxYear))].sort((a, b) => b - a);
  const sameYear = (siblings.data ?? []).filter((s) => s.taxYear === detail.taxYear);
  const archived = !!client.data?.archivedAt;
  const box = 'flex min-w-36 flex-col gap-1 rounded-xl border border-divider bg-surface px-3 py-2';
  const select =
    'min-h-10 rounded-control border border-divider bg-surface px-2 text-base text-heading';
  const change = (to: TaxReturnWorkflowStatus) => {
    if (to === 'REJECTED') setRejecting(true);
    else if (isBackward(detail.workflowStatus, to)) setStatusTo(to);
    else
      void act(
        () => api.taxReturnWorkspace.changeStatus(detail.id, { workflowStatus: to }),
        `Moved to ${STATUS_LABEL[to]}.`,
      );
  };
  return (
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-4">
        <Avatar name={detail.client.name} size="xl" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
              {detail.client.name}
            </h1>
            <Badge tone={archived ? 'neutral' : 'success'} icon={CheckCircle}>
              {archived ? 'Archived Client' : 'Active Client'}
            </Badge>
          </div>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-action">
            <span>
              {detail.client.accountType === 'BUSINESS' ? 'EIN' : 'SSN'}:{' '}
              {detail.client.maskedId ?? 'not on file'}
            </span>
            <span aria-hidden className="text-muted">
              |
            </span>
            <span>{detail.client.email ?? 'No email'}</span>
            <span aria-hidden className="text-muted">
              |
            </span>
            <span>{detail.client.phone ?? 'No phone'}</span>
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className={box}>
          <span className="text-sm font-medium text-heading">Tax Year</span>
          <select
            className={select}
            value={detail.taxYear}
            onChange={(e) => {
              const other =
                (siblings.data ?? []).find(
                  (s) => s.taxYear === Number(e.target.value) && !s.quarter,
                ) ?? (siblings.data ?? []).find((s) => s.taxYear === Number(e.target.value));
              if (other) router.push(keepFrom(`/tax-returns/${other.id}`, params));
            }}
          >
            {(years.length ? years : [detail.taxYear]).map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label className={box}>
          <span className="text-sm font-medium text-heading">Return Type</span>
          <select
            className={select}
            value={detail.id}
            onChange={(e) => router.push(keepFrom(`/tax-returns/${e.target.value}`, params))}
          >
            {(sameYear.length ? sameYear : [detail]).map((s) => (
              <option key={s.id} value={s.id}>
                {s.id === detail.id
                  ? `${returnTitle(detail)} (${detail.formType ?? '—'})`
                  : `${s.formType ?? 'Return'}${s.quarter ? ` Q${s.quarter}` : ''}`}
              </option>
            ))}
          </select>
        </label>
        <label className={`${box} min-w-48`}>
          <span className="text-sm font-medium text-heading">Status</span>
          <select
            className={`${select} bg-warning-soft font-medium text-warning`}
            value={detail.workflowStatus}
            onChange={(e) => change(e.target.value as TaxReturnWorkflowStatus)}
            disabled={!detail.canMoveTo.length}
          >
            {[detail.workflowStatus, ...detail.canMoveTo].map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {rejecting ? (
        <RejectDialog row={detail} onClose={() => setRejecting(false)} onNotice={onNotice} />
      ) : null}
      {statusTo ? (
        <StatusDialog
          row={{ ...detail, client: detail.client }}
          onClose={() => setStatusTo(undefined)}
          onNotice={onNotice}
        />
      ) : null}
    </header>
  );
}

function InfoCard({
  icon: Glyph,
  title,
  children,
}: {
  icon: typeof CalendarBlank;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className={`${card} flex min-w-0 items-start gap-2.5 p-3`}>
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-info-soft text-action"
      >
        <Glyph weight="fill" className="size-5" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5 text-sm">
        <span className="font-medium text-heading">{title}</span>
        {children}
      </span>
    </li>
  );
}

/** Filing deadline, extension, preparer, reviewer, filing status and the prior year's return. */
function InfoCards({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const [dialog, setDialog] = useState<'assign' | 'details' | 'extension'>();
  const docs = useApiQuery([...TR_KEY, 'documents', detail.id], () =>
    api.taxReturnWorkspace.documents(detail.id),
  );
  const siblings = useApiQuery([...TR_KEY, 'siblings', detail.client.id], () =>
    api.taxReturns.listForClient(detail.client.id),
  );
  const prior = (siblings.data ?? []).find((s) => s.taxYear === detail.taxYear - 1 && !s.quarter);
  const extension = (docs.data ?? []).find((d) => d.kind === 'EXTENSION');
  // Review 3 Correction-N1: each jurisdiction's own extension, with its confirmation number.
  const filings = useApiQuery([...TR_KEY, 'filings', detail.id], () =>
    api.taxReturnWorkspace.filings(detail.id),
  );
  const extended = (filings.data ?? []).filter((f) => f.extendedDueOn);
  // Review 2 (File Extension): a recorded extension moves the deadline that counts down.
  const deadline = detail.extendedDueOn ?? detail.dueOn;
  const left = deadline ? daysUntil(deadline) : null;
  const canExtend = !detail.firstFiledAt && !detail.archivedAt;
  const person = (m: TaxReturnDetail['preparer']) =>
    m ? (
      <span className="flex items-center gap-2">
        <Avatar name={m.name} size="sm" />
        <span className="text-heading" title={m.name}>
          {shortName(m)}
        </span>
      </span>
    ) : (
      <button type="button" className={textButton} onClick={() => setDialog('assign')}>
        Assign
      </button>
    );
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6" data-testid="info-cards">
      <InfoCard icon={CalendarBlank} title="Filing Deadline">
        {deadline ? (
          <>
            <span className="text-base font-bold whitespace-nowrap text-heading">
              {dayText(deadline)}
            </span>
            {detail.extendedDueOn ? <span className="text-xs text-muted">Extended</span> : null}
            <span className="whitespace-nowrap">
              <Badge tone={left! < 0 ? 'danger' : left! <= 14 ? 'warning' : 'success'}>
                {left! < 0 ? `${-left!} days overdue` : `${left} days remaining`}
              </Badge>
            </span>
          </>
        ) : (
          <button type="button" className={textButton} onClick={() => setDialog('details')}>
            Set due date
          </button>
        )}
      </InfoCard>
      <InfoCard icon={FileArrowUp} title="Extension">
        <span className="text-muted" data-testid="extension-state">
          {detail.extensionFiledOn
            ? `Filed ${dayText(detail.extensionFiledOn)}`
            : extended.length
              ? `${extended.length} state extension${extended.length === 1 ? '' : 's'}`
              : extension
                ? 'Form on file'
                : 'Not Filed'}
        </span>
        {extended.length ? (
          <ul className="flex flex-col text-xs text-muted" data-testid="extension-list">
            {extended.map((f) => (
              <li key={f.id} className="wrap-anywhere">
                {f.jurisdiction}: due {dayText(f.extendedDueOn!)}
                {f.extensionConfirmation ? ` · Conf. ${f.extensionConfirmation}` : ''}
              </li>
            ))}
          </ul>
        ) : null}
        {canExtend ? (
          <button
            type="button"
            className={`${textButton} text-left`}
            onClick={() => setDialog('extension')}
          >
            {detail.extensionFiledOn ? 'Edit Extension' : 'Record Extension'}
          </button>
        ) : null}
        {extension ? (
          <Link href={`/tax-returns/${detail.id}?tab=documents`} className={textButton}>
            View Form
          </Link>
        ) : null}
      </InfoCard>
      <InfoCard icon={UsersThree} title="Assigned Preparer">
        {person(detail.preparer)}
      </InfoCard>
      <InfoCard icon={IdentificationBadge} title="Assigned Reviewer">
        {person(detail.reviewer)}
      </InfoCard>
      <InfoCard icon={UserCircle} title="Filing Status">
        <span className="text-lg font-bold text-heading">
          {detail.filingStatus
            ? FILING_STATUS_LABEL[detail.filingStatus]
            : detail.filingType === 'BUSINESS'
              ? 'Business'
              : 'Not set'}
        </span>
        {detail.filingType === 'INDIVIDUAL' && !detail.quarter ? (
          <button
            type="button"
            className={`${textButton} text-left`}
            onClick={() => setDialog('details')}
          >
            Update
          </button>
        ) : null}
      </InfoCard>
      <InfoCard icon={ClockCounterClockwise} title="Prior Year">
        {prior ? (
          <>
            <span className="flex flex-wrap items-center gap-x-2">
              <span className="text-lg font-bold text-heading">{prior.taxYear}</span>
              <Badge
                tone={prior.status === 'IN_PROGRESS' ? 'warning' : 'success'}
                icon={CheckCircle}
              >
                {prior.status === 'IN_PROGRESS'
                  ? 'In Progress'
                  : prior.status === 'REJECTED'
                    ? 'Rejected'
                    : 'Filed'}
              </Badge>
            </span>
            <Link href={`/tax-returns/${prior.id}`} className={textButton}>
              View Return
            </Link>
          </>
        ) : (
          <span className="text-muted">
            {siblings.isPending ? 'Loading…' : `No ${detail.taxYear - 1} return`}
          </span>
        )}
      </InfoCard>
      {dialog === 'assign' ? (
        <AssignDialog row={detail} onClose={() => setDialog(undefined)} onNotice={onNotice} />
      ) : null}
      {dialog === 'details' ? (
        <DetailsDialog row={detail} onClose={() => setDialog(undefined)} onNotice={onNotice} />
      ) : null}
      {dialog === 'extension' ? (
        <ExtensionDialog row={detail} onClose={() => setDialog(undefined)} onNotice={onNotice} />
      ) : null}
    </ul>
  );
}

function TabBody({
  tab,
  detail,
  onNotice,
}: {
  tab: TabId;
  detail: TaxReturnDetail;
  onNotice: Notice;
}) {
  const withFrom = useKeepFrom();
  const two = 'grid min-w-0 gap-4 xl:grid-cols-2';
  switch (tab) {
    case 'overview':
      return <Overview detail={detail} onNotice={onNotice} />;
    case 'documents':
      return (
        <div className={two}>
          <IntakeFormCard detail={detail} onNotice={onNotice} />
          <DocumentChecklist detail={detail} />
          <ReturnDocumentsPanel detail={detail} onNotice={onNotice} />
          <MissingInformationCard detail={detail} onNotice={onNotice} />
        </div>
      );
    case 'preparation':
      return (
        <div className={two}>
          <ChecklistPanel
            detail={detail}
            section="PREPARATION"
            title="Preparation Checklist"
            onNotice={onNotice}
          />
          <div className="flex flex-col gap-4">
            <ReturnDocumentsPanel detail={detail} onNotice={onNotice} kinds={['DRAFT_RETURN']} />
            <NotesPanel detail={detail} onNotice={onNotice} limit={3} />
          </div>
        </div>
      );
    case 'review':
      return (
        <div className="flex flex-col gap-4">
          <div className={two}>
            <ChecklistPanel
              detail={detail}
              section="REVIEW"
              title="Reviewer Checklist"
              onNotice={onNotice}
            />
            <ApprovalsPanel detail={detail} onNotice={onNotice} />
          </div>
          <div className={two}>
            <ValidationPanel detail={detail} onNotice={onNotice} />
            <IssuesPanel detail={detail} onNotice={onNotice} />
          </div>
          <div>
            <Link href={withFrom(`/tax-returns/${detail.id}/review`)} className={outlined}>
              Open Review, E-File &amp; Filing Status
            </Link>
          </div>
        </div>
      );
    case 'signatures':
      return (
        <div className={two}>
          <SignaturesPanel detail={detail} onNotice={onNotice} />
          <ReturnDocumentsPanel detail={detail} onNotice={onNotice} kinds={['SIGNATURE_FORM']} />
        </div>
      );
    case 'efile':
      return (
        <div className={two}>
          <EfilePanel detail={detail} onNotice={onNotice} />
          <ReturnDocumentsPanel
            detail={detail}
            onNotice={onNotice}
            kinds={['FILED_RETURN', 'ACKNOWLEDGMENT']}
          />
        </div>
      );
    case 'payments':
      return (
        <div className={two}>
          <div className="flex flex-col gap-4">
            <SummaryPanel detail={detail} onNotice={onNotice} />
            {detail.estimate ? <EstimatePanel detail={detail} onNotice={onNotice} /> : null}
          </div>
          <div className="flex flex-col gap-4">
            <ReturnDocumentsPanel
              detail={detail}
              onNotice={onNotice}
              kinds={['VOUCHER', 'PAYMENT_PROOF', 'EXTENSION']}
            />
            <p className={quiet}>
              A filing extension does not extend the payment due date. Refund timing comes only from
              the IRS or the state; it is never promised here.
            </p>
          </div>
        </div>
      );
    case 'notes':
      return <NotesPanel detail={detail} onNotice={onNotice} />;
    case 'activity':
      return <ActivityPanel detail={detail} />;
  }
}

/** The Overview tab: progress, the client's details, the document checklist, tasks and activity. */
function Overview({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const withFrom = useKeepFrom();
  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <Panel
          title="Return Progress"
          testId="return-progress"
          action={
            <span className="flex flex-wrap items-center gap-4">
              <StatusNotice detail={detail} onNotice={onNotice} />
              <Link href={withFrom(`/tax-returns/${detail.id}/review`)} className={textButton}>
                View Workflow
              </Link>
            </span>
          }
        >
          <WorkflowStepper status={detail.workflowStatus} frame={2} />
          {detail.statusReason ? <p className={quiet}>“{detail.statusReason}”</p> : null}
          {detail.blockers.length ? (
            <ul className="flex flex-wrap gap-2 text-xs" aria-label="Before Ready to File">
              {detail.blockers.map((b) => (
                <li key={b} className="rounded bg-warning-soft px-2 py-1 text-text">
                  {BLOCKER_LABEL[b]}
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <ClientDetails detail={detail} onNotice={onNotice} />
          <DocumentChecklist detail={detail} limit={10} />
        </div>
        <BusinessIdentityCard detail={detail} onNotice={onNotice} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <UpcomingTasks detail={detail} onNotice={onNotice} />
        <ActivityPanel detail={detail} limit={4} />
      </div>
    </div>
  );
}

/** An archived return (Octavia's TX-F35): read-only until restored, with its history kept. */
function ArchivedNotice({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const act = useAct(onNotice);
  const [busy, setBusy] = useState(false);
  return (
    <div
      role="status"
      className={`${card} flex flex-wrap items-center justify-between gap-3 p-4`}
      data-testid="archived-return"
    >
      <p className="flex items-center gap-2 text-sm text-text">
        <Archive aria-hidden weight="fill" className="size-5 shrink-0 text-muted" />
        This return is archived. Its history, documents and filings are kept; restore it to make
        changes.
      </p>
      <button
        type="button"
        className={outlined}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await act(() => api.taxReturnWorkspace.restore(detail.id), 'Return restored.');
          setBusy(false);
        }}
      >
        Restore Return
      </button>
    </div>
  );
}

/** An email that wraps before its @ first, and anywhere only when a part is still too long. */
function EmailText({ value }: { value: string }) {
  const at = value.lastIndexOf('@');
  if (at <= 0) return value;
  return (
    <>
      {value.slice(0, at)}
      <wbr />
      {value.slice(at)}
    </>
  );
}

/** Client Details: from the client record (Edit opens it), with the newest internal note. */
function ClientDetails({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const q = useApiQuery([...TR_KEY, 'client', detail.client.id], () =>
    api.clients.get(detail.client.id),
  );
  const c = q.data;
  const p = c?.profile;
  const address = p?.address;
  const rows: [string, ReactNode][] = c
    ? [
        [
          'Full Name',
          [p?.firstName, p?.middleName, p?.lastName].filter(Boolean).join(' ') ||
            p?.businessName ||
            c.displayName,
        ],
        ...(c.accountType === 'INDIVIDUAL'
          ? [
              [
                'Date of Birth',
                p?.dateOfBirth
                  ? dayText(p.dateOfBirth)
                  : p?.dateOfBirthUnavailable
                    ? 'Unavailable'
                    : '—',
              ] as [string, ReactNode],
            ]
          : [['Entity Type', p?.entityType ?? '—'] as [string, ReactNode]]),
        ['Email', c.email ? <EmailText key="email" value={c.email} /> : '—'],
        ['Phone', c.phone ?? '—'],
        [
          'Address',
          address?.line1
            ? `${address.line1}${address.line2 ? `, ${address.line2}` : ''}
${[address.city, address.state].filter(Boolean).join(', ')} ${address.postalCode ?? ''}`.trim()
            : '—',
        ],
      ]
    : [];
  return (
    <Panel
      title="Client Details"
      icon={UserCircle}
      testId="client-details"
      action={
        <Link href={`/clients/${detail.client.id}`} className={textButton}>
          Edit
        </Link>
      }
    >
      {q.isError ? (
        <p role="alert" className={quiet}>
          The client's details are not available right now.
        </p>
      ) : !c ? (
        <p className={quiet}>Loading…</p>
      ) : (
        // The value column may shrink below its longest word, so a long email or address wraps
        // inside the card instead of running behind the next one (Octavia's TX-F01). In a narrow
        // card (beside the checklist at 1440 px) each label sits above its value.
        <div className="@container">
          <dl className="grid grid-cols-1 gap-y-1 text-sm @xs:grid-cols-[7rem_minmax(0,1fr)] @xs:gap-x-3 @xs:gap-y-2">
            {rows.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-heading">{k}</dt>
                <dd className="mb-1 min-w-0 border-b border-divider pb-2 wrap-anywhere whitespace-pre-line text-text @xs:mb-0">
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <NotesPanelPreview detail={detail} onNotice={onNotice} />
    </Panel>
  );
}

function NotesPanelPreview({ detail }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const query = detail.engagement ? { engagementId: detail.engagement.id } : {};
  const q = useApiQuery([...TR_KEY, 'notes', detail.client.id, query], () =>
    api.clientNotes.list(detail.client.id, query),
  );
  const note = q.data?.[0];
  return (
    <div>
      <h3 className="mb-1 font-semibold text-heading">Notes</h3>
      <p className="rounded-lg bg-canvas px-3 py-2 text-sm text-text">
        {q.isError
          ? 'Notes are not available right now.'
          : note
            ? note.body
            : q.isPending
              ? 'Loading…'
              : 'No internal notes yet.'}
      </p>
    </div>
  );
}

/** The quarterly estimate: amount, status, paid date (Edit Return Details changes them). */
function EstimatePanel({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const [edit, setEdit] = useState(false);
  const e = detail.estimate!;
  return (
    <Panel
      title={`Estimated Payment, Q${detail.quarter}`}
      icon={ListChecks}
      testId="estimate"
      action={
        <button type="button" className={textButton} onClick={() => setEdit(true)}>
          Edit
        </button>
      }
    >
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <dt className="text-heading">Amount</dt>
        <dd>{e.amountCents === null ? 'Not entered' : money(e.amountCents)}</dd>
        <dt className="text-heading">Due</dt>
        <dd>{detail.dueOn ? dayText(detail.dueOn) : '—'}</dd>
        <dt className="text-heading">Status</dt>
        <dd>
          {e.overdue ? (
            <Badge tone="danger">Overdue</Badge>
          ) : (
            (e.status ?? 'NOT_STARTED')
              .replaceAll('_', ' ')
              .toLowerCase()
              .replace(/^./, (x) => x.toUpperCase())
          )}
        </dd>
        <dt className="text-heading">Paid on</dt>
        <dd>{e.paidOn ? dayText(e.paidOn) : '—'}</dd>
      </dl>
      {edit ? (
        <DetailsDialog row={detail} onClose={() => setEdit(false)} onNotice={onNotice} />
      ) : null}
    </Panel>
  );
}

/** Back to Returns, Client Portal, Send Message, Create Appointment and the next workflow step. */
function ActionBar({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const withFrom = useKeepFrom();
  const router = useRouter();
  const list = useListHref();
  const act = useAct(onNotice);
  const [back, setBack] = useState<TaxReturnWorkflowStatus>();
  const [rejecting, setRejecting] = useState(false);
  const [writing, setWriting] = useState(false);
  // Review 2 (TX-F06): Create Appointment in a side panel, staying on this return.
  const [scheduling, setScheduling] = useState(false);
  const next = NEXT[detail.workflowStatus];
  const goEfile =
    detail.workflowStatus === 'READY_TO_FILE' ||
    detail.workflowStatus === 'TRANSMITTED' ||
    detail.workflowStatus === 'REJECTED';
  // TX-F18: Ready to File and Close are the reviewer's, or an Owner's or Admin's as the override.
  const final = (s?: TaxReturnWorkflowStatus) => s === 'READY_TO_FILE' || s === 'CLOSED';
  const notMine = final(next?.to) && !detail.canFinalize;
  const blocked = notMine || (next?.to === 'READY_TO_FILE' && detail.blockers.length > 0);
  const others = detail.canMoveTo.filter(
    (s) => s !== next?.to && (detail.canFinalize || !final(s)),
  );
  const button =
    'inline-flex min-h-11 items-center gap-2 rounded-control border border-action bg-surface px-4 font-medium text-action hover:bg-accent-soft';
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4"
      data-testid="action-bar"
    >
      <Link href={list} className={button}>
        <ArrowLeft aria-hidden weight="bold" className="size-5" /> Back to Returns
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        {/* TX-F03 (SH1): every way out keeps Back to this return. */}
        {/* TX-F04: the firm-side Client Portal for this client, with the way back here. */}
        <OriginLink href={`/client-portal/${detail.client.id}`} className={button}>
          <UsersThree aria-hidden weight="fill" className="size-5" /> Client Portal
        </OriginLink>
        {/* TX-F05 (SH5): a message to this client about this return, written here. */}
        <button type="button" className={button} onClick={() => setWriting(true)}>
          <ChatCircleDots aria-hidden weight="fill" className="size-5" /> Send Message
        </button>
        {/* Review 2 (TX-F06): the shared appointment form in a side panel on this client, linked
            to this return; Schedule and Cancel stay here. */}
        <button type="button" className={button} onClick={() => setScheduling(true)}>
          <CalendarPlus aria-hidden weight="fill" className="size-5" /> Create Appointment
        </button>
        <span className="inline-flex">
          {goEfile ? (
            <button
              type="button"
              className={`${primary} rounded-r-none`}
              onClick={() => router.push(withFrom(`/tax-returns/${detail.id}/review#efile`))}
            >
              <CheckCircle aria-hidden weight="bold" className="size-5" /> Open E-File &amp; Filing
              Status
            </button>
          ) : next ? (
            <button
              type="button"
              className={`${primary} rounded-r-none`}
              disabled={blocked}
              title={
                notMine
                  ? "Only the return's reviewer, or an Owner or Admin, can do this"
                  : blocked
                    ? detail.blockers.map((b) => BLOCKER_LABEL[b]).join('\n')
                    : undefined
              }
              onClick={() =>
                void act(
                  () => api.taxReturnWorkspace.changeStatus(detail.id, { workflowStatus: next.to }),
                  `Moved to ${STATUS_LABEL[next.to]}.`,
                )
              }
            >
              <CheckCircle aria-hidden weight="bold" className="size-5" /> {next.label}
            </button>
          ) : (
            <button type="button" className={`${primary} rounded-r-none`} disabled>
              <CheckCircle aria-hidden weight="bold" className="size-5" />{' '}
              {STATUS_LABEL[detail.workflowStatus]}
            </button>
          )}
          <ActionMenu
            label="Other status changes"
            className="[&>button]:min-h-11 [&>button]:rounded-l-none [&>button]:border-l-0 [&>button]:bg-gold [&>button]:text-on-action"
            trigger={<span className="sr-only">Other status changes</span>}
            align="right"
            sections={[
              {
                items: others.length
                  ? others.map((s) => ({
                      label: `Move to ${STATUS_LABEL[s]}`,
                      onSelect: () =>
                        s === 'REJECTED'
                          ? setRejecting(true)
                          : isBackward(detail.workflowStatus, s)
                            ? setBack(s)
                            : void act(
                                () =>
                                  api.taxReturnWorkspace.changeStatus(detail.id, {
                                    workflowStatus: s,
                                  }),
                                `Moved to ${STATUS_LABEL[s]}.`,
                              ),
                    }))
                  : [
                      {
                        label: 'No other moves',
                        onSelect: () => undefined,
                        restricted: 'A closed return does not change status.',
                      },
                    ],
              },
            ]}
          />
        </span>
      </div>
      {back ? (
        <StatusDialog row={detail} onClose={() => setBack(undefined)} onNotice={onNotice} />
      ) : null}
      {rejecting ? (
        <RejectDialog row={detail} onClose={() => setRejecting(false)} onNotice={onNotice} />
      ) : null}
      {writing ? (
        <NewThreadDialog
          clientId={detail.client.id}
          engagementId={detail.engagement?.id}
          related={{ type: 'tax_return', id: detail.id }}
          initialSubject={`${detail.taxYear} ${detail.formType ?? 'Tax'} Return`}
          onClose={() => setWriting(false)}
          onSent={() => onNotice('Message sent to the client.', 'success')}
        />
      ) : null}
      {scheduling ? (
        <Drawer
          open
          size="wide"
          title="Create Appointment"
          subtitle={`${detail.client.name}, ${detail.taxYear} ${detail.formType ?? 'Tax'} Return`}
          onClose={() => setScheduling(false)}
        >
          <div data-testid="schedule-panel">
            <ScheduleForm
              prefill={{
                clientId: detail.client.id,
                taxReturnId: detail.id,
                ...(detail.engagement ? { engagementId: detail.engagement.id } : {}),
              }}
              embedded={{
                onDone: () => {
                  setScheduling(false);
                  onNotice('Appointment scheduled, linked to this return.', 'success');
                },
                onCancel: () => setScheduling(false),
              }}
            />
          </div>
        </Drawer>
      ) : null}
    </div>
  );
}
