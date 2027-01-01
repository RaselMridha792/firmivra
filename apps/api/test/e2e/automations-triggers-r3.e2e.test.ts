// End-to-end: Automations Review 3, the onboarding and documents triggers (R16, R17) and the
// earlier triggers kept (R19). Each event is read from the source module's own audit row, as the
// engine reads it, and acts on that firm's record only. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AutomationCatalog,
  AutomationCustomFieldDefinition,
  AutomationRuleDetail,
  AutomationRunPage,
  INTAKE_FORMS,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { addDays, zonedDate } from '../../src/appointments/calendar.js';
import { AutomationEngine } from '../../src/automations/engine.service.js';
import { AutomationIntegrationEventsService } from '../../src/automations/integration-events.service.js';
import {
  loadCandidates,
  loadProviderEventCandidates,
  providerEventFilterOf,
} from '../../src/automations/matching.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3t-${key}-${run}@r3t.test` });
const people = { ownerA: person('owner-a'), ownerB: person('owner-b'), reader: person('reader') };
type Who = (typeof people)[keyof typeof people];
const { ownerA, ownerB, reader } = people;
const firms = {} as Record<'a' | 'b', string>;
const clients = {} as Record<'c1' | 'cB', string>;

let app: INestApplication;
let engine: AutomationEngine;
let integrationEvents: AutomationIntegrationEventsService;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.61.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, scope, work);
  } finally {
    await owner.$disconnect();
  }
}
const inFirm = <T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]) =>
  asOwner({ kind: 'business', businessId: firms[firm] }, work);

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .set('x-forwarded-for', viewer())
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

