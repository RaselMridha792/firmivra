import { AdvisoryPlanApprovalPreview } from './portal.js';
import {
  type ApiBinaryDownload,
  type ApiBinaryFile,
  type ApiRequest,
  parseInput,
  toQuery,
} from '../client.js';
import { OkResponse } from '../schemas.js';
import { ConfirmUploadRequest, DownloadLink, UploadTicket } from '../documents/schemas.js';
import {
  AddAdvisoryWorkstreamRequest,
  AdvisoryActionItemId,
  AdvisoryActionItemPage,
  AdvisoryActionItemRow,
  AdvisoryActionItemsQuery,
  AdvisoryActionNoteList,
  AddAdvisoryActionNoteRequest,
  AdvisoryActivityPage,
  AdvisoryActivityQuery,
  AdvisoryHistoryPage,
  AdvisoryHistoryQuery,
  AdvisoryDeliverables,
  AdvisoryClientDetail,
  AdvisoryClientId,
  AdvisoryClientPage,
  AdvisoryClientRow,
  AdvisoryClientsQuery,
  AdvisoryFinancialPage,
  AdvisoryFinancialRow,
  AdvisoryFinancialsQuery,
  AdvisoryGoalDetail,
  AdvisoryGoalId,
  AdvisoryGoalPage,
  AdvisoryGoalsQuery,
  AdvisoryMeetingPage,
  AdvisoryMeetingsQuery,
  AdvisoryMilestone,
  AdvisoryMilestoneId,
  AdvisoryOverview,
  AdvisoryPlanDetail,
  AdvisoryPlanSendPreview,
  AdvisoryPlanId,
  AdvisoryPlanPage,
  AdvisoryReports,
  AdvisoryReportsQuery,
  AdvisoryPlansQuery,
  AdvisoryRecommendationId,
  AdvisoryRecommendationPage,
  AdvisoryRecommendationRow,
  AdvisoryRecommendationsQuery,
  AdvisoryResource,
  AdvisoryResourceFile,
  AdvisoryResourceKey,
  AdvisoryResourceList,
  AdvisoryResourcePreview,
  AdvisoryResourcesQuery,
  AdvisoryServiceOptionList,
  AdvisorySettingsView,
  AdvisoryVersionDetail,
  AdvisoryVersionList,
  AdvisoryVersionNumber,
  AdvisoryWorkstream,
  AdvisoryWorkstreamEngagement,
  AdvisoryWorkstreamId,
  CreateAdvisoryActionItemRequest,
  CreateAdvisoryClientRequest,
  CreateAdvisoryFinancialRequest,
  CreateAdvisoryGoalRequest,
  CreateAdvisoryMilestoneRequest,
  CreateAdvisoryPlanRequest,
  CreateAdvisoryRecommendationRequest,
  FinalizeAdvisoryPlanRequest,
  ReorderAdvisoryMilestonesRequest,
  RequestAdvisoryPlanApprovalRequest,
  SaveAdvisoryIndustriesRequest,
  AdvisoryCoverage,
  AdvisoryCoverageAdded,
  AdvisoryIndustryList,
  SaveAdvisorySettingsRequest,
  SendAdvisoryPlanRequest,
  SaveAdvisoryResourceRequest,
  SendAdvisoryResourceRequest,
  StartAdvisoryResourceFileRequest,
  SetAdvisoryPlanStatusRequest,
  UpdateAdvisoryActionItemRequest,
  UpdateAdvisoryClientRequest,
  UpdateAdvisoryGoalRequest,
  UpdateAdvisoryMilestoneRequest,
  UpdateAdvisoryPlanRequest,
  UpdateAdvisoryRecommendationRequest,
  UpdateAdvisoryWorkstreamRequest,
} from './schemas.js';
import {
  ConfirmPlanDocPictureUploadRequest,
  CreatePlanDocPictureUploadRequest,
  PlanDocPictureFile,
  PlanDocPictureId,
  PlanDocView,
  SavePlanDocRequest,
  SavePlanDocSummaryRequest,
} from './plan-document.js';

