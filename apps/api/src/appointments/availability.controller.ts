import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  type AvailabilityRules,
  type Availability,
  type BlockConflictList,
  type BlockedTime,
  BlockedTimeId,
  type BlockedTimeList,
  type FreeSlotsBlockResult,
  type MemberAvailability,
  MemberId,
  type OkResponse,
  type StaffDay,
  SetMeetingLinkRequest,
  SetWorkingHoursRequest,
} from '@firmivra/types';
import { Access, CurrentAuth, CurrentTenant, FIRM_STAFF, Roles } from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { BlocksQuery, ConflictsQuery, CreateBlockBody, idParam } from './appointments.input.js';
import { AvailabilityService } from './availability.service.js';
import { SchedulingAvailabilityService } from './scheduling-availability.service.js';
import { DayQuery, RulesBody } from './scheduling.input.js';
import { firmActor } from './request-actors.js';

/**
 * Working hours (R12 step 2) and default meeting links (R14): Owner and Admin read and set every
 * active member's week and link, Staff read and set their own (AV-19; 403 otherwise). A member given
 * Manage on Appointments reads everyone's.
 */
@Controller('business/availability')
@Access('APPOINTMENTS')
@Roles(...FIRM_STAFF)
export class AvailabilityController {
  constructor(
    private readonly availability: AvailabilityService,
    private readonly scheduling: SchedulingAvailabilityService,
  ) {}

  @Get()
  async get(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
  ): Promise<Availability> {
    const actor = firmActor(auth, tenant);
    const all = await this.availability.readsAll(tenant, actor);
    return this.availability.get(tenant.businessId, actor, all);
  }

  // R58: the Staff Availability panel and Edit My Availability's rules.
  @Get('day')
  day(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(DayQuery)) q: z.output<typeof DayQuery>,
  ): Promise<StaffDay> {
    return this.scheduling.day(tenant.businessId, firmActor(auth, tenant), q);
  }

  @Get(':userId/rules')
  rules(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('userId', new ZodValidationPipe(idParam(MemberId))) userId: string,
  ): Promise<AvailabilityRules> {
    return this.scheduling.rules(tenant.businessId, firmActor(auth, tenant), userId);
  }

  @Put(':userId/rules')
  setRules(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('userId', new ZodValidationPipe(idParam(MemberId))) userId: string,
    @Body(new ZodValidationPipe(RulesBody)) body: z.output<typeof RulesBody>,
  ): Promise<AvailabilityRules> {
    return this.scheduling.setRules(tenant.businessId, firmActor(auth, tenant), userId, body);
  }

  @Put(':userId/working-hours')
  setWorkingHours(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('userId', new ZodValidationPipe(idParam(MemberId))) userId: string,
    @Body(new ZodValidationPipe(SetWorkingHoursRequest))
    body: z.output<typeof SetWorkingHoursRequest>,
  ): Promise<MemberAvailability> {
    return this.availability.setWorkingHours(
      tenant.businessId,
      firmActor(auth, tenant),
      userId,
      body,
    );
  }

  @Put(':userId/meeting-link')
  setMeetingLink(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('userId', new ZodValidationPipe(idParam(MemberId))) userId: string,
    @Body(new ZodValidationPipe(SetMeetingLinkRequest))
    body: z.output<typeof SetMeetingLinkRequest>,
  ): Promise<MemberAvailability> {
    return this.availability.setMeetingLink(
      tenant.businessId,
      firmActor(auth, tenant),
      userId,
      body,
    );
  }
}

/**
 * Blocked time (R12 step 2): Owner and Admin read and block anyone or the whole firm; Staff read
 * their own and the whole firm's, and block only themselves (AV-19; 403 otherwise). A block over a scheduled appointment is 409; the
 * conflicts list names them, and free-slots blocks only the time around them.
 */
@Controller('business/blocked-times')
@Access('APPOINTMENTS')
@Roles(...FIRM_STAFF)
export class BlockedTimesController {
  constructor(private readonly availability: AvailabilityService) {}

  @Get()
  async list(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(BlocksQuery)) q: z.output<typeof BlocksQuery>,
  ): Promise<BlockedTimeList> {
    const actor = firmActor(auth, tenant);
    const all = await this.availability.readsAll(tenant, actor);
    return { items: await this.availability.blockedTimes(tenant.businessId, actor, all, q) };
  }

  /** The scheduled appointments a block would cover (who may ask is who may block). */
  @Get('conflicts')
  async conflicts(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ConflictsQuery)) q: z.output<typeof ConflictsQuery>,
  ): Promise<BlockConflictList> {
    return {
      items: await this.availability.blockConflicts(tenant.businessId, firmActor(auth, tenant), q),
    };
  }

  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateBlockBody)) body: z.output<typeof CreateBlockBody>,
  ): Promise<BlockedTime> {
    return this.availability.block(tenant.businessId, firmActor(auth, tenant), body);
  }

  /** "Block available slots only": the block around the appointments it would cover. */
  @Post('free-slots')
  freeSlots(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateBlockBody)) body: z.output<typeof CreateBlockBody>,
  ): Promise<FreeSlotsBlockResult> {
    return this.availability.blockFreeSlots(tenant.businessId, firmActor(auth, tenant), body);
  }

  @Delete(':id')
  remove(
    @CurrentAuth() auth: AuthContext,
    @CurrentTenant() tenant: TenantContext,
    @Param('id', new ZodValidationPipe(idParam(BlockedTimeId))) id: string,
  ): Promise<OkResponse> {
    return this.availability.unblock(tenant.businessId, firmActor(auth, tenant), id);
  }
}
