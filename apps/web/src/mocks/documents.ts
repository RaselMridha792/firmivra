import {
  ApiRequestError,
  ConfirmUploadRequest,
  CreateDocumentRequestRequest,
  CreateFirmUploadRequest,
  CreateMyUploadRequest,
  type DocumentCategory,
  DOCUMENT_ERRORS,
  documentFileSizeProblem,
  DocumentId,
  DocumentRequestId,
  MyRequestPacketId,
  MyRequestPacketRow,
  type MyRequestPacket,
  type DocumentsClient,
  type Engagement,
  type FirmDocument,
  type FirmDocumentRequest,
  ListDocumentRequestsQuery,
  ListFirmDocumentsQuery,
  ListMyDocumentsQuery,
  type MyDocument,
  type MyDocumentsClient,
  NotAvailableRequest,
  parseInput,
  PORTAL_BLOCKED_TEXT,
  RejectDocumentRequestRequest,
  TAX_SERVICE_KINDS,
  type UploadTicket,
} from '@firmivra/types';
import { mockDelay, mockViewOnly } from '../lib/mock';
import { clientFixtures, firstClientId, type MockFirmRole, mockStaff } from './clients';
import { mockMyCustomTabs } from './portal-tabs';
import { engagementFixtures } from './engagements';
import { mockUploadTicket } from './upload-ticket';
import { serviceEngagement, serviceMockClient } from './service-engagements';
import { taxReturnMockOf, taxReturnMockRef } from './tax-return-workspace';
import { taxReturnFixtures } from './tax-returns';

/**
 * Mock data for `api.documents` (firm) and `api.myDocuments(slug)` (portal), R5. Synthetic data
 * only. Same input checks, rules and error codes as the API: uploads only for an open service,
 * downloads only after a clean scan, and INTERNAL files never in the portal. A mock upload needs
 * no storage: its ticket URLs start with `mock:` and `uploadFile()` skips the PUT (a file over
 * 16 MB gets a multipart ticket, as from the API). A new upload is CHECKING for a few seconds,
 * then READY. Nothing is built until the first call.
 * To show the Excel and Word errors on a screen, upload an .xlsx or .docx whose name contains
 * "password" (confirm answers 409 FILE_PASSWORD_PROTECTED) or "macro" (409 FILE_HAS_MACROS); the
 * mock sees only the name, the API reads the stored bytes. The portal's FILE_BLOCKED says the
 * file couldn't be checked (PORTAL_BLOCKED_TEXT, by source), never that it failed the malware
 * scan. Request 2's file came back FAILED, so the request is REQUESTED again; accepting a request
 * answers 409 SCAN_PENDING while its newest file is being checked (request 5).
 */
const at = (day: number) => `2026-09-${String(day).padStart(2, '0')}T15:00:00.000Z`;
const docId = (n: number) => `0199b6a5-0000-7000-8000-${String(n).padStart(12, '0')}`;
const requestId = (n: number) => `0199b6a6-0000-7000-8000-${String(n).padStart(12, '0')}`;
const categoryId = (n: number) => `0199b6a7-0000-7000-8000-${String(n).padStart(12, '0')}`;
const SCAN_MS = 4000;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** The portal's `source` of a document: the client's own upload, or one the firm shared. */
const sourceOf = (d: FirmDocument): MyDocument['source'] =>
  d.direction === 'CLIENT_TO_FIRM' ? 'MINE' : 'FIRM';

interface Fixtures {
  categories: DocumentCategory[];
  documents: FirmDocument[];
  requests: FirmDocumentRequest[];
}
let fixtures: Fixtures | undefined;

/**
 * Business Advisory Review 3 BA-04: the portal client's Business Development engagement (the My
 * Services mock's Business Advisory, mocks/engagements.ts), so the Upload Documents pop-up offers
 * it as its own reason and a file goes to it. Documents only: other mocks' lists are unchanged.
 */
const PORTAL_ADVISORY_ID = '0199b6a2-0000-7000-8000-000000000005';
const portalAdvisory = (clientId: string, id: string): Engagement | undefined =>
  clientId === firstClientId && id === PORTAL_ADVISORY_ID
    ? ({
        ...engagementFixtures()[0]!,
        id: PORTAL_ADVISORY_ID,
        title: 'Business Advisory',
        taxYear: null,
        status: 'ACTIVE',
        service: {
          id: '0199b6a2-0000-7000-8000-0000000000a5',
          name: 'Business Planning',
          kind: 'BUSINESS_DEVELOPMENT',
        },
      } as Engagement)
    : undefined;

/**
 * Client 1's files and requests (the signed-in portal client), on R10's mock services: the 2025
 * tax return and bookkeeping are open; the 2024 return is completed.
 */
