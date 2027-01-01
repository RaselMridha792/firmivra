'use client';

import {
  DOCUMENT_ERRORS,
  type MyDocument,
  type MyDocumentRequest,
  PORTAL_BLOCKED_TEXT,
} from '@firmivra/types';
import { Badge, Button, Card, type Column, Input, Select, Table } from '@firmivra/ui';
import {
  CloudUpload,
  Download,
  FileImage,
  FileSpreadsheet,
  FileText,
  Info,
  Trash2,
} from 'lucide-react';
import { useParams, useSearchParams } from 'next/navigation';
import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { usePortal } from '../../../../layout';
import { usePagedRows, useListParams, useScrollRestore } from '../../../_components/list-state';
import { useMessagesAllowed } from '../../../_components/my-contact';
import { NewMessageDialog } from '../../messages/_components/thread-dialogs';
import { DocumentDetailsDialog } from './document-details';
import { DocumentRequests } from './document-requests';
import { type Preset, UploadDialog } from './upload-dialog';

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

type Source = MyDocument['source'];
const SOURCES: { id: Source; label: string }[] = [
  { id: 'MINE', label: 'My Uploads' },
  { id: 'FIRM', label: 'Firm Documents' },
];

/**
 * "My Uploaded Documents" (docs/mockups/client-portal/My docs tab.png, N05). "View Firm Documents"
 * switches the source filter to the files the firm shared (`?source=firm`).
 */
