import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import type { z } from 'zod';
import {
  AddTaskAttachmentRequest,
  type BulkTaskResult,
  ChecklistItemId,
  type OkResponse,
  ReorderChecklistRequest,
  SetTaskProgressRequest,
  type TaskAssigneeList,
  type TaskAttachment,
  TaskAttachmentId,
  type TaskCalendar,
  type TaskDetail,
  type TaskNotices,
  type TaskSeriesDetail,
  type TaskTemplate,
  TaskId,
  type TaskList,
  type TaskOverviewPage,
  type TaskSummary,
  UpdateTaskAttachmentRequest,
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
import { PermissionGrantsService } from '../roles/permission-grants.service.js';
import { TasksService } from '../workspaces/tasks.service.js';
import { actorOf } from '../workspaces/common.js';
import { TasksQuery } from '../workspaces/input.js';
import {
  BulkTaskRequest,
  ConvertToRecurringRequest,
  CreateTaskDetailRequest,
  DuplicateTaskRequest,
  SaveTaskAsTemplateRequest,
  TaskCalendarQuery,
  TaskOverviewQuery,
  UpdateTaskDetailRequest,
} from './task-input.js';
import { TaskBulkService } from './task-bulk.service.js';
import { TaskReadService } from './task-read.service.js';
import { TaskSeriesService } from './task-series.service.js';
import { TaskTemplatesService } from './task-templates.service.js';
import { TaskWriteService } from './task-write.service.js';

const OK: OkResponse = { ok: true };
const idPipe = new ZodValidationPipe(TaskId);
const itemPipe = new ZodValidationPipe(ChecklistItemId);
const attachmentPipe = new ZodValidationPipe(TaskAttachmentId);

/**
 * The firm's tasks (contract in packages/types/src/tasks): the older list, create and change
 * (client record Tasks tab), and the Tasks module's overview, summary, calendar, detail, actions,
 * checklist, attachments and bulk actions. Owner, Admin and Staff (Staff: only the tasks of
 * clients assigned to them), the permission grid for the other roles (`@Access('TASKS')`). Never
 * a portal route. The firm comes from TenantGuard.
 */
@Controller('business/tasks')
@Access('TASKS')
@Roles(...FIRM_STAFF)
export class TasksController {
  constructor(
    private readonly legacy: TasksService,
    private readonly reader: TaskReadService,
    private readonly writer: TaskWriteService,
    private readonly bulk: TaskBulkService,
    private readonly templates: TaskTemplatesService,
    private readonly series: TaskSeriesService,
    private readonly grants: PermissionGrantsService,
  ) {}

  /**
   * Tasks Review 3 R01: Show to Client that shares a staff-only file needs what Firm Documents'
   * own visibility switch needs (DOCUMENTS EDIT), in the role guard's order: an Owner always; then
   * the member's own change, their custom role's grid, their role's grid.
   */
  private async mayShareDocuments(tenant: TenantContext, userId: string): Promise<boolean> {
    if (tenant.kind !== 'staff') return false;
    if (tenant.role === 'OWNER') return true;
    const own = await this.grants.memberCell(tenant.businessId, userId, 'DOCUMENTS', 'EDIT');
    if (own !== undefined) return own;
    return this.grants.canTenant(tenant, 'DOCUMENTS', 'EDIT');
  }

  // Static routes first: ':id' would take "summary" for an id.

  @Get('summary')
  summary(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<TaskSummary> {
    return this.reader.summary(tenant.businessId, actorOf(auth, tenant));
  }

  /** Bookkeeping Review 3 (N05 one-off): the members a task can go to, readable by Staff. */
  @Get('assignees')
  assignees(@CurrentTenant() tenant: TenantContext): Promise<TaskAssigneeList> {
    return this.reader.assignees(tenant.businessId);
  }

  @Get('overview')
  overview(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(TaskOverviewQuery)) q: z.output<typeof TaskOverviewQuery>,
  ): Promise<TaskOverviewPage> {
    return this.reader.overview(tenant.businessId, actorOf(auth, tenant), q);
  }

  @Get('calendar')
  calendar(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(TaskCalendarQuery)) q: z.output<typeof TaskCalendarQuery>,
  ): Promise<TaskCalendar> {
    return this.reader.calendar(tenant.businessId, actorOf(auth, tenant), q);
  }

  @Post('bulk')
  @HttpCode(200)
  bulkAction(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(BulkTaskRequest)) body: z.output<typeof BulkTaskRequest>,
  ): Promise<BulkTaskResult> {
    return this.bulk.run(tenant.businessId, actorOf(auth, tenant), body);
  }

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(TasksQuery)) query: z.output<typeof TasksQuery>,
  ): Promise<TaskList> {
    return this.legacy.list(tenant.businessId, actorOf(auth, tenant), query);
  }

  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateTaskDetailRequest))
    body: z.output<typeof CreateTaskDetailRequest>,
  ): Promise<TaskDetail> {
    return this.writer.create(tenant.businessId, actorOf(auth, tenant), body);
  }

  @Get(':id')
  get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskDetail> {
    return this.reader.detail(tenant.businessId, actorOf(auth, tenant), id);
  }

  /** Dashboard Review Two §9: the task's reminder history. */
  @Get(':id/notices')
  notices(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskNotices> {
    return this.reader.notices(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(UpdateTaskDetailRequest))
    body: z.output<typeof UpdateTaskDetailRequest>,
  ): Promise<TaskDetail> {
    return this.writer.update(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskDetail> {
    return this.writer.complete(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskDetail> {
    return this.writer.reopen(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskDetail> {
    return this.writer.cancel(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Post(':id/progress')
  @HttpCode(200)
  progress(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(SetTaskProgressRequest))
    body: z.output<typeof SetTaskProgressRequest>,
  ): Promise<TaskDetail> {
    return this.writer.setProgress(
      tenant.businessId,
      actorOf(auth, tenant),
      id,
      body.progress,
      body.blockedReason,
    );
  }

  @Post(':id/duplicate')
  duplicate(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(DuplicateTaskRequest)) body: z.output<typeof DuplicateTaskRequest>,
  ): Promise<TaskDetail> {
    return this.writer.duplicate(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  archive(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskDetail> {
    return this.writer.archive(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  restore(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<TaskDetail> {
    return this.writer.restore(tenant.businessId, actorOf(auth, tenant), id);
  }

  // ----- Templates and recurring series (Owner and Admin) -----

  @Post(':id/save-as-template')
  @Roles(...FIRM_MANAGERS)
  saveAsTemplate(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(SaveTaskAsTemplateRequest))
    body: z.output<typeof SaveTaskAsTemplateRequest>,
  ): Promise<TaskTemplate> {
    return this.templates.fromTask(tenant.businessId, actorOf(auth, tenant), id, body.name);
  }

  @Post(':id/convert-to-recurring')
  @Roles(...FIRM_MANAGERS)
  convertToRecurring(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(ConvertToRecurringRequest))
    body: z.output<typeof ConvertToRecurringRequest>,
  ): Promise<TaskSeriesDetail> {
    return this.series.convert(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  // ----- Checklist -----

  @Put(':id/checklist/order')
  reorderChecklist(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(ReorderChecklistRequest))
    body: z.output<typeof ReorderChecklistRequest>,
  ): Promise<TaskDetail> {
    return this.writer.reorderChecklist(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Post(':id/checklist/:itemId/complete')
  @HttpCode(200)
  completeItem(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('itemId', itemPipe) itemId: string,
  ): Promise<TaskDetail> {
    return this.writer.completeItem(tenant.businessId, actorOf(auth, tenant), id, itemId);
  }

  @Post(':id/checklist/:itemId/reopen')
  @HttpCode(200)
  reopenItem(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('itemId', itemPipe) itemId: string,
  ): Promise<TaskDetail> {
    return this.writer.reopenItem(tenant.businessId, actorOf(auth, tenant), id, itemId);
  }

  // ----- Attachments -----

  @Post(':id/attachments')
  addAttachment(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(AddTaskAttachmentRequest))
    body: z.output<typeof AddTaskAttachmentRequest>,
  ): Promise<TaskAttachment> {
    return this.writer.addAttachment(tenant.businessId, actorOf(auth, tenant), id, body);
  }

  @Patch(':id/attachments/:attachmentId')
  async updateAttachment(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('attachmentId', attachmentPipe) attachmentId: string,
    @Body(new ZodValidationPipe(UpdateTaskAttachmentRequest))
    body: z.output<typeof UpdateTaskAttachmentRequest>,
  ): Promise<TaskAttachment> {
    if (body.shareDocument && !(await this.mayShareDocuments(tenant, auth.userId))) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Sharing files with the client is not permitted for your role',
      });
    }
    return this.writer.updateAttachment(
      tenant.businessId,
      actorOf(auth, tenant),
      id,
      attachmentId,
      body,
    );
  }

  @Delete(':id/attachments/:attachmentId')
  async removeAttachment(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
    @Param('attachmentId', attachmentPipe) attachmentId: string,
  ): Promise<OkResponse> {
    await this.writer.removeAttachment(tenant.businessId, actorOf(auth, tenant), id, attachmentId);
    return OK;
  }
}
