import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { UploadPutTicket } from '../documents/schemas.js';
import {
  AdminDashboard,
  AdminGrowth,
  AdminGrowthQuery,
  AdminSearchQuery,
  AdminSearchResult,
  ApplicationResponseRequestView,
  ApplicationResponseSession,
  CreateApplicationResponseUploadRequest,
  OpenApplicationResponseRequest,
  SendApplicationResponseCodeRequest,
  SendApplicationResponseCodeResponse,
  SubmitApplicationResponseRequest,
  SubmitApplicationResponseResponse,
  VerifyApplicationResponseCodeRequest,
  AdminSystemStatus,
  ApproveFirmApplicationRequest,
  AssignFirmReviewerRequest,
  DeclineFirmApplicationRequest,
  FirmAccountActionRequest,
  type FirmAccountAction,
  FirmApplicationCounts,
  FirmApplicationFileLink,
  FirmApplicationId,
  FirmApplicationRecord,
  FirmApplicationReviewers,
  FirmCounts,
  FirmId,
  FirmRecord,
  FirmUsersUsage,
  FirmUsersUsageQuery,
  ListFirmApplicationsQuery,
  ListFirmApplicationsResponse,
  ListFirmsQuery,
  ListFirmsResponse,
  RequestFirmInfoRequest,
  RequestFirmInformationRequest,
  SaveFirmNotesRequest,
  SubmitFirmApplicationRequest,
  SubmitFirmApplicationResponse,
} from './schemas.js';

const BASE = '/admin/firm-applications';
const FIRMS = '/admin/firms';
const one = (id: string) => `${BASE}/${parseInput(FirmApplicationId, id)}`;

/**
 * `api.firmApplications` (apps/web/src/lib/api.ts). `submit` is public (the firm site's apply
 * form); everything else is the Super Admin site's (401 without its session, 403 for anyone who is
 * not a Super Admin). Bad input rejects with ApiRequestError(400, 'VALIDATION_FAILED') before
 * anything is sent, the same error the API gives. Each action returns the updated application.
 */
