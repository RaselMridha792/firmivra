import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import {
  type MyAnnouncementPreferences,
  type OkResponse,
  type ServiceTemplateLinkList,
  UpdateMyAnnouncementPreferences,
} from '@firmivra/types';
import {
  Access,
  CurrentAuth,
  CurrentTenant,
  FIRM_MANAGERS,
  FIRM_STAFF,
  Public,
  Roles,
} from '../auth/decorators.js';
import type { AuthContext, TenantContext } from '../common/request-context.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { actorOf } from '../workspaces/common.js';
import {
  CreateAudienceGroupBody,
  CreateDraftApprovalBody,
  CreateEsignLinkBody,
  CreateOptOutBody,
  CreatePackageLinkBody,
  CreateServiceLinkBody,
  CreateWorkflowLinkBody,
  ServiceLinksQuery,
  UpdateLinkBody,
} from './template-links.input.js';
import { TemplateLinksService } from './template-links.service.js';

const OK: OkResponse = { ok: true };
type Out<S extends z.ZodType> = z.output<S>;

/** T75 Templates Review 3 DB items 1-4: Owner/Admin manage the links, all staff can read them. */
@Controller('business/template-links')
@Access('TEMPLATES')
@Roles(...FIRM_STAFF)
export class TemplateLinksController {
  constructor(private readonly links: TemplateLinksService) {}

  // 1. Agreement template -> Firm Sign template
  @Get('esign')
  listEsign(@CurrentTenant() t: TenantContext): Promise<unknown[]> {
    return this.links.list(t.businessId, 'esign');
  }
  @Post('esign')
  @Roles(...FIRM_MANAGERS)
  createEsign(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreateEsignLinkBody)) body: Out<typeof CreateEsignLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'esign', body);
  }
  @Put('esign/:id')
  @Roles(...FIRM_MANAGERS)
  updateEsign(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateLinkBody)) body: Out<typeof UpdateLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.update(t.businessId, 'esign', id, body);
  }
  @Delete('esign/:id')
  @Roles(...FIRM_MANAGERS)
  async removeEsign(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
  ): Promise<OkResponse> {
    await this.links.remove(t.businessId, 'esign', id);
    return OK;
  }

  // 2a. Announcement audience groups
  @Get('audience-groups')
  listAudienceGroups(@CurrentTenant() t: TenantContext): Promise<unknown[]> {
    return this.links.list(t.businessId, 'audience-groups');
  }
  @Post('audience-groups')
  @Roles(...FIRM_MANAGERS)
  createAudienceGroup(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreateAudienceGroupBody)) body: Out<typeof CreateAudienceGroupBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'audience-groups', body);
  }
  @Put('audience-groups/:id')
  @Roles(...FIRM_MANAGERS)
  updateAudienceGroup(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateLinkBody)) body: Out<typeof UpdateLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.update(t.businessId, 'audience-groups', id, body);
  }
  @Delete('audience-groups/:id')
  @Roles(...FIRM_MANAGERS)
  async removeAudienceGroup(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
  ): Promise<OkResponse> {
    await this.links.remove(t.businessId, 'audience-groups', id);
    return OK;
  }

  // 2b. Announcement opt-outs (created by staff or by the no-login confirm link)
  @Get('opt-outs')
  listOptOuts(@CurrentTenant() t: TenantContext): Promise<unknown[]> {
    return this.links.list(t.businessId, 'opt-outs');
  }
  @Post('opt-outs')
  @Roles(...FIRM_MANAGERS)
  createOptOut(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreateOptOutBody)) body: Out<typeof CreateOptOutBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'opt-outs', body);
  }
  @Delete('opt-outs/:id')
  @Roles(...FIRM_MANAGERS)
  async removeOptOut(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
  ): Promise<OkResponse> {
    await this.links.remove(t.businessId, 'opt-outs', id);
    return OK;
  }

  // 3. Structure -> workflow link
  @Get('workflows')
  listWorkflows(@CurrentTenant() t: TenantContext): Promise<unknown[]> {
    return this.links.list(t.businessId, 'workflows');
  }
  @Post('workflows')
  @Roles(...FIRM_MANAGERS)
  createWorkflow(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreateWorkflowLinkBody)) body: Out<typeof CreateWorkflowLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'workflows', body);
  }
  @Put('workflows/:id')
  @Roles(...FIRM_MANAGERS)
  updateWorkflow(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateLinkBody)) body: Out<typeof UpdateLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.update(t.businessId, 'workflows', id, body);
  }
  @Delete('workflows/:id')
  @Roles(...FIRM_MANAGERS)
  async removeWorkflow(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
  ): Promise<OkResponse> {
    await this.links.remove(t.businessId, 'workflows', id);
    return OK;
  }

  // 4a. Service or package -> template
  @Get('services')
  listServices(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Query(new ZodValidationPipe(ServiceLinksQuery)) q: Out<typeof ServiceLinksQuery>,
  ): Promise<ServiceTemplateLinkList> {
    return this.links.serviceLinks(t.businessId, actorOf(a, t), q);
  }
  @Post('services')
  @Roles(...FIRM_MANAGERS)
  createService(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreateServiceLinkBody)) body: Out<typeof CreateServiceLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'services', body);
  }
  @Post('packages')
  @Roles(...FIRM_MANAGERS)
  createPackage(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreatePackageLinkBody)) body: Out<typeof CreatePackageLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'services', body);
  }
  @Put('services/:id')
  @Roles(...FIRM_MANAGERS)
  updateService(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateLinkBody)) body: Out<typeof UpdateLinkBody>,
  ): Promise<{ id: string }> {
    return this.links.update(t.businessId, 'services', id, body);
  }
  @Delete('services/:id')
  @Roles(...FIRM_MANAGERS)
  async removeService(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
  ): Promise<OkResponse> {
    await this.links.remove(t.businessId, 'services', id);
    return OK;
  }

  // 4b. One bookkeeping draft report approval
  @Get('draft-approvals')
  listDraftApprovals(@CurrentTenant() t: TenantContext): Promise<unknown[]> {
    return this.links.list(t.businessId, 'draft-approvals');
  }
  @Post('draft-approvals')
  @Roles(...FIRM_MANAGERS)
  createDraftApproval(
    @CurrentAuth() a: AuthContext,
    @CurrentTenant() t: TenantContext,
    @Body(new ZodValidationPipe(CreateDraftApprovalBody)) body: Out<typeof CreateDraftApprovalBody>,
  ): Promise<{ id: string }> {
    return this.links.create(t.businessId, actorOf(a, t), 'draft-approvals', body);
  }
  @Delete('draft-approvals/:id')
  @Roles(...FIRM_MANAGERS)
  async removeDraftApproval(
    @CurrentTenant() t: TenantContext,
    @Param('id') id: string,
  ): Promise<OkResponse> {
    await this.links.remove(t.businessId, 'draft-approvals', id);
    return OK;
  }
}

