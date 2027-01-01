import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  CreateEmbedOriginRequest,
  type EmbedOriginsListResponse,
  PlatformEmbedOriginId,
  type PlatformEmbedOriginItem,
} from '@firmivra/types';
import { Public, Roles } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { AdminWebsiteService } from './admin-website.service.js';

const pipe = (schema: unknown) => new ZodValidationPipe(schema as never);

@Controller()
export class AdminWebsiteController {
  constructor(private readonly websiteService: AdminWebsiteService) {}

  @Get('admin/website/embed-origins')
  @Roles('SUPER_ADMIN')
  origins(): Promise<EmbedOriginsListResponse> {
    return this.websiteService.origins();
  }

  @Post('admin/website/embed-origins')
  @Roles('SUPER_ADMIN')
  createOrigin(
    @Body(pipe(CreateEmbedOriginRequest)) body: CreateEmbedOriginRequest,
  ): Promise<PlatformEmbedOriginItem> {
    return this.websiteService.createOrigin(body);
  }

  @Delete('admin/website/embed-origins/:id')
  @HttpCode(200)
  @Roles('SUPER_ADMIN')
  deleteOrigin(@Param('id', pipe(PlatformEmbedOriginId)) id: string): Promise<{ ok: true }> {
    return this.websiteService.deleteOrigin(id);
  }

  @Get('public/embed-origins')
  @Public()
  publicOrigins(): Promise<string[]> {
    return this.websiteService.publicOrigins();
  }
}