async function call(method: 'get' | 'post', path: string, who: Who, body?: object) {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/automations${path}`)
    .set('x-business-id', firms.a)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const note = () => ({ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Hello' } });

/** An active rule on one trigger, with one note action. */
const liveRule = async (module: string, event: string) => {
  const made = AutomationRuleDetail.parse(
    ok(
      await call('post', '/rules', ownerA, {
        name: mark(event),
        category: 'CLIENTS',
        definition: { trigger: { module, event }, actions: [note()] },
      }),
      201,
    ),
  );
  ok(await call('post', `/rules/${made.id}/activate`, ownerA, {}));
  return made.id;
};
const runsOf = async (ruleId: string) =>
  AutomationRunPage.parse(ok(await call('get', `/runs?ruleId=${ruleId}&pageSize=100`, ownerA)));

describe('R01 candidate scan paging', () => {
  it('reads every on-date client after the first 2,000', async () => {
    const label = `R01 page ${run} ${randomUUID().slice(0, 6)}`;
    const inserted = await inFirm('a', (tx) =>
      tx.client.createMany({
        data: Array.from({ length: 2_001 }, (_, i) => ({
          businessId: firms.a,
          displayName: `${label} ${i}`,
        })),
      }),
    );
    expect(inserted.count).toBe(2_001);
    const now = new Date();
    const today = zonedDate('America/New_York', now.getTime());
    const candidates = await inFirm('a', (tx) =>
      loadCandidates(
        tx,
        'client.on_date',
        { timing: 'IMMEDIATE', offsetValue: null, offsetUnit: null },
        {
          businessId: firms.a,
          now,
          today,
          since: new Date(0),
          onDate: today,
          timezone: 'America/New_York',
        },
      ),
    );
    expect(candidates.filter((candidate) => candidate.label.startsWith(label))).toHaveLength(2_001);
  });

  it('caps the audit scan at the newest 2,000 events', async () => {
    const total = 2_001;
    const since = new Date(Date.now() + 60_000);
    const now = new Date(since.getTime() + total + 10_000);
    const inserted = await inFirm('a', (tx) =>
      tx.auditLog.createMany({
        data: Array.from({ length: total }, (_, i) => ({
          businessId: firms.a,
          action: 'client.updated',
          entityType: 'client',
          entityId: clients.c1,
          metadata: { fields: ['displayName'] },
          createdAt: new Date(since.getTime() + i),
        })),
      }),
    );
    expect(inserted.count).toBe(total);
    const newestIds = await inFirm('a', async (tx) =>
      (
        await tx.auditLog.findMany({
          where: {
            businessId: firms.a,
            action: 'client.updated',
            entityType: 'client',
            entityId: clients.c1,
            createdAt: { gte: since, lte: now },
          },
          select: { id: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 2_000,
        })
      ).map((row) => row.id),
    );
    expect(newestIds).toHaveLength(2_000);
    const candidates = await inFirm('a', (tx) =>
      loadCandidates(
        tx,
        'client.profile_changed',
        { timing: 'IMMEDIATE', offsetValue: null, offsetUnit: null },
        {
          businessId: firms.a,
          now,
          today: zonedDate('America/New_York', now.getTime()),
          since,
          timezone: 'America/New_York',
        },
      ),
    );
    expect(new Set(candidates.map((candidate) => candidate.occurrence))).toEqual(
      new Set(newestIds),
    );
  });
});

/** The source module's own audit row, as its service writes it (only the fields the event reads). */
const auditRow = (
  firm: 'a' | 'b',
  action: string,
  entityType: string,
  metadata: Record<string, string | number | boolean>,
  entityId: string = randomUUID(),
) =>
  inFirm(firm, (tx) =>
    tx.auditLog.create({
      data: { businessId: firms[firm], action, entityType, entityId, metadata },
      select: { id: true },
    }),
  );

/** A client's open service, with a published intake form. */
const serviceOf = (clientId: string) =>
  inFirm('a', async (tx) => {
    const service = await tx.service.create({
      data: {
        businessId: firms.a,
        kind: 'ANNUAL_TAX',
        name: `R3 tax ${run} ${randomUUID().slice(0, 6)}`,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    const engagement = await tx.engagement.create({
      data: { businessId: firms.a, clientId, serviceId: service.id, title: `R3 service ${run}` },
      select: { id: true },
    });
    const form = await tx.intakeForm.create({
      data: {
        businessId: firms.a,
        serviceId: service.id,
        version: 1,
        title: `R3 Intake ${run}`,
        definition: INTAKE_FORMS.ANNUAL_TAX as object,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        createdByUserId: ownerA.id,
      },
      select: { id: true },
    });
    return { engagementId: engagement.id, formId: form.id };
  });

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r3t-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId] of [
    ['a', ownerA.id],
    ['b', ownerB.id],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId, role: 'OWNER', status: 'ACTIVE' },
      }),
    );
  }
  await inFirm('a', (tx) =>
    tx.membership.create({
      data: { businessId: firms.a, userId: reader.id, role: 'READ_ONLY', status: 'ACTIVE' },
    }),
  );
  clients.c1 = await inFirm(
    'a',
    async (tx) =>
      (
        await tx.client.create({
          data: { businessId: firms.a, displayName: 'Jordan Sample (fake)' },
          select: { id: true },
        })
      ).id,
  );
  clients.cB = await inFirm(
    'b',
    async (tx) =>
      (
        await tx.client.create({
          data: { businessId: firms.b, displayName: 'Firm B Client (fake)' },
          select: { id: true },
        })
      ).id,
  );

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve() })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  engine = nest.get(AutomationEngine, { strict: false });
  integrationEvents = nest.get(AutomationIntegrationEventsService, { strict: false });
});

afterAll(async () => {
  await app.close();
});

/** Every trigger the catalog listed before Automations Review 3 (R19: none is dropped). */
const EARLIER = [
  'client.created',
  'client.assignment_changed',
  'client.status_changed',
  'client.tags_changed',
  'client.profile_changed',
  'client.archived',
  'client.reactivated',
  'lead.created',
  'lead.stage_changed',
  'lead.assignment_changed',
  'lead.follow_up_due',
  'lead.converted',
  'lead.disqualified',
  'intake.sent',
  'intake.submitted',
  'intake.returned',
  'intake.resubmitted',
  'intake.approved',
  'intake.due',
  'document.requested',
  'document.request_due',
  'document.uploaded',
  'document.approved',
  'document.returned',
  'document.request_completed',
  'document.archived',
  'document.restored',
  'tax_return.created',
  'tax_return.status_changed',
  'tax_return.due',
  'tax_return.amended',
  'tax_return.archived',
  'tax_return.reopened',
  'tax_plan.created',
  'tax_plan.status_changed',
  'tax_plan.finalized',
  'tax_plan.shared',
  'tax_plan.archived',
  'advisory.engagement_created',
  'advisory_plan.created',
  'advisory_plan.status_changed',
  'advisory_plan.finalized',
  'advisory_plan.shared',
  'advisory.engagement_archived',
  'bookkeeping.enrolled',
  'bookkeeping.status_changed',
  'bookkeeping.assignment_changed',
  'bookkeeping.period_opened',
  'bookkeeping.reconciliation_started',
  'bookkeeping.report_ready',
  'bookkeeping.connection_disconnected',
  'payroll.enrolled',
  'payroll.status_changed',
  'payroll.run_created',
  'payroll.run_ready',
  'payroll.run_approved',
  'payroll.run_returned',
  'payroll.run_submitted',
  'payroll.run_completed',
  'payroll.report_ready',
  'communication.consent_changed',
  'staff.invited',
  'staff.invitation_accepted',
  'staff.role_changed',
  'staff.permissions_changed',
  'staff.team_changed',
  'staff.deactivated',
  'staff.reactivated',
  'integration.connected',
  'integration.reconnected',
  'integration.disconnected',
  'integration.sync_completed',
  'integration.sync_failed',
  'integration.reauthorization_needed',
  'communication.draft_created',
  'communication.scheduled',
  'communication.sent',
  'communication.delivered',
  'communication.failed',
  'communication.announcement_expired',
  'invoice.overdue',
  'deadline.approaching',
  'task.overdue',
  'appointment.upcoming',
  'tax_return.accepted',
  'tax_return.rejected',
  'payroll.filing_confirmed',
  'deadline.filing_confirmed',
];

describe('Automations Review 3 triggers', () => {
  it('R19: every earlier trigger is still listed, beside the new onboarding and documents ones', async () => {
    expect(EARLIER).toHaveLength(88);
    const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog', ownerA)));
    const codes = catalog.events.map((e) => e.code);
    expect(codes).toEqual(expect.arrayContaining(EARLIER));
    const moduleOf = (code: string) => catalog.events.find((e) => e.code === code)?.module;
    // R16: grouped with Clients and Intake Forms, no new category. R17: under Documents.
    expect(moduleOf('client.portal_approved')).toBe('CLIENTS');
    expect(moduleOf('intake.agreement_signed')).toBe('INTAKE_FORMS');
    expect(moduleOf('intake.submitted')).toBe('INTAKE_FORMS');
    expect(moduleOf('document.all_received')).toBe('DOCUMENTS');
  });

  it('R16: Portal account approved runs once, for the approved account’s client; never another firm’s', async () => {
    const ruleId = await liveRule('CLIENTS', 'client.portal_approved');
    // Firm B's approval: never firm A's event.
    await auditRow('b', 'client_account.approved', 'client_account', { clientId: clients.cB });
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });

    await auditRow('a', 'client_account.approved', 'client_account', {
      clientId: clients.c1,
      linked: false,
      automatic: true,
    });
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 1 });
    // The same approval never starts a second run.
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });
    const page = await runsOf(ruleId);
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ recordKind: 'client', client: { id: clients.c1 } });
  });

  it('R16: Agreement signed is about the signed form, its client and service', async () => {
    const { engagementId, formId } = await serviceOf(clients.c1);
    const intakeId = await inFirm(
      'a',
      async (tx) =>
        (
          await tx.intake.create({
            data: { businessId: firms.a, formId, engagementId },
            select: { id: true },
          })
        ).id,
    );
    const ruleId = await liveRule('INTAKE_FORMS', 'intake.agreement_signed');
    // A row written before the signing named its form is left out, never guessed.
    await auditRow('a', 'intake.signed', 'intake_submission', { signatureId: randomUUID() });
    await auditRow('a', 'intake.signed', 'intake_submission', {
      signatureId: randomUUID(),
      intakeId,
    });
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 1 });
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });
    const page = await runsOf(ruleId);
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ recordKind: 'intake', client: { id: clients.c1 } });
  });

  it('R17: All requested documents received runs once per request, on the upload that completed it', async () => {
    const { engagementId } = await serviceOf(clients.c1);
    const packetId = await inFirm(
      'a',
      async (tx) =>
        (
          await tx.documentRequestPacket.create({
            data: {
              businessId: firms.a,
              clientId: clients.c1,
              engagementId,
              title: `R3 checklist ${run}`,
              requestedByUserId: ownerA.id,
            },
            select: { id: true },
          })
        ).id,
    );
    const ruleId = await liveRule('DOCUMENTS', 'document.all_received');
    const upload = (packetReceived: boolean) =>
      auditRow('a', 'document_request.submitted', 'document_request', {
        clientId: clients.c1,
        documentId: randomUUID(),
        from: 'REQUESTED',
        packetId,
        packetReceived,
      });
    // The first of two required items: not everything is in yet.
    await upload(false);
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });
    // The last required item arrives: one run for the request.
    await upload(true);
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 1 });
    // A replacement later, with everything still in, and a second one in the same scan: no rerun.
    await upload(true);
    await upload(true);
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });
    const page = await runsOf(ruleId);
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      recordKind: 'document_request',
      client: { id: clients.c1 },
    });
  });
});

describe('Automations Review 3 R03: a custom event and a date you choose', () => {
  const settings = async (body: object) =>
    ok(
      await request(app.getHttpServer())
        .put('/api/v1/business/automations/settings')
        .set('x-business-id', firms.a)
        .set('x-forwarded-for', viewer())
        .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
        .send(body),
    );
  const ruleOf = async (trigger: object, conditions: object[] = []) =>
    AutomationRuleDetail.parse(
      ok(
        await call('post', '/rules', ownerA, {
          name: mark('R03'),
          category: 'CLIENTS',
          definition: { trigger, conditions, actions: [note()] },
        }),
        201,
      ),
    );
  const confirm = (body: object) =>
    call('post', '/confirmations', ownerA, { event: 'client.custom_event', ...body });

  it('R03: a custom event confirmed for a client runs the rule that names it, once', async () => {
    await settings({ manualConfirmationEnabled: true });
    const made = await ruleOf({ module: 'CLIENTS', event: 'client.custom_event' }, [
      { field: 'eventName', operator: 'IS', value: 'Signed in person' },
    ]);
    ok(await call('post', `/rules/${made.id}/activate`, ownerA, {}));
    // A custom event needs its name.
    const unnamed = await confirm({ recordId: clients.c1, occurrence: '2026-12-17' });
    expect([unnamed.status, (unnamed.body as { error?: { code: string } }).error?.code]).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    // Another firm's client is not a record of this firm.
    expect(
      (
        await confirm({
          recordId: clients.cB,
          occurrence: '2026-12-17',
          reference: 'Signed in person',
        })
      ).status,
    ).toBe(404);
    // Another event's name: confirmed, and this rule does not run for it.
    ok(
      await confirm({ recordId: clients.c1, occurrence: 'other-2026-12-17', reference: 'Called' }),
      201,
    );
    ok(
      await confirm({
        recordId: clients.c1,
        occurrence: '2026-12-17',
        reference: 'Signed in person',
      }),
      201,
    );
    expect(await engine.scanRule(firms.a, made.id)).toMatchObject({ started: 1 });
    expect(await engine.scanRule(firms.a, made.id)).toMatchObject({ started: 0 });
    const page = await runsOf(made.id);
    expect(page.items.map((r) => r.client?.id)).toEqual([clients.c1]);
    // The same occurrence can't be confirmed twice, so it never runs twice.
    expect(
      (
        await confirm({
          recordId: clients.c1,
          occurrence: '2026-12-17',
          reference: 'Signed in person',
        })
      ).status,
    ).toBe(409);
  });

  it('R03: "On a date you choose" needs its date, keeps it, and runs once per client on that day', async () => {
    const draft = await ruleOf({ module: 'CLIENTS', event: 'client.on_date' });
    // No date yet: a draft, but not ready to turn on.
    expect((await call('post', `/rules/${draft.id}/activate`, ownerA, {})).status).toBe(409);
    // A date on another trigger is refused.
    expect(
      (
        await call('post', '/rules', ownerA, {
          name: mark('R03 wrong'),
          category: 'CLIENTS',
          definition: {
            trigger: { module: 'CLIENTS', event: 'client.created', onDate: '2026-12-31' },
            actions: [note()],
          },
        })
      ).status,
    ).toBe(400);

    // The firm's day (New York, the default zone), not UTC's: from 00:00 to 05:00 UTC they differ.
    const today = zonedDate('America/New_York', Date.now());
    const later = addDays(today, 3);
    const ahead = await ruleOf({ module: 'CLIENTS', event: 'client.on_date', onDate: later }, [
      { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
    ]);
    expect(ahead.definition?.trigger.onDate).toBe(later);
    ok(await call('post', `/rules/${ahead.id}/activate`, ownerA, {}));
    // Not yet: nothing runs before the day.
    expect(await engine.scanRule(firms.a, ahead.id)).toMatchObject({ started: 0 });

    // One fresh client with its own tag, so the run is this test's alone.
    const { clientId, tagId } = await inFirm('a', async (tx) => {
      const c = await tx.client.create({
        data: { businessId: firms.a, displayName: `On a date ${run} (fake)` },
        select: { id: true },
      });
      const t = await tx.tag.create({
        data: { businessId: firms.a, name: `R03 day ${run}` },
        select: { id: true },
      });
      await tx.clientTag.create({ data: { businessId: firms.a, clientId: c.id, tagId: t.id } });
      return { clientId: c.id, tagId: t.id };
    });
    const due = await ruleOf({ module: 'CLIENTS', event: 'client.on_date', onDate: today }, [
      { field: 'tags', operator: 'INCLUDES', value: [tagId] },
    ]);
    ok(await call('post', `/rules/${due.id}/activate`, ownerA, {}));
    expect(await engine.scanRule(firms.a, due.id)).toMatchObject({ started: 1 });
    // The day is the occurrence: a second scan the same day starts nothing.
    expect(await engine.scanRule(firms.a, due.id)).toMatchObject({ started: 0 });
    expect((await runsOf(due.id)).items.map((r) => r.client?.id)).toEqual([clientId]);
    for (const r of (await runsOf(due.id)).items) expect(r.recordKind).toBe('client');
  });
});

describe('Automations Review 3 R03: firm custom fields and incoming provider events', () => {
  const profileUpdate = async (businessId: string, email: string, clientId: string, body: object) =>
    request(app.getHttpServer())
      .put(`/api/v1/business/clients/${clientId}/profile`)
      .set('x-business-id', businessId)
      .set('x-forwarded-for', viewer())
      .set('authorization', `Bearer ${await tokenFor(email)}`)
      .send(body);

  const ruleFor = async (module: string, event: string, conditions: object[]): Promise<string> => {
    const created = AutomationRuleDetail.parse(
      ok(
        await call('post', '/rules', ownerA, {
          name: mark(event),
          category: module,
          definition: {
            trigger: { module, event },
            conditions,
            actions: [note()],
          },
        }),
        201,
      ),
    );
    ok(await call('post', `/rules/${created.id}/activate`, ownerA, {}));
    return created.id;
  };

  it('creates firm-defined fields and fires once for each changed key without logging its value', async () => {
    const fieldKey = `reviewStage${run.replaceAll('-', '')}`;
    const definition = AutomationCustomFieldDefinition.parse(
      ok(
        await call('post', '/custom-fields', ownerA, {
          key: fieldKey,
          label: 'Review stage',
          valueType: 'TEXT',
        }),
        201,
      ),
    );
    expect(definition).toMatchObject({ key: fieldKey, label: 'Review stage', valueType: 'TEXT' });
    expect(
      AutomationCustomFieldDefinition.array().parse(
        ok(await call('get', '/custom-fields', ownerA)),
      ),
    ).toContainEqual(definition);
    expect(
      (
        await call('post', '/custom-fields', ownerA, {
          key: fieldKey,
          label: 'Duplicate field',
          valueType: 'TEXT',
        })
      ).status,
    ).toBe(409);

    const duplicateLabel = await call('post', '/custom-fields', ownerA, {
      key: `${fieldKey}Label`,
      label: ' REVIEW STAGE ',
      valueType: 'TEXT',
    });
    expect(duplicateLabel.status).toBe(409);
    expect((await call('get', '/custom-fields', reader)).status).toBe(200);
    expect(
      (
        await call('post', '/custom-fields', reader, {
          key: `${fieldKey}Reader`,
          label: 'Reader field',
          valueType: 'TEXT',
        })
      ).status,
    ).toBe(403);

    const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog', ownerA)));
    expect(
      catalog.events
        .find((event) => event.code === 'client.custom_field_changed')
        ?.conditionFields.find((field) => field.field === 'customFieldKey')?.options,
    ).toContainEqual({ value: fieldKey, label: 'Review stage' });
    const ruleId = await ruleFor('CLIENTS', 'client.custom_field_changed', [
      { field: 'customFieldKey', operator: 'IS', value: fieldKey },
    ]);

    const first = await profileUpdate(firms.a, ownerA.email, clients.c1, {
      customFields: { [fieldKey]: 'Ready for review' },
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.customFields).toEqual({ [fieldKey]: 'Ready for review' });
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 1 });
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });

    const noChange = await profileUpdate(firms.a, ownerA.email, clients.c1, {
      customFields: { [fieldKey]: 'Ready for review' },
    });
    expect(noChange.status, JSON.stringify(noChange.body)).toBe(200);
    expect(await engine.scanRule(firms.a, ruleId)).toMatchObject({ started: 0 });

    const cleared = await profileUpdate(firms.a, ownerA.email, clients.c1, {
      customFields: { [fieldKey]: null },
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.customFields).toEqual({});
    await engine.scanRule(firms.a, ruleId);
    // Count one run per persisted field change; repeated scans do not duplicate an occurrence.
    expect((await runsOf(ruleId)).total).toBe(2);
    expect(
      await profileUpdate(firms.a, ownerA.email, clients.c1, {
        customFields: { [fieldKey]: null },
      }),
    ).toMatchObject({ status: 200 });
    await engine.scanRule(firms.a, ruleId);
    expect((await runsOf(ruleId)).total).toBe(2);

    const wrongType = await profileUpdate(firms.a, ownerA.email, clients.c1, {
      customFields: { [fieldKey]: 12 },
    });
    expect(wrongType.status).toBe(400);
    const otherFirm = await profileUpdate(firms.b, ownerB.email, clients.cB, {
      customFields: { [fieldKey]: 'Not shared across firms' },
    });
    expect(otherFirm.status).toBe(400);

    const numberKey = `reviewCount${run}`;
    const dateKey = `reviewDate${run}`;
    const booleanKey = `reviewFlag${run}`;
    for (const [key, label, valueType] of [
      [numberKey, 'Review count', 'NUMBER'],
      [dateKey, 'Review date', 'DATE'],
      [booleanKey, 'Review flag', 'BOOLEAN'],
    ] as const) {
      expect(
        (await call('post', '/custom-fields', ownerA, { key, label: `${label} ${run}`, valueType }))
          .status,
      ).toBe(201);
    }
    const typed = await profileUpdate(firms.a, ownerA.email, clients.c1, {
      customFields: { [numberKey]: 12, [dateKey]: '2026-02-28', [booleanKey]: true },
    });
    expect(typed.status, JSON.stringify(typed.body)).toBe(200);
    expect(typed.body.customFields).toMatchObject({
      [numberKey]: 12,
      [dateKey]: '2026-02-28',
      [booleanKey]: true,
    });
    expect(
      (
        await profileUpdate(firms.a, ownerA.email, clients.c1, {
          customFields: { [dateKey]: '2026-02-30' },
        })
      ).status,
    ).toBe(400);

    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'client.custom_field_changed', entityId: clients.c1 },
        select: { metadata: true },
      }),
    );
    const auditedKeys = audit.flatMap(({ metadata }) => {
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return [];
      const key = metadata['fieldKey'];
      return typeof key === 'string' ? [key] : [];
    });
    expect(auditedKeys.filter((key) => key === fieldKey)).toHaveLength(2);
    expect(auditedKeys).toContain(numberKey);
    expect(auditedKeys).toContain(dateKey);
    expect(auditedKeys).toContain(booleanKey);
  });

  it('stores normalized provider events safely while refusing the unsupported trigger', async () => {
    const connectionA = await inFirm('a', async (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.a,
          provider: 'quickbooks',
          status: 'CONNECTED',
          accountLabel: 'Synthetic account',
        },
        select: { id: true },
      }),
    );
    const connectionB = await inFirm('b', async (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.b,
          provider: 'quickbooks',
          status: 'CONNECTED',
          accountLabel: 'Synthetic account B',
        },
        select: { id: true },
      }),
    );
    const input = {
      businessId: firms.a,
      connectionId: connectionA.id,
      clientId: clients.c1,
      eventType: 'invoice.paid',
      providerEventId: `synthetic-provider-event-${run}`,
      occurredAt: new Date(),
    };
    expect(await integrationEvents.record(input)).toEqual({ created: true });
    expect(await integrationEvents.record(input)).toEqual({ created: false });

    const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog', ownerA)));
    const event = catalog.events.find((entry) => entry.code === 'integration.provider_event');
    expect(event).toBeUndefined();
    const unsupported = await call('post', '/rules', ownerA, {
      name: mark('Unsupported provider event'),
      category: 'INTEGRATIONS',
      definition: {
        trigger: { module: 'INTEGRATIONS', event: 'integration.provider_event' },
        actions: [note()],
      },
    });
    expect(unsupported.status, JSON.stringify(unsupported.body)).toBe(400);
    expect(unsupported.body).toMatchObject({ error: { code: 'INVALID_DEFINITION' } });

    await expect(
      integrationEvents.record({ ...input, connectionId: connectionB.id }),
    ).rejects.toThrow();
    await expect(integrationEvents.record({ ...input, clientId: clients.cB })).rejects.toThrow();
    const disconnected = await inFirm('a', (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.a,
          provider: 'xero',
          status: 'DISCONNECTED',
          disconnectedAt: new Date(),
        },
        select: { id: true },
      }),
    );
    await expect(
      integrationEvents.record({ ...input, connectionId: disconnected.id }),
    ).rejects.toThrow();
    const archived = await inFirm('a', (tx) =>
      tx.client.create({
        data: {
          businessId: firms.a,
          displayName: 'Archived provider event client',
          archivedAt: new Date(),
        },
        select: { id: true },
      }),
    );
    await expect(integrationEvents.record({ ...input, clientId: archived.id })).rejects.toThrow();

    const stored = await inFirm('a', (tx) =>
      tx.automationIntegrationEvent.findMany({
        where: { businessId: firms.a, connectionId: connectionA.id },
        select: { eventType: true, providerEventHash: true },
      }),
    );
    expect(stored).toHaveLength(1);
    expect(stored[0]?.eventType).toBe('invoice.paid');
    expect(stored[0]?.providerEventHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('filters provider-event SQL and caps each future-adapter scan at the newest 2,000 rows', async () => {
    const connection = await inFirm('a', async (tx) =>
      tx.integrationConnection.create({
        data: {
          businessId: firms.a,
          provider: 'quickbooks',
          environment: 'TEST',
          status: 'CONNECTED',
          accountLabel: 'Synthetic burst account',
        },
        select: { id: true },
      }),
    );
    const older = new Date(Date.now() - 10_000);
    await inFirm('a', (tx) =>
      tx.automationIntegrationEvent.createMany({
        data: [
          ...Array.from({ length: 2001 }, (_, index) => {
            const receivedAt = new Date(older.getTime() + index);
            return {
              businessId: firms.a,
              connectionId: connection.id,
              clientId: clients.c1,
              eventType: 'invoice.paid',
              providerEventHash: index.toString(16).padStart(64, '0'),
              occurredAt: receivedAt,
              receivedAt,
            };
          }),
          {
            businessId: firms.a,
            connectionId: connection.id,
            clientId: clients.c1,
            eventType: 'invoice.ignored',
            providerEventHash: 'f'.repeat(64),
            occurredAt: new Date(older.getTime() + 3000),
            receivedAt: new Date(older.getTime() + 3000),
          },
        ],
      }),
    );

    const filters = providerEventFilterOf(
      [
        { field: 'integrationConnectionId', operator: 'IS', value: connection.id },
        { field: 'providerEventType', operator: 'IS', value: 'invoice.paid' },
      ],
      'ALL',
    );
    expect(filters).toEqual({ connectionIds: [connection.id], eventTypes: ['invoice.paid'] });
    const candidates = await inFirm('a', (tx) =>
      loadProviderEventCandidates(tx, {
        businessId: firms.a,
        since: older,
        now: new Date(older.getTime() + 5000),
        today: older.toISOString().slice(0, 10),
        providerEventFilter: filters,
      }),
    );
    expect(candidates).toHaveLength(2000);
    expect(
      candidates.every((candidate) => candidate.fields.providerEventType === 'invoice.paid'),
    ).toBe(true);
    expect(candidates.map((candidate) => candidate.occurrence)).not.toContain('0'.repeat(64));
    const stopped = await inFirm('a', (tx) =>
      loadProviderEventCandidates(tx, {
        businessId: firms.a,
        since: older,
        now: new Date(older.getTime() + 5000),
        today: older.toISOString().slice(0, 10),
        providerEventFilter: filters,
        stopProviderPageIfHandled: async () => true,
      }),
    );
    expect(stopped).toHaveLength(500);
  });

  it('enforces a firm cap of 50 active custom fields', async () => {
    await inFirm('a', async (tx) => {
      const count = await tx.automationCustomField.count({
        where: { businessId: firms.a, archivedAt: null },
      });
      await tx.automationCustomField.createMany({
        data: Array.from({ length: Math.max(0, 49 - count) }, (_, index) => {
          const key = `cap${index}${run}`;
          const label = `Cap field ${index} ${run}`;
          return {
            businessId: firms.a,
            key,
            label,
            labelKey: label.toLowerCase(),
            valueType: 'TEXT' as const,
          };
        }),
      });
    });
    expect(
      (
        await call('post', '/custom-fields', ownerA, {
          key: `capFinal${run}`,
          label: `Cap final ${run}`,
          valueType: 'TEXT',
        })
      ).status,
    ).toBe(201);
    const overLimit = await call('post', '/custom-fields', ownerA, {
      key: `capOver${run}`,
      label: `Cap over ${run}`,
      valueType: 'TEXT',
    });
    expect(overLimit.status, JSON.stringify(overLimit.body)).toBe(409);
    expect(overLimit.body).toMatchObject({ error: { code: 'CUSTOM_FIELD_LIMIT' } });
  });
});