/**
 * R3-R05: a no-login unsubscribe link. Opening the page only checks that the hashed token is
 * valid and names no client; the confirm button is the single action that records the opt-out.
 */
@Controller('announcement-unsubscribe')
@Public()
export class AnnouncementUnsubscribeController {
  constructor(private readonly links: TemplateLinksService) {}

  @Get(':token')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  info(@Param('token') token: string): Promise<{ expiresAt: string; firmSlug: string }> {
    return this.links.unsubscribeInfo(token);
  }

  @Post(':token/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async confirm(@Param('token') token: string): Promise<OkResponse> {
    await this.links.confirmUnsubscribe(token);
    return OK;
  }
}

/**
 * R3-R05 (portal My Profile): the client's own announcement preference at this firm. The client
 * comes from their login, never the URL; another firm's login is refused by the guards.
 */
@Controller('portal/:firmSlug/me/announcement-preferences')
@Roles('CLIENT')
export class MyAnnouncementPreferencesController {
  constructor(private readonly links: TemplateLinksService) {}

  @Get()
  get(@CurrentTenant() tenant: TenantContext | undefined): Promise<MyAnnouncementPreferences> {
    const me = clientOf(tenant);
    return this.links.myAnnouncementPreferences(me.businessId, me.clientAccountId);
  }

  @Put()
  update(
    @CurrentTenant() tenant: TenantContext | undefined,
    @Body(new ZodValidationPipe(UpdateMyAnnouncementPreferences))
    body: Out<typeof UpdateMyAnnouncementPreferences>,
  ): Promise<MyAnnouncementPreferences> {
    const me = clientOf(tenant);
    return this.links.setMyAnnouncementPreferences(
      me.businessId,
      me.clientAccountId,
      body.announcements,
    );
  }
}

function clientOf(tenant: TenantContext | undefined) {
  if (tenant?.kind !== 'client') throw new Error('portal routes need a signed-in client');
  return tenant;
}
