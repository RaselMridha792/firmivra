'use client';

import { roleCan } from '@firmivra/types';
import { Button, Select } from '@firmivra/ui';
import { UploadSimple } from '@phosphor-icons/react';
import Link from 'next/link';
import { OriginLink } from '../../../../../../../components/origin-link';
import { useState } from 'react';
import { useFirm } from '../../../../../../../components/firm-context';
import { PageState } from '../../../../../../../components/page-state';
import { YearSelect } from '../../../../../../../components/year-select';
import { api } from '../../../../../../../lib/api';
import { useApiQuery } from '../../../../../../../lib/query';
import { ClientTabHeader } from '../../_components/client-tab-header';
import { RequestTemplatesDialog } from '../../../../documents/requests/_components/request-templates-dialog';
import { DocumentList } from './document-list';
import { RequestDocumentForm } from './request-document-form';
import { RequestList } from './request-list';

export function DocumentsScreen({ clientId }: { clientId: string }) {
  const { role } = useFirm();
  const [requesting, setRequesting] = useState(false);
  const [fromTemplates, setFromTemplates] = useState(false);
  const [category, setCategory] = useState('');
  const [year, setYear] = useState('');
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors[cursors.length - 1];
  const categories = useApiQuery(['document-categories'], () => api.documents.categories());
  const canUpload = !!role && roleCan(role, 'DOCUMENTS', 'CREATE');
  // Clients Review 3 R09: every document belongs to a service, so Upload is checked first: with
  // no open service it says so here, with the way to start one, before the upload page.
  const openServices = useApiQuery(['engagements', clientId, 'ACTIVE'], () =>
    api.engagements.listForClient(clientId, { status: 'ACTIVE' }),
  );
  const noService = canUpload && openServices.isSuccess && openServices.data.length === 0;
  // Keep all years available even when a filter returns no documents.
  const allDocuments = useApiQuery(['client-documents', clientId, '', '', undefined], () =>
    api.documents.list(clientId),
  );
  const documents = useApiQuery(['client-documents', clientId, category, year, cursor], () =>
    api.documents.list(clientId, {
      categoryId: category || undefined,
      taxYear: year ? Number(year) : undefined,
      cursor,
    }),
  );

  return (
    <div className="space-y-4" data-testid="client-documents-screen">
      {/* P4-7: the profile's one heading row. Clients Review 2 (N8-37): Request a document at the
          top of the tab, its primary action; E8's Upload Document (Documents' own upload, with
          this client chosen, and Back here) in More Actions. */}
      <ClientTabHeader
        title="Documents"
        primary={
          <div className="flex flex-wrap items-center gap-2">
            <Button data-testid="request-document-open" onClick={() => setRequesting(true)}>
              Request a document
            </Button>
            {/* Templates Review 3 M06: the request checklists and delivery messages. */}
            {role && roleCan(role, 'DOCUMENTS', 'CREATE') ? (
              <Button
                variant="secondary"
                data-testid="request-from-templates"
                onClick={() => setFromTemplates(true)}
              >
                Request from Templates
              </Button>
            ) : null}
            {/* Tax Returns Review 3 F10: Upload next to Request, for a role that may upload
                (DOCUMENTS CREATE); a view-only role sees no Upload. */}
            {noService ? (
              <Button
                variant="secondary"
                disabled
                aria-describedby="upload-needs-service"
                data-testid="client-upload-document"
              >
                <UploadSimple aria-hidden className="size-4 shrink-0" />
                Upload Document
              </Button>
            ) : canUpload ? (
              <OriginLink
                href={`/documents/upload?clientId=${encodeURIComponent(clientId)}`}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-border bg-surface px-4 py-2 text-sm font-medium text-text transition-colors hover:bg-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                data-testid="client-upload-document"
              >
                <UploadSimple aria-hidden className="size-4 shrink-0" />
                Upload Document
              </OriginLink>
            ) : null}
          </div>
        }
      />
      {noService ? (
        <p
          id="upload-needs-service"
          role="status"
          data-testid="upload-needs-service"
          className="rounded-control bg-warning-soft px-4 py-3 text-sm text-heading"
        >
          No open service, so nothing can be uploaded yet: every document belongs to a service.{' '}
          <Link
            href={`/clients/${encodeURIComponent(clientId)}/services`}
            className="font-medium text-action underline"
          >
            Enroll in a service
          </Link>{' '}
          first, then upload.
        </p>
      ) : null}
      {/* N8-37: the open requests come first. */}
      <RequestList clientId={clientId} />
      <PageState query={categories}>
        {(items) => (
          <div className="flex flex-col gap-2">
            <div className="grid gap-4 sm:grid-cols-2" data-testid="document-filters">
              <Select
                label="Category"
                data-testid="document-category-filter"
                value={category}
                disabled={items.length === 0}
                onChange={(event) => {
                  setCategory(event.target.value);
                  setCursors([undefined]);
                }}
                options={[
                  { value: '', label: items.length ? 'All categories' : 'No categories yet' },
                  ...items.map((item) => ({ value: item.id, label: item.name })),
                ]}
              />
              {/* Advisory B12 and B34: rolling years with every year on a document, and a custom one. */}
              <YearSelect
                label="Year"
                testId="document-year-filter"
                value={year}
                empty="All years"
                stored={allDocuments.data?.years ?? []}
                disabled={allDocuments.isPending || allDocuments.isError}
                onChange={(next) => {
                  setYear(next);
                  setCursors([undefined]);
                }}
              />
            </div>
            {items.length === 0 ? (
              // Advisory B12: no categories is a setup step, never an empty list without a word.
              <p className="text-sm text-muted" data-testid="no-categories">
                The firm has no document categories yet. Categories are set up in Documents &gt;
                Settings (they are not Services &amp; Pricing).{' '}
                {role === 'OWNER' || role === 'ADMIN' ? (
                  <Link
                    href="/documents/settings?tab=general"
                    className="font-medium text-action underline"
                  >
                    Add document categories
                  </Link>
                ) : (
                  'Ask an Owner or Admin to add them.'
                )}
              </p>
            ) : null}
          </div>
        )}
      </PageState>
      {allDocuments.isError && (category || year) ? (
        <PageState query={allDocuments}>{() => null}</PageState>
      ) : null}
      <PageState
        query={documents}
        empty={
          category || year
            ? 'No documents match these filters.'
            : 'No documents for this client yet.'
        }
        isEmpty={(data) => data.items.length === 0}
      >
        {(data) => (
          <>
            <DocumentList
              rows={data.items}
              pagination={{
                page: cursors.length,
                hasPrevious: cursors.length > 1,
                hasNext: data.nextCursor !== null,
                onPrevious: () => setCursors((previous) => previous.slice(0, -1)),
                onNext: () => {
                  const nextCursor = data.nextCursor;
                  if (nextCursor) setCursors((previous) => [...previous, nextCursor]);
                },
              }}
            />
          </>
        )}
      </PageState>
      {fromTemplates ? (
        <RequestTemplatesDialog clientId={clientId} onClose={() => setFromTemplates(false)} />
      ) : null}
      {requesting ? (
        <RequestDocumentForm clientId={clientId} onClose={() => setRequesting(false)} />
      ) : null}
    </div>
  );
}
