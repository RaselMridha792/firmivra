import { Inject, Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { type Database } from '@firmivra/db';
import type {
  CreateEmbedOriginRequest,
  EmbedOriginsListResponse,
  PlatformEmbedOriginItem,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { AdminPrisma } from '../firm-applications/admin-prisma.js';
import { DATABASE } from '../database/database.module.js';

@Injectable()
export class AdminWebsiteService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly admin: AdminPrisma,
    private readonly audit: AuditService,
  ) {}

  async origins(): Promise<EmbedOriginsListResponse> {
    return this.admin.transaction(async (tx) => {
      const items = await tx.platformEmbedOrigin.findMany({
        orderBy: { createdAt: 'desc' },
      });
      return {
        items: items.map((i) => ({
          id: i.id,
          origin: i.origin,
          firmSlug: i.firmSlug,
          firmName: i.firmName,
          allowedWidgets: i.allowedWidgets,
          status: i.status as 'ACTIVE' | 'PENDING' | 'REVOKED',
          notes: i.notes,
          createdAt: i.createdAt.toISOString(),
          updatedAt: i.updatedAt.toISOString(),
        })),
        total: items.length,
      };
    });
  }

  async createOrigin(body: CreateEmbedOriginRequest): Promise<PlatformEmbedOriginItem> {
    const cleanOrigin = body.origin.trim().toLowerCase();

    return this.admin.transaction(async (tx) => {
      const existing = await tx.platformEmbedOrigin.findUnique({
        where: { origin: cleanOrigin },
      });
      if (existing) {
        throw new ConflictException({
          code: 'ORIGIN_ALREADY_EXISTS',
          message: `The origin ${cleanOrigin} is already authorized.`,
        });
      }

      const created = await tx.platformEmbedOrigin.create({
        data: {
          origin: cleanOrigin,
          firmSlug: body.firmSlug ?? null,
          firmName: body.firmName ?? null,
          allowedWidgets: body.allowedWidgets ?? ['booking', 'intake'],
          notes: body.notes ?? null,
          createdByUserId: this.admin.adminUserId,
        },
      });

      await this.audit.logIn(
        tx,
        'website_embed_origin.created',
        { type: 'platform_embed_origin', id: created.id },
        { origin: cleanOrigin, firmSlug: body.firmSlug },
      );

      return {
        id: created.id,
        origin: created.origin,
        firmSlug: created.firmSlug,
        firmName: created.firmName,
        allowedWidgets: created.allowedWidgets,
        status: created.status as 'ACTIVE' | 'PENDING' | 'REVOKED',
        notes: created.notes,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
      };
    });
  }

  async deleteOrigin(id: string): Promise<{ ok: true }> {
    return this.admin.transaction(async (tx) => {
      const existing = await tx.platformEmbedOrigin.findUnique({
        where: { id },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'That authorized origin was not found.',
        });
      }

      await tx.platformEmbedOrigin.delete({ where: { id } });

      await this.audit.logIn(
        tx,
        'website_embed_origin.deleted',
        { type: 'platform_embed_origin', id },
        { origin: existing.origin, firmSlug: existing.firmSlug },
      );

      return { ok: true };
    });
  }

  async publicOrigins(): Promise<string[]> {
    const client = this.database.forPlatform();
    const items = await client.platformEmbedOrigin.findMany({
      where: { status: 'ACTIVE' },
      select: { origin: true },
    });
    return items.map((i) => i.origin);
  }
}
