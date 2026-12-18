import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { UploadTicket } from '../documents/schemas.js';
import {
  BusinessEntity,
  BusinessEntityId,
  BusinessEntityList,
  BusinessEntityLogoUploadConfirmRequest,
  BusinessEntityLogoUploadRequest,
  CreateBusinessEntityRequest,
  UpdateBusinessEntityRequest,
} from './schemas.js';

const BASE = '/business/entities';
const one = (id: string) => `${BASE}/${parseInput(BusinessEntityId, id)}`;
const post = (body?: unknown) => ({ method: 'POST', ...(body === undefined ? {} : { body }) });

export function createBusinessEntitiesClient(request: ApiRequest) {
  return {
    list: async (includeArchived = false) =>
      request(BusinessEntityList, `${BASE}${toQuery({ includeArchived })}`),
    create: async (body: CreateBusinessEntityRequest) =>
      request(BusinessEntity, BASE, {
        method: 'POST',
        body: parseInput(CreateBusinessEntityRequest, body),
      }),
    update: async (id: string, body: UpdateBusinessEntityRequest) =>
      request(BusinessEntity, one(id), {
        method: 'PATCH',
        body: parseInput(UpdateBusinessEntityRequest, body),
      }),
    archive: async (id: string) => request(BusinessEntity, `${one(id)}/archive`, post()),
    restore: async (id: string) => request(BusinessEntity, `${one(id)}/restore`, post()),
    logoUpload: async (id: string, body: BusinessEntityLogoUploadRequest) =>
      request(
        UploadTicket,
        `${one(id)}/logo/uploads`,
        post(parseInput(BusinessEntityLogoUploadRequest, body)),
      ),
    confirmLogoUpload: async (id: string, body: { uploadToken: string }) =>
      request(
        BusinessEntity,
        `${one(id)}/logo/uploads/confirm`,
        post(parseInput(BusinessEntityLogoUploadConfirmRequest, body)),
      ),
    removeLogo: async (id: string, variant: 'dark' | 'light' = 'dark') =>
      request(BusinessEntity, `${one(id)}/logo${toQuery({ variant })}`, { method: 'DELETE' }),
  };
}

export type BusinessEntitiesClient = ReturnType<typeof createBusinessEntitiesClient>;