export function documentFixtures(): Readonly<Fixtures> {
  if (fixtures) return fixtures;
  const engagements = engagementFixtures();
  const service = (n: number) => {
    const e = engagements[n - 1]!;
    return { id: e.id, title: e.title };
  };
  const categories: DocumentCategory[] = [
    { id: categoryId(1), name: 'Tax Documents', retentionYears: 7, archivedAt: null },
    { id: categoryId(2), name: 'Business Documents', retentionYears: 7, archivedAt: null },
    { id: categoryId(3), name: 'Identification', retentionYears: null, archivedAt: null },
    { id: categoryId(4), name: 'Old Receipts', retentionYears: 3, archivedAt: at(1) },
  ];
  const category = (n: number) => ({ id: categoryId(n), name: categories[n - 1]!.name });
  const client = { name: 'Jamie Sample', byClient: true };
  // Another login of the same household (the spouse): My Documents names who uploaded what.
  const spouse = { name: 'Riley Sample', byClient: true };
  const staff = { name: mockStaff.name, byClient: false };
  const doc = (n: number, data: Partial<FirmDocument> & { fileName: string }): FirmDocument => ({
    id: docId(n),
    clientId: firstClientId,
    service: service(1),
    category: category(1),
    requestId: null,
    direction: 'CLIENT_TO_FIRM',
    contentType: 'application/pdf',
    sizeBytes: 182_400 + n * 1000,
    taxYear: 2025,
    scanStatus: 'CLEAN',
    uploadedBy: client,
    createdAt: at(10 + n),
    ...data,
  });
  const documents = [
    doc(1, { fileName: 'W-2_2025.pdf', requestId: requestId(1) }),
    doc(2, { fileName: 'Business_Expenses_Q3.pdf', service: service(2), category: category(2) }),
    // Still being checked (as every new upload on dev until GuardDuty is there): request 5
    // can't be accepted yet.
    doc(3, { fileName: '1099-NEC_2025.pdf', requestId: requestId(5), scanStatus: 'PENDING' }),
    doc(4, {
      fileName: 'Driver_License.jpg',
      contentType: 'image/jpeg',
      category: category(3),
      taxYear: null,
      uploadedBy: spouse,
    }),
    // FS-R32: filed by Firm Sign; it links back to the mock's first (completed) request.
    doc(5, {
      fileName: 'Engagement_Letter_2025.pdf',
      direction: 'FIRM_TO_CLIENT',
      uploadedBy: staff,
      esignRequestId: '0199b6e0-0000-7000-8000-000000000001',
    }),
    doc(6, {
      fileName: 'Tax_Return_2024.pdf',
      service: service(3),
      direction: 'FIRM_TO_CLIENT',
      taxYear: 2024,
      uploadedBy: staff,
    }),
    doc(7, { fileName: 'Preparer_Worksheet.pdf', direction: 'INTERNAL', uploadedBy: staff }),
    doc(8, { fileName: 'Scanned_Receipt.pdf', scanStatus: 'INFECTED', category: null }),
    // R09: the client uploaded it for their 2025 return; nobody linked it there yet.
    doc(9, {
      fileName: 'Rental_Income_2025.xlsx',
      contentType: XLSX,
      sizeBytes: 48_640,
      taxReturn: { id: '0199c1a0-0d00-7000-8000-000000000011', label: '2025 1040 Return' },
    }),
    // The scan couldn't read it: FAILED for the firm, BLOCKED in the portal.
    doc(10, {
      fileName: 'Office_Lease.docx',
      contentType: DOCX,
      service: service(2),
      category: category(2),
      scanStatus: 'FAILED',
    }),
    // Sent for request 2 and FAILED too, so request 2 is REQUESTED again.
    doc(11, { fileName: '1099-INT_2025.pdf', requestId: requestId(2), scanStatus: 'FAILED' }),
    // Shared by the firm and FAILED: the portal asks the client to have the firm share it again.
    doc(12, {
      fileName: 'Tax_Organizer_2025.pdf',
      direction: 'FIRM_TO_CLIENT',
      uploadedBy: staff,
      scanStatus: 'FAILED',
    }),
  ];
  const request = (
    n: number,
    data: Partial<FirmDocumentRequest> & { title: string },
  ): FirmDocumentRequest => ({
    id: requestId(n),
    clientId: firstClientId,
    service: service(1),
    category: category(1),
    instructions: null,
    dueOn: '2026-10-31',
    status: 'REQUESTED',
    statusNote: null,
    documents: [],
    requestedBy: mockStaff,
    createdAt: at(5 + n),
    resolvedAt: null,
    ...data,
  });
  const requests = [
    request(1, {
      title: 'W-2 from your employer',
      // F10b: made from the client's 2025 return.
      taxYear: 2025,
      taxReturn: { id: '0199c1e1-0000-7000-8000-000000000001', label: '2025 1040 Return' },
      status: 'SUBMITTED',
      documents: [{ id: docId(1), fileName: 'W-2_2025.pdf', createdAt: at(11) }],
    }),
    // Its file came back FAILED: the request is back to REQUESTED, so the client is asked again.
    request(2, {
      title: '1099-INT from your bank',
      instructions: 'One for each bank account that paid interest.',
      documents: [{ id: docId(11), fileName: '1099-INT_2025.pdf', createdAt: at(21) }],
    }),
    request(3, {
      title: 'Bank statements for September',
      service: service(2),
      category: category(2),
      status: 'REJECTED',
      statusNote: 'Pages 3 and 4 are missing. Please upload the whole statement.',
    }),
    request(4, {
      title: 'Childcare receipts',
      status: 'NOT_AVAILABLE',
      statusNote: 'We had no childcare costs this year.',
    }),
    // Accept answers 409 SCAN_PENDING: its file is still being checked.
    request(5, {
      title: '1099-NEC for your contract work',
      status: 'SUBMITTED',
      documents: [{ id: docId(3), fileName: '1099-NEC_2025.pdf', createdAt: at(13) }],
    }),
    // Client Portal Review 3 R01: one the firm cancelled. The portal lists it (View Items'
    // "Canceled or expired"); Documents shows it only when a link names it. The oldest, so it
    // sorts last everywhere.
    request(6, {
      title: 'Prior-year estimated payment receipts',
      status: 'CANCELLED',
      createdAt: at(1),
      resolvedAt: at(3),
    }),
  ];
  fixtures = { categories, documents, requests };
  return fixtures;
}

const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const notFound = () => fail(404, 'NOT_FOUND', 'Not found');

/**
 * DOCUMENTS-LIMIT-01 as the API: the firm's largest regular document (Documents > Settings, 100 MB
 * until changed there; the document-library mock sets it), returned to the portal's screens and
 * enforced at every document upload ticket (400 VALIDATION_FAILED at sizeBytes).
 */
let documentLimitMb = 100;
export const mockDocumentLimitMb = () => documentLimitMb;

/**
 * CP-PT-03: the files the firm moved to Trash or archived (Documents' library mock writes here), as
 * the API's LIVE_DOCUMENT: the client's portal never lists, opens or downloads one.
 */
let removed: Map<string, { trashed: boolean; archived: boolean }> | undefined;
export function setMockDocumentRemoved(
  id: string,
  change: Partial<{ trashed: boolean; archived: boolean }>,
): void {
  removed ??= new Map();
  const next = { trashed: false, archived: false, ...removed.get(id), ...change };
  if (next.trashed || next.archived) removed.set(id, next);
  else removed.delete(id);
}
const isRemoved = (id: string) => removed?.has(id) ?? false;
export function setMockDocumentLimitMb(mb: number): void {
  documentLimitMb = mb;
}
const checkDocumentSize = (sizeBytes: number) => {
  const problem = documentFileSizeProblem(sizeBytes, documentLimitMb);
  if (problem) {
    throw new ApiRequestError(
      400,
      'VALIDATION_FAILED',
      'The request is not valid',
      undefined,
      undefined,
      [{ path: 'sizeBytes', message: problem }],
    );
  }
};
/**
 * What the API finds inside a stored Excel or Word file, read here from its name only: "password"
 * is a file saved with a password, "macro" one with macros. Either way nothing is saved.
 */
