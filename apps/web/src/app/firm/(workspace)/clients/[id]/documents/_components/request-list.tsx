'use client';
import { DOCUMENT_ERRORS, type FirmDocumentRequest } from '@firmivra/types';
import { Badge, Button, Card, Modal, Table, type Column } from '@firmivra/ui';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { OriginLink } from '../../../../../../../components/origin-link';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { dateText } from '../../../_components/client-parts';
import { FirmDay } from './firm-day';
import { MarkMissingForm } from './mark-missing-form';
const labels = {
  REQUESTED: 'Requested',
  SUBMITTED: 'Received',
  ACCEPTED: 'Accepted',
  REJECTED: 'Missing',
  NOT_AVAILABLE: 'Missing',
  CANCELLED: 'Cancelled',
};

function RequestStatus({ row }: { row: FirmDocumentRequest }) {
  return (
    <div className="space-y-2" data-testid="request-status">
      <Badge
        tone={
          row.status === 'ACCEPTED'
            ? 'success'
            : row.status === 'REJECTED' || row.status === 'NOT_AVAILABLE'
              ? 'warning'
              : 'info'
        }
      >
        {labels[row.status]}
      </Badge>
      {(row.status === 'REJECTED' || row.status === 'NOT_AVAILABLE') && row.statusNote ? (
        <p className="text-sm text-muted wrap-anywhere" data-testid="request-status-reason">
          {row.status === 'NOT_AVAILABLE' ? 'Client’s reason: ' : 'Firm’s reason: '}
          {row.statusNote}
        </p>
      ) : null}
    </div>
  );
}

/** Requests still waiting on the client: what Bookkeeping counts as Missing Documents. */
export const isOpen = (row: Pick<FirmDocumentRequest, 'status'>) =>
  row.status === 'REQUESTED' || row.status === 'REJECTED';

