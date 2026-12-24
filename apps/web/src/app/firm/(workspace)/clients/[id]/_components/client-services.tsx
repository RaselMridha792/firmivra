'use client';

import type { ClientService, ClientServiceWorkspace, EngagementStatus } from '@firmivra/types';
import { Badge, Button, Card, Toast } from '@firmivra/ui';
import { Plus } from '@phosphor-icons/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useFirm } from '../../../../../../components/firm-context';
import { OriginLink } from '../../../../../../components/origin-link';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { StatusConflictFlag } from '../../../tax-planning/_components/tp-shared';
import { startedText } from '../../_components/client-parts';
import { EnrollDialog, type ServiceDialog, ServiceRowActions } from './service-manage';
import { ClientTabHeader } from './client-tab-header';
import { useClientRecord } from './use-client-record';

// Octavia's E4: the client's services (GET /business/clients/{id}/services) on the profile: the
// Services tab, Overview's Active Services and the service tabs. A service opens its module's
// record (a tax return, the bookkeeping or payroll client, the tax plan, the advisory client) with
// Back to the client; the API leaves it closed when the member's grid has no VIEW there.

export const MODULE_LABEL: Record<ClientServiceWorkspace['module'], string> = {
  TAX_RETURNS: 'Tax Returns',
  BOOKKEEPING: 'Bookkeeping',
  PAYROLL: 'Payroll',
  TAX_PLANNING: 'Tax Planning',
  BUSINESS_ADVISORY: 'Advisory',
};
const ORDER = Object.keys(MODULE_LABEL) as ClientServiceWorkspace['module'][];

