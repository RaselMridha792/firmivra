import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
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
import { LogoService } from '../settings/logo.service.js';
import {
  BusinessEntityId,
  BusinessEntityLogoUploadConfirmRequest,
  BusinessEntityLogoUploadRequest,
  BusinessEntityLogoVariant,
  CreateBusinessEntityRequest,
  UpdateBusinessEntityRequest,
} from '@firmivra/types';
import type { BusinessEntity, BusinessEntityList } from '@firmivra/types';
import type { UploadTicket } from '@firmivra/types';
import { BusinessEntitiesService } from './business-entities.service.js';

const pipe = <S extends z.ZodType>(schema: S) => new ZodValidationPipe(schema);
const entityIdPipe = pipe(BusinessEntityId);
const querySchema = z.strictObject({ includeArchived: z.enum(['true', 'false']).optional() });
const queryPipe = pipe(querySchema);

@Controller('business/entities')
@Access('SERVICES_PRICING')
@Roles(...FIRM_STAFF)
export class BusinessEntitiesController {
  constructor(
    private readonly entities: BusinessEntitiesService,
    private readonly logos: LogoService,
  ) {}

  @Get()
  list(
    @CurrentTenant() tenant: TenantContext,
    @Query(queryPipe) query: z.output<typeof querySchema>,
  ): Promise<BusinessEntityList> {
    return this.entities.list(tenant.businessId, query.includeArchived === 'true');
  }

  @Post()
  @Roles(...FIRM_MANAGERS)
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(pipe(CreateBusinessEntityRequest)) body: z.output<typeof CreateBusinessEntityRequest>,
  ): Promise<BusinessEntity> {
    return this.entities.create(tenant.businessId, body);
  }

  @Get(':id')
  get(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', entityIdPipe) id: string,
  ): Promise<BusinessEntity> {
    return this.entities.get(tenant.businessId, id);
  }

  @Patch(':id')
  @Roles(...FIRM_MANAGERS)
  update(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', entityIdPipe) id: string,
    @Body(pipe(UpdateBusinessEntityRequest)) body: z.output<typeof UpdateBusinessEntityRequest>,
  ): Promise<BusinessEntity> {
    return this.entities.update(tenant.businessId, id, body);
  }

  @Post(':id/archive')
  @Roles(...FIRM_MANAGERS)
  @HttpCode(200)
  archive(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', entityIdPipe) id: string,
  ): Promise<BusinessEntity> {
    return this.entities.archive(tenant.businessId, id);
  }

  @Post(':id/restore')
  @Roles(...FIRM_MANAGERS)
  @HttpCode(200)
  restore(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', entityIdPipe) id: string,
  ): Promise<BusinessEntity> {
    return this.entities.restore(tenant.businessId, id);
  }

  @Post(':id/logo/uploads')
  @Roles(...FIRM_MANAGERS)
  ticket(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id', entityIdPipe) id: string,
    @Body(pipe(BusinessEntityLogoUploadRequest))
    body: z.output<typeof BusinessEntityLogoUploadRequest>,
  ): Promise<UploadTicket> {
    return this.logos.ticketEntity(tenant.businessId, auth.userId, id, body);
  }

  @Post(':id/logo/uploads/confirm')
  @Roles(...FIRM_MANAGERS)
  @HttpCode(200)
  async confirmLogo(
    @CurrentTenant() tenant: TenantContext,
    @CurrentAuth() auth: AuthContext,
    @Param('id', entityIdPipe) id: string,
    @Body(pipe(BusinessEntityLogoUploadConfirmRequest))
    body: z.output<typeof BusinessEntityLogoUploadConfirmRequest>,
  ): Promise<BusinessEntity> {
    await this.logos.confirmEntity(tenant.businessId, auth.userId, id, body);
    return this.entities.get(tenant.businessId, id);
  }

  @Delete(':id/logo')
  @Roles(...FIRM_MANAGERS)
  async removeLogo(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', entityIdPipe) id: string,
    @Query('variant', pipe(BusinessEntityLogoVariant.default('dark')))
    variant: z.infer<typeof BusinessEntityLogoVariant>,
  ): Promise<BusinessEntity> {
    await this.logos.removeEntity(tenant.businessId, id, variant);
    return this.entities.get(tenant.businessId, id);
  }
}