export function RequestList({ clientId }: { clientId: string }) {
  // Bookkeeping Review 3 (missing documents): its Missing Documents tag opens these requests
  // already narrowed to the open ones (?requests=open), scrolled into view; Show all widens it.
  const params = useSearchParams();
  const [openOnly, setOpenOnly] = useState(params.get('requests') === 'open');
  // Review 3 follow-up (Dec 17): a service's "N requested" link (?serviceId=) opens only that
  // service's open requests, the ones it counted. Show all widens both.
  const [serviceOnly, setServiceOnly] = useState(params.get('serviceId'));
  useEffect(() => {
    if (window.location.hash === '#document-requests')
      document.getElementById('document-requests')?.scrollIntoView({ block: 'start' });
  }, []);
  const requests = useApiQuery(['document-requests', clientId], () =>
    api.documents.requests(clientId),
  );
  const [missing, setMissing] = useState<string>();
  const [viewing, setViewing] = useState<FirmDocumentRequest>();
  // Payroll Review 3 F02: a file's "For request" link (?request={id}) opens that exact request:
  // its section scrolls into view and its details open, once the list has loaded.
  const asked = params.get('request');
  const [askedClosed, setAskedClosed] = useState(false);
  const askedRow = asked && !askedClosed ? requests.data?.find((r) => r.id === asked) : undefined;
  const shown = viewing ?? askedRow;
  const askedId = askedRow?.id;
  useEffect(() => {
    if (askedId) document.getElementById('document-requests')?.scrollIntoView({ block: 'start' });
  }, [askedId]);
  const accept = useApiMutation((id: string) => api.documents.acceptRequest(id), {
    invalidate: ['document-requests', clientId],
  });
  const cancel = useApiMutation((id: string) => api.documents.cancelRequest(id), {
    invalidate: ['document-requests', clientId],
  });
  const details = (row: FirmDocumentRequest) => (
    <Button
      variant="ghost"
      data-testid="request-details"
      aria-label={`View request details for ${row.title}`}
      onClick={() => setViewing(row)}
    >
      View Details
    </Button>
  );
  const decide = (row: FirmDocumentRequest) =>
    row.status === 'SUBMITTED' ? (
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={accept.isPending}
          data-testid="request-accept"
          aria-label={`Accept ${row.title}`}
          onClick={() => accept.mutate(row.id, { onError: () => void requests.refetch() })}
        >
          Accept
        </Button>
        <Button
          variant="secondary"
          disabled={accept.isPending}
          data-testid="request-mark-missing"
          aria-label={`Mark ${row.title} missing`}
          onClick={() => setMissing(row.id)}
        >
          Mark missing
        </Button>
      </div>
    ) : row.status === 'NOT_AVAILABLE' ? (
      <Button
        variant="secondary"
        disabled={cancel.isPending}
        data-testid="request-cancel"
        aria-label={`Cancel ${row.title}`}
        onClick={() => cancel.mutate(row.id)}
      >
        Cancel
      </Button>
    ) : null;
  const actions = (row: FirmDocumentRequest) => (
    <div className="flex flex-wrap items-center gap-2">
      {details(row)}
      {decide(row)}
    </div>
  );
  const columns: Column<FirmDocumentRequest>[] = [
    {
      id: 'title',
      label: 'Request',
      cell: (row) => (
        <span className="wrap-anywhere" data-testid="request-title">
          {row.title}
        </span>
      ),
    },
    {
      id: 'service',
      label: 'Service',
      cell: (row) => (
        <span className="wrap-anywhere">
          {row.service.title}
          <TaxYear row={row} />
        </span>
      ),
    },
    { id: 'status', label: 'Status', cell: (row) => <RequestStatus row={row} /> },
    {
      id: 'due',
      label: 'Due date',
      cell: (row) => (row.dueOn ? dateText(`${row.dueOn}T12:00:00`) : '\u2014'),
    },
    { id: 'actions', label: 'Actions', cell: actions },
  ];
  const narrowOf = (all: FirmDocumentRequest[]) =>
    all.filter((r) => isOpen(r) && (!serviceOnly || r.service.id === serviceOnly));
  const narrowed = requests.data ? narrowOf(requests.data) : [];
  const serviceTitle = serviceOnly
    ? requests.data?.find((r) => r.service.id === serviceOnly)?.service.title
    : undefined;
  return (
    <section id="document-requests" className="min-w-0 space-y-4" data-testid="document-requests">
      {/* A section of the tab, under its title; Request a document is the tab's primary (P4-7). */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-heading">Document requests</h3>
        {/* Bookkeeping Review 3 (Flow-N13): the Missing Documents count Bookkeeping and the
            client summary show, opening the same open requests. */}
        {requests.data ? (
          <button
            type="button"
            data-testid="missing-documents-count"
            aria-pressed={openOnly}
            onClick={() => {
              setOpenOnly(true);
              setServiceOnly(null);
            }}
            className="inline-flex min-h-9 items-center gap-2 rounded-control border border-divider bg-surface px-3 text-sm font-medium text-heading hover:bg-canvas"
          >
            Missing Documents
            <span className="rounded-full bg-warning-soft px-2 text-warning">
              {requests.data.filter(isOpen).length}
            </span>
          </button>
        ) : null}
      </div>
      {accept.error || cancel.error ? (
        <p role="alert" className="text-sm text-danger" data-testid="request-accept-error">
          {errorMessage(accept.error ?? cancel.error, DOCUMENT_ERRORS)}
        </p>
      ) : null}
      {openOnly && requests.data ? (
        <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="requests-open-only">
          <span className="text-muted">
            {narrowed.length
              ? `Showing ${narrowed.length} open ${narrowed.length === 1 ? 'request' : 'requests'} (requested or sent back)${serviceTitle ? ` for ${serviceTitle}` : ''}, the ones Bookkeeping counts as missing.`
              : 'No open requests: nothing is waiting on the client right now.'}
          </span>
          <Button
            variant="ghost"
            onClick={() => {
              setOpenOnly(false);
              setServiceOnly(null);
            }}
          >
            Show all requests
          </Button>
        </p>
      ) : null}
      <PageState query={requests} empty="No document requests yet.">
        {(all) => {
          const rows = openOnly ? narrowOf(all) : all;
          return (
            <>
              <div className="space-y-4 md:hidden" data-testid="requests-mobile-cards">
                {rows.map((row) => (
                  <Card key={row.id} className="min-w-0 space-y-3" data-testid="request-card">
                    <h3 className="font-bold text-heading wrap-anywhere">{row.title}</h3>
                    <p className="text-sm text-muted wrap-anywhere">
                      {row.service.title}
                      <TaxYear row={row} />
                    </p>
                    <RequestStatus row={row} />
                    <p className="text-sm text-muted">
                      Due date: {row.dueOn ? dateText(`${row.dueOn}T12:00:00`) : '\u2014'}
                    </p>
                    {actions(row)}
                  </Card>
                ))}
              </div>
              <div
                className="hidden min-w-0 md:block [&_table]:table-fixed [&_td]:px-2 [&_th]:px-2"
                data-testid="requests-desktop-table"
              >
                <Table
                  rows={rows}
                  columns={columns}
                  rowKey={(row) => row.id}
                  caption="Document requests"
                  pageSize={rows.length}
                />
              </div>
            </>
          );
        }}
      </PageState>
      {missing ? (
        <MarkMissingForm
          clientId={clientId}
          requestId={missing}
          onClose={() => setMissing(undefined)}
        />
      ) : null}
      {shown ? (
        <RequestDetails
          row={shown}
          onClose={() => {
            setViewing(undefined);
            setAskedClosed(true);
          }}
        />
      ) : null}
    </section>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-2 sm:grid-cols-3 sm:gap-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-sm wrap-anywhere text-text sm:col-span-2">{children}</dd>
    </div>
  );
}

/**
 * Octavia's E8: View Request Details: what was asked, for which service, by whom and when, its
 * status and reason, and the files the client sent for it, each opening in Documents.
 */
function RequestDetails({ row, onClose }: { row: FirmDocumentRequest; onClose: () => void }) {
  return (
    <Modal open title={row.title} subtitle="Document request" onClose={onClose}>
      <div data-testid="request-details-dialog">
        <dl className="divide-y divide-border">
          <Detail label="Service">{row.service.title}</Detail>
          {/* F10b: a request made from a tax return names its year and that return. */}
          {row.taxYear ? <Detail label="Tax year">{row.taxYear}</Detail> : null}
          {row.taxReturn ? <Detail label="Tax return">{row.taxReturn.label}</Detail> : null}
          <Detail label="Category">{row.category?.name ?? 'Uncategorized'}</Detail>
          <Detail label="Status">
            <RequestStatus row={row} />
          </Detail>
          <Detail label="Due date">{row.dueOn ? dateText(`${row.dueOn}T12:00:00`) : '—'}</Detail>
          <Detail label="Instructions">
            {row.instructions ? (
              <span className="whitespace-pre-wrap">{row.instructions}</span>
            ) : (
              '—'
            )}
          </Detail>
          <Detail label="Requested">
            <FirmDay iso={row.createdAt} />
            {row.requestedBy ? ` by ${row.requestedBy.name}` : ''}
          </Detail>
          {row.resolvedAt ? (
            <Detail label="Resolved">
              <FirmDay iso={row.resolvedAt} />
            </Detail>
          ) : null}
          <Detail label="Files received">
            {row.documents.length ? (
              <ul className="flex flex-col gap-1" aria-label="Files received">
                {row.documents.map((d) => (
                  <li key={d.id}>
                    <OriginLink
                      href={`/documents/${d.id}`}
                      className="font-medium text-link hover:underline"
                    >
                      {d.fileName}
                    </OriginLink>{' '}
                    <span className="text-muted">
                      · <FirmDay iso={d.createdAt} />
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              'None yet'
            )}
          </Detail>
        </dl>
      </div>
    </Modal>
  );
}

/** F10b: " · Tax year 2025" for a request made from a tax return. */
function TaxYear({ row }: { row: FirmDocumentRequest }) {
  return row.taxYear ? (
    <span data-testid="request-tax-year">{` · Tax year ${row.taxYear}`}</span>
  ) : null;
}
