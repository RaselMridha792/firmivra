import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { FirmSlug, OkResponse } from '../schemas.js';
import { ClientTags, SetClientTagsRequest } from '../tags/schemas.js';
import { ClientTimelinePage, ClientTimelineQuery } from './timeline.js';
import { ClientOffice, SetClientOfficeRequest } from './office.js';
import { ClientServiceList } from './services.js';
import {
  AddClientLinkRequest,
  ClientLink,
  ClientLinkList,
  UpdateClientLinkRequest,
} from './links.js';
import {
  ArchivePreview,
  ArchivePreviewRequest,
  BulkClientsRequest,
  BulkClientsResponse,
  ClientExportLink,
  ExportClientsRequest,
  ClientId,
  ClientProfile,
  ClientRecord,
  SetClientStatusRequest,
  ClientTaxYear,
  ClientTaxYearHistory,
  ClientTaxYearList,
  ClientOverviewSummary,
  ClientsSummary,
  CreateClientRequest,
  ListClientsQuery,
  ListClientsResponse,
  MyProfile,
  MyTaxYearList,
  RequestEmailChangeRequest,
  RequestNameChangeRequest,
  VerifyEmailChangeRequest,
  SetClientTaxYearRequest,
  TaxYear,
  UpdateClientProfileRequest,
  UpdateClientRequest,
  UpdateMyProfileRequest,
} from './schemas.js';
import { RevealedTaxId, RevealTaxIdRequest } from './tax-ids.js';

const BASE = '/business/clients';
/** A client's path. Exported for the engagements and tax-returns clients. */
export const clientPath = (id: string) => `${BASE}/${parseInput(ClientId, id)}`;
const year = (id: string, taxYear: number) =>
  `${clientPath(id)}/tax-years/${String(parseInput(TaxYear, taxYear))}`;
/** The signed-in client's portal base. Checked when called, so a bad slug rejects, never throws. */
export const portalMe = (firmSlug: string) => `/portal/${parseInput(FirmSlug, firmSlug)}/me`;

/**
 * `api.clients` (apps/web/src/lib/api.ts): the firm's clients. Owner and Admin see all; Staff see
 * and edit only their own (others are 404 NOT_FOUND, as is another firm's client). Archive,
 * restore and the assignee are Owner and Admin (403 FORBIDDEN). Bad input rejects with
 * ApiRequestError(400, 'VALIDATION_FAILED') before anything is sent, the same error the API gives.
 */