const BASE = '/business/advisory';
const advisoryClient = (id: string) => `${BASE}/clients/${parseInput(AdvisoryClientId, id)}`;
const plan = (id: string) => `${BASE}/plans/${parseInput(AdvisoryPlanId, id)}`;
const goal = (id: string) => `${BASE}/goals/${parseInput(AdvisoryGoalId, id)}`;
const milestone = (id: string) => `${BASE}/milestones/${parseInput(AdvisoryMilestoneId, id)}`;
const recommendation = (id: string) =>
  `${BASE}/recommendations/${parseInput(AdvisoryRecommendationId, id)}`;
const actionItem = (id: string) => `${BASE}/action-items/${parseInput(AdvisoryActionItemId, id)}`;
const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) });

/**
 * `api.advisory` (apps/web/src/lib/api.ts): the Business Advisory & Development module (contract
 * in ./schemas.ts). Owner and Admin reach every advisory client, Staff only their assigned
 * clients'; the permission grid's BUSINESS_ADVISORY capabilities decide the rest (403 FORBIDDEN).
 * Services come from Services & Pricing (`serviceOptions()`). Recommendations and the Business
 * Health Score are advisory tools, not guarantees: show the disclaimer, the score's factors and
 * the age of the data. Bad input rejects with ApiRequestError(400, 'VALIDATION_FAILED') before
 * anything is sent. No business id is ever sent. Meetings are scheduled in Appointments, notes and
 * documents live in their own modules on the client's engagement.
 */