export function DocumentsScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const { business } = usePortal();
  const source: Source = useSearchParams().get('source') === 'firm' ? 'FIRM' : 'MINE';
  const firm = source === 'FIRM';
  // Client Portal Review 3 R02: the filters, search and page are in the address, so Back keeps them.
  const list$ = useListParams();
  const categoryId = list$.get('category');
  const year = list$.get('year');
  const [search, setSearch] = useState(() => list$.get('q'));
  const changeSearch = (value: string) => {
    setSearch(value);
    list$.set({ q: value.trim() ? value : null, page: null });
  };
  const setCategoryId = (value: string) => list$.set({ category: value, page: null });
  const setYear = (value: string) => list$.set({ year: value, page: null });
  // Client Portal Review 3 R02: Home's Upload opens the upload (`?upload=1`), and a request's
  // link opens that request's upload (`?request=`).
  const uploadAsked = list$.get('upload') === '1';
  const [uploading, setUploading] = useState<{ preset?: Preset } | null>(() =>
    uploadAsked ? {} : null,
  );
  // Asked again while Documents is open (Quick Links, Home's Upload): the address changes only,
  // so open it then too, not only on the first load (the lead's Dec 13 review).
  const [seenUpload, setSeenUpload] = useState(uploadAsked);
  if (seenUpload !== uploadAsked) {
    setSeenUpload(uploadAsked);
    if (uploadAsked) setUploading({});
  }
  const focusRequest = list$.get('request') || undefined;
  const [requestGone, setRequestGone] = useState(false);
  const onFocused = useCallback((found: boolean) => setRequestGone(!found), []);
  const onRequestUpload = useCallback(
    (r: MyDocumentRequest) =>
      setUploading({
        preset: {
          serviceId: r.service.id,
          requestId: r.id,
          request: { title: r.title, serviceTitle: r.service.title, taxYear: r.taxYear ?? null },
          // Client Portal Review 3 R07: Replace file on a request the firm hasn't reviewed.
          ...(r.status === 'SUBMITTED' ? { replacing: true } : {}),
        },
      }),
    [],
  );
  const closeUpload = () => {
    setUploading(null);
    if (list$.get('upload') || list$.get('request')) list$.set({ upload: null, request: null });
  };
  const [uploaded, setUploaded] = useState<string | null>(null);
  const term = useDeferredValue(search.trim());
  const query = { categoryId: categoryId || undefined, taxYear: year ? Number(year) : undefined };
  const categories = useApiQuery(['my-document-categories', slug], () =>
    api.myDocuments(slug).categories(),
  );
  const list = useApiQuery(['my-documents', slug, source, query, term], () =>
    api.myDocuments(slug).list({ ...query, source, search: term || undefined, limit: 100 }),
  );
  useScrollRestore(list.isSuccess);
  const choose = (next: Source) =>
    list$.set({ source: next === 'FIRM' ? 'firm' : null, year: null, page: null });
  return (
    <Card className="grid min-w-0 grid-cols-1 gap-4">
      <header className="grid gap-4 md:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 md:col-span-2 md:flex-row md:items-start">
          <FileText
            aria-hidden
            className="size-16 shrink-0 rounded-full bg-folder-surface p-4 text-firm-text"
          />
          <div className="flex-1">
            <h1 className="font-display text-3xl font-bold text-heading">
              {firm ? 'Firm Uploaded Documents' : 'My Uploaded Documents'}
            </h1>
            <p className="text-text">
              {firm
                ? `View the documents ${business.name} has shared with you.`
                : `View and manage the documents you've uploaded to ${business.name}. Keep your files organized and accessible anytime.`}
            </p>
          </div>
        </div>
        <div className="grid content-start gap-2">
          <Button
            onClick={() => setUploading({})}
            className="bg-firm-button! hover:bg-firm-button-hover!"
          >
            <CloudUpload aria-hidden className="size-5" /> Upload Documents
          </Button>
          <p className="flex gap-2 rounded-card bg-folder-surface p-2 text-xs text-text">
            <Info aria-hidden className="size-4 shrink-0 text-firm-text" />
            <span>
              Only upload additional documents if your taxes or business project is still being
              created or prepared by our team. Otherwise, document upload is not permitted.
            </span>
          </p>
        </div>
      </header>
      {uploaded ? (
        <p role="status" className="rounded-card bg-success-soft p-3 text-sm text-success">
          {uploaded} was uploaded. We&apos;re checking it now; you can download it once that is
          done.
        </p>
      ) : null}
      {requestGone ? (
        <p role="status" className="rounded-card bg-folder-surface p-3 text-sm text-text">
          That request isn&apos;t in your list any more. Your current requests are below.
        </p>
      ) : null}
      <DocumentRequests
        slug={slug}
        onUpload={onRequestUpload}
        focusId={focusRequest}
        onFocused={onFocused}
      />
      <div role="group" aria-label="Show documents" className="flex flex-wrap gap-2">
        {SOURCES.map((s) => (
          <Button
            key={s.id}
            variant={source === s.id ? 'primary' : 'outline'}
            aria-pressed={source === s.id}
            onClick={() => choose(s.id)}
            className={
              source === s.id
                ? 'bg-firm-button! hover:bg-firm-button-hover!'
                : 'border-firm-primary! text-firm-text! hover:bg-folder-surface!'
            }
          >
            {s.label}
          </Button>
        ))}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Select
          label="Category"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="focus:outline-firm-primary!"
          options={[
            { value: '', label: 'All Categories' },
            ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <Select
          label="Year"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          className="focus:outline-firm-primary!"
          options={[
            { value: '', label: 'All Years' },
            ...(list.data?.years ?? []).map((y) => ({ value: String(y), label: String(y) })),
          ]}
        />
        <Input
          label="Search"
          type="search"
          placeholder="Search documents…"
          maxLength={100}
          value={search}
          onChange={(e) => changeSearch(e.target.value)}
          className="focus:outline-firm-primary!"
        />
      </div>
      <PageState query={list}>
        {(data) => (
          <DocumentTable
            slug={slug}
            rows={data.items}
            firm={firm}
            filtered={Boolean(categoryId || year || term)}
            openId={list$.get('doc') || undefined}
            onOpenedClose={() => list$.set({ doc: null })}
            onClearFilters={() => {
              setSearch('');
              list$.set({ category: null, year: null, q: null, page: null });
            }}
          />
        )}
      </PageState>
      <UploadDialog
        slug={slug}
        open={uploading !== null}
        preset={uploading?.preset}
        onClose={closeUpload}
        onUploaded={setUploaded}
      />
    </Card>
  );
}

/** The documents table (also a custom document tab's, CP-5d). */
export function DocumentTable({
  slug,
  rows,
  firm,
  filtered = false,
  onClearFilters,
  openId,
  onOpenedClose,
}: {
  slug: string;
  rows: MyDocument[];
  firm: boolean;
  /**
   * Client Portal Review 3 R08: a share notice names one file (`?doc=`). Its details open at once,
   * loaded by its id (not looked for in the first page of rows, the lead's Dec 13 review), and
   * again when another notice changes the address; a file this login can't see says so, never
   * another file.
   */
  openId?: string;
  onOpenedClose?: () => void;
  /** R06: a filter or search is on, so an empty list means "no match", not "none yet". */
  filtered?: boolean;
  onClearFilters?: () => void;
}) {
  const { business } = usePortal();
  const canMessage = useMessagesAllowed(slug);
  // R06: the client never deletes a file itself; it asks the firm in a message.
  const [deleting, setDeleting] = useState<MyDocument | null>(null);
  const [requested, setRequested] = useState<string | null>(null);
  // R06: one file's details (source, service, request, version, status) and its actions.
  const [chosen, setChosen] = useState<MyDocument | null>(null);
  const linked = useApiQuery(['my-document', slug, openId ?? null], () =>
    openId ? api.myDocuments(slug).get(openId) : Promise.resolve(null),
  );
  const linkedDoc = openId ? (linked.data ?? rows.find((d) => d.id === openId) ?? null) : null;
  const details = chosen ?? linkedDoc;
  const missing = Boolean(openId) && linked.isError && !rows.some((d) => d.id === openId);
  const draft = useMemo(
    () =>
      deleting
        ? {
            subject: `Request to delete ${deleting.fileName}`.slice(0, 200),
            body: `Please delete the document "${deleting.fileName}" (${deleting.service.title}, uploaded ${day.format(new Date(deleting.uploadedAt))}) from my account.`,
          }
        : undefined,
    [deleting],
  );
  const download = useApiMutation(async (id: string) => {
    const link = await api.myDocuments(slug).download(id);
    window.location.assign(link.url);
  });
  const columns: Column<MyDocument>[] = [
    {
      id: 'name',
      label: 'File Name',
      sortable: true,
      sortValue: (d) => d.fileName.toLowerCase(),
      cell: (d) => (
        <span className="grid min-w-48 gap-1">
          {/* R06: the name opens the file's details. */}
          <button
            type="button"
            className="min-w-0 text-left hover:underline focus-visible:outline-2 focus-visible:outline-firm-primary"
            onClick={() => setChosen(d)}
            aria-label={`Details of ${d.fileName}`}
          >
            <FileNameWithIcon fileName={d.fileName} />
          </button>
          <span className="text-xs text-muted">
            {d.source === 'FIRM'
              ? `Shared by ${business.name}`
              : d.uploadedBy
                ? `Uploaded by ${d.uploadedBy.name}`
                : 'Uploaded by you'}
          </span>
        </span>
      ),
    },
    {
      id: 'service',
      label: 'Service',
      cell: (d) => <span className="block min-w-32">{d.service.title}</span>,
    },
    { id: 'category', label: 'Category', cell: (d) => d.category?.name ?? 'Uncategorized' },
    {
      id: 'date',
      label: 'Upload Date',
      sortable: true,
      sortValue: (d) => d.uploadedAt,
      cell: (d) => day.format(new Date(d.uploadedAt)),
    },
    { id: 'year', label: 'Year', cell: (d) => d.taxYear ?? 'N/A' },
    {
      id: 'actions',
      label: 'Actions',
      cell: (d) => (
        <span className="flex min-w-40 flex-wrap items-center gap-x-3 gap-y-1">
          {d.status === 'READY' && d.viewOnly ? (
            // R20: shared to view only: no Download (View is in the file's details).
            <span className="text-sm text-muted" data-testid="view-only">
              View only
            </span>
          ) : d.status === 'READY' ? (
            <Button
              variant="ghost"
              className="whitespace-nowrap text-action! underline"
              disabled={download.isPending}
              onClick={() => download.mutate(d.id)}
              aria-label={`Download ${d.fileName}`}
            >
              <Download aria-hidden className="size-4" /> Download
            </Button>
          ) : d.status === 'CHECKING' ? (
            <Badge tone="info">Checking…</Badge>
          ) : (
            <span className="text-sm text-danger">{PORTAL_BLOCKED_TEXT[d.source]}</span>
          )}
          {d.source === 'MINE' && canMessage ? (
            <Button
              variant="ghost"
              className="whitespace-nowrap text-action! underline"
              onClick={() => {
                setRequested(null);
                setDeleting(d);
              }}
              aria-label={`Request deletion of ${d.fileName}`}
            >
              <Trash2 aria-hidden className="size-4" /> Request Deletion
            </Button>
          ) : null}
        </span>
      ),
    },
  ];
  // Client Portal Review 3 R02: the page and sort are in the address, so Back keeps them.
  const paged = usePagedRows(rows, columns);
  return (
    <>
      {missing ? (
        <p
          role="status"
          className="rounded-card bg-folder-surface p-3 text-sm text-text"
          data-testid="shared-file-missing"
        >
          That file isn't in this list. It may have been removed, or it may be shared with another
          login. Ask {business.name} if you need it.
        </p>
      ) : null}
      {requested ? (
        <p role="status" className="rounded-card bg-success-soft p-3 text-sm text-success">
          Your request to delete {requested} was sent to {business.name}. You&apos;ll see their
          answer in Messages.
        </p>
      ) : null}
      <DocumentDetailsDialog
        slug={slug}
        firmName={business.name}
        doc={details}
        onClose={() => {
          setChosen(null);
          if (openId) onOpenedClose?.();
        }}
        onRequestDeletion={
          canMessage
            ? (d) => {
                setChosen(null);
                setRequested(null);
                setDeleting(d);
              }
            : undefined
        }
      />
      <NewMessageDialog
        slug={slug}
        title="Request Deletion"
        open={deleting !== null}
        draft={draft}
        onClose={() => setDeleting(null)}
        onSent={() => {
          setRequested(deleting?.fileName ?? null);
          setDeleting(null);
        }}
      />
      {download.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(download.error, DOCUMENT_ERRORS)}
        </p>
      ) : null}
      <Table
        caption={firm ? 'Documents shared by the firm' : 'My uploaded documents'}
        rows={paged.rows}
        columns={columns}
        rowKey={(d) => d.id}
        pageSize={paged.pageSize}
        server={paged.server}
        tableClassName="[&_button]:text-firm-text [&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2"
        emptyTitle={filtered ? 'No documents match' : 'No documents yet'}
        emptyText={
          filtered
            ? 'No documents match these filters or this search. Clear them to see all your documents.'
            : firm
              ? 'No documents have been shared with you yet.'
              : 'Documents you upload will appear here.'
        }
      />
      {filtered && rows.length === 0 && onClearFilters ? (
        <Button
          variant="secondary"
          className="justify-self-start border-firm-primary text-firm-text hover:bg-folder-surface"
          onClick={onClearFilters}
        >
          Clear filters
        </Button>
      ) : null}
    </>
  );
}

function FileNameWithIcon({ fileName }: { fileName: string }) {
  const extension = fileName.split('.').pop()?.toLowerCase();
  const Icon =
    extension === 'xlsx' || extension === 'xls'
      ? FileSpreadsheet
      : extension === 'jpg' || extension === 'jpeg' || extension === 'png'
        ? FileImage
        : FileText;
  const tone =
    extension === 'pdf'
      ? 'bg-danger text-on-action'
      : extension === 'xlsx' || extension === 'xls'
        ? 'bg-success text-on-action'
        : extension === 'jpg' || extension === 'jpeg' || extension === 'png'
          ? 'bg-info text-on-action'
          : 'bg-folder-surface text-firm-text';
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className={`grid size-6 shrink-0 place-items-center rounded-sm ${tone}`}>
        <Icon aria-hidden className="size-4" />
      </span>
      <span className="font-medium break-all text-heading">{fileName}</span>
    </span>
  );
}
