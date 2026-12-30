// T75 Templates Review 3 DB contract: the API parses every JSON column with zod before it reaches
// the tenant-scoped client, and fixed values are enums (never free text).
import { z } from 'zod';
import {
  CreatePackageTemplateLinkRequest,
  CreateServiceTemplateLinkRequest,
  ServiceTemplateKind,
  ServiceTemplateLinksQuery,
} from '@firmivra/types';
import { badTextPaths } from '../workspaces/input.js';

const clean = <S extends z.ZodType>(schema: S): S =>
  schema.superRefine((value, ctx) => {
    for (const path of badTextPaths(value)) {
      ctx.addIssue({ code: 'custom', path, message: 'Remove the special characters' });
    }
  });

const id = z.uuid();
const name = z.string().trim().min(1).max(120);
const criteriaValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]);
const criteria = z.record(z.string(), criteriaValue);

export const LinkKind = z.enum([
  'esign',
  'audience-groups',
  'opt-outs',
  'workflows',
  'services',
  'draft-approvals',
]);
export type LinkKind = z.output<typeof LinkKind>;

const fieldMapping = z.array(
  clean(
    z.object({
      source: z.string().min(1).max(120),
      target: z.string().min(1).max(120),
    }),
  ),
);

export const CreateEsignLinkBody = clean(
  z.object({ templateId: id, esignTemplateId: id, fieldMapping: fieldMapping.default([]) }),
);
export const CreateAudienceGroupBody = clean(z.object({ name, criteria }));
export const CreateOptOutBody = clean(
  z.object({
    clientId: id,
    channel: z.enum(['EMAIL', 'SMS', 'PORTAL']),
    category: z.enum(['ANNOUNCEMENT', 'CAMPAIGN']).default('ANNOUNCEMENT'),
    source: z.enum(['SIGNUP', 'SETTINGS', 'LINK']).default('SETTINGS'),
  }),
);
export const CreateWorkflowLinkBody = clean(
  z.object({ templateId: id, module: z.enum(['TAX', 'BOOKKEEPING']), workflowKey: name }),
);
export const CreateServiceLinkBody = clean(CreateServiceTemplateLinkRequest);
export const CreatePackageLinkBody = clean(CreatePackageTemplateLinkRequest);
export const ServiceLinksQuery = clean(ServiceTemplateLinksQuery);
export const CreateDraftApprovalBody = clean(z.object({ reportId: id }));

export const UpdateLinkBody = clean(
  z
    .object({
      name: name.optional(),
      criteria: criteria.optional(),
      fieldMapping: fieldMapping.optional(),
      workflowKey: name.optional(),
      kind: ServiceTemplateKind.optional(),
    })
    .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' }),
);
