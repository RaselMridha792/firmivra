import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  type AdminIntegrationRequestDetail,
  AdminIntegrationRequestId,
  ListAdminIntegrationRequestsQuery,
  type ListAdminIntegrationRequestsResponse,
  UpdateAdminIntegrationRequest,
} from '@firmivra/types';
import { Roles } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AdminIntegrationRequestsService } from './integration-requests.service.js';

const pipe = <T extends z.ZodType>(schema: T) => new ZodValidationPipe(schema);

/**
 * Super Admin Integrations: Integration Requests (Integrations Review 3, R07, B02, O13; contract:
 * packages/types/src/admin-integrations/requests.ts). Every firm's requests, one request with its
 * internal note and history, and a change of status and/or internal note. A change to Available or
 * Declined tells the requester once, shortly after (IntegrationRequestNoticeJob); no other status
 * tells anyone.
 */
@Controller('admin/integrations/requests')
@Roles('SUPER_ADMIN')
export class AdminIntegrationRequestsController {
  constructor(private readonly requests: AdminIntegrationRequestsService) {}

  @Get()
  list(
    @Query(pipe(ListAdminIntegrationRequestsQuery))
    q: z.output<typeof ListAdminIntegrationRequestsQuery>,
  ): Promise<ListAdminIntegrationRequestsResponse> {
    return this.requests.list(q);
  }

  @Get(':id')
  get(
    @Param('id', pipe(AdminIntegrationRequestId)) id: string,
  ): Promise<AdminIntegrationRequestDetail> {
    return this.requests.get(id);
  }

  @Patch(':id')
  update(
    @Param('id', pipe(AdminIntegrationRequestId)) id: string,
    @Body(pipe(UpdateAdminIntegrationRequest)) b: z.output<typeof UpdateAdminIntegrationRequest>,
  ): Promise<AdminIntegrationRequestDetail> {
    return this.requests.update(id, b);
  }
}
