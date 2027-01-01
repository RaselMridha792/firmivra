'use client';

import type { AdminIntegrationRequestRow, IntegrationRequestStatus } from '@firmivra/types';
import { Card, FilterBar, Pagination, SearchField, Select, Table, type Column } from '@firmivra/ui';
import { useDeferredValue, useEffect, useState } from 'react';
import { useApiQuery } from '../../../../../../lib/query';
import { adminIntegrations } from '../../_components/integrations-contract';
import { formatDate } from '../../_components/integration-format';
import { loadError, QuietLine } from '../../_components/integration-states';
import { IntegrationsHeader, IntegrationsNav } from '../../_components/integrations-shell';
import { REQUEST_STATUSES, RequestStatusBadge, statusLabel } from './request-parts';
import { RequestDrawer } from './request-drawer';
import { WebsiteInquiriesTable } from '../../../crm/_components/website-inquiries-panel';

/**
 * Integration Requests (Integrations Review 3: R07, B02, O13): the tools firms asked Firmivra to
 * connect (Request an integration, in the firm's marketplace and My requests), across every firm,
 * newest first. Search by the tool's name or the reference the firm quotes (IR-01A1E79C), and
 * narrow by status or firm; a request opens in a side panel to review it (status and internal
 * note) and see its history. Under Review, Available and Declined tell the firm.
 * Below them, the requests visitors sent from the public website (FIR-70 H08), which have no firm.
 */

const PAGE_SIZE = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Filters {
  search: string;
  status: IntegrationRequestStatus | '';
  firm: string;
  page: number;
}
const EMPTY: Filters = { search: '', status: '', firm: '', page: 1 };

/** The slim "Review" button of a row. */
function ReviewButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative inline-flex min-h-9 items-center justify-center rounded-control border border-border bg-surface px-5 py-1.5 text-sm font-semibold whitespace-nowrap text-action transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      Review<span className="sr-only"> {label}</span>
    </button>
  );
}

