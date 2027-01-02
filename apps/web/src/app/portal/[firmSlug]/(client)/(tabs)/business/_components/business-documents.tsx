'use client';

import { DOCUMENT_ERRORS, type MyDocument, PORTAL_BLOCKED_TEXT } from '@firmivra/types';
import { Badge, Button, type Column, Input, Select, Table } from '@firmivra/ui';
import { Download, FileText } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { useListParams, useScrollRestore } from '../../../_components/list-state';

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/** Client Portal Review 3 R05: a status the client can act on, for the column and the filter. */
const STATUS_LABEL: Record<MyDocument['status'], string> = {
  READY: 'Ready to download',
  CHECKING: 'Being checked',
  BLOCKED: "Can't be opened",
};
const PAGE = 5;

/** Every file the firm shared: the filters and Show all speak for the whole list (R05). */
async function sharedDocuments(slug: string, search: string | undefined): Promise<MyDocument[]> {
  const items: MyDocument[] = [];
  let cursor: string | undefined;
  do {
    const next = await api.myDocuments(slug).list({ source: 'FIRM', search, cursor, limit: 100 });
    items.push(...next.items);
    cursor = next.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

/**
 * "Your Business Documents": the files the firm shared (source FIRM), with search and (R05)
 * Category, Service, Year and Status filters and Show all kept in the address.
 */
export function BusinessDocuments({ slug }: { slug: string }) {
  const list$ = useListParams();
  const [search, setSearchText] = useState(() => list$.get('bq'));
  const setSearch = (next: string) => {
    setSearchText(next);
    list$.set({ bq: next.trim() ? next : null });
  };
  const category = list$.get('bcat');
  const year = list$.get('byear');
  const status = list$.get('bstatus');
  // Client Portal Review 3 R02: Show all is in the address too, so Back returns to the full list.
  const all = list$.get('ball') === '1';
  const setAll = (next: boolean) => list$.set({ ball: next ? '1' : null });
  const term = useDeferredValue(search.trim());
  const list = useApiQuery(['my-documents', slug, 'FIRM', 'all', term], () =>
    sharedDocuments(slug, term || undefined),
  );
  // By title, so services that share a title are one choice. An older link holds a service's id.
  const asked = list$.get('bsvc');
  const service = list.data?.find((d) => d.service.id === asked)?.service.title ?? asked;
  useScrollRestore(list.isSuccess);
  const download = useApiMutation(async (id: string) => {
    const link = await api.myDocuments(slug).download(id);
    window.location.assign(link.url);
  });
  const columns: Column<MyDocument>[] = [
    {
      id: 'name',
      label: 'Name',
      sortable: true,
      sortValue: (d) => d.fileName.toLowerCase(),
      cell: (d) => (
        <span className="flex items-center gap-2 font-medium break-all text-heading">
          <FileText aria-hidden className="size-4 shrink-0 text-firm-text" />
          {d.fileName}
        </span>
      ),
    },
    { id: 'type', label: 'Type', cell: (d) => d.category?.name ?? 'Uncategorized' },
    { id: 'service', label: 'Service', cell: (d) => d.service.title },
    {
      id: 'date',
      label: 'Date Shared',
      sortable: true,
      sortValue: (d) => d.uploadedAt,
      cell: (d) => day.format(new Date(d.uploadedAt)),
    },
    { id: 'year', label: 'Year', cell: (d) => d.taxYear ?? 'N/A' },
    { id: 'size', label: 'Size', cell: (d) => size(d.sizeBytes) },
    {
      id: 'status',
      label: 'Status',
      cell: (d) => (
        <Badge
          tone={d.status === 'READY' ? 'success' : d.status === 'CHECKING' ? 'info' : 'danger'}
        >
          {STATUS_LABEL[d.status]}
        </Badge>
      ),
    },
    {
      id: 'actions',
      label: 'Actions',
      cell: (d) =>
        d.status === 'READY' ? (
          <Button
            variant="ghost"
            className="text-action! underline hover:bg-folder-surface"
            disabled={download.isPending}
            onClick={() => download.mutate(d.id)}
            aria-label={`Download ${d.fileName}`}
          >
            <Download aria-hidden className="size-4" /> Download
          </Button>
        ) : d.status === 'CHECKING' ? (
          <Badge tone="info">Checking…</Badge>
        ) : (
          <span className="text-sm text-danger">{PORTAL_BLOCKED_TEXT.FIRM}</span>
        ),
    },
  ];
  return (
    <section aria-labelledby="business-documents" className="grid min-w-0 grid-cols-1 gap-3">
      <h2 id="business-documents" className="font-display text-xl font-bold text-heading">
        Your Business Documents
      </h2>
      <div className="grid gap-3 rounded-card border border-folder-border bg-folder-surface p-3 sm:grid-cols-2 lg:grid-cols-5">
        <Select
          label="Category"
          value={category}
          onChange={(e) => list$.set({ bcat: e.target.value })}
          options={[
            { value: '', label: 'All Categories' },
            ...choices(list.data, (d) => d.category && [d.category.id, d.category.name]),
          ]}
        />
        <Select
          label="Service"
          value={service}
          onChange={(e) => list$.set({ bsvc: e.target.value })}
          options={[
            { value: '', label: 'All Services' },
            ...choices(list.data, (d) => [d.service.title, d.service.title]),
          ]}
        />
        <Select
          label="Year"
          value={year}
          onChange={(e) => list$.set({ byear: e.target.value })}
          options={[
            { value: '', label: 'All Years' },
            ...choices(
              list.data,
              (d) => d.taxYear !== null && [String(d.taxYear), String(d.taxYear)],
            ),
          ]}
        />
        <Select
          label="Status"
          value={status}
          onChange={(e) => list$.set({ bstatus: e.target.value })}
          options={[
            { value: '', label: 'All Statuses' },
            ...(Object.keys(STATUS_LABEL) as MyDocument['status'][]).map((s) => ({
              value: s,
              label: STATUS_LABEL[s],
            })),
          ]}
        />
        <Input
          label="Search documents"
          type="search"
          placeholder="Search documents…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="focus:!outline-firm-primary"
        />
      </div>
      {download.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(download.error, DOCUMENT_ERRORS)}
        </p>
      ) : null}
      <PageState query={list}>
        {(data) => {
          const rows = data.filter(
            (d) =>
              (!category || d.category?.id === category) &&
              (!service || d.service.title === service) &&
              (!year || String(d.taxYear) === year) &&
              (!status || d.status === status),
          );
          const filtered = Boolean(category || service || year || status || term);
          return (
            <>
              <Table
                caption="Your business documents"
                rows={rows}
                columns={columns}
                rowKey={(d) => d.id}
                pageSize={all ? Math.max(rows.length, PAGE) : PAGE}
                tableClassName="text-xs [&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2 [&_thead_button]:text-firm-text! [&_thead_button:hover]:bg-folder-hover"
                emptyTitle={filtered ? 'No documents match' : 'No shared documents yet'}
                emptyText={
                  filtered
                    ? 'No document matches these filters. Clear them to see every shared document.'
                    : 'Documents your firm shares with you will appear here.'
                }
              />
              <div className="flex flex-wrap gap-2">
                {rows.length > PAGE ? (
                  <Button
                    variant="secondary"
                    className="border-firm-primary text-firm-text hover:bg-folder-surface"
                    aria-expanded={all}
                    onClick={() => setAll(!all)}
                  >
                    {all ? 'Show fewer' : `Show all ${rows.length} documents`}
                  </Button>
                ) : null}
                {filtered ? (
                  <Button
                    variant="secondary"
                    className="border-firm-primary text-firm-text hover:bg-folder-surface"
                    onClick={() => {
                      setSearchText('');
                      list$.set({ bq: null, bcat: null, bsvc: null, byear: null, bstatus: null });
                    }}
                  >
                    Clear filters
                  </Button>
                ) : null}
              </div>
            </>
          );
        }}
      </PageState>
    </section>
  );
}

/** The distinct choices in the list, by id, sorted by label. */
function choices(
  rows: MyDocument[] | undefined,
  pick: (d: MyDocument) => [string, string] | false | null,
): { value: string; label: string }[] {
  const seen = new Map<string, string>();
  for (const d of rows ?? []) {
    const choice = pick(d);
    if (choice) seen.set(choice[0], choice[1]);
  }
  return [...seen]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
