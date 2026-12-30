// Templates Review 3 DB items (T75): agreement -> Firm Sign links, announcement audiences and
// opt-outs, structure -> workflow links, service/package -> template links and draft approvals.
// Every route is tenant-scoped through (business_id, id); another firm's record is 404.
import type { CaseModule, RecordDef } from '../world.js';

const B = '/api/v1/business/template-links';

const esignLink = (templateKey = 'tpl'): RecordDef => ({
  async create({ tx, businessId, get }) {
    const row = await tx.esignTemplateLink.create({
      data: {
        businessId,
        templateId: await get(templateKey),
        esignTemplateId: await get('esignTemplate'),
        fieldMapping: [],
      },
    });
    return row.id;
  },
});

const audienceGroup = (): RecordDef => ({
  async create({ tx, businessId }) {
    const row = await tx.communicationAudienceGroup.create({
      data: {
        businessId,
        name: `Fake audience ${Math.random().toString(36).slice(2, 10)}`,
        criteria: { clientTypes: ['INDIVIDUAL'] },
      },
    });
    return row.id;
  },
});

const optOut = (): RecordDef => ({
  async create({ tx, businessId, get }) {
    const row = await tx.communicationOptOut.create({
      data: {
        businessId,
        clientId: await get('client'),
        channel: 'EMAIL',
        category: 'ANNOUNCEMENT',
        source: 'SETTINGS',
      },
    });
    return row.id;
  },
});

const workflowLink = (templateKey = 'tpl'): RecordDef => ({
  async create({ tx, businessId, get }) {
    const row = await tx.templateWorkflowLink.create({
      data: {
        businessId,
        templateId: await get(templateKey),
        module: 'TAX',
        workflowKey: 'Fake workflow',
      },
    });
    return row.id;
  },
});

const serviceLink = (templateKey = 'tpl'): RecordDef => ({
  async create({ tx, businessId, own, get }) {
    const row = await tx.serviceTemplateLink.create({
      data: {
        businessId,
        serviceId: own.service,
        kind: 'INTAKE',
        templateId: await get(templateKey),
      },
    });
    return row.id;
  },
});

const draftApproval = (): RecordDef => ({
  async create({ tx, businessId, owner, get }) {
    const me = await tx.membership.findFirstOrThrow({
      where: { businessId, userId: owner.id },
      select: { id: true },
    });
    const row = await tx.bookkeepingDraftApproval.create({
      data: {
        businessId,
        reportId: await get('bookkeepingReport'),
        approvedBy: me.id,
        approvedAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    });
    return row.id;
  },
});

export const records: CaseModule['records'] = {
  t75EsignLink: esignLink('tpl'),
  t75EsignLinkDelete: esignLink('tplPatch'),
  t75AudienceGroup: audienceGroup(),
  t75AudienceGroupDelete: audienceGroup(),
  t75OptOutDelete: optOut(),
  t75WorkflowLink: workflowLink('tpl'),
  t75WorkflowLinkDelete: workflowLink('tplPatch'),
  t75ServiceLink: serviceLink('tplAgreementActive'),
  t75ServiceLinkDelete: serviceLink('tplPatch'),
  t75DraftApprovalDelete: draftApproval(),
};

export const cases: CaseModule['cases'] = {
  [`POST ${B}/esign`]: {
    params: {},
    bodyIds: { templateId: 'tpl', esignTemplateId: 'esignTemplate' },
    body: { fieldMapping: [] },
  },
  [`PUT ${B}/esign/:id`]: {
    params: { id: 't75EsignLink' },
    body: { fieldMapping: [] },
  },
  [`DELETE ${B}/esign/:id`]: { params: { id: 't75EsignLinkDelete' } },

  [`POST ${B}/audience-groups`]: {
    params: {},
    body: { name: 'Fake audience group', criteria: { clientTypes: ['INDIVIDUAL'] } },
  },
  [`PUT ${B}/audience-groups/:id`]: {
    params: { id: 't75AudienceGroup' },
    body: { name: 'Fake renamed audience' },
  },
  [`DELETE ${B}/audience-groups/:id`]: { params: { id: 't75AudienceGroupDelete' } },

  [`POST ${B}/opt-outs`]: {
    params: {},
    bodyIds: { clientId: 'client' },
    body: { channel: 'EMAIL', category: 'ANNOUNCEMENT', source: 'SETTINGS' },
  },
  [`DELETE ${B}/opt-outs/:id`]: { params: { id: 't75OptOutDelete' } },

  [`POST ${B}/workflows`]: {
    params: {},
    bodyIds: { templateId: 'tpl' },
    body: { module: 'TAX', workflowKey: 'Fake workflow' },
  },
  [`PUT ${B}/workflows/:id`]: {
    params: { id: 't75WorkflowLink' },
    body: { workflowKey: 'Fake renamed workflow' },
  },
  [`DELETE ${B}/workflows/:id`]: { params: { id: 't75WorkflowLinkDelete' } },

  [`POST ${B}/services`]: {
    params: {},
    bodyIds: { serviceId: 'service', templateId: 'tplIntakeActive' },
    body: { kind: 'INTAKE' },
  },
  [`POST ${B}/packages`]: {
    params: {},
    bodyIds: { packageId: 'catalogPackage', templateId: 'tplAgreementActive' },
    body: { kind: 'AGREEMENT' },
  },
  [`PUT ${B}/services/:id`]: {
    params: { id: 't75ServiceLink' },
    body: { kind: 'AGREEMENT' },
  },
  [`DELETE ${B}/services/:id`]: { params: { id: 't75ServiceLinkDelete' } },

  [`POST ${B}/draft-approvals`]: {
    params: {},
    bodyIds: { reportId: 'bookkeepingReport' },
  },
  [`DELETE ${B}/draft-approvals/:id`]: { params: { id: 't75DraftApprovalDelete' } },
};

export const excluded: CaseModule['excluded'] = {
  [`GET /api/v1/announcement-unsubscribe/:token`]:
    'Public, signed-out link check: only the SHA-256 hash of the token is looked up, no client data is returned and nothing changes (template-links.e2e.test.ts)',
  [`POST /api/v1/announcement-unsubscribe/:token/confirm`]:
    'Public, signed-out confirmation: only the SHA-256 hash of the token is looked up and its own client opt-out is written (template-links.e2e.test.ts)',
};