const checkOfficeFile = (body: Record<string, unknown>) => {
  if (body['contentType'] !== XLSX && body['contentType'] !== DOCX) return;
  const name = String(body['fileName']).toLowerCase();
  if (name.includes('password')) {
    throw fail(409, 'FILE_PASSWORD_PROTECTED', DOCUMENT_ERRORS.FILE_PASSWORD_PROTECTED);
  }
  if (name.includes('macro')) throw fail(409, 'FILE_HAS_MACROS', DOCUMENT_ERRORS.FILE_HAS_MACROS);
};
const now = () => new Date().toISOString();
/** Requests the client can still answer. */
const isOpen = (r: { status: string }) => r.status === 'REQUESTED' || r.status === 'REJECTED';
const page = <T>(items: T[], query: { cursor?: string; limit: number }) => {
  const start = Number(query.cursor ?? 0);
  const next = start + query.limit;
  return {
    items: items.slice(start, next),
    nextCursor: next < items.length ? String(next) : null,
  };
};
const yearsOf = (docs: FirmDocument[]) =>
  [...new Set(docs.flatMap((d) => (d.taxYear === null ? [] : [d.taxYear])))].sort((a, b) => b - a);

export const PORTAL_PACKET_ID = '0199b6a6-0000-7000-8000-000000000024';

const portalPacketItemId = (n: number) =>
  `0199b6a6-0000-7000-8000-${String(100 + n).padStart(12, '0')}`;
/** The portal packet's three items: an upload naming one answers it (as an item's requestId). */
const isPortalPacketItem = (id: string) => [1, 2, 3].some((n) => portalPacketItemId(n) === id);

/**
 * The portal's one synthetic request packet, sent with a message. Built from the mock's own state
 * each time (as the API reads it): an item with a file is SUBMITTED, with its files newest first,
 * and the progress, view, Submit and Activity follow; Submit for Review makes it SUBMITTED.
 */
function portalPacket(
  filesOf: (itemId: string) => MyDocument[] = () => [],
  submittedAt: string | null = null,
): MyRequestPacket {
  const sentAt = at(2);
  const open = submittedAt === null;
  const item = (n: number, title: string, required: boolean, instructions: string | null) => {
    const files = filesOf(portalPacketItemId(n));
    return {
      id: portalPacketItemId(n),
      title,
      instructions,
      required,
      category: null,
      status: files.length > 0 ? ('SUBMITTED' as const) : ('REQUESTED' as const),
      statusNote: null,
      files,
      canUpload: open,
    };
  };
  const items = [
    item(1, 'W-2 Forms (All Employers)', true, 'All W-2 forms for tax year 2025.'),
    item(2, '1099 Forms (All Applicable)', true, null),
    item(3, 'Prior Year Tax Return (2024)', false, 'Upload a copy if available.'),
  ];
  const answered = (i: (typeof items)[number]) => i.status === 'SUBMITTED';
  const required = items.filter((i) => i.required);
  const ready = required.every(answered);
  const uploads = items
    .flatMap((i) => i.files.map((f) => ({ at: f.uploadedAt, title: i.title })))
    .sort((a, b) => a.at.localeCompare(b.at));
  return {
    id: PORTAL_PACKET_ID,
    reference: 'DR-0024',
    title: '2025 Tax Documents',
    service: { id: engagementFixtures()[0]!.id, title: 'Personal Tax Intake' },
    status: open ? 'OPEN' : 'SUBMITTED',
    view: !open
      ? 'SUBMITTED'
      : ready
        ? 'READY'
        : items.some(answered)
          ? 'IN_PROGRESS'
          : 'NOT_STARTED',
    dueOn: null,
    overdue: false,
    progress: {
      requiredTotal: required.length,
      requiredAnswered: required.filter(answered).length,
      itemsTotal: items.length,
      itemsAnswered: items.filter(answered).length,
    },
    sentAt,
    submittedAt,
    message:
      'Hi Jamie Sample,\n\nTo help us with your request, please upload the following documents. You can securely upload your documents through your client portal.\n\nThank you,\nSam Staff\nLVP Accounting & Taxes',
    requestedBy: mockStaff.name,
    taxYear: 2025,
    expiresAt: null,
    allowMultipleFiles: true,
    maxFileSizeMb: 100,
    items,
    canSubmit: open && ready,
    activity: [
      { at: sentAt, kind: 'SENT', itemTitle: null, by: 'FIRM' },
      ...uploads.map((u) => ({
        at: u.at,
        kind: 'UPLOADED' as const,
        itemTitle: u.title,
        by: 'YOU' as const,
      })),
      ...(submittedAt
        ? [{ at: submittedAt, kind: 'SUBMITTED' as const, itemTitle: null, by: 'YOU' as const }]
        : []),
    ],
  };
}

/** The Payroll mock's Green Leaf Café LLC (mocks/payroll-base.ts, client 1) and its payroll service. */
const GREEN_LEAF = '0199c0f0-1d00-7000-8000-000000000001';
const GREEN_LEAF_PAYROLL = '0199c0f0-1e00-7000-8000-000000000001';

/**
 * Review 2 (Payroll F02): a payroll request of Green Leaf Café that the client answered from the
 * portal, so the Payroll workspace's file names the request it answered. Kept out of
 * documentFixtures(), which other mocks read as the portal client's own files.
 */
function payrollRequestFixture(f: Readonly<Fixtures>): {
  document: FirmDocument;
  request: FirmDocumentRequest;
} {
  const service = { id: GREEN_LEAF_PAYROLL, title: 'Payroll' };
  const document: FirmDocument = {
    ...structuredClone(f.documents[0]!),
    id: docId(90),
    clientId: GREEN_LEAF,
    service,
    category: null,
    requestId: requestId(90),
    direction: 'CLIENT_TO_FIRM',
    fileName: 'Fake_Q4_Payroll_Register.pdf',
    taxYear: null,
    scanStatus: 'CLEAN',
    uploadedBy: { name: 'Green Leaf Café LLC', byClient: true },
    createdAt: at(24),
  };
  const request: FirmDocumentRequest = {
    ...structuredClone(f.requests[1]!),
    id: requestId(90),
    clientId: GREEN_LEAF,
    service,
    category: null,
    title: 'Fake Q4 payroll register',
    taxYear: null,
    taxReturn: null,
    instructions: null,
    dueOn: '2026-12-15',
    status: 'SUBMITTED',
    statusNote: null,
    documents: [{ id: document.id, fileName: document.fileName, createdAt: document.createdAt }],
    createdAt: at(20),
  };
  return { document, request };
}

