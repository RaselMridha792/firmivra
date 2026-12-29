'use client';

import { DOCUMENT_ERRORS, type FirmDocument } from '@firmivra/types';
import { Button, Card, Table, type Column, type TableServerControl } from '@firmivra/ui';
import { OriginLink } from '../../../../../../../components/origin-link';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation } from '../../../../../../../lib/query';
import { dateText } from '../../../_components/client-parts';
import { StatusPill } from './status-pill';
/** Octavia's E8: a file opens its details in Documents (View), with Back to this tab. */
function ViewLink({ row }: { row: FirmDocument }) {
  return (
    <OriginLink
      href={`/documents/${row.id}`}
      className="block min-w-0 font-medium wrap-anywhere text-link hover:underline"
      data-testid="document-name"
      aria-label={`View ${row.fileName}`}
      title={row.fileName}
    >
      {row.fileName}
    </OriginLink>
  );
}

/** FS-R32: a signed PDF or certificate Firm Sign filed links back to its request. */
function SignedFrom({ row }: { row: FirmDocument }) {
  if (!row.esignRequestId) return null;
  return (
    <OriginLink
      href={`/firm-sign/requests/${row.esignRequestId}`}
      className="text-xs text-link wrap-anywhere hover:underline"
      data-testid="document-esign-request"
    >
      From a signature request
    </OriginLink>
  );
}

const columns: Column<FirmDocument>[] = [
  // Client Portal Review 3 R06: the service (engagement) each file belongs to, under its name
  // (a column of its own would push the table wider than a tablet).
  {
    id: 'name',
    label: 'Name / Service',
    cell: (row) => (
      <span className="grid min-w-0 gap-0.5">
        <ViewLink row={row} />
        <span className="text-xs text-muted wrap-anywhere" data-testid="document-service">
          {row.service.title}
        </span>
        {/* Client Portal Review 3 R09: the return the client uploaded it for. */}
        {row.taxReturn ? (
          <span className="text-xs text-muted wrap-anywhere" data-testid="document-tax-return">
            For {row.taxReturn.label}
          </span>
        ) : null}
        <SignedFrom row={row} />
      </span>
    ),
  },
  {
    id: 'category',
    className: 'w-16 lg:w-40',
    label: 'Category',
    cell: (row) => (
      <span className="block min-w-0 truncate" title={row.category?.name ?? 'Uncategorized'}>
        {row.category?.name ?? 'Uncategorized'}
      </span>
    ),
  },
  {
    id: 'year',
    className: 'w-10 lg:w-16',
    label: 'Year',
    cell: (row) => <span>{row.taxYear ?? '\u2014'}</span>,
  },
  {
    id: 'status',
    className: 'w-28 lg:w-36',
    label: 'Status',
    cell: (row) => <StatusPill status={row.scanStatus} />,
  },
  {
    id: 'date',
    className: 'w-20 lg:w-28',
    label: 'Date',
    cell: (row) => (
      <time className="block" dateTime={row.createdAt}>
        {dateText(row.createdAt)}
      </time>
    ),
  },
];

type Pagination = Omit<TableServerControl, 'sort' | 'onSort'>;