export function createClientsClient(request: ApiRequest) {
  return {
    /**
     * One page, newest first: pass `nextCursor` back as `cursor`, or ask for a numbered `page`;
     * `total` counts every match.
     */
    list: async (query: ListClientsQuery = {}): Promise<ListClientsResponse> =>
      request(ListClientsResponse, `${BASE}${toQuery(parseInput(ListClientsQuery, query))}`),
    /** The list's KPI cards and tab counts (Staff: their own clients). */
    summary: async (): Promise<ClientsSummary> => request(ClientsSummary, `${BASE}/summary`),
    /**
     * Owner and Admin: assign, archive or restore up to 100 clients; a client that cannot change is
     * skipped with its code and the rest still change.
     */
    bulk: async (body: BulkClientsRequest): Promise<BulkClientsResponse> =>
      request(BulkClientsResponse, `${BASE}/bulk`, {
        method: 'POST',
        body: parseInput(BulkClientsRequest, body),
      }),
    /** Owner and Admin: what archiving these clients would also pause. Changes nothing. */
    archivePreview: async (body: ArchivePreviewRequest): Promise<ArchivePreview> =>
      request(ArchivePreview, `${BASE}/archive-preview`, {
        method: 'POST',
        body: parseInput(ArchivePreviewRequest, body),
      }),
    get: async (id: string): Promise<ClientRecord> => request(ClientRecord, clientPath(id)),
    /** N8-12: the client's Overview summaries, each from the source its click-through lists. */
    overviewSummary: async (id: string): Promise<ClientOverviewSummary> =>
      request(ClientOverviewSummary, `${clientPath(id)}/summary`),
    /** The client's tags (tags/schemas.ts), by name. */
    tags: async (id: string): Promise<ClientTags> => request(ClientTags, `${clientPath(id)}/tags`),
    /** MSG-F16: the client's Activity timeline, newest first. */
    timeline: async (id: string, query: ClientTimelineQuery = {}): Promise<ClientTimelinePage> =>
      request(
        ClientTimelinePage,
        `${clientPath(id)}/timeline${toQuery(parseInput(ClientTimelineQuery, query))}`,
      ),
    /** E2 additions: the list's clients as a CSV link (Clients EXPORT; 403 otherwise). */
    exportList: async (body: ExportClientsRequest): Promise<ClientExportLink> =>
      request(ClientExportLink, '/business/clients/export', {
        method: 'POST',
        body: parseInput(ExportClientsRequest, body),
      }),
    /** E4: the client's services, with the module record that opens each (when permitted). */
    services: async (id: string): Promise<ClientServiceList['items']> =>
      (await request(ClientServiceList, `${clientPath(id)}/services`)).items,
    /** Clients Review 2 (G9): the profiles linked to this client, from either side. */
    links: async (id: string): Promise<ClientLink[]> =>
      (await request(ClientLinkList, `${clientPath(id)}/links`)).items,
    /** 409 ALREADY_LINKED, CLIENT_ARCHIVED; 400 SELF_LINK; 404 a client out of reach. */
    addLink: async (id: string, body: AddClientLinkRequest): Promise<ClientLink> =>
      request(ClientLink, `${clientPath(id)}/links`, {
        method: 'POST',
        body: parseInput(AddClientLinkRequest, body),
      }),
    updateLink: async (
      id: string,
      linkId: string,
      body: UpdateClientLinkRequest,
    ): Promise<ClientLink> =>
      request(ClientLink, `${clientPath(id)}/links/${parseInput(ClientId, linkId)}`, {
        method: 'PATCH',
        body: parseInput(UpdateClientLinkRequest, body),
      }),
    removeLink: async (id: string, linkId: string): Promise<OkResponse> =>
      request(OkResponse, `${clientPath(id)}/links/${parseInput(ClientId, linkId)}`, {
        method: 'DELETE',
      }),
    /** PRT-1: the client's local office and the locations it may be changed to. */
    office: async (id: string): Promise<ClientOffice> =>
      request(ClientOffice, `${clientPath(id)}/office`),
    /** Owner and Admin. 400 OFFICE_NOT_AVAILABLE for anything but an active location. */
    setOffice: async (id: string, body: SetClientOfficeRequest): Promise<ClientOffice> =>
      request(ClientOffice, `${clientPath(id)}/office`, {
        method: 'PUT',
        body: parseInput(SetClientOfficeRequest, body),
      }),
    /** Replace the client's tags. 400 UNKNOWN_TAG: a new name, for a member other than Owner or Admin. */
    setTags: async (id: string, body: SetClientTagsRequest): Promise<ClientTags> =>
      request(ClientTags, `${clientPath(id)}/tags`, {
        method: 'PUT',
        body: parseInput(SetClientTagsRequest, body),
      }),
    /** 409 DUPLICATE_EMAIL. Staff: the client is assigned to them. */
    create: async (body: CreateClientRequest): Promise<ClientRecord> =>
      request(ClientRecord, BASE, { method: 'POST', body: parseInput(CreateClientRequest, body) }),
    /** 409 DUPLICATE_EMAIL or CLIENT_ARCHIVED. */
    update: async (id: string, body: UpdateClientRequest): Promise<ClientRecord> =>
      request(ClientRecord, clientPath(id), {
        method: 'PATCH',
        body: parseInput(UpdateClientRequest, body),
      }),
    /** Owner and Admin. Hidden from the default list; never deleted. Repeating is harmless. */
    archive: async (id: string): Promise<ClientRecord> =>
      request(ClientRecord, `${clientPath(id)}/archive`, { method: 'POST', body: {} }),
    /** Owner and Admin. */
    restore: async (id: string): Promise<ClientRecord> =>
      request(ClientRecord, `${clientPath(id)}/restore`, { method: 'POST', body: {} }),
    /** Clients Review 3 R17: Owner and Admin. 409 CLIENT_ARCHIVED. */
    setStatus: async (id: string, body: SetClientStatusRequest): Promise<ClientRecord> =>
      request(ClientRecord, `${clientPath(id)}/status`, {
        method: 'POST',
        body: parseInput(SetClientStatusRequest, body),
      }),
    /**
     * SSN, EIN and date of birth go in here and come back only as ssnLast4, einLast4 and
     * dateOfBirth. 409 CLIENT_ARCHIVED.
     */
    updateProfile: async (id: string, body: UpdateClientProfileRequest): Promise<ClientProfile> =>
      request(ClientProfile, `${clientPath(id)}/profile`, {
        method: 'PUT',
        body: parseInput(UpdateClientProfileRequest, body),
      }),
    /**
     * Tax Returns F31/F32: one view of the full SSN or EIN (Owner, Admin, Tax Preparer; each view
     * audited). 403 TAX_ID_FULL_VIEW_DENIED for any other role, 404 when none is on file, 503
     * ENCRYPTION_UNAVAILABLE when it can't be read now. Never cache the answer.
     */
    revealTaxId: async (id: string, body: RevealTaxIdRequest): Promise<RevealedTaxId> =>
      request(RevealedTaxId, `${clientPath(id)}/tax-ids/reveal`, {
        method: 'POST',
        body: parseInput(RevealTaxIdRequest, body),
      }),
    /** Newest year first. */
    taxYears: async (id: string): Promise<ClientTaxYear[]> =>
      (await request(ClientTaxYearList, `${clientPath(id)}/tax-years`)).items,
    /** Sets (or first adds) the year's status. 409 TAX_STATUS_ARCHIVED or CLIENT_ARCHIVED. */
    setTaxYear: async (
      id: string,
      taxYear: number,
      body: SetClientTaxYearRequest,
    ): Promise<ClientTaxYear> =>
      request(ClientTaxYear, year(id, taxYear), {
        method: 'PUT',
        body: parseInput(SetClientTaxYearRequest, body),
      }),
    /** Every change of the year's status or client note, newest first. */
    taxYearHistory: async (id: string, taxYear: number): Promise<ClientTaxYearHistory['items']> =>
      (await request(ClientTaxYearHistory, `${year(id, taxYear)}/history`)).items,
  };
}