export function IntegrationRequests({ initialRequest }: { initialRequest: string | null }) {
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [open, setOpen] = useState<string | null>(
    initialRequest && UUID.test(initialRequest) ? initialRequest : null,
  );
  // Typing in the search stays quick; the list follows a moment later.
  const shown = useDeferredValue(filters);

  // The open request lives in the address, so the page can be shared or reloaded on it.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (open) url.searchParams.set('request', open);
    else url.searchParams.delete('request');
    const next = `${url.pathname}${url.search}`;
    if (next !== `${window.location.pathname}${window.location.search}`)
      window.history.replaceState(null, '', next);
  }, [open]);

  const update = (patch: Partial<Filters>) =>
    setFilters((current) => ({ ...current, page: 1, ...patch }));
  const filtered = filters.search !== '' || filters.status !== '' || filters.firm !== '';

  const query = {
    ...(shown.search.trim() ? { search: shown.search.trim() } : {}),
    ...(shown.status ? { status: shown.status } : {}),
    ...(shown.firm ? { firm: shown.firm } : {}),
    page: shown.page,
    pageSize: PAGE_SIZE,
  };
  const requests = useApiQuery(['admin-integrations', 'requests', 'list', query], () =>
    adminIntegrations.listRequests(query),
  );
  const firms = useApiQuery(['admin-integrations', 'firm-options', ''], () =>
    adminIntegrations.firmOptions(),
  );

  const columns: Column<AdminIntegrationRequestRow>[] = [
    {
      id: 'reference',
      label: 'Reference',
      className: 'whitespace-nowrap',
      cell: (r) => <span className="font-mono text-sm text-heading">{r.reference}</span>,
    },
    {
      id: 'firm',
      label: 'Firm',
      className: 'min-w-36',
      cell: (r) => <span className="text-heading">{r.firm.name}</span>,
    },
    {
      id: 'provider',
      label: 'Tool',
      className: 'min-w-36',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="font-semibold text-heading">{r.providerName}</span>
          {r.category ? <span className="text-xs text-muted">{r.category}</span> : null}
        </span>
      ),
    },
    {
      id: 'requestedBy',
      label: 'Requested by',
      className: 'min-w-40',
      cell: (r) => (
        <span className="flex flex-col">
          <span className="text-heading">{r.requestedBy.name}</span>
          {r.requestedBy.email ? (
            <span className="text-xs wrap-anywhere text-muted">{r.requestedBy.email}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'submitted',
      label: 'Submitted',
      className: 'whitespace-nowrap',
      cell: (r) => <time dateTime={r.createdAt}>{formatDate(r.createdAt)}</time>,
    },
    {
      id: 'status',
      label: 'Status',
      cell: (r) => <RequestStatusBadge status={r.status} />,
    },
  ];

  const page = requests.data;
  const pageCount = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;
  const first = page ? (page.page - 1) * page.pageSize + 1 : 0;
  const last = page ? Math.min(page.page * page.pageSize, page.total) : 0;
  const firmOptions = firms.data ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <IntegrationsHeader
        title="Integration Requests"
        subtitle="The tools firms asked Firmivra to connect. Under Review, Available and Unavailable tell the requester and the firm's Owners and Admins; the other statuses show only on the firm's My requests."
        crumbs={[
          { label: 'Integrations', href: '/integrations' },
          { label: 'Integration Requests' },
        ]}
      />

      <IntegrationsNav current="requests" />

      <div data-testid="request-filters">
        <FilterBar
          onReset={filtered ? () => setFilters(EMPTY) : undefined}
          resetLabel="Clear Filters"
        >
          <SearchField
            label="Search requests"
            placeholder="Search by tool or reference (IR-…)"
            maxLength={100}
            value={filters.search}
            onChange={(event) => update({ search: event.target.value })}
          />
          <div className="w-full sm:w-44">
            <Select
              label="Status"
              hideLabel
              value={filters.status}
              onChange={(event) =>
                update({ status: REQUEST_STATUSES.find((s) => s === event.target.value) ?? '' })
              }
              options={[
                { value: '', label: 'All statuses' },
                ...REQUEST_STATUSES.map((s) => ({ value: s, label: statusLabel(s) })),
              ]}
            />
          </div>
          <div className="w-full sm:w-56">
            <Select
              label="Firm"
              hideLabel
              value={filters.firm}
              onChange={(event) => update({ firm: event.target.value })}
              options={[
                { value: '', label: 'All firms' },
                ...firmOptions.map((f) => ({ value: f.id, label: f.name })),
              ]}
            />
          </div>
        </FilterBar>
      </div>

      <Card
        data-testid="integration-requests"
        className="min-w-0 overflow-hidden p-0! contain-paint"
      >
        {requests.isError ? (
          <div className="px-5 py-2">
            <QuietLine>{loadError(requests.error)}</QuietLine>
          </div>
        ) : page && !page.items.length ? (
          <div className="flex flex-col items-center gap-2 px-5 py-8 text-center">
            <p className="font-semibold text-heading">
              {filtered ? 'No requests match these filters.' : 'No integration requests yet.'}
            </p>
            <p className="max-w-xl text-sm text-muted">
              {filtered
                ? 'Change or clear the filters to see every request.'
                : 'When a firm asks for a tool Firmivra does not connect yet, it shows here.'}
            </p>
          </div>
        ) : (
          <div className="px-2 pt-2">
            <Table
              caption="Integration requests"
              rows={page?.items ?? []}
              loading={requests.isPending}
              columns={columns}
              rowKey={(r) => r.id}
              noun="requests"
              showPagination={false}
              rowActions={(r) => (
                <ReviewButton
                  label={`${r.reference} ${r.providerName}`}
                  onClick={() => setOpen(r.id)}
                />
              )}
            />
          </div>
        )}
      </Card>

      {page && page.total > PAGE_SIZE ? (
        <Pagination
          page={page.page}
          pageCount={pageCount}
          onPage={(next) => setFilters((current) => ({ ...current, page: next }))}
          summary={`Showing ${first} – ${last} of ${page.total} requests`}
        />
      ) : null}

      <section aria-labelledby="website-integration-requests-title" className="flex flex-col gap-3">
        <div>
          <h2 id="website-integration-requests-title" className="text-lg font-bold text-heading">
            From the website
          </h2>
          <p className="text-sm text-muted">
            Custom integration requests sent from the public website, with or without a Firmivra
            account. Mark each one handled when the team has replied.
          </p>
        </div>
        <WebsiteInquiriesTable kind="INTEGRATION_REQUEST" />
      </section>

      {open ? <RequestDrawer requestId={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
