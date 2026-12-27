// Compliance & Deadlines Review 3 (firmivra-team #91): the routes of
// src/compliance/compliance-schedules.controller.ts: a deadline's target date, the firm default
// reminders, Send Reminder Now, the firm's and a client's schedules, and the client's own.
import { randomUUID } from 'node:crypto';
import type { CaseModule } from '../world.js';

const BASE = '/api/v1/business/compliance';
const deadline = { id: 'complianceDeadline' };
const body = { cadence: 'MONTHLY', dayOfMonth: 10 };

export const records: CaseModule['records'] = {
  /** A service of its own that client X has: another client's schedule for it is never reached. */
  scheduledService: {
    async create({ tx, businessId, get }) {
      const service = await tx.service.create({
        data: {
          businessId,
          kind: 'OTHER',
          name: `Fake scheduled service ${randomUUID().slice(0, 8)}`,
          description: 'A fake service',
          status: 'ACTIVE',
          pricingType: 'FIXED',
          basePriceCents: 1_000,
        },
      });
      await tx.engagement.create({
        data: {
          businessId,
          clientId: await get('client'),
          serviceId: service.id,
          title: 'Fake scheduled work',
        },
      });
      return service.id;
    },
  },
  /** An open deadline with an assignee, shown to the client: a reminder can go out now. */
  remindableDeadline: {
    async create({ tx, businessId, get }) {
      const row = await tx.complianceDeadline.create({
        data: {
          businessId,
          clientId: await get('client'),
          name: 'Fake deadline to remind of',
          type: 'TAX_FILING',
          dueOn: new Date('2030-01-15T00:00:00.000Z'),
          assignedUserId: await get('adminUser'),
          clientVisible: true,
        },
      });
      return row.id;
    },
  },
  /** Client X's main portal login. */
  primaryAccount: {
    async create({ tx, businessId, get }) {
      const row = await tx.clientAccount.findFirstOrThrow({
        where: { businessId, clientId: await get('client'), portalRole: 'PRIMARY' },
      });
      return row.id;
    },
  },
};

const clientService = { id: 'client', serviceId: 'scheduledService' };
const service = { serviceId: 'scheduledService' };

export const cases: CaseModule['cases'] = {
  [`GET ${BASE}/deadlines/:id/target`]: { params: deadline },
  [`DELETE ${BASE}/deadlines/:id/reminders`]: { params: deadline },
  [`GET ${BASE}/deadlines/:id/reminder-now`]: { params: { id: 'remindableDeadline' } },
  [`POST ${BASE}/deadlines/:id/reminder-now`]: {
    params: { id: 'remindableDeadline' },
    bodyIds: { staffUserId: 'adminUser', clientAccountId: 'primaryAccount' },
    body: { requestId: '7d6f0f0e-6a5b-4c7e-9d5a-0f1e2d3c4b5a' },
  },
  [`PUT ${BASE}/service-schedules/:serviceId`]: { params: service, body },
  [`DELETE ${BASE}/service-schedules/:serviceId`]: { params: service },
  'GET /api/v1/business/clients/:id/compliance/schedules': { params: { id: 'client' } },
  'PUT /api/v1/business/clients/:id/compliance/schedules/:serviceId': {
    params: clientService,
    body,
  },
  'DELETE /api/v1/business/clients/:id/compliance/schedules/:serviceId': { params: clientService },
  'PUT /api/v1/portal/:firmSlug/me/compliance/schedules/:serviceId': { params: service, body },
  'DELETE /api/v1/portal/:firmSlug/me/compliance/schedules/:serviceId': { params: service },
};
