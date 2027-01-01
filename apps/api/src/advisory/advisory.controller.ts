import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import {
  AdvisoryActionItemId,
  type AdvisoryActionItemPage,
  type AdvisoryActionItemRow,
  type AdvisoryActionNoteList,
  type AdvisoryActivityPage,
  type AdvisoryHistoryPage,
  type AdvisoryDeliverables,
  type AdvisoryClientDetail,
  AdvisoryClientId,
  type AdvisoryClientPage,
  type AdvisoryCoverage,
  type AdvisoryCoverageAdded,
  type AdvisoryClientRow,
  type AdvisoryFinancialPage,
  type AdvisoryFinancialRow,
  type AdvisoryGoalDetail,
  AdvisoryGoalId,
  type AdvisoryGoalPage,
  type AdvisoryMeetingPage,
  type AdvisoryReports,
  type AdvisoryMilestone,
  AdvisoryMilestoneId,
  type AdvisoryOverview,
  type AdvisoryPlanApprovalPreview,
  type AdvisoryPlanDetail,
  type AdvisoryPlanSendPreview,
  AdvisoryPlanId,
  type AdvisoryPlanPage,
  AdvisoryRecommendationId,
  type AdvisoryRecommendationPage,
  type AdvisoryRecommendationRow,
  AdvisoryResourceKey,
  type AdvisoryResource,
  type AdvisoryResourceFile,
  type AdvisoryResourceList,
  type DownloadLink,
  type UploadTicket,
  type AdvisoryResourcePreview,
  type AdvisoryServiceOptionList,
  type AdvisorySettingsView,
  type AdvisoryIndustryList,
  type AdvisoryVersionDetail,
  type AdvisoryVersionList,
  type AdvisoryWorkstream,
  type AdvisoryWorkstreamEngagement,
  AdvisoryWorkstreamId,
  type OkResponse,
  type PlanDocPictureFile,
  PlanDocPictureId,
  type PlanDocView,
  type UploadPutTicket,
} from '@firmivra/types';
import {
  Access,
  CurrentAuth,
  CurrentTenant,
  FIRM_MANAGERS,
  FIRM_STAFF,
  Roles,
} from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AdvisoryActionsService } from './advisory-actions.service.js';
import { AdvisoryClientsService } from './advisory-clients.service.js';
import { AdvisoryFinancialsService } from './advisory-financials.service.js';
import { AdvisoryGoalsService } from './advisory-goals.service.js';
import {
  ActionItemsQuery,
  ActivityQuery,
  AddActionNoteBody,
  AddWorkstreamBody,
  HistoryQuery,
  ClientsQuery,
  CreateActionItemBody,
  CreateClientBody,
  CreateFinancialBody,
  CreateGoalBody,
  CreateMilestoneBody,
  CreatePlanBody,
  CreateRecommendationBody,
  FinalizeBody,
  FinancialsQuery,
  GoalsQuery,
  MeetingsQuery,
  ReportsQuery,
  PlansQuery,
  PreviewResourceBody,
  SaveResourceBody,
  StartResourceFileBody,
  ConfirmResourceFileBody,
  RecommendationsQuery,
  ReorderMilestonesBody,
  RequestApprovalBody,
  ResourcesQuery,
  SendPlanBody,
  SendResourceBody,
  SetPlanStatusBody,
  SettingsBody,
  IndustriesBody,
  UpdateActionItemBody,
  UpdateClientBody,
  UpdateGoalBody,
  UpdateMilestoneBody,
  UpdatePlanBody,
  SaveDocumentBody,
  SaveDocumentSummaryBody,
  DocPictureUploadBody,
  ConfirmDocPictureBody,
  UpdateRecommendationBody,
  UpdateWorkstreamBody,
} from './advisory-input.js';
import { AdvisoryOverviewService } from './advisory-overview.service.js';
import { AdvisoryPlansService } from './advisory-plans.service.js';
import { PlanDocumentService } from './plan-document.service.js';
import { AdvisoryReportsService } from './advisory-reports.service.js';
import { AdvisoryResourcesService } from './advisory-resources.service.js';

type Out<S extends z.ZodType> = z.output<S>;