export function DocumentList({
  rows,
  pagination,
}: {
  rows: FirmDocument[];
  pagination: Pagination;
}) {
  const download = useApiMutation(async (id: string) => {
    const link = await api.documents.download(id);
    window.location.assign(link.url);
  });
  const actions: Column<FirmDocument> = {
    id: 'download',
    className: 'w-20 lg:w-28',
    label: 'Download',
    cell: (row) => (
      <Button
        variant="secondary"
        className="w-full min-w-0 px-1 text-xs whitespace-nowrap lg:px-2"
        data-testid="document-download"
        aria-label={`Download ${row.fileName}`}
        disabled={row.scanStatus !== 'CLEAN' || download.isPending}
        onClick={() => download.mutate(row.id)}
      >
        Download
      </Button>
    ),
  };
  // FS-011 / FS-R32: start a signature request from a file in the client's cabinet. Only a
  // clean file can go into a request; the link carries this client and this document.
  const signColumn: Column<FirmDocument> = {
    id: 'sign',
    className: 'w-24 lg:w-32',
    label: 'Firm Sign',
    cell: (row) =>
      row.scanStatus === 'CLEAN' ? (
        <OriginLink
          href={`/firm-sign/new?clientId=${encodeURIComponent(row.clientId)}&documentId=${encodeURIComponent(row.id)}`}
          className="inline-flex min-h-9 w-full items-center justify-center rounded-control border border-border bg-surface px-1 text-xs font-medium text-action hover:bg-canvas whitespace-nowrap"
          data-testid="document-request-signature"
          aria-label={`Request signature for ${row.fileName}`}
        >
          Request signature
        </OriginLink>
      ) : (
        <span className="text-xs text-muted">—</span>
      ),
  };
  return (
    <div className="min-w-0 max-w-full space-y-4" data-testid="client-documents-list">
      {download.error ? (
        <p role="alert" className="mb-3 text-sm text-danger" data-testid="document-download-error">
          {errorMessage(download.error, DOCUMENT_ERRORS)}
        </p>
      ) : null}
      <div className="min-w-0 space-y-4 md:hidden" data-testid="documents-mobile-cards">
        {rows.map((row) => (
          <Card key={row.id} className="min-w-0 space-y-3" data-testid="document-card">
            <h2 className="font-bold text-heading wrap-anywhere">
              <ViewLink row={row} />
            </h2>
            <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm">
              <div className="col-span-2 min-w-0">
                <dt className="text-muted">Service</dt>
                <dd className="text-text wrap-anywhere">{row.service.title}</dd>
              </div>
              {row.taxReturn ? (
                <div className="col-span-2 min-w-0">
                  <dt className="text-muted">Tax return</dt>
                  <dd className="text-text wrap-anywhere">{row.taxReturn.label}</dd>
                </div>
              ) : null}
              <div className="min-w-0">
                <dt className="text-muted">Category</dt>
                <dd className="text-text wrap-anywhere">{row.category?.name ?? 'Uncategorized'}</dd>
              </div>
              <div>
                <dt className="text-muted">Year</dt>
                <dd className="text-text">{row.taxYear ?? '\u2014'}</dd>
              </div>
            </dl>
            <StatusPill status={row.scanStatus} />
            <p className="text-sm text-muted">
              Date: <time dateTime={row.createdAt}>{dateText(row.createdAt)}</time>
            </p>
            <SignedFrom row={row} />
            {row.scanStatus === 'CLEAN' && (
              <OriginLink
                href={`/firm-sign/new?clientId=${encodeURIComponent(row.clientId)}&documentId=${encodeURIComponent(row.id)}`}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-control border border-border bg-surface px-3 text-sm font-medium text-action hover:bg-canvas"
                data-testid="document-request-signature"
                aria-label={`Request signature for ${row.fileName}`}
              >
                Request signature
              </OriginLink>
            )}
            <Button
              variant="secondary"
              className="w-full"
              data-testid="document-download"
              aria-label={`Download ${row.fileName}`}
              disabled={row.scanStatus !== 'CLEAN' || download.isPending}
              onClick={() => download.mutate(row.id)}
            >
              Download
            </Button>
          </Card>
        ))}
      </div>
      <div className="hidden min-w-0 max-w-full md:block" data-testid="documents-table-scroll">
        <div
          className="min-w-0 [&_td]:px-1 [&_th]:px-1 lg:[&_td]:px-2 lg:[&_th]:px-2"
          data-testid="client-documents-table"
        >
          <Table
            rows={rows}
            columns={[...columns, signColumn, actions]}
            rowKey={(row) => row.id}
            caption="Client documents"
            showPagination={false}
            tableClassName="table-fixed"
            server={{ ...pagination, onSort: () => {} }}
          />
        </div>
      </div>
      <nav aria-label="Document pages" className="space-y-2" data-testid="documents-pagination">
        <p className="text-sm text-muted" aria-live="polite">
          Page {pagination.page}
        </p>
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Button
            variant="secondary"
            data-testid="documents-previous"
            disabled={!pagination.hasPrevious}
            onClick={pagination.onPrevious}
          >
            Previous
          </Button>
          <Button
            variant="secondary"
            data-testid="documents-next"
            disabled={!pagination.hasNext}
            onClick={pagination.onNext}
          >
            Next
          </Button>
        </div>
      </nav>
    </div>
  );
}
