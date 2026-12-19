import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Database, Prisma, TxClient } from '@firmivra/db';
import type {
  BusinessEntity,
  CreateBusinessEntityRequest,
  UpdateBusinessEntityRequest,
} from '@firmivra/types';
import { AuditService } from '../audit/audit.service.js';
import { TenantPrisma } from '../database/database.module.js';
import { DATABASE } from '../database/database.module.js';

type CreateBody = CreateBusinessEntityRequest;
type UpdateBody = UpdateBusinessEntityRequest;

const select = {
  id: true,
  legalName: true,
  isDefault: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
  logoKey: true,
  logoLightKey: true,
} satisfies Prisma.BusinessEntitySelect;

type Row = Prisma.BusinessEntityGetPayload<{ select: typeof select }>;

const view = (row: Row): BusinessEntity => ({
  id: row.id,
  legalName: row.legalName,
  isDefault: row.isDefault,
  hasLogo: row.logoKey !== null,
  hasLightLogo: row.logoLightKey !== null,
  archivedAt: row.archivedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  version: row.updatedAt.toISOString(),
  addressLine1: row.addressLine1,
  addressLine2: row.addressLine2,
  city: row.city,
  state: row.state,
  postalCode: row.postalCode,
  country: row.country,
});

const conflict = (code: string, message: string) => new ConflictException({ code, message });
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Entity not found' });
const isUniqueViolation = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 'P2002';

@Injectable()
export class BusinessEntitiesService {
  constructor(
    @Inject(DATABASE) private readonly database: Database,
    private readonly tenantPrisma: TenantPrisma,
    private readonly audit: AuditService,
  ) {}

  async list(businessId: string, includeArchived: boolean) {
    const rows = await this.tenantPrisma.db.businessEntity.findMany({
      where: { businessId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ archivedAt: 'asc' }, { isDefault: 'desc' }, { legalName: 'asc' }],
      select,
    });
    return { items: rows.map(view) };
  }

  async get(businessId: string, id: string): Promise<BusinessEntity> {
    const row = await this.tenantPrisma.db.businessEntity.findFirst({
      where: { businessId, id },
      select,
    });
    if (!row) throw notFound();
    return view(row);
  }

  async create(businessId: string, body: CreateBody): Promise<BusinessEntity> {
    try {
      const row = await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
        await this.lockFirm(tx, businessId);
        if (body.isDefault) await this.clearDefault(tx, businessId);
        return tx.businessEntity.create({
          data: {
            businessId,
            legalName: body.legalName.trim(),
            isDefault: body.isDefault ?? false,
            addressLine1: body.addressLine1 ?? null,
            addressLine2: body.addressLine2 ?? null,
            city: body.city ?? null,
            state: body.state ?? null,
            postalCode: body.postalCode ?? null,
            country: body.country ?? 'US',
          },
          select,
        });
      });
      await this.audit.log('business_entity.created', { type: 'business_entity', id: row.id });
      return view(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw conflict('DUPLICATE_ENTITY_NAME', 'An active entity already uses that legal name');
      throw error;
    }
  }

  async update(businessId: string, id: string, body: UpdateBody): Promise<BusinessEntity> {
    const { version, ...changes } = body;
    try {
      const result = await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
        await this.lockFirm(tx, businessId);
        await tx.$queryRaw`SELECT id FROM business_entities WHERE business_id = ${businessId}::uuid AND id = ${id}::uuid FOR UPDATE`;
        const current = await tx.businessEntity.findFirst({
          where: { businessId, id, archivedAt: null },
          select,
        });
        if (!current) throw notFound();
        if (current.updatedAt.toISOString() !== version)
          throw conflict('ENTITY_CHANGED', 'This entity changed. Reload it and try again.');
        if (changes.isDefault) await this.clearDefault(tx, businessId, id);
        return tx.businessEntity.update({
          where: { businessId_id: { businessId, id } },
          data: {
            ...changes,
            ...(changes.legalName !== undefined ? { legalName: changes.legalName.trim() } : {}),
          },
          select,
        });
      });
      await this.audit.log('business_entity.updated', { type: 'business_entity', id });
      return view(result);
    } catch (error) {
      if (isUniqueViolation(error))
        throw conflict('DUPLICATE_ENTITY_NAME', 'An active entity already uses that legal name');
      throw error;
    }
  }

  async archive(businessId: string, id: string): Promise<BusinessEntity> {
    const row = await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
      await this.lockFirm(tx, businessId);
      const current = await tx.businessEntity.findFirst({
        where: { businessId, id, archivedAt: null },
        select,
      });
      if (!current) throw notFound();
      return tx.businessEntity.update({
        where: { businessId_id: { businessId, id } },
        data: { archivedAt: new Date(), isDefault: false },
        select,
      });
    });
    await this.audit.log('business_entity.archived', { type: 'business_entity', id });
    return view(row);
  }

  async restore(businessId: string, id: string): Promise<BusinessEntity> {
    try {
      const row = await this.database.withScope({ kind: 'business', businessId }, async (tx) => {
        await this.lockFirm(tx, businessId);
        const current = await tx.businessEntity.findFirst({
          where: { businessId, id, archivedAt: { not: null } },
          select,
        });
        if (!current) throw notFound();
        return tx.businessEntity.update({
          where: { businessId_id: { businessId, id } },
          data: { archivedAt: null },
          select,
        });
      });
      await this.audit.log('business_entity.restored', { type: 'business_entity', id });
      return view(row);
    } catch (error) {
      if (isUniqueViolation(error))
        throw conflict('DUPLICATE_ENTITY_NAME', 'An active entity already uses that legal name');
      throw error;
    }
  }

  private async lockFirm(tx: TxClient, businessId: string) {
    await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR NO KEY UPDATE`;
  }

  private async clearDefault(tx: TxClient, businessId: string, exceptId?: string) {
    await tx.businessEntity.updateMany({
      where: {
        businessId,
        isDefault: true,
        archivedAt: null,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      data: { isDefault: false },
    });
  }
}