/**
 * Bookkeeping Review 3 (firm document preview): a statement on the first bookkeeping client's
 * engagement (the bookkeeping mock's ids), so its Overview lists a recent document whose View
 * opens the preview. Kept out of documentFixtures(), as the payroll file is.
 */
function bookkeepingDocumentFixture(f: Readonly<Fixtures>): FirmDocument {
  return {
    ...structuredClone(f.documents[0]!),
    id: docId(91),
    clientId: '0199c0f0-b050-7000-8000-000000000001',
    service: { id: '0199c0f0-b400-7000-8000-000000000001', title: 'Bookkeeping' },
    category: null,
    requestId: null,
    direction: 'CLIENT_TO_FIRM',
    fileName: 'Fake_Bank_Statement_November.pdf',
    taxYear: null,
    scanStatus: 'CLEAN',
    uploadedBy: { name: 'Mock client', byClient: true },
    createdAt: at(5),
  };
}

/**
 * Client Portal Review 3 R08: a spec's switch for a client with more uploads than one page of My
 * Documents holds (sessionStorage 'firmivra-mock:portal-documents' = 'many'): twelve older
 * synthetic uploads of client 1, so a shared file's link can name one past the first page.
 * R02: = 'shared' adds six older files the firm shared instead, so Business lists more than its
 * first five and shows "Show all". R05: = 'shared-many' adds 101 of them, more than one request
 * returns; only the oldest is for tax year 2019.
 */
function morePortalDocuments(f: Readonly<Fixtures>): FirmDocument[] {
  let mode: string | null;
  try {
    mode = sessionStorage.getItem('firmivra-mock:portal-documents');
  } catch {
    return [];
  }
  if (mode === 'shared') {
    return Array.from({ length: 6 }, (_, i) => ({
      ...structuredClone(f.documents.find((d) => d.direction === 'FIRM_TO_CLIENT')!),
      id: docId(80 + i),
      requestId: null,
      fileName: `Fake_Shared_Letter_${String(i + 1).padStart(2, '0')}.pdf`,
      scanStatus: 'CLEAN' as const,
      createdAt: `2026-07-${String(i + 1).padStart(2, '0')}T15:00:00.000Z`,
    }));
  }
  if (mode === 'shared-many') {
    return Array.from({ length: 101 }, (_, i) => ({
      ...structuredClone(f.documents.find((d) => d.direction === 'FIRM_TO_CLIENT')!),
      id: docId(300 + i),
      requestId: null,
      fileName: `Fake_Shared_Notice_${String(i + 1).padStart(3, '0')}.pdf`,
      taxYear: i === 0 ? 2019 : 2020,
      scanStatus: 'CLEAN' as const,
      createdAt: new Date(Date.UTC(2020, 0, 1 + i, 15)).toISOString(),
    }));
  }
  if (mode !== 'many') return [];
  return Array.from({ length: 12 }, (_, i) => ({
    ...structuredClone(f.documents[0]!),
    id: docId(60 + i),
    requestId: null,
    fileName: `Fake_Older_Receipt_${String(i + 1).padStart(2, '0')}.pdf`,
    createdAt: `2026-08-${String(i + 1).padStart(2, '0')}T15:00:00.000Z`,
  }));
}

/**
 * Bookkeeping Review 3 (Flow-N13): Davis Consulting's three open requests on its bookkeeping
 * engagement (the bookkeeping mock's ids; its workspace says "3 requested"), one of them sent
 * back, so the workspace lists what is outstanding and the Documents tab counts them.
 */
function bookkeepingRequestFixtures(f: Readonly<Fixtures>): FirmDocumentRequest[] {
  const service = { id: '0199c0f0-b400-7000-8000-000000000003', title: 'Bookkeeping' };
  const rows: [number, string, string, FirmDocumentRequest['status']][] = [
    [92, 'Fake December bank statement', '2026-12-20', 'REQUESTED'],
    [93, 'Fake December credit card statement', '2026-12-22', 'REQUESTED'],
    [94, 'Fake November loan statement', '2026-12-10', 'REJECTED'],
  ];
  return rows.map(([n, title, dueOn, status]) => ({
    ...structuredClone(f.requests[0]!),
    id: requestId(n),
    clientId: '0199c0f0-b050-7000-8000-000000000003',
    service,
    category: null,
    title,
    taxYear: null,
    taxReturn: null,
    instructions: null,
    dueOn,
    status,
    statusNote: status === 'REJECTED' ? 'Fake note: the file was the wrong month.' : null,
    documents: [],
    createdAt: at(10),
  }));
}

