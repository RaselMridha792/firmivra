import {
  type AdminIntegrationRequestDetail,
  type AdminIntegrationRequestEvent,
  type AdminIntegrationRequestRow,
  ApiRequestError,
  integrationRequestReference,
  type IntegrationRequestStatus,
  isIntegrationRequestNoticeStatus,
  ListAdminIntegrationRequestsQuery,
  type ListAdminIntegrationRequestsResponse,
  UpdateAdminIntegrationRequest,
} from '@firmivra/types';
import { mockDelay } from '../lib/mock';
import { INTEGRATIONS_ADMIN, integrationsUuid } from './admin-integrations-data';

/**
 * Integrations Review 3 (R07, B02, O13): `api.adminIntegrations`' Integration Requests in mock mode,
 * the contract (packages/types/src/admin-integrations/requests.ts) over a small store of firms'
 * requests. The firms are the Integrations mock's own (admin-integrations-data.ts, block 1a0b), so
 * the firm filter's choices match. Like the API, only a change to Available or Declined tells the
 * requester; the mock answers the decision at once (the API's notice job takes up to a minute), so
 * the history shows the notice, or why none went out, right after Save. Synthetic data only.
 */

interface StoredRequest {
  id: string;
  firm: { id: string; name: string };
  providerName: string;
  websiteUrl: string | null;
  category: string | null;
  connectTo: string;
  businessReason: string | null;
  status: IntegrationRequestStatus;
  internalNote: string | null;
  statusChangedAt: string | null;
  createdAt: string;
  requester: { userId: string; name: string; email: string; active: boolean };
  history: AdminIntegrationRequestEvent[];
}