export const STATUS: Record<
  EngagementStatus,
  { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' }
> = {
  PENDING: { label: 'Pending', tone: 'info' },
  ACTIVE: { label: 'Active', tone: 'success' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

/** Enrolled: the service is under way or about to start. */
export const enrolled = (s: ClientService) => s.status === 'PENDING' || s.status === 'ACTIVE';

/** Where a service opens: its record in the module, or the module's list when it has none. */
export function workspaceHref(w: ClientServiceWorkspace): string {
  switch (w.module) {
    case 'TAX_RETURNS':
      return w.id ? `/tax-returns/${w.id}` : '/tax-returns';
    case 'BOOKKEEPING':
      return w.id ? `/bookkeeping/clients/${w.id}` : '/bookkeeping';
    case 'PAYROLL':
      return w.id ? `/payroll/clients/${w.id}` : '/payroll';
    case 'TAX_PLANNING':
      // C20 (Tax Planning Review 3 R06): the plan opens where the module opens it (the editor);
      // /tax-planning/plans/{id} alone had no page, so Open Tax Planning said "Page not found".
      return w.id ? `/tax-planning/plans/${w.id}/edit` : '/tax-planning';
    case 'BUSINESS_ADVISORY':
      return w.id ? `/business-advisory/clients/${w.id}` : '/business-advisory';
  }
}

export function useClientServices(clientId: string) {
  return useApiQuery(['clients', clientId, 'services'], () => api.clients.services(clientId));
}

/**
 * The service tabs: one per module the client is enrolled in and the member may open, on the
 * newest enrollment's record, in the sidebar's order.
 */
export function serviceTabs(items: ClientService[] | undefined): { label: string; href: string }[] {
  const first = new Map<ClientServiceWorkspace['module'], ClientServiceWorkspace>();
  for (const s of items ?? []) {
    if (enrolled(s) && s.workspace && !first.has(s.workspace.module)) {
      first.set(s.workspace.module, s.workspace);
    }
  }
  return ORDER.filter((m) => first.has(m)).map((m) => ({
    label: MODULE_LABEL[m],
    href: workspaceHref(first.get(m)!),
  }));
}

/**
 * Clients Review 3 R05: "Open Bookkeeping" / "Open Payroll" only go to this client's own record.
 * With no record in that module yet, the link says so instead of opening the module's list as if
 * it were the client.
 */
function OpenLink({ service }: { service: ClientService }) {
  const w = service.workspace;
  if (!w) return null;
  const label = MODULE_LABEL[w.module];
  const notSetUp = !w.id && (w.module === 'BOOKKEEPING' || w.module === 'PAYROLL');
  return (
    <OriginLink
      href={workspaceHref(w)}
      className="text-sm font-medium text-link hover:underline"
      {...(notSetUp ? { title: `This client is not set up in ${label} yet` } : {})}
    >
      {notSetUp ? `Set up in ${label}` : `Open ${label}`}
    </OriginLink>
  );
}

/** Overview's Active Services: enrolled services, with their status and the way into each. */
export function ActiveServicesCard({ clientId }: { clientId: string }) {
  const q = useClientServices(clientId);
  const active = (q.data ?? []).filter(enrolled);
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center justify-between gap-2">
          Active Services
          <Link
            href={`/clients/${clientId}/services`}
            className="text-sm font-medium text-link hover:underline"
          >
            All Services
          </Link>
        </span>
      }
    >
      <div data-testid="active-services">
        {q.isError ? (
          <p role="alert" className="text-sm text-danger">
            Services are not available right now.
          </p>
        ) : q.isPending ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : active.length === 0 ? (
          <p className="text-sm text-muted">Not enrolled in a service yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {active.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium wrap-anywhere text-text">
                    {s.service.name}
                  </span>
                  <span className="block text-xs text-muted">Since {startedText(s)}</span>
                </span>
                <span className="flex items-center gap-3">
                  <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>
                  <StatusConflictFlag conflict={s.workspace?.statusConflict} />
                  <OpenLink service={s} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/**
 * The Services tab: every service, its status, package and who works it, and the way into it.
 * Clients Review 2 (G8): Enroll adds a service; each engagement's actions edit, pause, end,
 * complete, reactivate or show its history; its package and staff open Edit.
 */
export function ServicesTable({ clientId }: { clientId: string }) {
  const q = useClientServices(clientId);
  const items = q.data ?? [];
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  const record = useClientRecord(clientId);
  const clientName = record.data?.displayName ?? 'This client';
  const archived = !!record.data?.archivedAt;
  // The engagements behind the rows (an advisory workstream has none): package and actions.
  const engagements = useApiQuery(['engagements', clientId, 'all'], () =>
    api.engagements.listForClient(clientId),
  );
  const byId = new Map((engagements.data ?? []).map((e) => [e.id, e]));
  const [enrolling, setEnrolling] = useState(false);
  const [opened, setOpened] = useState<{ id: string; dialog: ServiceDialog }>();
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' }>();
  const onNotice = (text: string, tone: 'success' | 'error') => setNotice({ text, tone });
  // Tasks Review 3 R02: a task's Related To opens this tab at its service (?engagement=<id>);
  // that row is marked and scrolled to.
  const wanted = useSearchParams().get('engagement')?.toLowerCase() ?? null;
  const wantedRowRef = useRef<HTMLTableRowElement>(null);
  const loaded = items.length > 0;
  useEffect(() => {
    if (wanted && loaded) wantedRowRef.current?.scrollIntoView({ block: 'center' });
  }, [wanted, loaded]);
  const editLink = (id: string, text: string, label: string) =>
    archived ? (
      text
    ) : (
      <button
        type="button"
        aria-label={label}
        className="text-left font-medium text-link hover:underline"
        onClick={() => setOpened({ id, dialog: 'edit' })}
      >
        {text}
      </button>
    );
  return (
    <div className="flex flex-col gap-4">
      <ClientTabHeader
        title="Services"
        primary={
          archived ? null : (
            <Button data-testid="enroll-service" onClick={() => setEnrolling(true)}>
              <Plus aria-hidden weight="bold" className="size-4" />
              Enroll in Service
            </Button>
          )
        }
      />
      <Card>
        <div data-testid="client-services">
          {notice ? (
            <Toast
              message={notice.text}
              tone={notice.tone}
              onDismiss={() => setNotice(undefined)}
            />
          ) : null}
          {q.isError ? (
            <p role="alert" className="text-sm text-danger">
              Services are not available right now.
            </p>
          ) : q.isPending ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-muted">
              No services yet.{archived ? '' : ' Enroll the client in a service to start.'}
            </p>
          ) : (
            // The table scrolls inside the card instead of widening the page (relative: its sr-only
            // header labels stay inside too).
            <div className="relative w-0 min-w-full overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">The client&apos;s services</caption>
                <thead className="bg-table-head">
                  <tr>
                    {[
                      'Service',
                      'Engagement',
                      'Package',
                      'Status',
                      'Since',
                      'Assigned',
                      '',
                      '',
                    ].map((h, i) => (
                      <th key={h || `blank-${i}`} scope="col" className="px-3 py-2 font-medium">
                        {h || <span className="sr-only">{i === 6 ? 'Open' : 'Actions'}</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((s) => {
                    const e = byId.get(s.id);
                    const live = !!e && (e.status === 'ACTIVE' || e.status === 'PENDING');
                    return (
                      <tr
                        key={s.id}
                        ref={s.id.toLowerCase() === wanted ? wantedRowRef : undefined}
                        aria-current={s.id.toLowerCase() === wanted ? 'true' : undefined}
                        className={`border-b border-divider ${s.id.toLowerCase() === wanted ? 'bg-accent-soft' : ''}`}
                        data-testid="client-service"
                      >
                        <td className="px-3 py-2 font-medium text-text">{s.service.name}</td>
                        <td className="px-3 py-2 wrap-anywhere text-text">{s.title}</td>
                        <td className="px-3 py-2 text-text">
                          {e && live
                            ? editLink(
                                s.id,
                                e.package ?? 'Add package',
                                `Edit the package of ${s.service.name}`,
                              )
                            : (e?.package ?? '—')}
                        </td>
                        <td className="px-3 py-2">
                          <span className="flex flex-wrap items-center gap-1">
                            <Badge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Badge>
                            {/* G8: on hold, any service (the reason is in its History). */}
                            {e?.pausedAt && live ? <Badge tone="warning">Paused</Badge> : null}
                            {/* Tax Planning Review 3 R10: the plan's status and its record
                                disagree; the plan (Open Tax Planning) says how to put it right. */}
                            <StatusConflictFlag conflict={s.workspace?.statusConflict} />
                          </span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-text">{startedText(s)}</td>
                        <td className="px-3 py-2 text-text">
                          {e && live
                            ? editLink(
                                s.id,
                                s.assignedTo?.name ?? 'Unassigned',
                                `Edit who works ${s.service.name}`,
                              )
                            : (s.assignedTo?.name ?? '—')}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <OpenLink service={s} />
                        </td>
                        <td className="px-3 py-2">
                          {e && !archived ? (
                            <ServiceRowActions
                              clientId={clientId}
                              clientName={clientName}
                              service={s}
                              engagement={e}
                              manager={manager}
                              onNotice={onNotice}
                              {...(opened?.id === s.id
                                ? {
                                    open: {
                                      dialog: opened.dialog,
                                      onClosed: () => setOpened(undefined),
                                    },
                                  }
                                : {})}
                            />
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {enrolling ? (
          <EnrollDialog
            clientId={clientId}
            clientName={clientName}
            manager={manager}
            onClose={() => setEnrolling(false)}
            onDone={(text) => {
              setEnrolling(false);
              onNotice(text, 'success');
            }}
          />
        ) : null}
      </Card>
    </div>
  );
}