/** In-memory state shared by one mock client: documents, requests and pending uploads. */
function store() {
  const f = documentFixtures();
  const payroll = payrollRequestFixture(f);
  let documents = [
    ...structuredClone(f.documents),
    payroll.document,
    bookkeepingDocumentFixture(f),
    ...morePortalDocuments(f),
  ];
  let requests = [
    ...structuredClone(f.requests),
    payroll.request,
    ...bookkeepingRequestFixtures(f),
  ];
  const categories = structuredClone(f.categories);
  const pending = new Map<string, { clientId: string; body: Record<string, unknown> }>();
  /** When each new upload's scan finishes (a few seconds after it was stored). */
  const readyAt = new Map<string, number>();
  let next = 100;
  /** When the client submitted the portal packet (null: still open). */
  let packetSubmittedAt: string | null = null;
  const scanOf = (d: FirmDocument): FirmDocument['scanStatus'] =>
    d.scanStatus === 'PENDING' && (readyAt.get(d.id) ?? Infinity) <= Date.now()
      ? 'CLEAN'
      : d.scanStatus;
  const view = (d: FirmDocument): FirmDocument => structuredClone({ ...d, scanStatus: scanOf(d) });

  return {
    get documents() {
      return documents;
    },
    get requests() {
      return requests;
    },
    get packetSubmittedAt() {
      return packetSubmittedAt;
    },
    submitPacket: () => {
      packetSubmittedAt ??= now();
    },
    categories,
    scanOf,
    view,
    engagement: (clientId: string, serviceId: string): Engagement | undefined =>
      engagementFixtures().find((e) => e.id === serviceId && e.clientId === clientId) ??
      (serviceEngagement(clientId, serviceId) as Engagement | undefined) ??
      portalAdvisory(clientId, serviceId),
    /**
     * The service, category and request an upload or a request names: every 404 (not this
     * client's or firm's) before any 409, as in the API.
     */
    target: (
      clientId: string,
      ids: { serviceId: string; categoryId?: string | null; requestId?: string | null },
    ) => {
      // SH3: or a Payroll or Bookkeeping mock client's engagement (mocks/service-engagements.ts).
      const e =
        engagementFixtures().find((x) => x.id === ids.serviceId && x.clientId === clientId) ??
        (serviceEngagement(clientId, ids.serviceId) as Engagement | undefined) ??
        portalAdvisory(clientId, ids.serviceId);
      const c = ids.categoryId ? categories.find((x) => x.id === ids.categoryId) : null;
      // An item of the portal packet (its service and client), open until the packet is submitted.
      const packetItem =
        !!ids.requestId &&
        isPortalPacketItem(ids.requestId) &&
        engagementFixtures()[0]?.clientId === clientId;
      const r =
        ids.requestId && !packetItem
          ? requests.find((x) => x.id === ids.requestId && x.clientId === clientId)
          : null;
      if (!e || c === undefined || r === undefined) throw notFound();
      if (e.status !== 'ACTIVE') throw fail(409, 'NO_OPEN_SERVICE', 'This service is not open');
      if (packetItem && (e.id !== engagementFixtures()[0]!.id || packetSubmittedAt)) {
        throw fail(409, 'REQUEST_CLOSED', 'This request is no longer open');
      }
      // As the API (R07): a request takes a file while open, and once SUBMITTED as a replacement.
      if (r && (r.service.id !== e.id || (!isOpen(r) && r.status !== 'SUBMITTED'))) {
        throw fail(409, 'REQUEST_CLOSED', 'This request is no longer open');
      }
      if (c?.archivedAt) throw fail(409, 'CATEGORY_ARCHIVED', 'This category is archived');
      return { engagement: e, category: c ? { id: c.id, name: c.name } : null };
    },
    categoryRef: (id: string | null | undefined) => {
      const c = id ? categories.find((x) => x.id === id) : undefined;
      return c ? { id: c.id, name: c.name } : null;
    },
    ticket: (
      clientId: string,
      body: Record<string, unknown> & { contentType: string; sizeBytes: number },
    ): UploadTicket => {
      const n = next++;
      pending.set(`mock-upload-${n}`, { clientId, body });
      return mockUploadTicket({
        uploadToken: `mock-upload-${n}`,
        url: `mock:upload/${n}`,
        sizeBytes: body.sizeBytes,
        headers: { 'content-type': body.contentType },
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      });
    },
    /**
     * Step 3: the pending upload becomes a document (scan running); its request is answered. An
     * Excel or Word file the API would refuse is not saved (the upload is used up either way).
     */
    confirm: (
      token: string,
      make: (p: { clientId: string; body: Record<string, unknown> }, id: string) => FirmDocument,
    ) => {
      const p = pending.get(token);
      if (!p) throw fail(410, 'UPLOAD_EXPIRED', 'This upload has expired. Please try again.');
      pending.delete(token);
      checkOfficeFile(p.body);
      const d = make(p, docId(next++));
      readyAt.set(d.id, Date.now() + SCAN_MS);
      documents = [d, ...documents];
      if (d.requestId) {
        requests = requests.map((r) =>
          r.id === d.requestId
            ? {
                ...r,
                status: 'SUBMITTED',
                statusNote: null,
                documents: [
                  { id: d.id, fileName: d.fileName, createdAt: d.createdAt },
                  ...r.documents,
                ],
              }
            : r,
        );
      }
      return d;
    },
    addRequest: (r: Omit<FirmDocumentRequest, 'id'>) => {
      const added = { ...r, id: requestId(next++) };
      requests = [added, ...requests];
      return structuredClone(added);
    },
    replaceRequest: (r: FirmDocumentRequest) => {
      requests = requests.map((x) => (x.id === r.id ? r : x));
      return structuredClone(r);
    },
    /**
     * A link for a CLEAN file, else 409. The firm's FILE_BLOCKED names the scan result; the
     * portal's says only that the file couldn't be checked, and who sends it again.
     */
    download: (d: FirmDocument, side: 'firm' | 'portal') => {
      const scan = scanOf(d);
      if (scan === 'PENDING') throw fail(409, 'SCAN_PENDING', 'The file is still being checked');
      if (scan !== 'CLEAN') {
        const firm =
          scan === 'INFECTED'
            ? 'This file failed the malware scan'
            : "This file couldn't be scanned";
        const portal = PORTAL_BLOCKED_TEXT[sourceOf(d)];
        throw fail(409, 'FILE_BLOCKED', side === 'portal' ? portal : firm);
      }
      return {
        url: `data:text/plain;charset=utf-8,${encodeURIComponent(`Mock file: ${d.fileName}`)}`,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      };
    },
  };
}

/**
 * An in-memory `api.documents` (firm). `role: 'STAFF'` is Sam Staff: only the clients assigned to
 * them exist (as in the clients mock). Only client 1 has documents.
 */
/** Advisory B12: a spec's switch for a firm with no document categories yet. */
function noCategories(): boolean {
  try {
    return sessionStorage.getItem('firmivra-mock:document-categories') === 'none';
  } catch {
    return false;
  }
}

/** The firm documents mock's files, for a mock that links one of them (a tax return's Documents). */
let firmStore: ReturnType<typeof store> | undefined;

/**
 * A firm document as the documents mock holds it now (its scan settled), or undefined: the tax
 * return mock names and scans a linked file from here, as the API reads it from the document.
 */
export function mockFirmDocument(id: string): FirmDocument | undefined {
  const d = firmStore?.documents.find((x) => x.id === id);
  return d ? firmStore!.view(d) : undefined;
}

/** R09: the files the client uploaded for a tax return, as the return's Documents lists them. */
export function mockClientUploadsFor(taxReturnId: string): FirmDocument[] {
  if (!firmStore) return [];
  return firmStore.documents
    .filter((d) => d.taxReturn?.id === taxReturnId && d.direction === 'CLIENT_TO_FIRM')
    .map((d) => firmStore!.view(d));
}