export type ClientsClient = ReturnType<typeof createClientsClient>;

/**
 * `api.myProfile(firmSlug)`: the signed-in client's own record at one firm (portal "My Profile").
 * The client comes from the session, never from the URL. Changes are for the primary login only
 * (403 FORBIDDEN for spouse and authorized logins).
 */
export function createMyProfileClient(request: ApiRequest, firmSlug: string) {
  return {
    get: async (): Promise<MyProfile> => request(MyProfile, `${portalMe(firmSlug)}/profile`),
    /** "Save Changes": contact details and additional information. */
    update: async (body: UpdateMyProfileRequest): Promise<MyProfile> =>
      request(MyProfile, `${portalMe(firmSlug)}/profile`, {
        method: 'PATCH',
        body: parseInput(UpdateMyProfileRequest, body),
      }),
    /** "Request Name Change": the firm's staff get a task. 409 NAME_CHANGE_PENDING. */
    requestNameChange: async (body: RequestNameChangeRequest): Promise<OkResponse> =>
      request(OkResponse, `${portalMe(firmSlug)}/profile/name-change`, {
        method: 'POST',
        body: parseInput(RequestNameChangeRequest, body),
      }),
    /** R15: a code to the new sign-in email. 409 EMAIL_TAKEN, 400 SAME_EMAIL, 429 CODE_WAIT. */
    requestEmailChange: async (body: RequestEmailChangeRequest): Promise<OkResponse> =>
      request(OkResponse, `${portalMe(firmSlug)}/profile/email-change`, {
        method: 'POST',
        body: parseInput(RequestEmailChangeRequest, body),
      }),
    /** R15: the code from the new address; the profile with the new email. 400 CODE_INVALID. */
    verifyEmailChange: async (body: VerifyEmailChangeRequest): Promise<MyProfile> =>
      request(MyProfile, `${portalMe(firmSlug)}/profile/email-change/verify`, {
        method: 'POST',
        body: parseInput(VerifyEmailChangeRequest, body),
      }),
    /** R15: Cancel My Client Portal Account: this login is turned off (the firm can turn it on). */
    cancelPortal: async (): Promise<OkResponse> =>
      request(OkResponse, `${portalMe(firmSlug)}/profile/cancel`, { method: 'POST' }),
    /** The status of each tax year and the firm's note, newest first. */
    taxYears: async (): Promise<MyTaxYearList['items']> =>
      (await request(MyTaxYearList, `${portalMe(firmSlug)}/tax-years`)).items,
  };
}

export type MyProfileClient = ReturnType<typeof createMyProfileClient>;
