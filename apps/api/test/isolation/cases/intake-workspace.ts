// The Intake Forms workspace (R55): the library and builder (a form by id), the firm's settings,
// sending a form and its drafts, and one assigned form's record and More menu.
import { randomUUID } from 'node:crypto';
import { INTAKE_FORMS } from '@firmivra/types';
import type { CaseModule } from '../world.js';

const STAMP = new Date('2026-01-01T00:00:00.000Z');
const PLACEHOLDER = randomUUID();

export const records: CaseModule['records'] = {
  /** An Admin of the firm; the firm's intake settings are saved at a fixed time so a change can send the version. */
  intakeSettingsAdmin: {
    async create({ tx, businessId, get }) {
      await tx.intakeSettings.upsert({
        where: { businessId },
        create: { businessId, updatedAt: STAMP },
        update: { updatedAt: STAMP },
      });
      return get('adminUser');
    },
  },
  /** The library entry (template) of the world's published form. */
  intakeTemplate: {
    async create({ tx, businessId, get }) {
      const form = await tx.intakeForm.findFirstOrThrow({
        where: { businessId, id: await get('intakeForm') },
        select: { templateId: true },
      });
      return form.templateId as string;
    },
  },
  /**
   * A form the firm made in the builder, with a draft version: the builder's writes (save,
   * publish, archive) act on it, never on the service's default form other cases send.
   */
  builderTemplate: {
    async create({ tx, businessId, owner, own }) {
      const template = await tx.intakeTemplate.create({
        data: { businessId, serviceId: own.service, createdByUserId: owner.id },
      });
      await tx.intakeForm.create({
        data: {
          businessId,
          serviceId: own.service,
          templateId: template.id,
          version: 1,
          title: 'Fake builder form',
          definition: INTAKE_FORMS.ANNUAL_TAX as object,
          createdByUserId: owner.id,
        },
      });
      return template.id;
    },
  },
  /** The Owner's unsent send draft of the world's form to client X (a DRAFT intake). */
  sendDraft: {
    clientPrivate: true,
    async create({ tx, businessId, owner, get }) {
      const row = await tx.intake.create({
        data: {
          businessId,
          formId: await get('intakeForm'),
          engagementId: await get('engagement'),
          status: 'DRAFT',
          createdByUserId: owner.id,
        },
      });
      return row.id;
    },
  },
};

const sendIds = {
  'recipient.id': 'client',
  formId: 'intakeTemplate',
  engagementId: 'engagement',
  assignedUserId: 'adminUser',
  // A9: the client's appointment the form is for.
  appointmentId: 'appointment',
  // Tax Returns Review 3 Missing 05: the client's tax return the form is for.
  taxReturnId: 'taxReturn',
};
const sendFields = {
  recipient: { kind: 'CLIENT', id: PLACEHOLDER },
  formId: PLACEHOLDER,
  engagementId: PLACEHOLDER,
  assignedUserId: PLACEHOLDER,
  appointmentId: PLACEHOLDER,
  taxReturnId: PLACEHOLDER,
  channel: 'PORTAL',
  subject: 'Fake subject',
  message: 'Fake message',
};