export function createAdvisoryClient(request: ApiRequest, binary: ApiBinaryDownload) {
  return {
    // ----- Overview and services -----
    overview: async (): Promise<AdvisoryOverview> => request(AdvisoryOverview, `${BASE}/overview`),
    serviceOptions: async (): Promise<AdvisoryServiceOptionList['items']> =>
      (await request(AdvisoryServiceOptionList, `${BASE}/services`)).items,

    // ----- Advisory clients -----
    clients: async (query: AdvisoryClientsQuery = {}): Promise<AdvisoryClientPage> =>
      request(
        AdvisoryClientPage,
        `${BASE}/clients${toQuery(parseInput(AdvisoryClientsQuery, query))}`,
      ),
    /** 409 ALREADY_ADVISORY_CLIENT. */
    addClient: async (body: CreateAdvisoryClientRequest): Promise<AdvisoryClientDetail> =>
      request(
        AdvisoryClientDetail,
        `${BASE}/clients`,
        post(parseInput(CreateAdvisoryClientRequest, body)),
      ),
    client: async (id: string): Promise<AdvisoryClientDetail> =>
      request(AdvisoryClientDetail, advisoryClient(id)),
    updateClient: async (
      id: string,
      body: UpdateAdvisoryClientRequest,
    ): Promise<AdvisoryClientDetail> =>
      request(AdvisoryClientDetail, advisoryClient(id), {
        method: 'PATCH',
        body: parseInput(UpdateAdvisoryClientRequest, body),
      }),
    archiveClient: async (id: string): Promise<AdvisoryClientRow> =>
      request(AdvisoryClientRow, `${advisoryClient(id)}/archive`, post()),
    restoreClient: async (id: string): Promise<AdvisoryClientRow> =>
      request(AdvisoryClientRow, `${advisoryClient(id)}/restore`, post()),
    /** 409 DUPLICATE_SERVICE. */
    addWorkstream: async (
      id: string,
      body: AddAdvisoryWorkstreamRequest,
    ): Promise<AdvisoryWorkstream> =>
      request(
        AdvisoryWorkstream,
        `${advisoryClient(id)}/workstreams`,
        post(parseInput(AddAdvisoryWorkstreamRequest, body)),
      ),
    updateWorkstream: async (
      id: string,
      workstreamId: string,
      body: UpdateAdvisoryWorkstreamRequest,
    ): Promise<AdvisoryWorkstream> =>
      request(
        AdvisoryWorkstream,
        `${advisoryClient(id)}/workstreams/${parseInput(AdvisoryWorkstreamId, workstreamId)}`,
        { method: 'PATCH', body: parseInput(UpdateAdvisoryWorkstreamRequest, body) },
      ),
    /**
     * A-12, A-13: the engagement a service's files and requests go to, started if missing.
     * 409 SERVICE_NOT_STARTED (not under way), SERVICE_PENDING (waiting for review).
     */
    workstreamEngagement: async (
      id: string,
      workstreamId: string,
    ): Promise<AdvisoryWorkstreamEngagement> =>
      request(
        AdvisoryWorkstreamEngagement,
        `${advisoryClient(id)}/workstreams/${parseInput(AdvisoryWorkstreamId, workstreamId)}/engagement`,
        post(),
      ),
    /** The client's audited advisory activity. */
    activity: async (
      id: string,
      query: AdvisoryActivityQuery = {},
    ): Promise<AdvisoryActivityPage> =>
      request(
        AdvisoryActivityPage,
        `${advisoryClient(id)}/activity${toQuery(parseInput(AdvisoryActivityQuery, query))}`,
      ),
    /** A-X14: the client's Services & Deliverables (services in progress and done, plans delivered). */
    deliverables: async (id: string): Promise<AdvisoryDeliverables> =>
      request(AdvisoryDeliverables, `${advisoryClient(id)}/deliverables`),
    /** A-NEW2: the module's View History across the advisory clients the caller reaches. */
    history: async (query: AdvisoryHistoryQuery = {}): Promise<AdvisoryHistoryPage> =>
      request(
        AdvisoryHistoryPage,
        `${BASE}/history${toQuery(parseInput(AdvisoryHistoryQuery, query))}`,
      ),

    // ----- Business plans -----
    plans: async (query: AdvisoryPlansQuery = {}): Promise<AdvisoryPlanPage> =>
      request(AdvisoryPlanPage, `${BASE}/plans${toQuery(parseInput(AdvisoryPlansQuery, query))}`),
    createPlan: async (body: CreateAdvisoryPlanRequest): Promise<AdvisoryPlanDetail> =>
      request(
        AdvisoryPlanDetail,
        `${BASE}/plans`,
        post(parseInput(CreateAdvisoryPlanRequest, body)),
      ),
    plan: async (id: string): Promise<AdvisoryPlanDetail> => request(AdvisoryPlanDetail, plan(id)),
    /** 409 SAVE_CONFLICT, PLAN_ARCHIVED. */
    updatePlan: async (id: string, body: UpdateAdvisoryPlanRequest): Promise<AdvisoryPlanDetail> =>
      request(AdvisoryPlanDetail, plan(id), {
        method: 'PATCH',
        body: parseInput(UpdateAdvisoryPlanRequest, body),
      }),
    /** 409 INVALID_STATUS. */
    setPlanStatus: async (
      id: string,
      body: SetAdvisoryPlanStatusRequest,
    ): Promise<AdvisoryPlanDetail> =>
      request(
        AdvisoryPlanDetail,
        `${plan(id)}/status`,
        post(parseInput(SetAdvisoryPlanStatusRequest, body)),
      ),
    /** Keeps an immutable version. 409 PLAN_NOT_READY. */
    finalizePlan: async (
      id: string,
      body: FinalizeAdvisoryPlanRequest,
    ): Promise<AdvisoryPlanDetail> =>
      request(
        AdvisoryPlanDetail,
        `${plan(id)}/finalize`,
        post(parseInput(FinalizeAdvisoryPlanRequest, body)),
      ),
    /** Delivers the finalized plan and records who, when and how. 409 PLAN_NOT_READY. */
    sendPlan: async (id: string, body: SendAdvisoryPlanRequest): Promise<AdvisoryPlanDetail> =>
      request(
        AdvisoryPlanDetail,
        `${plan(id)}/send`,
        post(parseInput(SendAdvisoryPlanRequest, body)),
      ),
    /** A-X13: what Send would deliver and to whom, and what would refuse it; nothing is sent. */
    previewSendPlan: async (
      id: string,
      body: SendAdvisoryPlanRequest,
    ): Promise<AdvisoryPlanSendPreview> =>
      request(
        AdvisoryPlanSendPreview,
        `${plan(id)}/send-preview`,
        post(parseInput(SendAdvisoryPlanRequest, body)),
      ),
    /**
     * B10: sends a plan in staff review to the client for approval in the portal. 409
     * INVALID_STATUS, PLAN_NOT_READY or NO_PORTAL_LOGIN; 403 without "Send plans".
     */
    requestPlanApproval: async (
      id: string,
      body: RequestAdvisoryPlanApprovalRequest,
    ): Promise<AdvisoryPlanDetail> =>
      request(
        AdvisoryPlanDetail,
        `${plan(id)}/request-approval`,
        post(parseInput(RequestAdvisoryPlanApprovalRequest, body)),
      ),
    /** BP-14: what the client would read if it were sent for approval now; nothing is kept. */
    approvalPreview: async (id: string): Promise<AdvisoryPlanApprovalPreview> =>
      request(AdvisoryPlanApprovalPreview, `${plan(id)}/approval-preview`),
    archivePlan: async (id: string): Promise<AdvisoryPlanDetail> =>
      request(AdvisoryPlanDetail, `${plan(id)}/archive`, post()),
    restorePlan: async (id: string): Promise<AdvisoryPlanDetail> =>
      request(AdvisoryPlanDetail, `${plan(id)}/restore`, post()),
    // Review 3 BP-05: the plan's paged document (./plan-document.ts).
    planDocument: async (id: string): Promise<PlanDocView> =>
      request(PlanDocView, `${plan(id)}/document`),
    /** 409 SAVE_CONFLICT, PLAN_LOCKED or PLAN_ARCHIVED; 413 DOCUMENT_TOO_LARGE. */
    savePlanDocument: async (id: string, body: SavePlanDocRequest): Promise<PlanDocView> =>
      request(PlanDocView, `${plan(id)}/document`, {
        method: 'PUT',
        body: parseInput(SavePlanDocRequest, body),
      }),
    /** BP-12: 409 SAVE_CONFLICT when someone changed the summary since it was read. */
    savePlanDocSummary: async (id: string, body: SavePlanDocSummaryRequest): Promise<PlanDocView> =>
      request(PlanDocView, `${plan(id)}/document/summary`, {
        method: 'PUT',
        body: parseInput(SavePlanDocSummaryRequest, body),
      }),
    /** The working copy as a PDF, as it is saved now (a 5-minute link). Audited. */
    planDocumentPdf: async (id: string): Promise<DownloadLink> =>
      request(DownloadLink, `${plan(id)}/document/pdf`),
    /** Step 1 of adding a picture (PNG or JPEG, at most 5 MB). */
    createPlanDocPictureUpload: async (
      id: string,
      body: CreatePlanDocPictureUploadRequest,
    ): Promise<UploadTicket> =>
      request(
        UploadTicket,
        `${plan(id)}/document/pictures/upload`,
        post(parseInput(CreatePlanDocPictureUploadRequest, body)),
      ),
    /** Step 3: the stored picture checked. Place it, then save the document. */
    confirmPlanDocPictureUpload: async (
      id: string,
      body: ConfirmPlanDocPictureUploadRequest,
    ): Promise<PlanDocPictureFile> =>
      request(
        PlanDocPictureFile,
        `${plan(id)}/document/pictures`,
        post(parseInput(ConfirmPlanDocPictureUploadRequest, body)),
      ),
    planDocPicture: async (id: string, pictureId: string): Promise<ApiBinaryFile> =>
      binary(`${plan(id)}/document/pictures/${parseInput(PlanDocPictureId, pictureId)}`, 'picture'),
    versions: async (id: string): Promise<AdvisoryVersionList['items']> =>
      (await request(AdvisoryVersionList, `${plan(id)}/versions`)).items,
    /** BA-07: the version as the PDF the client gets (a 5-minute link). Audited. */
    versionPdf: async (id: string, version: number): Promise<DownloadLink> =>
      request(
        DownloadLink,
        `${plan(id)}/versions/${parseInput(AdvisoryVersionNumber, version)}/pdf`,
      ),
    version: async (id: string, version: number): Promise<AdvisoryVersionDetail> =>
      request(
        AdvisoryVersionDetail,
        `${plan(id)}/versions/${parseInput(AdvisoryVersionNumber, version)}`,
      ),

    // ----- Financial analysis -----
    financials: async (query: AdvisoryFinancialsQuery = {}): Promise<AdvisoryFinancialPage> =>
      request(
        AdvisoryFinancialPage,
        `${BASE}/financials${toQuery(parseInput(AdvisoryFinancialsQuery, query))}`,
      ),
    /** A snapshot of a period; a correction is a new row. 403 OVERRIDE_NOT_ALLOWED, 409 INCONSISTENT_FIGURES. */
    addFinancial: async (
      id: string,
      body: CreateAdvisoryFinancialRequest,
    ): Promise<AdvisoryFinancialRow> =>
      request(
        AdvisoryFinancialRow,
        `${advisoryClient(id)}/financials`,
        post(parseInput(CreateAdvisoryFinancialRequest, body)),
      ),

    // ----- Goals and milestones -----
    goals: async (query: AdvisoryGoalsQuery = {}): Promise<AdvisoryGoalPage> =>
      request(AdvisoryGoalPage, `${BASE}/goals${toQuery(parseInput(AdvisoryGoalsQuery, query))}`),
    createGoal: async (body: CreateAdvisoryGoalRequest): Promise<AdvisoryGoalDetail> =>
      request(
        AdvisoryGoalDetail,
        `${BASE}/goals`,
        post(parseInput(CreateAdvisoryGoalRequest, body)),
      ),
    goal: async (id: string): Promise<AdvisoryGoalDetail> => request(AdvisoryGoalDetail, goal(id)),
    updateGoal: async (id: string, body: UpdateAdvisoryGoalRequest): Promise<AdvisoryGoalDetail> =>
      request(AdvisoryGoalDetail, goal(id), {
        method: 'PATCH',
        body: parseInput(UpdateAdvisoryGoalRequest, body),
      }),
    archiveGoal: async (id: string): Promise<AdvisoryGoalDetail> =>
      request(AdvisoryGoalDetail, `${goal(id)}/archive`, post()),
    restoreGoal: async (id: string): Promise<AdvisoryGoalDetail> =>
      request(AdvisoryGoalDetail, `${goal(id)}/restore`, post()),
    addMilestone: async (
      id: string,
      body: CreateAdvisoryMilestoneRequest,
    ): Promise<AdvisoryMilestone> =>
      request(
        AdvisoryMilestone,
        `${goal(id)}/milestones`,
        post(parseInput(CreateAdvisoryMilestoneRequest, body)),
      ),
    updateMilestone: async (
      id: string,
      body: UpdateAdvisoryMilestoneRequest,
    ): Promise<AdvisoryMilestone> =>
      request(AdvisoryMilestone, milestone(id), {
        method: 'PATCH',
        body: parseInput(UpdateAdvisoryMilestoneRequest, body),
      }),
    reorderMilestones: async (
      id: string,
      body: ReorderAdvisoryMilestonesRequest,
    ): Promise<AdvisoryGoalDetail> =>
      request(AdvisoryGoalDetail, `${goal(id)}/milestones/order`, {
        method: 'PUT',
        body: parseInput(ReorderAdvisoryMilestonesRequest, body),
      }),

    // ----- Recommendations and action items -----
    recommendations: async (
      query: AdvisoryRecommendationsQuery = {},
    ): Promise<AdvisoryRecommendationPage> =>
      request(
        AdvisoryRecommendationPage,
        `${BASE}/recommendations${toQuery(parseInput(AdvisoryRecommendationsQuery, query))}`,
      ),
    createRecommendation: async (
      body: CreateAdvisoryRecommendationRequest,
    ): Promise<AdvisoryRecommendationRow> =>
      request(
        AdvisoryRecommendationRow,
        `${BASE}/recommendations`,
        post(parseInput(CreateAdvisoryRecommendationRequest, body)),
      ),
    updateRecommendation: async (
      id: string,
      body: UpdateAdvisoryRecommendationRequest,
    ): Promise<AdvisoryRecommendationRow> =>
      request(AdvisoryRecommendationRow, recommendation(id), {
        method: 'PATCH',
        body: parseInput(UpdateAdvisoryRecommendationRequest, body),
      }),
    actionItems: async (query: AdvisoryActionItemsQuery = {}): Promise<AdvisoryActionItemPage> =>
      request(
        AdvisoryActionItemPage,
        `${BASE}/action-items${toQuery(parseInput(AdvisoryActionItemsQuery, query))}`,
      ),
    createActionItem: async (
      body: CreateAdvisoryActionItemRequest,
    ): Promise<AdvisoryActionItemRow> =>
      request(
        AdvisoryActionItemRow,
        `${BASE}/action-items`,
        post(parseInput(CreateAdvisoryActionItemRequest, body)),
      ),
    updateActionItem: async (
      id: string,
      body: UpdateAdvisoryActionItemRequest,
    ): Promise<AdvisoryActionItemRow> =>
      request(AdvisoryActionItemRow, actionItem(id), {
        method: 'PATCH',
        body: parseInput(UpdateAdvisoryActionItemRequest, body),
      }),
    /** A-X11: the item's progress notes, newest first. */
    actionNotes: async (id: string): Promise<AdvisoryActionNoteList> =>
      request(AdvisoryActionNoteList, `${actionItem(id)}/notes`),
    /** A-X11: adds a progress note (and, optionally, the item's new status); the notes after it. */
    addActionNote: async (
      id: string,
      body: AddAdvisoryActionNoteRequest,
    ): Promise<AdvisoryActionNoteList> =>
      request(
        AdvisoryActionNoteList,
        `${actionItem(id)}/notes`,
        post(parseInput(AddAdvisoryActionNoteRequest, body)),
      ),

    // ----- Meetings, resources, settings -----
    /** The Reports tab: live counts, by status, services, workload; the financial trend with the permission. */
    reports: async (query: AdvisoryReportsQuery = {}): Promise<AdvisoryReports> =>
      request(
        AdvisoryReports,
        `${BASE}/reports${toQuery(parseInput(AdvisoryReportsQuery, query))}`,
      ),
    meetings: async (query: AdvisoryMeetingsQuery = {}): Promise<AdvisoryMeetingPage> =>
      request(
        AdvisoryMeetingPage,
        `${BASE}/meetings${toQuery(parseInput(AdvisoryMeetingsQuery, query))}`,
      ),
    resources: async (query: AdvisoryResourcesQuery = {}): Promise<AdvisoryResourceList['items']> =>
      (
        await request(
          AdvisoryResourceList,
          `${BASE}/resources${toQuery(parseInput(AdvisoryResourcesQuery, query))}`,
        )
      ).items,
    /** 409 RESOURCE_NOT_CLIENT_FACING. */
    sendResource: async (key: string, body: SendAdvisoryResourceRequest): Promise<OkResponse> =>
      request(
        OkResponse,
        `${BASE}/resources/${parseInput(AdvisoryResourceKey, key)}/send`,
        post(parseInput(SendAdvisoryResourceRequest, body)),
      ),
    /** B28: what the client would receive and the eligibility checks; nothing is sent. */
    previewResource: async (
      key: string,
      body: SendAdvisoryResourceRequest,
    ): Promise<AdvisoryResourcePreview> =>
      request(
        AdvisoryResourcePreview,
        `${BASE}/resources/${parseInput(AdvisoryResourceKey, key)}/preview`,
        post(parseInput(SendAdvisoryResourceRequest, body)),
      ),
    /**
     * A-X10 (Q28): adds the firm's own resource (Owner and Admin, or "Manage"). 409 FILE_BLOCKED,
     * FILE_IN_USE.
     */
    createResource: async (body: SaveAdvisoryResourceRequest): Promise<AdvisoryResource> =>
      request(
        AdvisoryResource,
        `${BASE}/resources`,
        post(parseInput(SaveAdvisoryResourceRequest, body)),
      ),
    /**
     * A-X10: edits the firm's own resource, or its copy of a built-in one (the first edit makes
     * the copy). 409 RESOURCE_ARCHIVED, FILE_BLOCKED, FILE_IN_USE.
     */
    updateResource: async (
      key: string,
      body: SaveAdvisoryResourceRequest,
    ): Promise<AdvisoryResource> =>
      request(AdvisoryResource, `${BASE}/resources/${parseInput(AdvisoryResourceKey, key)}`, {
        method: 'PUT',
        body: parseInput(SaveAdvisoryResourceRequest, body),
      }),
    /** A-X10: archives the firm's own resource (it leaves the library). 409 RESOURCE_BUILT_IN. */
    archiveResource: async (key: string): Promise<OkResponse> =>
      request(
        OkResponse,
        `${BASE}/resources/${parseInput(AdvisoryResourceKey, key)}/archive`,
        post(),
      ),
    /** A-X10: step 1 of a resource file's upload. 400 for a type or size it doesn't take. */
    startResourceFile: async (body: StartAdvisoryResourceFileRequest): Promise<UploadTicket> =>
      request(
        UploadTicket,
        `${BASE}/resources/files`,
        post(parseInput(StartAdvisoryResourceFileRequest, body)),
      ),
    /**
     * A-X10: step 3: the stored bytes checked, the file recorded (CHECKING until its virus scan).
     * 410 UPLOAD_EXPIRED; 409 UPLOAD_MISMATCH, FILE_PASSWORD_PROTECTED, FILE_HAS_MACROS.
     */
    confirmResourceFile: async (body: ConfirmUploadRequest): Promise<AdvisoryResourceFile> =>
      request(
        AdvisoryResourceFile,
        `${BASE}/resources/files/confirm`,
        post(parseInput(ConfirmUploadRequest, body)),
      ),
    /** A-X10: a 5-minute link to a resource's file. 409 SCAN_PENDING or FILE_BLOCKED. */
    resourceFileLink: async (key: string): Promise<DownloadLink> =>
      request(DownloadLink, `${BASE}/resources/${parseInput(AdvisoryResourceKey, key)}/file`),
    settings: async (): Promise<AdvisorySettingsView> =>
      request(AdvisorySettingsView, `${BASE}/settings`),
    saveSettings: async (body: SaveAdvisorySettingsRequest): Promise<AdvisorySettingsView> =>
      request(AdvisorySettingsView, `${BASE}/settings`, {
        method: 'PUT',
        body: parseInput(SaveAdvisorySettingsRequest, body),
      }),
    /** BA-09: the nine focus categories and fourteen offerings in Services & Pricing. */
    coverage: async (): Promise<AdvisoryCoverage> => request(AdvisoryCoverage, `${BASE}/coverage`),
    /** BA-09 (Owner, Admin): adds the missing ones to Services & Pricing. */
    addCoverage: async (): Promise<AdvisoryCoverageAdded> =>
      request(AdvisoryCoverageAdded, `${BASE}/coverage`, post()),
    /** A-X02: the firm's industry choices (the built-in list until it saves its own). */
    industries: async (): Promise<AdvisoryIndustryList> =>
      request(AdvisoryIndustryList, `${BASE}/industries`),
    /** A-X02 (Advisory Admin): saves the whole list in its order. */
    saveIndustries: async (body: SaveAdvisoryIndustriesRequest): Promise<AdvisoryIndustryList> =>
      request(AdvisoryIndustryList, `${BASE}/industries`, {
        method: 'PUT',
        body: parseInput(SaveAdvisoryIndustriesRequest, body),
      }),
  };
}
export type AdvisoryClient = ReturnType<typeof createAdvisoryClient>;
