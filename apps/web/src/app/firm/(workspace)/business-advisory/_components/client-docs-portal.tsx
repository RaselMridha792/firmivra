'use client';

import {
  DOCUMENT_ERRORS,
  megabytes,
  type FirmDocument,
  type FirmDocumentList,
  type AdvisoryWorkstream,
  type FirmDocumentRequest,
} from '@firmivra/types';
import {
  Badge,
  Button,
  Checkbox,
  FileDropzone,
  Input,
  Modal,
  Select,
  Table,
  Textarea,
  type Column,
} from '@firmivra/ui';
import {
  ArrowRight,
  BookOpen,
  DownloadSimple,
  EyeSlash,
  FileArrowUp,
  FilePlus,
  FileText,
  Lightbulb,
  ListChecks,
  Paperclip,
  SealCheck,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { api } from '../../../../../lib/api';
import { advisoryEngagements, type FileChoice } from './advisory-engagements';
import { PortalAccessCard } from './portal-invitation';
import { TemplatePicker } from '../../../../../components/template-picker';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { useFirmDocumentMaxBytes } from '../../../../../lib/document-limit';
import { uploadFile } from '../../../../../lib/upload';
import { ErrorLine } from './ba-dialogs';
import { FilterSelect, SearchBox, useAct } from './ba-list-kit';
import { FileHistoryDialog } from './file-history';
import {
  ActionStatusPill,
  BASE,
  BA_KEY,
  RecStatusPill,
  SectionHead,
  card,
  dayText,
  money,
  noneWhenMissing,
  outlined,
  primary,
  quiet,
} from './ba-shared';
import { ClientShell, useAdvisoryClient } from './client-shell';

const NO_DOCS: FirmDocumentList = { items: [], nextCursor: null, years: [] };
const DIRECTION: Record<FirmDocument['direction'], [string, 'info' | 'success' | 'neutral']> = {
  CLIENT_TO_FIRM: ['From client', 'info'],
  FIRM_TO_CLIENT: ['Shared with client', 'success'],
  INTERNAL: ['Internal', 'neutral'],
};
const SCAN: Record<FirmDocument['scanStatus'], [string, 'success' | 'warning' | 'danger']> = {
  CLEAN: ['Ready', 'success'],
  PENDING: ['Checking', 'warning'],
  INFECTED: ['Blocked', 'danger'],
  FAILED: ['Failed', 'danger'],
};
const REQUEST: Record<
  FirmDocumentRequest['status'],
  [string, 'info' | 'success' | 'warning' | 'danger' | 'neutral']
> = {
  REQUESTED: ['Requested', 'info'],
  SUBMITTED: ['Received', 'warning'],
  ACCEPTED: ['Accepted', 'success'],
  REJECTED: ['Asked again', 'danger'],
  NOT_AVAILABLE: ['Not available', 'neutral'],
  CANCELLED: ['Cancelled', 'neutral'],
};
const docError = (e: unknown) => errorMessage(e, DOCUMENT_ERRORS);

/**
 * The engagement a file or request goes to (the documents API's `serviceId`). A service under way
 * with none yet starts it here, on the first upload or request (A-12, A-13): a client added before
 * Add Client started engagements works on the first click, with no data change before it.
 */
async function engagementFor(
  advisoryClientId: string,
  choices: readonly FileChoice[],
  serviceId: string,
): Promise<string> {
  const choice = choices.find((x) => x.serviceId === serviceId);
  if (!choice?.workstreamId) return serviceId;
  const got = await api.advisory.workstreamEngagement(advisoryClientId, choice.workstreamId);
  return got.engagementId;
}

async function download(id: string) {
  const link = await api.documents.download(id);
  window.location.assign(link.url);
}

// ---------- Documents ----------

/**
 * The client's engagements on its advisory services. The documents API's `serviceId` is an
 * engagement (the client's own service), while an advisory workstream names the catalog service:
 * sending the workstream's id found nothing ("We couldn't find that item", Octavia Oct 25, B1 and
 * B2). Files and requests go to an ACTIVE engagement (409 NO_OPEN_SERVICE otherwise).
 */
function useAdvisoryEngagements(
  firmClientId: string | undefined,
  workstreams: readonly AdvisoryWorkstream[],
) {
  const query = useApiQuery([...BA_KEY, 'client-engagements', firmClientId], () =>
    firmClientId ? api.engagements.listForClient(firmClientId) : Promise.resolve([]),
  );
  return { query, ...advisoryEngagements(query.data ?? [], workstreams) };
}

/**
 * /business-advisory/clients/[clientId]/documents: the client's files on their advisory services
 * (guide §6, §11), in the firm's private storage; upload (shared with the client or internal) and
 * request documents. Files live in the Documents module: reclassify and archive are done there.
 */
export function ClientDocumentsTab({ advisoryClientId }: { advisoryClientId: string }) {
  const client = useAdvisoryClient(advisoryClientId);
  const c = client.data;
  const firmClientId = c?.client.id;
  const engagements = useAdvisoryEngagements(firmClientId, c?.workstreams ?? []);
  const services = engagements.all;
  const open = engagements.open;
  const advisory = engagements.ids;
  const { act, ask, toast, say } = useAct();
  // A-X14: Services & Deliverables opens a service's files here (`?serviceId=`, its engagement).
  const params = useSearchParams();
  const [serviceId, setServiceId] = useState(params.get('serviceId') ?? '');
  const [search, setSearch] = useState('');
  const [cursors, setCursors] = useState<string[]>([]);
  const [dialog, setDialog] = useState<'upload' | 'request'>();
  const term = useDeferredValue(search.trim());
  const cursor = cursors.at(-1);
  const docs = useApiQuery(
    [...BA_KEY, 'client-documents', firmClientId, serviceId, term, cursor],
    () =>
      firmClientId
        ? api.documents
            .list(firmClientId, {
              ...(serviceId ? { serviceId } : {}),
              ...(term ? { search: term } : {}),
              ...(cursor ? { cursor } : {}),
              limit: 25,
            })
            .catch(noneWhenMissing(NO_DOCS))
        : Promise.resolve(null),
  );
  const requests = useApiQuery([...BA_KEY, 'client-doc-requests', firmClientId], () =>
    firmClientId
      ? api.documents.requests(firmClientId).catch(noneWhenMissing([] as FirmDocumentRequest[]))
      : Promise.resolve(null),
  );
  const rows = (docs.data?.items ?? []).filter((d) => advisory.has(d.service.id));
  // Advisory Review 2 A-X12 (B33): what the client uploaded, apart from the firm's own files.
  const inbound = useApiQuery([...BA_KEY, 'client-documents-inbound', firmClientId], () =>
    firmClientId
      ? api.documents
          .list(firmClientId, { direction: 'CLIENT_TO_FIRM', limit: 50 })
          .catch(noneWhenMissing(NO_DOCS))
      : Promise.resolve(null),
  );
  const fromClient = (inbound.data?.items ?? []).filter((d) => advisory.has(d.service.id));
  const [history, setHistory] = useState<FirmDocument>();
  const openRequests = (requests.data ?? []).filter((r) => advisory.has(r.service.id));
  const failed = client.isError || docs.isError;
  const reset = (set: (v: string) => void) => (v: string) => {
    set(v);
    setCursors([]);
  };

  /** A-X12: the client's own uploads: uploader, date, type, the request it answers, its state. */
  const inboundCols: Column<FirmDocument>[] = [
    {
      id: 'name',
      label: 'File',
      cell: (d) => <span className="font-medium wrap-anywhere text-heading">{d.fileName}</span>,
    },
    {
      id: 'by',
      label: 'Uploaded By',
      cell: (d) => (d.uploadedBy ? `${d.uploadedBy.name} (client)` : '—'),
    },
    {
      id: 'date',
      label: 'Date',
      className: 'whitespace-nowrap',
      cell: (d) => dayText(d.createdAt),
    },
    { id: 'type', label: 'Type', cell: (d) => d.category?.name ?? d.contentType },
    { id: 'request', label: 'For a Request', cell: (d) => (d.requestId ? 'Yes' : 'No') },
    {
      id: 'direction',
      label: 'Direction',
      className: 'whitespace-nowrap',
      cell: (d) => <Badge tone={DIRECTION[d.direction][1]}>{DIRECTION[d.direction][0]}</Badge>,
    },
    {
      id: 'scan',
      label: 'Status',
      className: 'whitespace-nowrap',
      cell: (d) => <Badge tone={SCAN[d.scanStatus][1]}>{SCAN[d.scanStatus][0]}</Badge>,
    },
  ];
  const cols: Column<FirmDocument>[] = [
    {
      id: 'name',
      label: 'Document Name',
      cell: (d) => (
        <span className="flex min-w-0 items-center gap-2 font-medium text-heading">
          <FileText aria-hidden weight="fill" className="size-4 shrink-0 text-action" />{' '}
          {d.fileName}
        </span>
      ),
    },
    { id: 'type', label: 'Type', cell: (d) => d.category?.name ?? '—' },
    { id: 'service', label: 'Service', cell: (d) => d.service.title },
    {
      id: 'shared',
      label: 'Shared',
      className: 'whitespace-nowrap',
      cell: (d) => <Badge tone={DIRECTION[d.direction][1]}>{DIRECTION[d.direction][0]}</Badge>,
    },
    {
      id: 'added',
      label: 'Date Added',
      className: 'whitespace-nowrap',
      cell: (d) => dayText(d.createdAt),
    },
    {
      id: 'scan',
      label: 'Status',
      className: 'whitespace-nowrap',
      cell: (d) => <Badge tone={SCAN[d.scanStatus][1]}>{SCAN[d.scanStatus][0]}</Badge>,
    },
  ];
  const requestCols: Column<FirmDocumentRequest>[] = [
    {
      id: 'title',
      label: 'Requested Document',
      cell: (r) => <span className="font-medium text-heading">{r.title}</span>,
    },
    { id: 'service', label: 'Service', cell: (r) => r.service.title },
    { id: 'due', label: 'Due', className: 'whitespace-nowrap', cell: (r) => dayText(r.dueOn) },
    {
      id: 'status',
      label: 'Status',
      className: 'whitespace-nowrap',
      cell: (r) => <Badge tone={REQUEST[r.status][1]}>{REQUEST[r.status][0]}</Badge>,
    },
  ];

  return (
    <ClientShell advisoryClientId={advisoryClientId}>
      {toast}
      <section
        className={`${card} flex flex-col gap-3`}
        aria-label="Advisory documents"
        data-testid="tab-documents"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHead
            icon={Paperclip}
            title="Advisory Documents"
            subtitle="Business plans, financials, funding, formation, branding, banking and licenses: the files on this client's advisory services."
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={outlined}
              disabled={!c || !open.length}
              onClick={() => setDialog('request')}
            >
              <FilePlus aria-hidden weight="fill" className="size-4 text-action" /> Request Document
            </button>
            <button
              type="button"
              className={primary}
              disabled={!c || !open.length}
              onClick={() => setDialog('upload')}
            >
              <FileArrowUp aria-hidden weight="fill" className="size-4" /> Upload Document
            </button>
          </div>
        </div>
        {c && engagements.query.isError ? (
          <p
            role="status"
            className="rounded-control bg-warning-soft px-4 py-3 text-sm text-heading"
          >
            {c.client.name}&apos;s services could not be loaded right now, so nothing can be filed
            or requested here yet.
          </p>
        ) : c && engagements.query.isSuccess && !open.length ? (
          <p
            role="status"
            className="rounded-control bg-warning-soft px-4 py-3 text-sm text-heading"
          >
            {c.client.name} has no advisory service under way, so nothing can be filed or requested
            here yet. Accept or start one of their services first.
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <SearchBox value={search} onChange={reset(setSearch)} label="Search documents" />
          <FilterSelect
            label="Service"
            all="All Advisory Services"
            value={serviceId}
            onChange={reset(setServiceId)}
            options={services.map((w) => ({ value: w.serviceId, label: w.serviceName }))}
            width="w-60"
          />
        </div>
        <Table
          rows={rows}
          columns={cols}
          rowKey={(d) => d.id}
          caption="Advisory documents"
          dense
          noun="documents"
          pageSize={25}
          loading={Boolean(firmClientId) && docs.isPending}
          emptyTitle={failed ? 'Documents are not available' : 'No advisory documents'}
          emptyText={
            failed
              ? 'We could not load them. Try again in a moment.'
              : 'Upload one, or request one from the client.'
          }
          rowActions={(d) =>
            d.scanStatus === 'CLEAN' ? (
              <Button
                variant="secondary"
                aria-label={`Download ${d.fileName}`}
                onClick={() => void act(() => download(d.id), `Downloading ${d.fileName}.`)}
              >
                <DownloadSimple aria-hidden weight="bold" className="size-4" />
              </Button>
            ) : null
          }
          server={{
            page: cursors.length + 1,
            hasNext: Boolean(docs.data?.nextCursor),
            hasPrevious: cursors.length > 0,
            onNext: () => {
              const next = docs.data?.nextCursor;
              if (next) setCursors((cs) => [...cs, next]);
            },
            onPrevious: () => setCursors((cs) => cs.slice(0, -1)),
            onSort: () => undefined,
          }}
        />
        {firmClientId ? (
          <Link
            href={`/clients/${firmClientId}/documents`}
            className="inline-flex items-center gap-1 self-start text-sm font-medium text-link hover:underline"
          >
            Reclassify or archive files in the client&apos;s Documents{' '}
            <ArrowRight aria-hidden weight="bold" className="size-4" />
          </Link>
        ) : null}
      </section>
      <section className={card} aria-label="Files Shared by Client" data-testid="files-from-client">
        <SectionHead
          icon={FileArrowUp}
          title="Files Shared by Client"
          subtitle="What the client uploaded to their advisory services, kept in their documents: who, when, the request it answers and each file's history."
        />
        <Table
          rows={fromClient}
          columns={inboundCols}
          rowKey={(d) => d.id}
          caption="Files shared by the client"
          dense
          noun="files"
          pageSize={10}
          loading={Boolean(firmClientId) && inbound.isPending}
          emptyTitle={inbound.isError ? 'Files are not available' : 'No files from the client yet'}
          emptyText={
            inbound.isError
              ? 'We could not load them. Try again in a moment.'
              : 'Files the client uploads, or sends for a request, show here.'
          }
          rowActions={(d) => (
            <Button variant="secondary" onClick={() => setHistory(d)}>
              History
            </Button>
          )}
        />
      </section>
      {history ? <FileHistoryDialog doc={history} onClose={() => setHistory(undefined)} /> : null}
      <section className={card} aria-label="Document requests" data-testid="tab-doc-requests">
        <SectionHead
          icon={ListChecks}
          title="Document Requests"
          subtitle="What the firm asked the client for on these services."
        />
        <Table
          rows={openRequests}
          columns={requestCols}
          rowKey={(r) => r.id}
          caption="Document requests"
          dense
          noun="requests"
          showPagination={false}
          loading={Boolean(firmClientId) && requests.isPending}
          emptyTitle={
            client.isError || requests.isError
              ? 'Requests are not available'
              : 'No document requests'
          }
          emptyText={
            client.isError || requests.isError
              ? 'We could not load them.'
              : 'Request a document from the client.'
          }
          rowActions={(r) =>
            r.status === 'REQUESTED' ? (
              <Button
                variant="secondary"
                // A-X05: a cancel is confirmed first.
                onClick={() =>
                  ask(
                    {
                      title: 'Cancel this request?',
                      message: `The request for ${r.title} is cancelled; the client can no longer upload to it.`,
                      confirm: 'Cancel Request',
                      danger: true,
                    },
                    () => api.documents.cancelRequest(r.id),
                    `Request cancelled: ${r.title}`,
                  )
                }
              >
                Cancel
              </Button>
            ) : null
          }
        />
      </section>
      {dialog === 'upload' && c && firmClientId ? (
        <UploadDocumentDialog
          advisoryClientId={advisoryClientId}
          firmClientId={firmClientId}
          services={open}
          onClose={() => setDialog(undefined)}
          onDone={(name) => {
            setDialog(undefined);
            say(`${name} uploaded.`);
          }}
        />
      ) : null}
      {dialog === 'request' && c && firmClientId ? (
        <RequestDocumentDialog
          advisoryClientId={advisoryClientId}
          firmClientId={firmClientId}
          clientName={c?.client.name ?? ''}
          services={open}
          onClose={() => setDialog(undefined)}
          onDone={(title) => {
            setDialog(undefined);
            say(`Requested: ${title}`);
          }}
        />
      ) : null}
    </ClientShell>
  );
}

type Workstreams = readonly FileChoice[];

function UploadDocumentDialog({
  advisoryClientId,
  firmClientId,
  services,
  onClose,
  onDone,
}: {
  advisoryClientId: string;
  firmClientId: string;
  services: Workstreams;
  onClose: () => void;
  onDone: (name: string) => void;
}) {
  const qc = useQueryClient();
  const categories = useApiQuery([...BA_KEY, 'doc-categories'], () => api.documents.categories());
  const [serviceId, setServiceId] = useState(services[0]?.serviceId ?? '');
  const [categoryId, setCategoryId] = useState('');
  const [share, setShare] = useState(false);
  const [file, setFile] = useState<File>();
  // DOCUMENTS-LIMIT-01: the firm's own limit, not the platform's 100 MB.
  const maxBytes = useFirmDocumentMaxBytes();
  const [percent, setPercent] = useState<number>();
  const [error, setError] = useState<string>();
  const send = async () => {
    if (!file) return;
    setError(undefined);
    try {
      const engagementId = await engagementFor(advisoryClientId, services, serviceId);
      await uploadFile(file, {
        start: (facts) =>
          api.documents.createUpload(firmClientId, {
            serviceId: engagementId,
            shareWithClient: share,
            ...(categoryId ? { categoryId } : {}),
            ...facts,
          }),
        finish: (uploadToken) => api.documents.confirmUpload({ uploadToken }),
        maxBytes: maxBytes,
        onProgress: setPercent,
      });
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      onDone(file.name);
    } catch (e) {
      setPercent(undefined);
      setError(docError(e));
    }
  };
  return (
    <Modal
      open
      title="Upload Document"
      subtitle="Kept in the firm's private storage for this client."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!file || !serviceId || percent !== undefined}
            onClick={() => void send()}
          >
            {percent === undefined ? 'Upload' : `Uploading ${percent}%`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="upload-document">
        <ErrorLine text={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Service"
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
            options={services.map((w) => ({ value: w.serviceId, label: w.serviceName }))}
          />
          <Select
            label="Type"
            disabled={categories.isSuccess && !categories.data.some((x) => !x.archivedAt)}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            options={[
              { value: '', label: 'Not set' },
              ...(categories.data ?? [])
                .filter((x) => !x.archivedAt)
                .map((x) => ({ value: x.id, label: x.name })),
            ]}
          />
        </div>
        {categories.isSuccess && !categories.data.some((x) => !x.archivedAt) ? (
          <p className="text-xs text-muted">
            The firm has no document types yet, so this file is saved without one.{' '}
            <Link
              href="/documents/settings?tab=general"
              className="font-medium text-action underline"
            >
              Add document types
            </Link>
          </p>
        ) : null}
        <FileDropzone
          label="File"
          onFiles={(files) => setFile(files[0])}
          onReject={() =>
            setError(`Use a PDF, JPG, PNG, Excel or Word file up to ${megabytes(maxBytes)}.`)
          }
          maxBytes={maxBytes}
          multiple={false}
          hints={[
            file
              ? `Chosen: ${file.name}`
              : `PDF, JPG, PNG, Excel or Word, up to ${megabytes(maxBytes)}`,
          ]}
        />
        <Checkbox
          label="Share with the client (shows in their portal)"
          checked={share}
          onChange={(e) => setShare(e.target.checked)}
        />
      </div>
    </Modal>
  );
}

function RequestDocumentDialog({
  advisoryClientId,
  firmClientId,
  clientName,
  services,
  onClose,
  onDone,
}: {
  advisoryClientId: string;
  firmClientId: string;
  clientName: string;
  services: Workstreams;
  onClose: () => void;
  onDone: (title: string) => void;
}) {
  const qc = useQueryClient();
  const [serviceId, setServiceId] = useState(services[0]?.serviceId ?? '');
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  // Templates M14: the Document Request template the instructions came from, until edited.
  const [fromTemplate, setFromTemplate] = useState<{ id: string; name: string } | null>(null);
  const [due, setDue] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const send = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await api.documents.createRequest(firmClientId, {
        serviceId: await engagementFor(advisoryClientId, services, serviceId),
        title: title.trim(),
        ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        ...(instructions.trim() && fromTemplate ? { messageTemplateId: fromTemplate.id } : {}),
        ...(due ? { dueOn: due } : {}),
      });
      await qc.invalidateQueries({ queryKey: [...BA_KEY] });
      onDone(title.trim());
    } catch (e) {
      setError(docError(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      title="Request Document"
      subtitle="The client sees the request in their portal and uploads the file there."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!serviceId || !title.trim() || saving} onClick={() => void send()}>
            Send Request
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="request-document">
        <ErrorLine text={error} />
        <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-control bg-canvas px-4 py-3 text-sm">
          <dt className="font-semibold text-heading">Client</dt>
          <dd className="text-text">{clientName}</dd>
          <dt className="font-semibold text-heading">Recipient</dt>
          <dd className="text-text">The client&apos;s portal login</dd>
          <dt className="font-semibold text-heading">Item</dt>
          <dd className="text-text">{title.trim() || 'Not named yet'}</dd>
          <dt className="font-semibold text-heading">Channel</dt>
          <dd className="text-text">Client portal, with an email that a request is waiting</dd>
        </dl>
        <Select
          label="Service"
          value={serviceId}
          onChange={(e) => setServiceId(e.target.value)}
          options={services.map((w) => ({ value: w.serviceId, label: w.serviceName }))}
        />
        <Input
          label="Document needed"
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Textarea
          label="Instructions for the client"
          rows={3}
          maxLength={1000}
          value={instructions}
          onChange={(e) => {
            setInstructions(e.target.value);
            setFromTemplate(null);
          }}
        />
        {/* Templates M14: the firm's Document Request templates, filled for this client. */}
        <div className="flex flex-wrap items-center gap-2">
          <TemplatePicker
            kind="DOCUMENT_REQUEST"
            target="Instructions for the client"
            channel="Instructions, on the request in the client's portal"
            maxLength={1000}
            context={{ clientId: firmClientId }}
            onPick={(t) => {
              setInstructions(t.text.slice(0, 1000));
              setFromTemplate({ id: t.templateId, name: t.name });
            }}
          />
          {fromTemplate ? (
            <span className="text-xs text-muted" data-testid="request-template-note">
              From “{fromTemplate.name}”. Edit it here; the template is not changed.
            </span>
          ) : null}
        </div>
        <Input label="Due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </div>
    </Modal>
  );
}

// ---------- Client Portal ----------

/**
 * /business-advisory/clients/[clientId]/portal: what the client sees in their portal (guide §6
 * "Client-facing plan/resources/tasks where enabled"): their access, the plans delivered, the
 * recommendations and tasks marked for them, the resources sent and the files shared.
 */
export function ClientPortalTab({ advisoryClientId }: { advisoryClientId: string }) {
  const client = useAdvisoryClient(advisoryClientId);
  const c = client.data;
  const firmClientId = c?.client.id;
  const advisory = useAdvisoryEngagements(firmClientId, c?.workstreams ?? []).ids;
  const { ask, toast, say } = useAct();
  const plans = useApiQuery([...BA_KEY, 'client-plans', advisoryClientId], () =>
    api.advisory.plans({ advisoryClientId, includeArchived: true, pageSize: 50 }),
  );
  const recs = useApiQuery([...BA_KEY, 'client-visible-recs', advisoryClientId], () =>
    api.advisory.recommendations({ advisoryClientId, clientVisible: true, pageSize: 50 }),
  );
  const tasks = useApiQuery([...BA_KEY, 'client-tasks-all', advisoryClientId], () =>
    api.advisory.actionItems({ advisoryClientId, pageSize: 100 }),
  );
  const activity = useApiQuery([...BA_KEY, 'client-activity', advisoryClientId, 'portal'], () =>
    api.advisory.activity(advisoryClientId, { pageSize: 100 }),
  );
  const docs = useApiQuery([...BA_KEY, 'client-documents', firmClientId, 'shared'], () =>
    firmClientId
      ? api.documents
          .list(firmClientId, { direction: 'FIRM_TO_CLIENT', limit: 50 })
          .catch(noneWhenMissing(NO_DOCS))
      : Promise.resolve(null),
  );
  const failed = client.isError;
  const sent = (plans.data?.items ?? []).filter((p) => p.sentAt);
  const visibleTasks = (tasks.data?.items ?? []).filter((t) => t.clientVisible);
  const resources = (activity.data?.items ?? []).filter((a) => a.action.includes('resource'));
  const shared = (docs.data?.items ?? []).filter((d) => advisory.has(d.service.id));
  const quietLine = (isError: boolean, pending: boolean, none: string) => (
    <p className={quiet}>
      {failed || isError ? 'Not available right now.' : pending ? 'Loading…' : none}
    </p>
  );
  const hide = (label: string, work: () => Promise<unknown>) => (
    <Button
      variant="secondary"
      aria-label={`Hide ${label} from the client`}
      // A-X05: a change of what the client sees is confirmed first.
      onClick={() =>
        ask(
          {
            title: 'Hide from the client?',
            message: `${label} will no longer show on the client portal.`,
            confirm: 'Hide from Client',
          },
          work,
          `${label} hidden from the client.`,
        )
      }
    >
      <EyeSlash aria-hidden weight="fill" className="size-4" />
    </Button>
  );

  return (
    <ClientShell advisoryClientId={advisoryClientId}>
      {toast}
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <PortalAccessCard firmClientId={firmClientId} failed={failed} onDone={say} />
        <section className={card} aria-label="Plans delivered" data-testid="portal-plans">
          <SectionHead
            icon={SealCheck}
            title="Plans Delivered"
            subtitle="Finalized versions sent to the client; later edits never change them."
          />
          {sent.length ? (
            <ul className="divide-y divide-divider">
              {sent.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <Link
                    href={`${BASE}/plans/${p.id}/edit/review`}
                    className="min-w-40 flex-1 font-semibold text-link hover:underline"
                  >
                    {p.name}
                  </Link>
                  <span className="text-muted">Version {p.currentVersion}</span>
                  <span className="text-muted">sent {dayText(p.sentAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            quietLine(plans.isError, plans.isPending, 'No plan has been sent yet.')
          )}
        </section>
      </div>
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <section
          className={card}
          aria-label="Recommendations the client sees"
          data-testid="portal-recommendations"
        >
          <SectionHead
            icon={Lightbulb}
            title="Recommendations Shown"
            subtitle="Marked for the client portal."
          />
          {recs.data?.items.length ? (
            <ul className="divide-y divide-divider">
              {recs.data.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-40 flex-1 font-medium text-heading">{r.title}</span>
                  <span className="text-xs text-muted">
                    {r.impactLabel ?? (r.impactCents === null ? '' : money(r.impactCents))}
                  </span>
                  <RecStatusPill status={r.status} />
                  {hide(r.title, () =>
                    api.advisory.updateRecommendation(r.id, { clientVisible: false }),
                  )}
                </li>
              ))}
            </ul>
          ) : (
            quietLine(recs.isError, recs.isPending, 'No recommendation is shown to the client.')
          )}
        </section>
        <section className={card} aria-label="Tasks the client sees" data-testid="portal-tasks">
          <SectionHead
            icon={ListChecks}
            title="Tasks Shown"
            subtitle="Action items marked for the client portal."
          />
          {visibleTasks.length ? (
            <ul className="divide-y divide-divider">
              {visibleTasks.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="min-w-40 flex-1 font-medium text-heading">{t.title}</span>
                  <span className="text-xs text-muted">
                    {t.dueOn ? `due ${dayText(t.dueOn)}` : ''}
                  </span>
                  <ActionStatusPill status={t.status} />
                  {hide(t.title, () =>
                    api.advisory.updateActionItem(t.id, { clientVisible: false }),
                  )}
                </li>
              ))}
            </ul>
          ) : (
            quietLine(tasks.isError, tasks.isPending, 'No task is shown to the client.')
          )}
        </section>
      </div>
      <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
        <section className={card} aria-label="Resources sent" data-testid="portal-resources">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <SectionHead
              icon={BookOpen}
              title="Resources Sent"
              subtitle="Checklists, guides and templates sent to the client."
            />
            <Link
              href={`${BASE}/resources`}
              className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline"
            >
              Send a resource <ArrowRight aria-hidden weight="bold" className="size-4" />
            </Link>
          </div>
          {resources.length ? (
            <ul className="divide-y divide-divider">
              {resources.map((a) => (
                <li key={a.id} className="grid grid-cols-[1fr_auto] gap-2 py-2 text-sm">
                  <span className="text-heading">{a.message}</span>
                  <span className="text-muted">{dayText(a.at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            quietLine(activity.isError, activity.isPending, 'No resource has been sent yet.')
          )}
        </section>
        <section className={card} aria-label="Files shared" data-testid="portal-files">
          <SectionHead
            icon={Paperclip}
            title="Files Shared"
            subtitle="Advisory files the firm shared to the client's portal."
          />
          {shared.length ? (
            <ul className="divide-y divide-divider">
              {shared.map((d) => (
                <li key={d.id} className="grid grid-cols-[1fr_auto] gap-2 py-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2 truncate text-heading">
                    <FileText aria-hidden weight="fill" className="size-4 shrink-0 text-action" />{' '}
                    {d.fileName}
                  </span>
                  <span className="text-muted">{dayText(d.createdAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            quietLine(
              docs.isError,
              docs.isPending && Boolean(firmClientId),
              'No advisory file is shared with the client.',
            )
          )}
        </section>
      </div>
    </ClientShell>
  );
}