const DAY_MS = 86_400_000;
const FIRMS = [
  { id: integrationsUuid('1a0b', 1), name: 'Sample Tax Partners' },
  { id: integrationsUuid('1a0b', 2), name: 'Example Bookkeeping Co' },
  { id: integrationsUuid('1a0b', 3), name: 'Sample Ledger Group' },
  { id: integrationsUuid('1a0b', 4), name: 'Example CPA Studio' },
] as const;
const person = (n: number, name: string, active = true) => ({
  userId: `0199d1a0-1a0e-7000-8000-${String(n).padStart(12, '0')}`,
  name,
  email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.test`,
  active,
});

let store: StoredRequest[] | null = null;
let seq = 0;

function event(
  kind: AdminIntegrationRequestEvent['kind'],
  at: string,
  actor: string,
  extra: Partial<AdminIntegrationRequestEvent> = {},
): AdminIntegrationRequestEvent {
  seq += 1;
  return {
    id: `0199d1a0-1a0f-7000-8000-${String(seq).padStart(12, '0')}`,
    at,
    kind,
    actor,
    from: null,
    to: null,
    recipient: null,
    channel: null,
    reason: null,
    ...extra,
  };
}

function seed(): StoredRequest[] {
  const now = Date.now();
  const ago = (days: number) => new Date(now - days * DAY_MS).toISOString();
  const rows: Omit<StoredRequest, 'history'>[] = [
    {
      // The reference in Octavia's B02 row.
      id: '01a1e79c-4d2b-7c10-8a11-000000000001',
      firm: FIRMS[0],
      providerName: 'Gusto',
      websiteUrl: 'https://gusto.example.test',
      category: 'PAYROLL',
      connectTo: 'Payroll runs and employee records',
      businessReason: 'We run payroll for most of our clients in it.',
      status: 'NEW',
      internalNote: null,
      statusChangedAt: null,
      createdAt: ago(1),
      requester: person(1, 'Riley Sample'),
    },
    {
      id: '019b2c3d-5e6f-7a10-8b22-000000000002',
      firm: FIRMS[1],
      providerName: 'Karbon',
      websiteUrl: 'https://karbon.example.test',
      category: 'PRACTICE_MANAGEMENT',
      connectTo: 'Work items and client contacts',
      businessReason: null,
      status: 'REVIEWING',
      internalNote: 'Checking their partner API terms.',
      statusChangedAt: ago(3),
      createdAt: ago(5),
      requester: person(2, 'Jordan Example'),
    },
    {
      id: '019a8f12-3b4c-7d10-9c33-000000000003',
      firm: FIRMS[2],
      providerName: 'Canopy',
      websiteUrl: null,
      category: null,
      connectTo: 'Client documents and tax notices',
      businessReason: 'Our team uses it for IRS notices.',
      status: 'PLANNED',
      internalNote: null,
      statusChangedAt: ago(6),
      createdAt: ago(9),
      requester: person(3, 'Casey Sample'),
    },
    {
      id: '0199e4a7-8c9d-7e10-aa44-000000000004',
      firm: FIRMS[0],
      providerName: 'Ignition',
      websiteUrl: 'https://ignition.example.test',
      category: 'BILLING',
      connectTo: 'Proposals and engagement letters',
      businessReason: null,
      status: 'IN_DEVELOPMENT',
      internalNote: null,
      statusChangedAt: ago(10),
      createdAt: ago(14),
      requester: person(4, 'Morgan Former', false),
    },
    {
      id: '01986b5e-1f2a-7b10-bb55-000000000005',
      firm: FIRMS[3],
      providerName: 'Xero',
      websiteUrl: 'https://xero.example.test',
      category: 'ACCOUNTING',
      connectTo: 'Ledgers and invoices',
      businessReason: 'Several of our clients keep their books in Xero.',
      status: 'AVAILABLE',
      internalNote: 'Shipped in the November release.',
      statusChangedAt: ago(20),
      createdAt: ago(40),
      requester: person(5, 'Taylor Example'),
    },
  ];
  return rows.map((r) => {
    const history = [
      event('SUBMITTED', r.createdAt, r.requester.name, { to: 'NEW' }),
      ...(r.status !== 'NEW' && r.statusChangedAt
        ? [
            event('STATUS_CHANGED', r.statusChangedAt, INTEGRATIONS_ADMIN.name, {
              from: 'NEW',
              to: r.status,
            }),
          ]
        : []),
      ...(r.status === 'AVAILABLE' && r.statusChangedAt
        ? [
            event('NOTICE_SENT', r.statusChangedAt, 'Firmivra platform', {
              to: 'AVAILABLE',
              recipient: { userId: r.requester.userId, name: r.requester.name },
              channel: 'IN_APP',
            }),
          ]
        : []),
    ];
    return { ...r, history };
  });
}

const db = () => (store ??= seed());
const invalid = (message: string) => new ApiRequestError(400, 'VALIDATION_FAILED', message);
const notFound = () => new ApiRequestError(404, 'NOT_FOUND', 'Not found');

function find(id: string): StoredRequest {
  const found = db().find((r) => r.id === id);
  if (!found) throw notFound();
  return found;
}

function rowOf(r: StoredRequest): AdminIntegrationRequestRow {
  return {
    id: r.id,
    reference: integrationRequestReference(r.id),
    firm: r.firm,
    providerName: r.providerName,
    category: r.category,
    requestedBy: { userId: r.requester.userId, name: r.requester.name, email: r.requester.email },
    status: r.status,
    statusChangedAt: r.statusChangedAt,
    createdAt: r.createdAt,
  };
}

function detailOf(r: StoredRequest): AdminIntegrationRequestDetail {
  return {
    ...rowOf(r),
    websiteUrl: r.websiteUrl,
    connectTo: r.connectTo,
    businessReason: r.businessReason,
    internalNote: r.internalNote,
    noticePending: false,
    history: r.history.map((h) => ({ ...h })),
  };
}

/** The API's reference match: "IR-" and up to eight hex digits, eight bare, or the full id. */
function matchesReference(id: string, search: string): boolean {
  const value = search.trim().toLowerCase();
  if (value === id) return true;
  const match = /^(?:ir-?([0-9a-f]{1,8})|([0-9a-f]{8}))$/.exec(value);
  const hex = match?.[1] ?? match?.[2];
  return !!hex && id.replace(/-/g, '').startsWith(hex);
}

/** The decision's notice, answered at once: sent, or why not (the API's job, without the wait). */
/** As the platform's job: the requester while active, and the firm's Owner; nobody twice. */
const FIRM_OWNER = { userId: '0199b6e0-0000-7000-8000-0000000000f1', name: 'Olivia Owner' };
function noticesFor(r: StoredRequest, at: string): AdminIntegrationRequestEvent[] {
  const recipient = { userId: r.requester.userId, name: r.requester.name };
  const lastTold = r.history.findLast((h) => h.kind === 'NOTICE_SENT')?.to ?? null;
  const skipped = (reason: 'ALREADY_TOLD' | 'REQUESTER_INACTIVE') =>
    event('NOTICE_SKIPPED', at, 'Firmivra platform', { to: r.status, recipient, reason });
  const told = (who: typeof recipient) =>
    event('NOTICE_SENT', at, 'Firmivra platform', {
      to: r.status,
      recipient: who,
      channel: 'IN_APP',
    });
  if (lastTold === r.status) return [skipped('ALREADY_TOLD')];
  return r.requester.active
    ? [told(recipient), told(FIRM_OWNER)]
    : [told(FIRM_OWNER), skipped('REQUESTER_INACTIVE')];
}

export const adminIntegrationRequestsMock = {
  listRequests: async (query: unknown = {}): Promise<ListAdminIntegrationRequestsResponse> => {
    await mockDelay();
    const parsed = ListAdminIntegrationRequestsQuery.safeParse(query);
    if (!parsed.success) throw invalid('The filters are not valid');
    const q = parsed.data;
    const search = q.search?.trim().toLowerCase() ?? '';
    const rows = db()
      .filter((r) => !q.status || r.status === q.status)
      .filter((r) => !q.firm || r.firm.id === q.firm)
      .filter(
        (r) =>
          !search ||
          r.providerName.toLowerCase().includes(search) ||
          matchesReference(r.id, search),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = (q.page - 1) * q.pageSize;
    return {
      items: rows.slice(start, start + q.pageSize).map(rowOf),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  },

  getRequest: async (id: string): Promise<AdminIntegrationRequestDetail> => {
    await mockDelay();
    return detailOf(find(id));
  },

  updateRequest: async (id: string, body: unknown): Promise<AdminIntegrationRequestDetail> => {
    await mockDelay();
    const parsed = UpdateAdminIntegrationRequest.safeParse(body);
    if (!parsed.success) throw invalid('Change the status or the note');
    const r = find(id);
    const at = new Date().toISOString();
    const { status, internalNote } = parsed.data;
    if (status !== undefined && status !== r.status) {
      const from = r.status;
      r.status = status;
      r.statusChangedAt = at;
      r.history.push(event('STATUS_CHANGED', at, INTEGRATIONS_ADMIN.name, { from, to: status }));
      if (isIntegrationRequestNoticeStatus(status)) r.history.push(...noticesFor(r, at));
    }
    if (internalNote !== undefined && internalNote !== r.internalNote) {
      r.internalNote = internalNote;
      r.history.push(event('NOTE_CHANGED', at, INTEGRATIONS_ADMIN.name));
    }
    return detailOf(r);
  },
};
