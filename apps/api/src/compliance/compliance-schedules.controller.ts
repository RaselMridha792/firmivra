import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import type { z } from 'zod';
import {
  type ClientServiceSchedules,
  type ComplianceDeadline,
  ComplianceDeadlineId,
  type ComplianceTarget,
  type FirmServiceScheduleList,
  type MyServiceSchedules,
  type ReminderNowPreview,
  SendReminderNowRequest,
  type SendReminderNowResult,
  ServiceSchedule,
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
import { actorOf, clientAccountOf } from '../workspaces/common.js';
import { ComplianceDeadlineActionsService } from './compliance-deadline-actions.service.js';
import { ComplianceReminderNowService } from './compliance-reminder-now.service.js';
import { ComplianceSchedulesService } from './compliance-schedules.service.js';

const uuid = new ZodValidationPipe(ComplianceDeadlineId);
const schedule = new ZodValidationPipe(ServiceSchedule);

/** Compliance Review 3 on one deadline: its target date (D01), D04 and Send Reminder Now. */
@Controller('business/compliance/deadlines')
@Access('COMPLIANCE')
@Roles(...FIRM_STAFF)
export class DeadlineSchedulesController {
  constructor(
    private readonly schedules: ComplianceSchedulesService,
    private readonly actions: ComplianceDeadlineActionsService,
    private readonly reminders: ComplianceReminderNowService,
  ) {}

  /** D01: the firm's target date and which schedule gives it. */
  @Get(':id/target')
  target(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) id: string,
  ): Promise<ComplianceTarget> {
    return this.schedules.target(tenant.businessId, actorOf(auth, tenant), id);
  }

  /** D04: drops the deadline's own reminders; it follows the firm's default again. */
  @Delete(':id/reminders')
  @Access('COMPLIANCE', 'EDIT')
  useDefaultReminders(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) id: string,
  ): Promise<ComplianceDeadline> {
    return this.actions.useDefaultReminders(tenant.businessId, actorOf(auth, tenant), id);
  }

  /** Who a reminder sent now would reach, and how. It sends nothing. */
  @Get(':id/reminder-now')
  @Access('COMPLIANCE', 'EDIT')
  previewReminder(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) id: string,
  ): Promise<ReminderNowPreview> {
    return this.reminders.preview(tenant.businessId, actorOf(auth, tenant), id);
  }

  @Post(':id/reminder-now')
  @HttpCode(200)
  @Access('COMPLIANCE', 'EDIT')
  sendReminder(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(SendReminderNowRequest))
    body: z.output<typeof SendReminderNowRequest>,
  ): Promise<SendReminderNowResult> {
    return this.reminders.send(tenant.businessId, actorOf(auth, tenant), id, body);
  }
}

/**
 * D01: the firm's default schedule for each service. It sets the target of every client with no
 * schedule of their own, so only Owners and Admins change it; Staff read it.
 */
@Controller('business/compliance/service-schedules')
@Access('COMPLIANCE')
@Roles(...FIRM_STAFF)
export class FirmSchedulesController {
  constructor(private readonly schedules: ComplianceSchedulesService) {}

  @Get()
  list(@CurrentTenant() tenant: TenantContext): Promise<FirmServiceScheduleList> {
    return this.schedules.firm(tenant.businessId);
  }

  @Put(':serviceId')
  @Access('COMPLIANCE', 'EDIT')
  @Roles(...FIRM_MANAGERS)
  save(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('serviceId', uuid) serviceId: string,
    @Body(schedule) body: ServiceSchedule,
  ): Promise<FirmServiceScheduleList> {
    return this.schedules.saveFirm(tenant.businessId, actorOf(auth, tenant), serviceId, body);
  }

  @Delete(':serviceId')
  @Access('COMPLIANCE', 'EDIT')
  @Roles(...FIRM_MANAGERS)
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('serviceId', uuid) serviceId: string,
  ): Promise<FirmServiceScheduleList> {
    return this.schedules.saveFirm(tenant.businessId, actorOf(auth, tenant), serviceId, null);
  }
}

/** D01: one client's schedules, as the firm sees and sets them. */
@Controller('business/clients/:id/compliance/schedules')
@Access('COMPLIANCE')
@Roles(...FIRM_STAFF)
export class ClientSchedulesController {
  constructor(private readonly schedules: ComplianceSchedulesService) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) clientId: string,
  ): Promise<ClientServiceSchedules> {
    return this.schedules.client(tenant.businessId, actorOf(auth, tenant), clientId);
  }

  @Put(':serviceId')
  @Access('COMPLIANCE', 'EDIT')
  save(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) clientId: string,
    @Param('serviceId', uuid) serviceId: string,
    @Body(schedule) body: ServiceSchedule,
  ): Promise<ClientServiceSchedules> {
    const actor = actorOf(auth, tenant);
    return this.schedules.saveClient(tenant.businessId, actor, clientId, serviceId, body);
  }

  @Delete(':serviceId')
  @Access('COMPLIANCE', 'EDIT')
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', uuid) clientId: string,
    @Param('serviceId', uuid) serviceId: string,
  ): Promise<ClientServiceSchedules> {
    const actor = actorOf(auth, tenant);
    return this.schedules.saveClient(tenant.businessId, actor, clientId, serviceId, null);
  }
}

/**
 * D01 on the client portal: the signed-in client's own preference for each of their services. The
 * client comes from the session, never the URL; the main login changes it, a spouse login reads.
 */
@Controller('portal/:firmSlug/me/compliance/schedules')
@Roles('CLIENT')
export class MySchedulesController {
  constructor(private readonly schedules: ComplianceSchedulesService) {}

  @Get()
  list(@CurrentTenant() tenant: TenantContext): Promise<MyServiceSchedules> {
    return this.schedules.mine(tenant.businessId, clientAccountOf(tenant));
  }

  @Put(':serviceId')
  save(
    @CurrentTenant() tenant: TenantContext,
    @Param('serviceId', uuid) serviceId: string,
    @Body(schedule) body: ServiceSchedule,
  ): Promise<MyServiceSchedules> {
    return this.schedules.saveMine(tenant.businessId, clientAccountOf(tenant), serviceId, body);
  }

  @Delete(':serviceId')
  remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('serviceId', uuid) serviceId: string,
  ): Promise<MyServiceSchedules> {
    return this.schedules.saveMine(tenant.businessId, clientAccountOf(tenant), serviceId, null);
  }
}