const clientPipe = new ZodValidationPipe(AdvisoryClientId);
const workstreamPipe = new ZodValidationPipe(AdvisoryWorkstreamId);
const planPipe = new ZodValidationPipe(AdvisoryPlanId);
const docPicturePipe = new ZodValidationPipe(PlanDocPictureId);
const goalPipe = new ZodValidationPipe(AdvisoryGoalId);
const milestonePipe = new ZodValidationPipe(AdvisoryMilestoneId);
const recommendationPipe = new ZodValidationPipe(AdvisoryRecommendationId);
const actionPipe = new ZodValidationPipe(AdvisoryActionItemId);
const versionPipe = new ZodValidationPipe(z.coerce.number().int().min(1).max(1_000_000));

const who = (auth: AuthContext, tenant: TenantContext) => {
  if (tenant.kind !== 'staff') throw new Error('firm routes are for firm members');
  return { userId: auth.userId, tenant, businessId: tenant.businessId };
};

/**
 * Business Advisory & Development (contract in packages/types/src/advisory). Owner and Admin reach
 * every advisory client, Staff only the clients assigned to them (any other is 404); the services
 * check the grid's capabilities (403 FORBIDDEN, OVERRIDE_NOT_ALLOWED, FINANCIALS_RESTRICTED).
 * Recommendations and the Business Health Score are advisory tools, not guarantees. The client's
 * own view (BA-CP) is MyAdvisoryController, under the portal's routes.
 */
@Controller('business/advisory')
@Access('BUSINESS_ADVISORY')
@Roles(...FIRM_STAFF)
export class AdvisoryController {
  constructor(
    private readonly overview: AdvisoryOverviewService,
    private readonly clients: AdvisoryClientsService,
    private readonly plans: AdvisoryPlansService,
    private readonly financials: AdvisoryFinancialsService,
    private readonly goals: AdvisoryGoalsService,
    private readonly actions: AdvisoryActionsService,
    private readonly reportsService: AdvisoryReportsService,
    private readonly library: AdvisoryResourcesService,
    private readonly documents: PlanDocumentService,
  ) {}

  // ----- Overview and services -----

  @Get('overview')
  getOverview(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AdvisoryOverview> {
    const w = who(auth, tenant);
    return this.overview.overview(w.businessId, w.tenant, w.userId);
  }

  @Get('services')
  async services(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AdvisoryServiceOptionList> {
    const w = who(auth, tenant);
    return { items: await this.overview.services(w.businessId, w.tenant, w.userId) };
  }

  /** BA-09: the nine focus categories and fourteen offerings in Services & Pricing. */
  @Get('coverage')
  coverage(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AdvisoryCoverage> {
    const w = who(auth, tenant);
    return this.overview.coverage(w.businessId, w.tenant, w.userId);
  }

  /** BA-09 (Owner, Admin): adds the missing ones to Services & Pricing. */
  @Post('coverage')
  @HttpCode(200)
  @Roles(...FIRM_MANAGERS)
  addCoverage(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AdvisoryCoverageAdded> {
    const w = who(auth, tenant);
    return this.overview.addCoverage(w.businessId, w.tenant, w.userId);
  }

  // ----- Advisory clients -----

  @Get('clients')
  listClients(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ClientsQuery)) q: Out<typeof ClientsQuery>,
  ): Promise<AdvisoryClientPage> {
    const w = who(auth, tenant);
    return this.clients.list(w.businessId, w.tenant, w.userId, q);
  }

  @Post('clients')
  addClient(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateClientBody)) body: Out<typeof CreateClientBody>,
  ): Promise<AdvisoryClientDetail> {
    const w = who(auth, tenant);
    return this.clients.add(w.businessId, w.tenant, w.userId, body);
  }

  @Get('clients/:id')
  getClient(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
  ): Promise<AdvisoryClientDetail> {
    const w = who(auth, tenant);
    return this.clients.get(w.businessId, w.tenant, w.userId, id);
  }