export function createFirmApplicationsClient(request: ApiRequest) {
  return {
    /** "Submit Application": always `{ received: true }`. 429 RATE_LIMITED. */
    submit: async (body: SubmitFirmApplicationRequest): Promise<SubmitFirmApplicationResponse> =>
      request(SubmitFirmApplicationResponse, '/firm-applications', {
        method: 'POST',
        body: parseInput(SubmitFirmApplicationRequest, body),
      }),

    /**
     * The applicant's answer to a request for information (SA-APP-F04), public: open the emailed
     * link, get a 6-digit code at the contact email, verify it, upload files, then send the answer.
     */
    respond: {
      open: async (body: OpenApplicationResponseRequest): Promise<ApplicationResponseRequestView> =>
        request(ApplicationResponseRequestView, '/firm-applications/respond/open', {
          method: 'POST',
          body: parseInput(OpenApplicationResponseRequest, body),
        }),
      sendCode: async (
        body: SendApplicationResponseCodeRequest,
      ): Promise<SendApplicationResponseCodeResponse> =>
        request(SendApplicationResponseCodeResponse, '/firm-applications/respond/code', {
          method: 'POST',
          body: parseInput(SendApplicationResponseCodeRequest, body),
        }),
      verifyCode: async (
        body: VerifyApplicationResponseCodeRequest,
      ): Promise<ApplicationResponseSession> =>
        request(ApplicationResponseSession, '/firm-applications/respond/verify', {
          method: 'POST',
          body: parseInput(VerifyApplicationResponseCodeRequest, body),
        }),
      createUpload: async (
        body: CreateApplicationResponseUploadRequest,
      ): Promise<UploadPutTicket> =>
        request(UploadPutTicket, '/firm-applications/respond/uploads', {
          method: 'POST',
          body: parseInput(CreateApplicationResponseUploadRequest, body),
        }),
      submit: async (
        body: SubmitApplicationResponseRequest,
      ): Promise<SubmitApplicationResponseResponse> =>
        request(SubmitApplicationResponseResponse, '/firm-applications/respond', {
          method: 'POST',
          body: parseInput(SubmitApplicationResponseRequest, body),
        }),
    },

    /** One page, newest first unless `order: 'oldest'`. */
    list: async (query: ListFirmApplicationsQuery = {}): Promise<ListFirmApplicationsResponse> =>
      request(
        ListFirmApplicationsResponse,
        `${BASE}${toQuery(parseInput(ListFirmApplicationsQuery, query))}`,
      ),
    /** The stat cards and tab counts. */
    counts: async (): Promise<FirmApplicationCounts> =>
      request(FirmApplicationCounts, `${BASE}/counts`),
    get: async (id: string): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, one(id)),
    /**
     * Creates the firm and invites its owner. 409 APPLICATION_DECIDED, SLUG_TAKEN or
     * OWNER_NAME_TOO_LONG.
     */
    approve: async (
      id: string,
      body: ApproveFirmApplicationRequest = {},
    ): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/approve`, {
        method: 'POST',
        body: parseInput(ApproveFirmApplicationRequest, body),
      }),
    /** Emails the applicant; the application stays pending. 409 APPLICATION_DECIDED. */
    requestInfo: async (id: string, body: RequestFirmInfoRequest): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/request-info`, {
        method: 'POST',
        body: parseInput(RequestFirmInfoRequest, body),
      }),
    /** 409 APPLICATION_DECIDED. */
    decline: async (
      id: string,
      body: DeclineFirmApplicationRequest,
    ): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/decline`, {
        method: 'POST',
        body: parseInput(DeclineFirmApplicationRequest, body),
      }),
    /** "Save Note" (also after a decision). */
    saveNotes: async (id: string, body: SaveFirmNotesRequest): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/notes`, {
        method: 'PUT',
        body: parseInput(SaveFirmNotesRequest, body),
      }),
    /**
     * SA-APP-F02: the detail page says it was opened: Pending becomes In Review, once (any other
     * status is left as it is). Never sent by the list.
     */
    open: async (id: string): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/open`, { method: 'POST' }),
    /** SA-APP-F06: who it can be assigned to. */
    reviewers: async (): Promise<FirmApplicationReviewers> =>
      request(FirmApplicationReviewers, `${BASE}/reviewers`),
    /** SA-APP-F06: assign, reassign or unassign (Super Admin only). */
    assignReviewer: async (
      id: string,
      body: AssignFirmReviewerRequest,
    ): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/reviewer`, {
        method: 'PUT',
        body: parseInput(AssignFirmReviewerRequest, body),
      }),
    /** A response file's short-lived link (scanned clean only). */
    fileLink: async (id: string, fileId: string): Promise<FirmApplicationFileLink> =>
      request(FirmApplicationFileLink, `${one(id)}/files/${parseInput(FirmApplicationId, fileId)}`),
    /**
     * Sends the owner a new activation link (the old one stops working). 409 INVITE_NOT_NEEDED;
     * 429 RATE_LIMITED.
     */
    resendOwnerInvite: async (id: string): Promise<FirmApplicationRecord> =>
      request(FirmApplicationRecord, `${one(id)}/owner-invite`, { method: 'POST', body: {} }),

    /** The firms page: one page, newest first. */
    listFirms: async (query: ListFirmsQuery = {}): Promise<ListFirmsResponse> =>
      request(ListFirmsResponse, `${FIRMS}${toQuery(parseInput(ListFirmsQuery, query))}`),
    firmCounts: async (): Promise<FirmCounts> => request(FirmCounts, `${FIRMS}/counts`),
    getFirm: async (id: string): Promise<FirmRecord> =>
      request(FirmRecord, `${FIRMS}/${parseInput(FirmId, id)}`),
    /** SA-FRM-F05 / SA-AUD-R2: paged staff roster and active sessions for one firm. */
    usersUsage: async (id: string, query: FirmUsersUsageQuery = {}): Promise<FirmUsersUsage> =>
      request(
        FirmUsersUsage,
        `${FIRMS}/${parseInput(FirmId, id)}/users-usage${toQuery(parseInput(FirmUsersUsageQuery, query))}`,
      ),
    /**
     * SA-FRM-F03, F04, Y10: Suspend, Reactivate or Close the firm's account, with a reason. Answers
     * the firm page. 409 FIRM_STATUS_CHANGED when its status no longer allows the action.
     */
    /**
     * SA-FRM-F06: Request Information: a Support ticket and an email to the firm's owner. Answers
     * the firm page. 409 FIRM_CANNOT_ANSWER unless the firm is Active with an active owner.
     */
    requestFirmInformation: async (
      id: string,
      body: RequestFirmInformationRequest,
    ): Promise<FirmRecord> =>
      request(FirmRecord, `${FIRMS}/${parseInput(FirmId, id)}/request-info`, {
        method: 'POST',
        body: parseInput(RequestFirmInformationRequest, body),
      }),
    firmAction: async (
      id: string,
      action: FirmAccountAction,
      body: FirmAccountActionRequest,
    ): Promise<FirmRecord> =>
      request(FirmRecord, `${FIRMS}/${parseInput(FirmId, id)}/${action}`, {
        method: 'POST',
        body: parseInput(FirmAccountActionRequest, body),
      }),

    /** The Super Admin dashboard's counts. */
    dashboard: async (): Promise<AdminDashboard> => request(AdminDashboard, '/admin/dashboard'),
    /** SA-DSH-F01: the header search: firms and applications (never people). */
    search: async (query: AdminSearchQuery): Promise<AdminSearchResult> =>
      request(AdminSearchResult, `/admin/search${toQuery(parseInput(AdminSearchQuery, query))}`),
    /** SA-DSH-F06: Platform Growth for a range of US Eastern days. */
    growth: async (query: AdminGrowthQuery): Promise<AdminGrowth> =>
      request(
        AdminGrowth,
        `/admin/dashboard/growth${toQuery(parseInput(AdminGrowthQuery, query))}`,
      ),
    /** Storage, email and portal checks for the System Status card. */
    systemStatus: async (): Promise<AdminSystemStatus> =>
      request(AdminSystemStatus, '/admin/system-status'),
  };
}

export type FirmApplicationsClient = ReturnType<typeof createFirmApplicationsClient>;