export const cases: CaseModule['cases'] = {
  // Intake Forms Review Two 18c: the read-only audit contains only the authenticated firm's rows.
  'GET /api/v1/business/intake-forms/records-check': { params: {} },
  'PUT /api/v1/business/intake-settings': {
    params: {},
    bodyIds: {
      'general.defaultOwnerUserId': 'intakeSettingsAdmin',
      'automation.defaultFollowUpOwnerUserId': 'intakeSettingsAdmin',
    },
    body: {
      version: STAMP.toISOString(),
      general: { defaultOwnerUserId: PLACEHOLDER },
      automation: { defaultFollowUpOwnerUserId: PLACEHOLDER },
    },
  },
  'GET /api/v1/business/intake-forms/:id': { params: { id: 'intakeTemplate' } },
  // A main form's public link (I3): firm B's id is 404 like any other form's.
  'GET /api/v1/business/intake-forms/:id/public-link': { params: { id: 'intakeTemplate' } },
  // INTAKE-ACCESS-02: the form's share link and Publish in client portal; firm B's id is 404.
  'GET /api/v1/business/intake-forms/:id/share': { params: { id: 'intakeTemplate' } },
  'PUT /api/v1/business/intake-forms/:id/share': {
    params: { id: 'intakeTemplate' },
    body: { sharing: false, portalPublished: false },
  },
  // Intake Review 2 P4-16: a builder form (not a main form) makes its next link generation.
  'POST /api/v1/business/intake-forms/:id/share/rotate': { params: { id: 'builderTemplate' } },

  // The builder.
  'POST /api/v1/business/intake-forms': {
    params: {},
    bodyIds: { serviceId: 'service', 'startFrom.formId': 'intakeTemplate' },
    body: {
      name: 'Fake new form',
      category: 'PERSONAL_TAX',
      serviceId: PLACEHOLDER,
      startFrom: { kind: 'TEMPLATE', formId: PLACEHOLDER },
    },
  },
  'PUT /api/v1/business/intake-forms/:id': {
    params: { id: 'builderTemplate' },
    bodyIds: { serviceId: 'service' },
    body: { name: 'Fake saved form', category: 'PERSONAL_TAX', serviceId: PLACEHOLDER },
  },
  'POST /api/v1/business/intake-forms/:id/publish': { params: { id: 'builderTemplate' } },
  // USABILITY-03: Duplicate copies an assigned form's own version (`formId`, of this template).
  'POST /api/v1/business/intake-forms/:id/duplicate': {
    params: { id: 'intakeTemplate' },
    bodyIds: { formId: 'intakeForm' },
    body: { formId: PLACEHOLDER },
  },
  'POST /api/v1/business/intake-forms/:id/archive': { params: { id: 'builderTemplate' } },
  // Intake Review 2 24c-i: restoring a live form changes nothing (200).
  'POST /api/v1/business/intake-forms/:id/restore': { params: { id: 'builderTemplate' } },

  // Send Intake Form and its drafts.
  // Templates Review 3 M05: the template its words came from.
  'POST /api/v1/business/intakes/send': {
    params: {},
    bodyIds: { ...sendIds, templateId: 'tplActive' },
    body: () => ({ ...sendFields, templateId: PLACEHOLDER, idempotencyKey: randomUUID() }),
  },
  'POST /api/v1/business/intakes/send-drafts': {
    params: {},
    bodyIds: sendIds,
    body: sendFields,
  },
  'PUT /api/v1/business/intakes/send-drafts/:draftId': {
    params: { draftId: 'sendDraft' },
    bodyIds: sendIds,
    body: sendFields,
  },

  // One assigned form.
  'GET /api/v1/business/intakes/:id/record': { params: { id: 'intake' } },
  // Intake Review 2 24b-i: a staff note on the form (intake_form_notes).
  'POST /api/v1/business/intakes/:id/notes': {
    params: { id: 'intake' },
    body: { text: 'Fake note' },
  },
  'PATCH /api/v1/business/intakes/:id': {
    params: { id: 'intake' },
    bodyIds: { assignedUserId: 'adminUser' },
    body: { assignedUserId: PLACEHOLDER },
  },
  'POST /api/v1/business/intakes/:id/resend': { params: { id: 'intake' } },
  'POST /api/v1/business/intakes/:id/remind': {
    params: { id: 'intake' },
    bodyIds: { 'message.templateId': 'tplActive' },
    body: {
      message: { templateId: PLACEHOLDER, subject: 'Fake reminder', text: 'Fake reminder text' },
    },
  },
  'POST /api/v1/business/intakes/:id/secure-link/turn-off': { params: { id: 'intake' } },
  'POST /api/v1/business/intakes/:id/archive': { params: { id: 'intake' } },
  // Intake Forms Review 3 (R2-24c): Restore an archived form.
  'POST /api/v1/business/intakes/:id/restore': { params: { id: 'intake' } },
  // No file store in tests: the PDF cannot be saved, so it is refused after the form is found.
  'GET /api/v1/business/intakes/:id/pdf': { params: { id: 'intake' }, expect: 503 },
};