  @Patch('clients/:id')
  updateClient(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
    @Body(new ZodValidationPipe(UpdateClientBody)) body: Out<typeof UpdateClientBody>,
  ): Promise<AdvisoryClientDetail> {
    const w = who(auth, tenant);
    return this.clients.update(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('clients/:id/archive')
  @HttpCode(200)
  archiveClient(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
  ): Promise<AdvisoryClientRow> {
    const w = who(auth, tenant);
    return this.clients.setArchived(w.businessId, w.tenant, w.userId, id, true);
  }

  @Post('clients/:id/restore')
  @HttpCode(200)
  restoreClient(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
  ): Promise<AdvisoryClientRow> {
    const w = who(auth, tenant);
    return this.clients.setArchived(w.businessId, w.tenant, w.userId, id, false);
  }

  @Post('clients/:id/workstreams')
  addWorkstream(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
    @Body(new ZodValidationPipe(AddWorkstreamBody)) body: Out<typeof AddWorkstreamBody>,
  ): Promise<AdvisoryWorkstream> {
    const w = who(auth, tenant);
    return this.clients.addWorkstream(w.businessId, w.tenant, w.userId, id, body);
  }

  @Patch('clients/:id/workstreams/:workstreamId')
  updateWorkstream(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
    @Param('workstreamId', workstreamPipe) workstreamId: string,
    @Body(new ZodValidationPipe(UpdateWorkstreamBody)) body: Out<typeof UpdateWorkstreamBody>,
  ): Promise<AdvisoryWorkstream> {
    const w = who(auth, tenant);
    return this.clients.updateWorkstream(w.businessId, w.tenant, w.userId, id, workstreamId, body);
  }

  /** A-12, A-13: Upload and Request Document's engagement for a service under way. */
  @Post('clients/:id/workstreams/:workstreamId/engagement')
  @HttpCode(200)
  workstreamEngagement(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
    @Param('workstreamId', workstreamPipe) workstreamId: string,
  ): Promise<AdvisoryWorkstreamEngagement> {
    const w = who(auth, tenant);
    return this.clients.workstreamEngagement(w.businessId, w.tenant, w.userId, id, workstreamId);
  }

  @Get('clients/:id/activity')
  activity(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
    @Query(new ZodValidationPipe(ActivityQuery)) q: Out<typeof ActivityQuery>,
  ): Promise<AdvisoryActivityPage> {
    const w = who(auth, tenant);
    return this.clients.activity(w.businessId, w.tenant, w.userId, id, q);
  }

  /** A-X14: the client's Services & Deliverables tab. */
  @Get('clients/:id/deliverables')
  deliverables(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
  ): Promise<AdvisoryDeliverables> {
    const w = who(auth, tenant);
    return this.clients.deliverables(w.businessId, w.tenant, w.userId, id);
  }

  /** A-NEW2: the module's View History across the advisory clients the caller reaches. */
  @Get('history')
  history(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(HistoryQuery)) q: Out<typeof HistoryQuery>,
  ): Promise<AdvisoryHistoryPage> {
    const w = who(auth, tenant);
    return this.clients.history(w.businessId, w.tenant, w.userId, q);
  }

  @Post('clients/:id/financials')
  addFinancial(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', clientPipe) id: string,
    @Body(new ZodValidationPipe(CreateFinancialBody)) body: Out<typeof CreateFinancialBody>,
  ): Promise<AdvisoryFinancialRow> {
    const w = who(auth, tenant);
    return this.financials.add(w.businessId, w.tenant, w.userId, id, body);
  }

  // ----- Business plans -----

  @Get('plans')
  listPlans(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(PlansQuery)) q: Out<typeof PlansQuery>,
  ): Promise<AdvisoryPlanPage> {
    const w = who(auth, tenant);
    return this.plans.list(w.businessId, w.tenant, w.userId, q);
  }