/**
 * Payroll Review 3 Flow-N8: a report PDF the payroll mock generated, filed in the client's
 * documents for the firm only (INTERNAL), as the API files it. Null when documents aren't mocked.
 */
let generated = 0;
export function addMockGeneratedDocument(input: {
  clientId: string;
  serviceId: string;
  fileName: string;
}): string | null {
  if (!firmStore) return null;
  generated += 1;
  const id = `0199b6a6-9d80-7000-8000-${String(generated).padStart(12, '0')}`;
  firmStore.documents.unshift({
    ...structuredClone(firmStore.documents[0]!),
    id,
    clientId: input.clientId,
    service: { id: input.serviceId, title: 'Payroll' },
    category: null,
    requestId: null,
    direction: 'INTERNAL',
    fileName: input.fileName,
    contentType: 'application/pdf',
    sizeBytes: 48_213,
    taxYear: null,
    scanStatus: 'CLEAN',
    uploadedBy: { name: 'You', byClient: false },
    createdAt: new Date().toISOString(),
  });
  return id;
}

/** Flow-N8: Publish Report to Client shares the report's file with the client. */
export function shareMockGeneratedDocument(id: string): void {
  const d = firmStore?.documents.find((x) => x.id === id);
  if (d && d.direction === 'INTERNAL') d.direction = 'FIRM_TO_CLIENT';
}