  @Post('plans')
  createPlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreatePlanBody)) body: Out<typeof CreatePlanBody>,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.create(w.businessId, w.tenant, w.userId, body);
  }

  @Get('plans/:id')
  getPlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.get(w.businessId, w.tenant, w.userId, id);
  }

  @Patch('plans/:id')
  updatePlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(UpdatePlanBody)) body: Out<typeof UpdatePlanBody>,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.update(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('plans/:id/status')
  @HttpCode(200)
  setPlanStatus(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(SetPlanStatusBody)) body: Out<typeof SetPlanStatusBody>,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.setStatus(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('plans/:id/finalize')
  @HttpCode(200)
  finalizePlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(FinalizeBody)) body: Out<typeof FinalizeBody>,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.finalize(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('plans/:id/send')
  @HttpCode(200)
  sendPlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(SendPlanBody)) body: Out<typeof SendPlanBody>,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.send(w.businessId, w.tenant, w.userId, id, body);
  }

  /** A-X13: what Send would deliver and to whom, and what would refuse it; nothing is sent. */
  @Post('plans/:id/send-preview')
  @HttpCode(200)
  previewSendPlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(SendPlanBody)) body: Out<typeof SendPlanBody>,
  ): Promise<AdvisoryPlanSendPreview> {
    const w = who(auth, tenant);
    return this.plans.sendPreview(w.businessId, w.tenant, w.userId, id, body);
  }

  /** BP-14: what the client would read, before it is sent for approval. */
  @Get('plans/:id/approval-preview')
  approvalPreview(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<AdvisoryPlanApprovalPreview> {
    const w = who(auth, tenant);
    return this.plans.approvalPreview(w.businessId, w.tenant, w.userId, id);
  }

  /** B10: a plan in staff review goes to the client's portal for approval before finalization. */
  @Post('plans/:id/request-approval')
  @HttpCode(200)
  requestPlanApproval(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(RequestApprovalBody)) body: Out<typeof RequestApprovalBody>,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.requestApproval(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('plans/:id/archive')
  @HttpCode(200)
  archivePlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.setArchived(w.businessId, w.tenant, w.userId, id, true);
  }

  @Post('plans/:id/restore')
  @HttpCode(200)
  restorePlan(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<AdvisoryPlanDetail> {
    const w = who(auth, tenant);
    return this.plans.setArchived(w.businessId, w.tenant, w.userId, id, false);
  }

  // ----- Review 3 BP-05: the plan's paged document -----

  @Get('plans/:id/document')
  planDocument(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<PlanDocView> {
    const w = who(auth, tenant);
    return this.documents.view(w.businessId, w.tenant, w.userId, id);
  }

  @Put('plans/:id/document')
  savePlanDocument(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(SaveDocumentBody)) body: Out<typeof SaveDocumentBody>,
  ): Promise<PlanDocView> {
    const w = who(auth, tenant);
    return this.documents.save(w.businessId, w.tenant, w.userId, id, body);
  }

  /** BP-12: the executive summary's words. */
  @Put('plans/:id/document/summary')
  savePlanDocSummary(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(SaveDocumentSummaryBody)) body: Out<typeof SaveDocumentSummaryBody>,
  ): Promise<PlanDocView> {
    const w = who(auth, tenant);
    return this.documents.saveSummary(w.businessId, w.tenant, w.userId, id, body);
  }

  /** The working copy as a PDF, as it is saved now. */
  @Get('plans/:id/document/pdf')
  planDocumentPdf(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<DownloadLink> {
    const w = who(auth, tenant);
    return this.documents.pdf(w.businessId, w.tenant, w.userId, id);
  }

  @Post('plans/:id/document/pictures/upload')
  @HttpCode(200)
  planDocPictureUpload(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(DocPictureUploadBody)) body: Out<typeof DocPictureUploadBody>,
  ): Promise<UploadPutTicket> {
    const w = who(auth, tenant);
    return this.documents.ticket(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('plans/:id/document/pictures')
  @HttpCode(200)
  confirmPlanDocPicture(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Body(new ZodValidationPipe(ConfirmDocPictureBody)) body: Out<typeof ConfirmDocPictureBody>,
  ): Promise<PlanDocPictureFile> {
    const w = who(auth, tenant);
    return this.documents.confirm(w.businessId, w.tenant, w.userId, id, body);
  }

  @Get('plans/:id/document/pictures/:pictureId')
  @Header('Cache-Control', 'private, no-store')
  async planDocPicture(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Param('pictureId', docPicturePipe) pictureId: string,
  ): Promise<StreamableFile> {
    const w = who(auth, tenant);
    const file = await this.documents.picture(w.businessId, w.tenant, w.userId, id, pictureId);
    return new StreamableFile(file.bytes, {
      type: file.type,
      length: file.bytes.byteLength,
      disposition: 'inline',
    });
  }

  @Get('plans/:id/versions')
  async versions(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
  ): Promise<AdvisoryVersionList> {
    const w = who(auth, tenant);
    return { items: await this.plans.versions(w.businessId, w.tenant, w.userId, id) };
  }

  @Get('plans/:id/versions/:version')
  version(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Param('version', versionPipe) version: number,
  ): Promise<AdvisoryVersionDetail> {
    const w = who(auth, tenant);
    return this.plans.version(w.businessId, w.tenant, w.userId, id, version);
  }

  /** BA-07: the version as the PDF the client gets, behind a 5-minute link. */
  @Get('plans/:id/versions/:version/pdf')
  versionPdf(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', planPipe) id: string,
    @Param('version', versionPipe) version: number,
  ): Promise<DownloadLink> {
    const w = who(auth, tenant);
    return this.plans.versionPdf(w.businessId, w.tenant, w.userId, id, version);
  }

  // ----- Financial analysis -----

  @Get('financials')
  listFinancials(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(FinancialsQuery)) q: Out<typeof FinancialsQuery>,
  ): Promise<AdvisoryFinancialPage> {
    const w = who(auth, tenant);
    return this.financials.list(w.businessId, w.tenant, w.userId, q);
  }

  // ----- Goals and milestones -----

  @Get('goals')
  listGoals(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(GoalsQuery)) q: Out<typeof GoalsQuery>,
  ): Promise<AdvisoryGoalPage> {
    const w = who(auth, tenant);
    return this.goals.list(w.businessId, w.tenant, w.userId, q);
  }

  @Post('goals')
  createGoal(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateGoalBody)) body: Out<typeof CreateGoalBody>,
  ): Promise<AdvisoryGoalDetail> {
    const w = who(auth, tenant);
    return this.goals.create(w.businessId, w.tenant, w.userId, body);
  }

  @Get('goals/:id')
  getGoal(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', goalPipe) id: string,
  ): Promise<AdvisoryGoalDetail> {
    const w = who(auth, tenant);
    return this.goals.get(w.businessId, w.tenant, w.userId, id);
  }

  @Patch('goals/:id')
  updateGoal(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', goalPipe) id: string,
    @Body(new ZodValidationPipe(UpdateGoalBody)) body: Out<typeof UpdateGoalBody>,
  ): Promise<AdvisoryGoalDetail> {
    const w = who(auth, tenant);
    return this.goals.update(w.businessId, w.tenant, w.userId, id, body);
  }

  @Post('goals/:id/archive')
  @HttpCode(200)
  archiveGoal(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', goalPipe) id: string,
  ): Promise<AdvisoryGoalDetail> {
    const w = who(auth, tenant);
    return this.goals.setArchived(w.businessId, w.tenant, w.userId, id, true);
  }

  @Post('goals/:id/restore')
  @HttpCode(200)
  restoreGoal(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', goalPipe) id: string,
  ): Promise<AdvisoryGoalDetail> {
    const w = who(auth, tenant);
    return this.goals.setArchived(w.businessId, w.tenant, w.userId, id, false);
  }

  @Post('goals/:id/milestones')
  addMilestone(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', goalPipe) id: string,
    @Body(new ZodValidationPipe(CreateMilestoneBody)) body: Out<typeof CreateMilestoneBody>,
  ): Promise<AdvisoryMilestone> {
    const w = who(auth, tenant);
    return this.goals.addMilestone(w.businessId, w.tenant, w.userId, id, body);
  }

  @Put('goals/:id/milestones/order')
  reorderMilestones(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', goalPipe) id: string,
    @Body(new ZodValidationPipe(ReorderMilestonesBody)) body: Out<typeof ReorderMilestonesBody>,
  ): Promise<AdvisoryGoalDetail> {
    const w = who(auth, tenant);
    return this.goals.reorderMilestones(w.businessId, w.tenant, w.userId, id, body);
  }

  @Patch('milestones/:id')
  updateMilestone(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', milestonePipe) id: string,
    @Body(new ZodValidationPipe(UpdateMilestoneBody)) body: Out<typeof UpdateMilestoneBody>,
  ): Promise<AdvisoryMilestone> {
    const w = who(auth, tenant);
    return this.goals.updateMilestone(w.businessId, w.tenant, w.userId, id, body);
  }

  // ----- Recommendations and action items -----

  @Get('recommendations')
  listRecommendations(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(RecommendationsQuery)) q: Out<typeof RecommendationsQuery>,
  ): Promise<AdvisoryRecommendationPage> {
    const w = who(auth, tenant);
    return this.actions.listRecommendations(w.businessId, w.tenant, w.userId, q);
  }

  @Post('recommendations')
  createRecommendation(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateRecommendationBody))
    body: Out<typeof CreateRecommendationBody>,
  ): Promise<AdvisoryRecommendationRow> {
    const w = who(auth, tenant);
    return this.actions.createRecommendation(w.businessId, w.tenant, w.userId, body);
  }

  @Patch('recommendations/:id')
  updateRecommendation(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', recommendationPipe) id: string,
    @Body(new ZodValidationPipe(UpdateRecommendationBody))
    body: Out<typeof UpdateRecommendationBody>,
  ): Promise<AdvisoryRecommendationRow> {
    const w = who(auth, tenant);
    return this.actions.updateRecommendation(w.businessId, w.tenant, w.userId, id, body);
  }

  @Get('action-items')
  listActionItems(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ActionItemsQuery)) q: Out<typeof ActionItemsQuery>,
  ): Promise<AdvisoryActionItemPage> {
    const w = who(auth, tenant);
    return this.actions.listActionItems(w.businessId, w.tenant, w.userId, q);
  }

  @Post('action-items')
  createActionItem(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateActionItemBody)) body: Out<typeof CreateActionItemBody>,
  ): Promise<AdvisoryActionItemRow> {
    const w = who(auth, tenant);
    return this.actions.createActionItem(w.businessId, w.tenant, w.userId, body);
  }

  @Patch('action-items/:id')
  updateActionItem(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', actionPipe) id: string,
    @Body(new ZodValidationPipe(UpdateActionItemBody)) body: Out<typeof UpdateActionItemBody>,
  ): Promise<AdvisoryActionItemRow> {
    const w = who(auth, tenant);
    return this.actions.updateActionItem(w.businessId, w.tenant, w.userId, id, body);
  }

  /** A-X11: an action item's progress notes. */
  @Get('action-items/:id/notes')
  actionNotes(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', actionPipe) id: string,
  ): Promise<AdvisoryActionNoteList> {
    const w = who(auth, tenant);
    return this.actions.actionNotes(w.businessId, w.tenant, w.userId, id);
  }

  /** A-X11: adds a progress note, optionally with the item's new status. */
  @Post('action-items/:id/notes')
  addActionNote(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', actionPipe) id: string,
    @Body(new ZodValidationPipe(AddActionNoteBody)) body: Out<typeof AddActionNoteBody>,
  ): Promise<AdvisoryActionNoteList> {
    const w = who(auth, tenant);
    return this.actions.addActionNote(w.businessId, w.tenant, w.userId, id, body);
  }

  // ----- Meetings, resources, settings -----

  @Get('meetings')
  meetings(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(MeetingsQuery)) q: Out<typeof MeetingsQuery>,
  ): Promise<AdvisoryMeetingPage> {
    const w = who(auth, tenant);
    return this.overview.meetings(w.businessId, w.tenant, w.userId, q);
  }

  /** The Reports tab: live counts for the clients the caller reaches; figures need the permission. */
  @Get('reports')
  reports(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ReportsQuery)) q: Out<typeof ReportsQuery>,
  ): Promise<AdvisoryReports> {
    const w = who(auth, tenant);
    return this.reportsService.reports(w.businessId, w.tenant, w.userId, q);
  }

  /** A-X10: the built-in library (with the firm's edits), then the firm's own resources. */
  @Get('resources')
  async resources(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ResourcesQuery)) q: Out<typeof ResourcesQuery>,
  ): Promise<AdvisoryResourceList> {
    const w = who(auth, tenant);
    return { items: await this.overview.resources(w.businessId, w.tenant, w.userId, q) };
  }

  /** A-X10 (Q28): adds the firm's own resource (Owner and Admin, or "Manage"). */
  @Post('resources')
  createResource(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(SaveResourceBody)) body: Out<typeof SaveResourceBody>,
  ): Promise<AdvisoryResource> {
    const w = who(auth, tenant);
    return this.library.create(w.businessId, w.tenant, w.userId, body);
  }

  /** A-X10: step 1 of a resource file's upload. */
  @Post('resources/files')
  startResourceFile(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(StartResourceFileBody)) body: Out<typeof StartResourceFileBody>,
  ): Promise<UploadTicket> {
    const w = who(auth, tenant);
    return this.library.ticket(w.businessId, w.tenant, w.userId, body);
  }

  /** A-X10: step 3: the stored bytes checked and the file recorded (CHECKING until scanned). */
  @Post('resources/files/confirm')
  confirmResourceFile(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(ConfirmResourceFileBody)) body: Out<typeof ConfirmResourceFileBody>,
  ): Promise<AdvisoryResourceFile> {
    const w = who(auth, tenant);
    return this.library.confirm(w.businessId, w.tenant, w.userId, body.uploadToken);
  }

  /** A-X10: edits the firm's own resource, or its copy of a built-in one. */
  @Put('resources/:key')
  updateResource(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('key', new ZodValidationPipe(AdvisoryResourceKey)) key: string,
    @Body(new ZodValidationPipe(SaveResourceBody)) body: Out<typeof SaveResourceBody>,
  ): Promise<AdvisoryResource> {
    const w = who(auth, tenant);
    return this.library.update(w.businessId, w.tenant, w.userId, key, body);
  }

  /** A-X10: the firm's own resource leaves the library; a built-in one is 409. */
  @Post('resources/:key/archive')
  @HttpCode(200)
  archiveResource(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('key', new ZodValidationPipe(AdvisoryResourceKey)) key: string,
  ): Promise<OkResponse> {
    const w = who(auth, tenant);
    return this.library.archive(w.businessId, w.tenant, w.userId, key);
  }

  /** A-X10: a 5-minute link to the resource's file: 409 SCAN_PENDING or FILE_BLOCKED until clean. */
  @Get('resources/:key/file')
  resourceFile(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('key', new ZodValidationPipe(AdvisoryResourceKey)) key: string,
  ): Promise<DownloadLink> {
    const w = who(auth, tenant);
    return this.library.fileLink(w.businessId, w.tenant, w.userId, key);
  }

  @Post('resources/:key/send')
  @HttpCode(200)
  sendResource(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('key', new ZodValidationPipe(AdvisoryResourceKey)) key: string,
    @Body(new ZodValidationPipe(SendResourceBody)) body: Out<typeof SendResourceBody>,
  ): Promise<OkResponse> {
    const w = who(auth, tenant);
    return this.overview.sendResource(w.businessId, w.tenant, w.userId, key, body);
  }

  /** B28: what the client would receive, and the eligibility checks; nothing is sent. */
  @Post('resources/:key/preview')
  @HttpCode(200)
  previewResource(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('key', new ZodValidationPipe(AdvisoryResourceKey)) key: string,
    @Body(new ZodValidationPipe(PreviewResourceBody)) body: Out<typeof PreviewResourceBody>,
  ): Promise<AdvisoryResourcePreview> {
    const w = who(auth, tenant);
    return this.overview.previewResource(w.businessId, w.tenant, w.userId, key, body);
  }

  @Get('settings')
  settings(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AdvisorySettingsView> {
    const w = who(auth, tenant);
    return this.overview.settings(w.businessId, w.tenant, w.userId);
  }

  @Put('settings')
  saveSettings(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(SettingsBody)) body: Out<typeof SettingsBody>,
  ): Promise<AdvisorySettingsView> {
    const w = who(auth, tenant);
    return this.overview.saveSettings(w.businessId, w.tenant, w.userId, body);
  }

  /** A-X02: the firm's industry choices. */
  @Get('industries')
  industries(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<AdvisoryIndustryList> {
    const w = who(auth, tenant);
    return this.overview.industries(w.businessId, w.tenant, w.userId);
  }

  /** A-X02 (Advisory Admin): saves the industry list. */
  @Put('industries')
  saveIndustries(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(IndustriesBody)) body: Out<typeof IndustriesBody>,
  ): Promise<AdvisoryIndustryList> {
    const w = who(auth, tenant);
    return this.overview.saveIndustries(w.businessId, w.tenant, w.userId, body);
  }
}