export function createDocumentsMock(options: { role?: MockFirmRole } = {}): DocumentsClient {
  const s = store();
  firmStore = s;
  const reachable = (clientId: string) => {
    if (serviceMockClient(clientId)) return clientId;
    const c = clientFixtures().find((x) => x.id === clientId);
    if (!c || (options.role === 'STAFF' && c.assignedTo?.userId !== mockStaff.userId)) {
      throw notFound();
    }
    return c.id;
  };
  const visible = (d: FirmDocument) => {
    reachable(d.clientId);
    return d;
  };
  const findDoc = (id: string) => {
    const d = s.documents.find((x) => x.id === parseInput(DocumentId, id));
    if (!d) throw notFound();
    return visible(d);
  };
  const findRequest = (id: string) => {
    const r = s.requests.find((x) => x.id === parseInput(DocumentRequestId, id));
    if (!r) throw notFound();
    reachable(r.clientId);
    return r;
  };
  const decide = (id: string, change: Partial<FirmDocumentRequest>) => {
    const r = findRequest(id);
    if (r.status === 'ACCEPTED' || r.status === 'CANCELLED') {
      throw fail(409, 'REQUEST_CLOSED', 'This request is closed');
    }
    if (change.status !== 'CANCELLED' && r.status !== 'SUBMITTED') {
      throw fail(409, 'NOTHING_SUBMITTED', 'Nothing new has been uploaded for this request');
    }
    if (change.status === 'ACCEPTED') {
      // Only a clean newest file is accepted (a blocked one puts the request back to REQUESTED).
      const newest = s.documents.find((d) => d.id === r.documents[0]?.id);
      const scan = newest && s.scanOf(newest);
      if (scan === 'PENDING') throw fail(409, 'SCAN_PENDING', 'The file is still being checked');
      if (scan !== 'CLEAN') {
        throw fail(409, 'NOTHING_SUBMITTED', 'Nothing new has been uploaded for this request');
      }
    }
    return s.replaceRequest({ ...r, ...change });
  };

  return {
    list: async (clientId, query = {}) => {
      await mockDelay();
      const q = parseInput(ListFirmDocumentsQuery, query);
      const docs = s.documents.filter((d) => d.clientId === reachable(clientId));
      const found = docs
        .filter((d) => !q.serviceId || d.service.id === q.serviceId)
        .filter((d) => !q.categoryId || d.category?.id === q.categoryId)
        .filter((d) => !q.taxYear || d.taxYear === q.taxYear)
        .filter((d) => !q.direction || d.direction === q.direction)
        .filter((d) => !q.search || d.fileName.toLowerCase().includes(q.search.toLowerCase()))
        .filter((d) => !q.uploadedFrom || d.createdAt.slice(0, 10) >= q.uploadedFrom)
        .filter((d) => !q.uploadedTo || d.createdAt.slice(0, 10) <= q.uploadedTo)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(s.view);
      return { ...page(found, q), years: yearsOf(docs) };
    },
    get: async (id) => {
      await mockDelay();
      return s.view(findDoc(id));
    },
    createUpload: async (clientId, body) => {
      await mockDelay();
      const b = parseInput(CreateFirmUploadRequest, body);
      s.target(reachable(clientId), b);
      checkDocumentSize(b.sizeBytes);
      return s.ticket(clientId, b);
    },
    confirmUpload: async (body) => {
      await mockDelay();
      const { uploadToken } = parseInput(ConfirmUploadRequest, body);
      const d = s.confirm(uploadToken, ({ clientId, body: raw }, id) => {
        const b = raw as ReturnType<typeof CreateFirmUploadRequest.parse>;
        const e = s.engagement(clientId, b.serviceId)!;
        return {
          id,
          clientId,
          service: { id: e.id, title: e.title },
          category: s.categoryRef(b.categoryId),
          requestId: null,
          direction: b.shareWithClient ? 'FIRM_TO_CLIENT' : 'INTERNAL',
          fileName: b.fileName,
          contentType: b.contentType,
          sizeBytes: b.sizeBytes,
          taxYear: b.taxYear ?? null,
          scanStatus: 'PENDING',
          uploadedBy: { name: mockStaff.name, byClient: false },
          createdAt: now(),
        };
      });
      return s.view(d);
    },
    download: async (id) => {
      await mockDelay();
      return s.download(findDoc(id), 'firm');
    },
    categories: async () => {
      await mockDelay();
      // A spec shows a firm with none (Advisory B12): sessionStorage 'firmivra-mock:document-categories' = 'none'.
      if (noCategories()) return [];
      return structuredClone(s.categories);
    },
    requests: async (clientId, query = {}) => {
      await mockDelay();
      const q = parseInput(ListDocumentRequestsQuery, query);
      return structuredClone(
        s.requests
          .filter((r) => r.clientId === reachable(clientId))
          .filter((r) => !q.status || r.status === q.status)
          .filter((r) => !q.serviceId || r.service.id === q.serviceId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      );
    },
    createRequest: async (clientId, body) => {
      await mockDelay();
      const b = parseInput(CreateDocumentRequestRequest, body);
      // As the API (TR-2): a request made from a return names only this client's return.
      if (b.taxReturnId && !taxReturnMockOf(clientId, b.taxReturnId)) throw notFound();
      const { engagement: e, category } = s.target(reachable(clientId), b);
      return s.addRequest({
        clientId,
        service: { id: e.id, title: e.title },
        category,
        title: b.title,
        instructions: b.instructions ?? null,
        dueOn: b.dueOn ?? null,
        status: 'REQUESTED',
        statusNote: null,
        ...(b.taxReturnId
          ? (taxReturnMockRef(b.taxReturnId) ?? { taxYear: null, taxReturn: null })
          : { taxYear: null, taxReturn: null }),
        documents: [],
        requestedBy: mockStaff,
        createdAt: now(),
        resolvedAt: null,
      });
    },
    acceptRequest: async (id) => {
      await mockDelay();
      return decide(id, { status: 'ACCEPTED', resolvedAt: now() });
    },
    rejectRequest: async (id, body) => {
      await mockDelay();
      const { reason } = parseInput(RejectDocumentRequestRequest, body);
      return decide(id, { status: 'REJECTED', statusNote: reason });
    },
    cancelRequest: async (id) => {
      await mockDelay();
      return decide(id, { status: 'CANCELLED', resolvedAt: now() });
    },
  };
}

let myMocks: Map<string, MyDocumentsClient> | undefined;

/**
 * `api.myDocuments(slug)` in mock mode: one mock per firm, so an upload's three steps (and what
 * it saved) reach the same mock however often the page calls `api.myDocuments(slug)`.
 */
export function myDocumentsMock(firmSlug: string): MyDocumentsClient {
  myMocks ??= new Map();
  const slug = firmSlug.toLowerCase();
  let mock = myMocks.get(slug);
  if (!mock) {
    mock = createMyDocumentsMock();
    myMocks.set(slug, mock);
  }
  return mock;
}

/** CP-5d: the custom tab each portal upload came through (the store's rows don't carry it). */
let tabOfDocumentMap: Map<string, string> | null = null;
const tabOfDocument = () => (tabOfDocumentMap ??= new Map());

/** A custom document tab the mock client sees, or the API's 404. */
function documentTab(tabId: string) {
  const tab = mockMyCustomTabs().find((t) => t.id === tabId);
  if (!tab || tab.module !== 'DOCUMENTS') throw notFound();
}

/** An in-memory `api.myDocuments(slug)` for the signed-in portal client (client 1). */
export function createMyDocumentsMock(): MyDocumentsClient {
  const s = store();
  const me = firstClientId;
  /** R09: the client's returns as an upload may name them ("2025 1040 Return"), newest first. */
  const myReturns = () =>
    taxReturnFixtures()
      .filter((r) => r.clientId === me)
      .toSorted((a, b) => b.taxYear - a.taxYear || (a.quarter ?? 0) - (b.quarter ?? 0))
      .map((r) => ({
        id: r.id,
        taxYear: r.taxYear,
        label: `${r.taxYear} ${r.formType ?? 'Tax'} Return${r.quarter ? ` Q${r.quarter}` : ''}`,
      }));
  // The client never learns which: BLOCKED shows as "couldn't be checked" (PORTAL_BLOCKED_TEXT).
  const STATUS = {
    PENDING: 'CHECKING',
    CLEAN: 'READY',
    INFECTED: 'BLOCKED',
    FAILED: 'BLOCKED',
  } as const;
  // Never INTERNAL, never another client's, never one the firm trashed or archived (as the API).
  const mine = () =>
    s.documents.filter((d) => d.clientId === me && d.direction !== 'INTERNAL' && !isRemoved(d.id));
  const toMine = (d: FirmDocument): MyDocument => ({
    id: d.id,
    source: sourceOf(d),
    service: { ...d.service },
    category: d.category && { ...d.category },
    requestId: d.requestId,
    fileName: d.fileName,
    contentType: d.contentType,
    sizeBytes: d.sizeBytes,
    taxYear: d.taxYear,
    status: STATUS[s.scanOf(d)],
    // The household login's name on its own uploads; never a staff name (the firm's files).
    uploadedBy: sourceOf(d) === 'MINE' && d.uploadedBy ? { name: d.uploadedBy.name } : null,
    uploadedAt: d.createdAt,
    taxReturn: d.taxReturn ?? null,
    // R20: as the API, a firm's file shared to view only (`fv-mock-view-only`).
    viewOnly: sourceOf(d) === 'FIRM' && mockViewOnly(d.fileName),
  });
  const findMine = (id: string) => {
    const d = mine().find((x) => x.id === parseInput(DocumentId, id));
    if (!d) throw notFound();
    return d;
  };
  const myRequests = () => s.requests.filter((r) => r.clientId === me && r.status !== 'CANCELLED');
  // The portal packet as it stands: its items' uploads (newest first) and whether it was submitted.
  const packetNow = () =>
    portalPacket(
      (itemId) =>
        mine()
          .filter((d) => d.requestId === itemId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toMine),
      s.packetSubmittedAt,
    );
  // As the API (Client Portal Review 3 R01): the request list keeps the cancelled ones too.
  const myListedRequests = () => s.requests.filter((r) => r.clientId === me);

  return {
    list: async (query = {}) => {
      await mockDelay();
      const q = parseInput(ListMyDocumentsQuery, query);
      if (q.portalTabId) documentTab(q.portalTabId);
      const docs = mine()
        .filter((d) => (q.source === 'MINE') === (d.direction === 'CLIENT_TO_FIRM'))
        .filter((d) => !q.portalTabId || tabOfDocument().get(d.id) === q.portalTabId);
      const found = docs
        .filter((d) => !q.categoryId || d.category?.id === q.categoryId)
        .filter((d) => !q.taxYear || d.taxYear === q.taxYear)
        .filter((d) => !q.search || d.fileName.toLowerCase().includes(q.search.toLowerCase()))
        .sort((a, b) =>
          q.sort === 'name'
            ? a.fileName.localeCompare(b.fileName)
            : b.createdAt.localeCompare(a.createdAt),
        )
        .map(toMine);
      return { ...page(found, q), years: yearsOf(docs) };
    },
    get: async (id) => {
      await mockDelay();
      return toMine(findMine(id));
    },
    uploadTargets: async () => {
      await mockDelay();
      const open = [
        ...engagementFixtures().filter((e) => e.clientId === me && e.status === 'ACTIVE'),
        portalAdvisory(me, PORTAL_ADVISORY_ID)!,
      ];
      const target = (e: Engagement) => ({
        serviceId: e.id,
        title: e.title,
        taxYear: e.taxYear,
        openRequests: myRequests()
          .filter((r) => r.service.id === e.id && isOpen(r))
          .map((r) => ({ id: r.id, title: r.title, dueOn: r.dueOn })),
      });
      const isTax = (e: Engagement) =>
        (TAX_SERVICE_KINDS as readonly string[]).includes(e.service.kind);
      return {
        tax: open.filter(isTax).map(target),
        business: open.filter((e) => !isTax(e)).map(target),
        // BA-04: the Business Development services, as the API lists them.
        advisory: open.filter((e) => e.service.kind === 'BUSINESS_DEVELOPMENT').map(target),
        maxFileSizeMb: documentLimitMb,
        // R09: the client's own returns, newest year first, as the API lists them.
        taxReturns: myReturns().map((r) => ({ id: r.id, label: r.label, taxYear: r.taxYear })),
      };
    },
    createUpload: async (body) => {
      await mockDelay();
      const b = parseInput(CreateMyUploadRequest, body);
      if (b.portalTabId) documentTab(b.portalTabId);
      s.target(me, b);
      // R09: only one of the client's own returns (404, as the API).
      if (b.taxReturnId && !myReturns().some((r) => r.id === b.taxReturnId)) throw notFound();
      checkDocumentSize(b.sizeBytes);
      return s.ticket(me, b);
    },
    confirmUpload: async (body) => {
      await mockDelay();
      const { uploadToken } = parseInput(ConfirmUploadRequest, body);
      const d = s.confirm(uploadToken, ({ body: raw }, id) => {
        const b = raw as ReturnType<typeof CreateMyUploadRequest.parse>;
        const e = s.engagement(me, b.serviceId)!;
        if (b.portalTabId) tabOfDocument().set(id, b.portalTabId);
        const picked = myReturns().find((r) => r.id === b.taxReturnId);
        return {
          id,
          clientId: me,
          service: { id: e.id, title: e.title },
          category: s.categoryRef(b.categoryId),
          requestId: b.requestId ?? null,
          direction: 'CLIENT_TO_FIRM',
          fileName: b.fileName,
          contentType: b.contentType,
          sizeBytes: b.sizeBytes,
          taxYear: picked?.taxYear ?? b.taxYear ?? e.taxYear,
          scanStatus: 'PENDING',
          uploadedBy: { name: 'Jamie Sample', byClient: true },
          createdAt: now(),
          taxReturn: picked ? { id: picked.id, label: picked.label } : null,
        };
      });
      return toMine(d);
    },
    download: async (id) => {
      await mockDelay();
      const d = findMine(id);
      // R20: as the API, a file shared to view only is never downloaded.
      if (sourceOf(d) === 'FIRM' && mockViewOnly(d.fileName)) {
        throw fail(403, 'VIEW_ONLY', DOCUMENT_ERRORS.VIEW_ONLY);
      }
      return s.download(d, 'portal');
    },
    view: async (id) => {
      await mockDelay();
      return s.download(findMine(id), 'portal');
    },
    categories: async () => {
      await mockDelay();
      return s.categories.filter((c) => !c.archivedAt).map((c) => ({ id: c.id, name: c.name }));
    },
    requests: async () => {
      await mockDelay();
      // As the API: the items of a sent packet are listed too, each naming its packet (the
      // portal shows them as their packet; a link to one opens the packet's page).
      const packet = packetNow();
      const packetItems = packet.items.map((i) => ({
        id: i.id,
        service: { ...packet.service },
        category: i.category,
        title: i.title,
        instructions: i.instructions,
        dueOn: packet.dueOn,
        status: i.status,
        statusNote: i.statusNote,
        taxYear: packet.taxYear,
        taxReturn: null,
        packet: { id: packet.id, reference: packet.reference, title: packet.title },
      }));
      const standalone = myListedRequests()
        .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)))
        .map(
          ({
            id,
            service,
            category,
            title,
            instructions,
            dueOn,
            status,
            statusNote,
            taxYear,
            taxReturn,
          }) =>
            structuredClone({
              id,
              service,
              category,
              title,
              instructions,
              dueOn,
              status,
              statusNote,
              taxYear: taxYear ?? null,
              taxReturn: taxReturn ?? null,
              packet: null,
            }),
        );
      // Open ones first (the packet's items are open), as the API orders them.
      return [...standalone, ...packetItems].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)));
    },
    // One synthetic request packet with the firm's message (R56): the list and its page.
    packets: async () => {
      await mockDelay();
      // The row's fields only (zod drops the page's).
      return [MyRequestPacketRow.parse(packetNow())];
    },
    packet: async (id) => {
      await mockDelay();
      parseInput(MyRequestPacketId, id);
      if (id !== PORTAL_PACKET_ID) throw notFound();
      return { ...packetNow(), maxFileSizeMb: documentLimitMb };
    },
    submitPacket: async (id) => {
      await mockDelay();
      parseInput(MyRequestPacketId, id);
      if (id !== PORTAL_PACKET_ID) throw notFound();
      // As the API: only an open packet with every required item answered.
      const p = packetNow();
      if (p.status !== 'OPEN') throw fail(409, 'PACKET_CLOSED', 'This request is closed');
      if (!p.canSubmit) {
        throw fail(409, 'PACKET_INCOMPLETE', 'Upload every required item first');
      }
      s.submitPacket();
      return { ...packetNow(), maxFileSizeMb: documentLimitMb };
    },
    notAvailable: async (id, body) => {
      await mockDelay();
      const key = parseInput(DocumentRequestId, id);
      const { reason } = parseInput(NotAvailableRequest, body);
      const r = myRequests().find((x) => x.id === key);
      if (!r) throw notFound();
      if (!isOpen(r)) throw fail(409, 'REQUEST_CLOSED', 'This request is closed');
      const {
        clientId: _c,
        documents: _d,
        requestedBy: _b,
        createdAt: _a,
        resolvedAt: _r,
        ...rest
      } = s.replaceRequest({ ...r, status: 'NOT_AVAILABLE', statusNote: reason });
      return rest;
    },
  };
}
