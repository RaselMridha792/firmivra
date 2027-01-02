// End-to-end: R55, Tax Planning & Strategy (contract in packages/types/src/tax-planning): plans
// with figures, strategies, estimates and authorized overrides, documents, status, finalize and
// send with immutable versions; the strategy library; the opportunity queue with explicit review
// actions and the screening run; the Tax Savings Calculator and saved scenarios; the overview,
// Clients tab, Tax Calendar and Resources. Staff reach only their assigned clients; firm B sees
// none of firm A's. Nothing in an audit row holds a figure or a note.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  CalculatorResult,
  OkResponse,
  PlanInputCatalog,
  PlanVersionDetail,
  PlanVersionList,
  PlanningCalendar,
  PlanningClientPage,
  PlanningResource,
  PlanningResourceList,
  PlanningStrategy,
  PlanningStrategyPage,
  RunScreeningResult,
  TaxOpportunityDetail,
  TaxOpportunityEventList,
  TaxOpportunityPage,
  TaxPlanClientView,
  TaxPlanDetail,
  TaxPlanEventList,
  TaxPlanPage,
  TaxPlanningOverview,
  TaxScenario,
  TaxScenarioPage,
  MyTaxPlan,
  MyTaxPlanFirmRequest,
  MyTaxPlanFirmRequestList,
  MyTaxPlanList,
  type NotificationEvent,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { storedType } from '../../src/notifications/notification-text.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { TAX_TABLE_YEARS } from '../../src/tax-planning/tax-tables.js';
import { DOCX } from '../office-files.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55t-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  preparerA: person('preparer-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const clients = {} as Record<'c1' | 'c2' | 'c3' | 'c4' | 'cB', string>;
const docs = {} as Record<'c1' | 'c2', string>;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.57.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
async function call(
  method: Method,
  path: string,
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const { ownerA, adminA, staffA, preparerA, ownerB } = people;

const plan = async (id: string, who: Who = ownerA) =>
  TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, who)));
const createPlan = async (over: object = {}, who: Who = ownerA) =>
  TaxPlanDetail.parse(
    ok(
      await call('post', '/plans', who, {
        clientId: clients.c1,
        planYear: 2026,
        name: mark('Plan'),
        filingStatus: 'SINGLE',
        ...over,
      }),
      201,
    ),
  );
const changePlan = async (id: string, body: object, who: Who = ownerA) => {
  const cur = await plan(id, who);
  return call('patch', `/plans/${id}`, who, { etag: cur.etag, ...body });
};
const withEtag = async (id: string, body: object = {}) => ({
  ...body,
  etag: (await plan(id)).etag,
});
const addLibrary = async (id: string, strategyId: string, who: Who = ownerA) =>
  call('post', `/plans/${id}/strategies`, who, { kind: 'LIBRARY', strategyId });
const createLibrary = async (over: object = {}) =>
  PlanningStrategy.parse(
    ok(
      await call('post', '/strategies', ownerA, {
        name: mark('Strategy'),
        category: 'RETIREMENT',
        requiredInputs: ['retirement_contributions'],
        ...over,
      }),
      201,
    ),
  );
const money = (key: string, amountCents: number, kind = 'PROJECTED', taxYear = 2026) => ({
  key,
  kind,
  taxYear,
  amountCents,
  source: 'Client estimate',
});
const saveInputs = async (id: string, inputs: object[], who: Who = ownerA) =>
  call('put', `/plans/${id}/inputs`, who, await withEtag(id, { inputs }));

const auditRows = (entityId: string) =>
  inFirm('a', (tx) =>
    tx.auditLog.findMany({
      where: { entityId },
      select: { action: true, metadata: true },
      orderBy: { createdAt: 'asc' },
    }),
  );

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
/** The firm’s day (the firm has no time zone set: New York), for dates the server works out. */
const firmDay = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake R55t ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r55t-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', adminA.id, 'ADMIN'],
    ['a', staffA.id, 'STAFF'],
    ['a', preparerA.id, 'TAX_PREPARER'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    await tx.businessSettings.create({ data: { businessId, timezone: 'America/New_York' } });
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
      select: { id: true },
    });
    const client = async (key: 'c1' | 'c2' | 'c3' | 'c4', name: string, over: object = {}) => {
      clients[key] = (
        await tx.client.create({
          data: { businessId, displayName: name, email: `${key}-${run}@client.test`, ...over },
          select: { id: true },
        })
      ).id;
    };
    await client('c1', 'Jamie Sample (fake)', { assignedUserId: staffA.id });
    await client('c2', 'Riley Example (fake)', { accountType: 'BUSINESS' });
    await client('c3', 'Casey Planner (fake)', { assignedUserId: preparerA.id });
    await client('c4', 'Nora Nobody (fake)');
    for (const key of ['c1', 'c2'] as const) {
      const engagement = await tx.engagement.create({
        data: {
          businessId,
          clientId: clients[key],
          serviceId: service.id,
          title: 'Bookkeeping (fake)',
        },
        select: { id: true },
      });
      docs[key] = (
        await tx.document.create({
          data: {
            businessId,
            clientId: clients[key],
            engagementId: engagement.id,
            direction: 'CLIENT_TO_FIRM',
            fileName: `Fake plan document ${key}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: 1234,
            sha256: 'c'.repeat(64),
            s3Key: `tenant/${businessId}/documents/${randomUUID()}`,
          },
          select: { id: true },
        })
      ).id;
    }
  });
  await inFirm('b', async (tx) => {
    clients.cB = (
      await tx.client.create({
        data: { businessId: firms.b, displayName: 'Firm B Client (fake)' },
        select: { id: true },
      })
    ).id;
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

// The plan the first tests build on.
const shared = {} as {
  planId: string;
  lib: string;
  lib2: string;
  custom: string;
  prepPlan: string;
};

describe('plans', () => {
  it('creates a draft plan, lists and reads it, and changes it with an etag', async () => {
    const goalNote = 'Buy a boat (fake)';
    const created = await createPlan({
      name: mark('Main plan'),
      goals: ['REDUCE_TAXABLE_INCOME', 'OTHER'],
      otherGoal: goalNote,
      assignedUserId: adminA.id,
      targetCompletionOn: day(30),
    });
    shared.planId = created.id;
    expect(created).toMatchObject({
      status: 'DRAFT',
      planYear: 2026,
      planType: 'COMPREHENSIVE',
      client: { id: clients.c1 },
      assignedTo: { userId: adminA.id },
      strategies: [],
      documents: [],
      inputs: [],
      canEdit: true,
      canOverride: true,
      canSend: true,
      archived: false,
      version: 0,
    });
    expect(created.disclaimer).toMatch(/Estimates are based/);

    // One live plan per client, year and name; a duplicate is for Owner, Admin or a planning admin.
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: created.name.toUpperCase(),
      }),
      409,
      'DUPLICATE_PLAN',
    );
    expectError(
      await call('post', '/plans', staffA, {
        clientId: clients.c1,
        planYear: 2026,
        name: created.name,
        allowDuplicate: true,
      }),
      403,
      'FORBIDDEN',
    );
    ok(
      await call('post', '/plans', adminA, {
        clientId: clients.c1,
        planYear: 2026,
        name: created.name,
        allowDuplicate: true,
      }),
      201,
    );

    // Validation and reach.
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: mark('Bad'),
        otherGoal: 'Something',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: mark('Bad'),
        surprise: true,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: `Bad \u0000 ${run}`,
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.cB,
        planYear: 2026,
        name: mark('Other firm'),
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: mark('Not a member'),
        assignedUserId: ownerB.id,
      }),
      409,
      'NOT_A_MEMBER',
    );

    const list = TaxPlanPage.parse(
      ok(await call('get', `/plans?clientId=${clients.c1}&status=DRAFT`, ownerA)),
    );
    expect(list.items.map((p) => p.id)).toContain(created.id);
    expect(list.items.every((p) => p.client.id === clients.c1 && p.status === 'DRAFT')).toBe(true);
    const found = TaxPlanPage.parse(
      ok(
        await call('get', `/plans?search=${encodeURIComponent(created.name.slice(0, 12))}`, ownerA),
      ),
    );
    expect(found.total).toBeGreaterThanOrEqual(2);

    // A change needs the current etag; the note stays out of the audit log.
    const note = 'Internal: client is nervous about audits (fake)';
    const changed = TaxPlanDetail.parse(
      ok(
        await call('patch', `/plans/${created.id}`, ownerA, {
          etag: created.etag,
          notes: note,
          clientNotes: 'We will talk in the spring.',
          nextDiscussionOn: day(10),
        }),
      ),
    );
    expect(changed).toMatchObject({
      notes: note,
      clientNotes: 'We will talk in the spring.',
      nextDiscussionOn: day(10),
    });
    expectError(
      await call('patch', `/plans/${created.id}`, ownerA, { etag: created.etag, notes: 'late' }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await changePlan(created.id, { clientNotes: 'x'.repeat(2_001) }),
      400,
      'VALIDATION_FAILED',
    );
    // Dropping Other drops the goal described with it.
    const noOther = TaxPlanDetail.parse(
      ok(await changePlan(created.id, { goals: ['PURCHASE_HOME'] })),
    );
    expect(noOther).toMatchObject({ goals: ['PURCHASE_HOME'], otherGoal: null });
    expectError(
      await changePlan(created.id, { goals: ['PURCHASE_HOME'], otherGoal: 'Back again' }),
      400,
      'VALIDATION_FAILED',
    );
    const rows = await auditRows(created.id);
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['tax_plan.created', 'tax_plan.updated']),
    );
    const log = JSON.stringify(rows);
    expect(log).not.toContain('nervous');
    expect(log).not.toContain('spring');
    expect(log).not.toContain(goalNote);
  });

  it('keeps Staff to their assigned clients, and the grid roles to what the grid gives', async () => {
    const mine = await createPlan({ name: mark('Staff plan') }, staffA);
    expect(mine.client.id).toBe(clients.c1);
    const other = await createPlan({ clientId: clients.c2, name: mark('Unassigned plan') });
    expectError(await call('get', `/plans/${other.id}`, staffA), 404, 'NOT_FOUND');
    expectError(
      await call('post', '/plans', staffA, {
        clientId: clients.c2,
        planYear: 2026,
        name: mark('Nope'),
      }),
      404,
      'NOT_FOUND',
    );
    const list = TaxPlanPage.parse(ok(await call('get', '/plans', staffA)));
    expect(list.items.some((p) => p.client.id === clients.c2)).toBe(false);
    expect(list.items.some((p) => p.id === mine.id)).toBe(true);
    expectError(
      await call('patch', `/plans/${other.id}`, staffA, { etag: other.etag, notes: 'x' }),
      404,
      'NOT_FOUND',
    );

    // A Tax Preparer may look (View) at the plans of the clients assigned to them, but not create or
    // change, and does not see the figures.
    const prep = await createPlan({ clientId: clients.c3, name: mark('Preparer plan') });
    ok(await saveInputs(prep.id, [money('agi', 9_000_000)]));
    ok(
      await call('post', `/plans/${prep.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Prep idea'),
        category: 'BUSINESS',
      }),
      201,
    );
    ok(await call('post', `/plans/${prep.id}/finalize`, ownerA, await withEtag(prep.id)));
    shared.prepPlan = prep.id;
    expectError(await call('get', `/plans/${shared.planId}`, preparerA), 404, 'NOT_FOUND');
    const seen = await plan(prep.id, preparerA);
    expect(seen).toMatchObject({
      inputs: null,
      canEdit: false,
      canOverride: false,
      canSend: false,
    });
    expectError(
      await call('post', '/plans', preparerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: mark('Nope'),
      }),
      403,
      'FORBIDDEN',
    );

    // Firm B sees nothing of firm A's.
    expectError(
      await call('get', `/plans/${shared.planId}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    const bList = TaxPlanPage.parse(ok(await call('get', '/plans', ownerB, undefined, 'b')));
    expect(bList.total).toBe(0);
    expectError(await call('get', `/plans/${randomUUID()}`, ownerA), 404, 'NOT_FOUND');
    expectError(await call('get', '/plans/not-a-uuid', ownerA), 400, 'VALIDATION_FAILED');
    expectError(await call('get', '/plans', undefined), 401, 'UNAUTHENTICATED');
  });

  it('keeps the plan’s figures, each with its year, kind and source, and refuses what does not fit', async () => {
    const catalog = PlanInputCatalog.parse(ok(await call('get', '/input-catalog', ownerA)));
    expect(catalog.items.map((i) => i.key)).toEqual(
      expect.arrayContaining(['taxable_income', 'retirement_contributions', 'agi']),
    );
    const id = shared.planId;
    expectError(await saveInputs(id, [money('not_a_figure', 1_000)]), 400, 'VALIDATION_FAILED');
    expectError(
      await saveInputs(id, [money('agi', 1_000, 'HISTORICAL', 2026)]),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await saveInputs(id, [money('agi', 1_000, 'PROJECTED', 2025)]),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await saveInputs(id, [{ key: 'agi', kind: 'PROJECTED', taxYear: 2026, source: 'x' }]),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await saveInputs(
        id,
        [
          {
            ...money('agi', 1_000),
            kind: 'ADJUSTMENT',
            note: 'Client says so (fake)',
          },
        ],
        staffA,
      ),
      403,
      'OVERRIDE_NOT_ALLOWED',
    );
    expectError(await saveInputs(id, [money('agi', 1_000)], preparerA), 403, 'FORBIDDEN');
    expectError(
      await call('put', `/plans/${id}/inputs`, ownerA, {
        inputs: [money('agi', 1_000)],
        etag: '2000-01-01T00:00:00.000Z',
      }),
      409,
      'SAVE_CONFLICT',
    );

    const saved = TaxPlanDetail.parse(
      ok(
        await saveInputs(id, [
          money('taxable_income', 10_000_000),
          money('retirement_contributions', 1_000_000),
          { ...money('agi', 11_500_000, 'HISTORICAL', 2025), source: 'Tax return 2025' },
          { key: 'state', kind: 'PROJECTED', taxYear: 2026, textValue: 'GA', source: 'Client' },
        ]),
      ),
    );
    expect(saved.inputs?.map((i) => i.key).sort()).toEqual([
      'agi',
      'retirement_contributions',
      'state',
      'taxable_income',
    ]);
    expect(saved.inputs?.find((i) => i.key === 'agi')).toMatchObject({
      kind: 'HISTORICAL',
      taxYear: 2025,
      source: 'Tax return 2025',
      amountCents: 11_500_000,
    });
    // An authorized adjustment, and the figure is replaced (not duplicated) when saved again.
    const again = TaxPlanDetail.parse(
      ok(await saveInputs(id, [money('retirement_contributions', 1_000_000)])),
    );
    expect(again.inputs?.filter((i) => i.key === 'retirement_contributions')).toHaveLength(1);
    const adjusted = TaxPlanDetail.parse(
      ok(
        await saveInputs(id, [
          {
            ...money('other_income', 500_000),
            kind: 'ADJUSTMENT',
            note: 'Client expects a bonus (fake)',
          },
        ]),
      ),
    );
    expect(adjusted.inputs?.find((i) => i.key === 'other_income')?.kind).toBe('ADJUSTMENT');
    expect(JSON.stringify(await auditRows(id))).not.toContain('bonus');
    expect(adjusted.staleData).toBe(false);
    // C06 (Review 2): the firm's own additional item, labelled from its key, with its source and
    // as-of date; any other unknown key is still refused.
    const asOf = '2026-10-31T12:00:00.000Z';
    const extra = TaxPlanDetail.parse(
      ok(
        await saveInputs(id, [
          {
            ...money('custom_home_office_costs', 120_000),
            source: 'Client estimate',
            asOf,
          },
        ]),
      ),
    );
    expect(extra.inputs?.find((i) => i.key === 'custom_home_office_costs')).toMatchObject({
      label: 'Home office costs',
      source: 'Client estimate',
      amountCents: 120_000,
      asOf,
    });
    // C06 (test gap): the as-of date is kept, read back with the plan.
    const reread = await plan(id);
    expect(reread.inputs?.find((i) => i.key === 'custom_home_office_costs')?.asOf).toBe(asOf);
    // C06 (audit, Nov 20): a named item keeps its name exactly as typed (capitals, punctuation),
    // read back with the plan; one saved without a name is still labelled from its key.
    const named = TaxPlanDetail.parse(
      ok(
        await saveInputs(id, [
          {
            ...money('custom_home_office_costs_2024', 90_000),
            textValue: 'Home office costs (2024)',
            source: 'Client estimate',
            asOf,
          },
        ]),
      ),
    );
    expect(named.inputs?.find((i) => i.key === 'custom_home_office_costs_2024')).toMatchObject({
      label: 'Home office costs (2024)',
      amountCents: 90_000,
    });
    expect(
      (await plan(id)).inputs?.find((i) => i.key === 'custom_home_office_costs_2024')?.label,
    ).toBe('Home office costs (2024)');
    expectError(await saveInputs(id, [money('custom_', 1_000)]), 400, 'VALIDATION_FAILED');
  });
});

describe('the strategy library and the plan’s strategies', () => {
  it('manages the library with Manage Strategies, and keeps names unique', async () => {
    const lib = await createLibrary({
      name: mark('401(k) catch-up'),
      eligibility: ['Has earned income'],
      requiredDocuments: ['Pay stub'],
      implementationChecklist: ['Call the plan administrator'],
    });
    shared.lib = lib.id;
    expect(lib).toMatchObject({
      category: 'RETIREMENT',
      defaultPriority: 'MEDIUM',
      eligibility: ['Has earned income'],
      requiredInputs: ['retirement_contributions'],
      requiredDocuments: ['Pay stub'],
      implementationChecklist: ['Call the plan administrator'],
      active: true,
      archived: false,
      planCount: 0,
      openOpportunityCount: 0,
    });
    expectError(
      await call('post', '/strategies', staffA, { name: mark('Nope'), category: 'CREDITS' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', '/strategies', ownerA, {
        name: lib.name.toUpperCase(),
        category: 'CREDITS',
      }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', '/strategies', ownerA, {
        name: mark('Bad input'),
        category: 'CREDITS',
        requiredInputs: ['made_up'],
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/strategies', ownerA, { name: 'x'.repeat(121), category: 'CREDITS' }),
      400,
      'VALIDATION_FAILED',
    );

    const second = await createLibrary({
      name: mark('HSA contributions'),
      category: 'DEDUCTIONS',
      requiredInputs: ['hsa_contributions'],
    });
    shared.lib2 = second.id;
    const page = PlanningStrategyPage.parse(
      ok(
        await call(
          'get',
          `/strategies?category=RETIREMENT&search=${encodeURIComponent('catch-up')}`,
          staffA,
        ),
      ),
    );
    expect(page.items.map((s) => s.id)).toEqual([lib.id]);
    const patched = PlanningStrategy.parse(
      ok(
        await call('patch', `/strategies/${lib.id}`, ownerA, {
          description: 'Raise the deferral',
          defaultPriority: 'HIGH',
        }),
      ),
    );
    expect(patched).toMatchObject({ description: 'Raise the deferral', defaultPriority: 'HIGH' });
    expectError(
      await call('patch', `/strategies/${lib.id}`, staffA, { defaultPriority: 'LOW' }),
      403,
      'FORBIDDEN',
    );

    // Archiving makes it inactive; it cannot be switched on again until restored.
    const spare = await createLibrary({
      name: mark('Spare'),
      category: 'TIMING',
      requiredInputs: [],
    });
    const archived = PlanningStrategy.parse(
      ok(await call('post', `/strategies/${spare.id}/archive`, ownerA)),
    );
    expect(archived).toMatchObject({ archived: true, active: false });
    expectError(
      await call('patch', `/strategies/${spare.id}`, ownerA, { active: true }),
      409,
      'INVALID_STATUS',
    );
    expect(
      PlanningStrategyPage.parse(
        ok(await call('get', '/strategies?search=Spare', ownerA)),
      ).items.map((s) => s.id),
    ).not.toContain(spare.id);
    const restored = PlanningStrategy.parse(
      ok(await call('post', `/strategies/${spare.id}/restore`, ownerA)),
    );
    expect(restored).toMatchObject({ archived: false, active: true });
    expectError(
      await call('get', `/strategies/${lib.id}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
  });

  it('estimates from the plan’s figures, never invents one, and counts overlapping savings once', async () => {
    const id = shared.planId;
    const withLibrary = TaxPlanDetail.parse(ok(await addLibrary(id, shared.lib), 201));
    const s1 = withLibrary.strategies[0];
    // Single, 2026: taxable income $100,000, $10,000 deferred, so $14,500 of room under the
    // $24,500 limit, all taxed in the 22% band: $3,190.
    expect(s1).toMatchObject({
      custom: false,
      selected: true,
      status: 'PROPOSED',
      priority: 'HIGH',
      category: 'RETIREMENT',
      position: 0,
    });
    expect(s1?.estimate).toMatchObject({
      cents: 319_000,
      modelCents: 319_000,
      overridden: false,
      dataYear: 2026,
      unavailableReason: null,
    });
    expect(s1?.estimate.basis).toMatch(/Based on 2026 figures/);
    expect(withLibrary.projectedSavingsCents).toBe(319_000);

    expectError(await addLibrary(id, shared.lib), 409, 'DUPLICATE_STRATEGY');
    expectError(await addLibrary(id, randomUUID()), 404, 'NOT_FOUND');

    // A strategy with no figure to read is unavailable, with the reason, not a guess.
    const withHsa = TaxPlanDetail.parse(ok(await addLibrary(id, shared.lib2), 201));
    const hsa = withHsa.strategies.find((s) => s.strategyId === shared.lib2);
    expect(hsa?.estimate).toMatchObject({ cents: null, modelCents: null, overridden: false });
    expect(hsa?.estimate.unavailableReason).toMatch(/HSA contributions/);
    expect(withHsa.projectedSavingsCents).toBe(319_000);

    // A custom strategy; an estimate on it needs the override permission.
    expectError(
      await call('post', `/plans/${id}/strategies`, staffA, {
        kind: 'CUSTOM',
        name: mark('Custom'),
        category: 'BUSINESS',
        estimatedSavingsCents: 100_000,
      }),
      403,
      'OVERRIDE_NOT_ALLOWED',
    );
    const customName = mark('Custom retirement idea');
    const withCustom = TaxPlanDetail.parse(
      ok(
        await call('post', `/plans/${id}/strategies`, ownerA, {
          kind: 'CUSTOM',
          name: customName,
          category: 'RETIREMENT',
          estimatedSavingsCents: 100_000,
          assumptions: 'Based on a conversation (fake)',
        }),
        201,
      ),
    );
    const custom = withCustom.strategies.find((s) => s.name === customName);
    expect(custom).toMatchObject({ custom: true, strategyId: null, category: 'RETIREMENT' });
    expect(custom?.estimate).toMatchObject({ cents: 100_000, overridden: true, modelCents: null });
    expectError(
      await call('post', `/plans/${id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: customName.toUpperCase(),
        category: 'BUSINESS',
      }),
      409,
      'DUPLICATE_STRATEGY',
    );
    // Two retirement strategies share one limit: only the larger counts.
    expect(withCustom.projectedSavingsCents).toBe(319_000);
    expect(withCustom.overlapNotes.join(' ')).toMatch(/only the largest/);
    const customRow = withCustom.strategies.find((s) => s.name === customName);
    expect(JSON.stringify(await auditRows(id))).not.toMatch(/\b319000\b/);
    expect(customRow?.id).toBeTruthy();
    shared.custom = customRow?.id ?? '';
  });

  it('changes a strategy, overrides an estimate only with the permission and a reason, and reorders', async () => {
    const id = shared.planId;
    const d = await plan(id);
    const s1 = d.strategies.find((s) => s.strategyId === shared.lib);
    const patch = async (sid: string, body: object, who: Who = ownerA) =>
      call('patch', `/plans/${id}/strategies/${sid}`, who, await withEtag(id, body));
    expectError(
      await patch(
        s1?.id ?? '',
        { overrideSavingsCents: 500_000, overrideReason: 'Client agreed' },
        staffA,
      ),
      403,
      'OVERRIDE_NOT_ALLOWED',
    );
    expectError(
      await patch(s1?.id ?? '', { overrideSavingsCents: 500_000 }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await patch(s1?.id ?? '', { overrideReason: 'No amount' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await patch(randomUUID(), { selected: false }), 404, 'NOT_FOUND');
    expectError(
      await call('patch', `/plans/${id}/strategies/${s1?.id}`, ownerA, {
        etag: '2000-01-01T00:00:00.000Z',
        selected: false,
      }),
      409,
      'SAVE_CONFLICT',
    );
    const reason = 'Agreed with the client after the review (fake)';
    const over = TaxPlanDetail.parse(
      ok(await patch(s1?.id ?? '', { overrideSavingsCents: 500_000, overrideReason: reason })),
    );
    const o1 = over.strategies.find((s) => s.id === s1?.id);
    expect(o1?.estimate).toMatchObject({ cents: 500_000, modelCents: 319_000, overridden: true });
    expect(o1).toMatchObject({ overrideReason: reason, overriddenBy: { userId: ownerA.id } });
    expect(JSON.stringify(await auditRows(id))).not.toContain('Agreed with the client');
    const cleared = TaxPlanDetail.parse(
      ok(await patch(s1?.id ?? '', { overrideSavingsCents: null })),
    );
    expect(cleared.strategies.find((s) => s.id === s1?.id)?.estimate).toMatchObject({
      cents: 319_000,
      overridden: false,
    });

    // Status, priority, the day it was implemented, and dropping it from the total.
    const implemented = TaxPlanDetail.parse(
      ok(await patch(s1?.id ?? '', { status: 'IN_PROGRESS', priority: 'LOW' })),
    );
    expect(implemented.strategies.find((s) => s.id === s1?.id)).toMatchObject({
      status: 'IN_PROGRESS',
      priority: 'LOW',
      implementedOn: null,
    });
    expectError(await patch(s1?.id ?? '', { implementedOn: day(-1) }), 400, 'VALIDATION_FAILED');
    const done = TaxPlanDetail.parse(ok(await patch(s1?.id ?? '', { status: 'IMPLEMENTED' })));
    expect(done.strategies.find((s) => s.id === s1?.id)?.implementedOn).toBe(firmDay());
    const back = TaxPlanDetail.parse(ok(await patch(s1?.id ?? '', { status: 'IN_PROGRESS' })));
    expect(back.strategies.find((s) => s.id === s1?.id)?.implementedOn).toBeNull();
    const dropped = TaxPlanDetail.parse(ok(await patch(shared.custom, { selected: false })));
    expect(dropped.overlapNotes).toEqual([]);
    const kept = TaxPlanDetail.parse(ok(await patch(shared.custom, { selected: true })));
    expect(kept.overlapNotes).toHaveLength(1);

    // Reordering takes every strategy once.
    const ids = (await plan(id)).strategies.map((s) => s.id);
    expectError(
      await call(
        'put',
        `/plans/${id}/strategies/order`,
        ownerA,
        await withEtag(id, { ids: ids.slice(1) }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    const reversed = TaxPlanDetail.parse(
      ok(
        await call(
          'put',
          `/plans/${id}/strategies/order`,
          ownerA,
          await withEtag(id, { ids: [...ids].reverse() }),
        ),
      ),
    );
    expect(reversed.strategies.map((s) => s.id)).toEqual([...ids].reverse());

    // Recalculating reads the changed figures; earlier versions are not touched.
    ok(await saveInputs(id, [money('retirement_contributions', 2_000_000)]));
    const recalculated = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${id}/recalculate`, ownerA)),
    );
    // $4,500 of room at 22%: $990.
    expect(recalculated.strategies.find((s) => s.id === s1?.id)?.estimate.cents).toBe(99_000);
    expectError(await call('post', `/plans/${id}/recalculate`, preparerA), 403, 'FORBIDDEN');
  });
});

describe('documents, status, versions and delivery', () => {
  it('keeps the internal notes typed on a new plan, for staff only', async () => {
    const note = 'Call the bookkeeper before the review (fake).';
    const p = await createPlan({ name: mark('Plan with notes'), notes: `  ${note} ` });
    expect(p.notes).toBe(note);
    expect((await plan(p.id)).notes).toBe(note);
    const view = ok(await call('get', `/plans/${p.id}/client-view`, ownerA));
    expect(JSON.stringify(view)).not.toContain(note);
    // The same limit as a change of the plan.
    expectError(
      await call('post', '/plans', ownerA, {
        clientId: clients.c1,
        planYear: 2026,
        name: mark('Plan with long notes'),
        notes: 'x'.repeat(5_001),
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('marks a plan file that was replaced, and takes its newest version in one step', async () => {
    const p = await createPlan({ name: mark('Plan with a replaced file') });
    const withStrategy = TaxPlanDetail.parse(
      ok(
        await call('post', `/plans/${p.id}/strategies`, ownerA, {
          kind: 'CUSTOM',
          name: mark('Replaced file strategy'),
          category: 'DEDUCTIONS',
        }),
        201,
      ),
    );
    const planStrategyId = withStrategy.strategies[0]!.id;
    const files = `/plans/${p.id}/documents`;
    const replace = (replacesId: string, fileName: string, scanStatus: 'CLEAN' | 'INFECTED') =>
      inFirm('a', async (tx) => {
        const old = await tx.document.findUniqueOrThrow({ where: { id: replacesId } });
        const { id } = await tx.document.create({
          data: {
            businessId: firms.a,
            clientId: old.clientId,
            engagementId: old.engagementId,
            direction: old.direction,
            fileName,
            contentType: 'application/pdf',
            sizeBytes: 1234,
            sha256: 'd'.repeat(64),
            s3Key: `tenant/${firms.a}/documents/${randomUUID()}`,
            replacesId,
          },
          select: { id: true },
        });
        await tx.document.update({ where: { id }, data: { scanStatus, scannedAt: new Date() } });
        return id;
      });
    const first = await inFirm('a', async (tx) => {
      const { engagementId } = await tx.document.findUniqueOrThrow({
        where: { id: docs.c1 },
        select: { engagementId: true },
      });
      const { id } = await tx.document.create({
        data: {
          businessId: firms.a,
          clientId: clients.c1,
          engagementId,
          direction: 'FIRM_TO_CLIENT',
          fileName: 'Fake worksheet v1.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1234,
          sha256: 'd'.repeat(64),
          s3Key: `tenant/${firms.a}/documents/${randomUUID()}`,
        },
        select: { id: true },
      });
      await tx.document.update({
        where: { id },
        data: { scanStatus: 'CLEAN', scannedAt: new Date() },
      });
      return id;
    });
    ok(
      await call('post', files, ownerA, {
        documentId: first,
        category: 'Supporting',
        planStrategyId,
      }),
      201,
    );
    ok(await call('patch', `${files}/${first}`, ownerA, { sharedWithClient: true }));
    expect((await plan(p.id)).documents[0]?.newerVersion).toBeNull();

    // Two clean versions later the plan names the newest one, and the client is shown neither.
    const second = await replace(first, 'Fake worksheet v2.pdf', 'CLEAN');
    const third = await replace(second, 'Fake worksheet v3.pdf', 'CLEAN');
    const blocked = await replace(third, 'Fake worksheet v4.pdf', 'INFECTED');
    // A version in between that is in Trash does not hide the newer one.
    await inFirm('a', (tx) =>
      tx.document.update({ where: { id: second }, data: { trashedAt: new Date() } }),
    );
    expect((await plan(p.id)).documents).toMatchObject([
      {
        documentId: first,
        sharedWithClient: true,
        newerVersion: { documentId: third, fileName: 'Fake worksheet v3.pdf', versionNo: 3 },
      },
    ]);
    const view = async () =>
      TaxPlanClientView.parse(ok(await call('get', `/plans/${p.id}/client-view`, ownerA)));
    expect((await view()).documents).toEqual([]);

    // Only the newest usable version takes its place, and only for a file of the plan.
    for (const documentId of [second, blocked, docs.c1])
      expectError(
        await call('post', files, ownerA, { documentId, replacesDocumentId: first }),
        400,
        'VALIDATION_FAILED',
      );
    expectError(
      await call('post', files, ownerA, { documentId: third, replacesDocumentId: second }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', files, preparerA, { documentId: third, replacesDocumentId: first }),
      403,
      'FORBIDDEN',
    );
    const swapped = TaxPlanDetail.parse(
      ok(await call('post', files, ownerA, { documentId: third, replacesDocumentId: first }), 201),
    );
    // The category and the strategy stay; the client gets it only when staff share it.
    expect(swapped.documents).toHaveLength(1);
    expect(swapped.documents[0]).toMatchObject({
      documentId: third,
      category: 'Supporting',
      planStrategyId,
      sharedWithClient: false,
      newerVersion: null,
    });
    expect((await view()).documents).toEqual([]);
    const moves = (await auditRows(p.id)).filter((r) => r.action.startsWith('tax_plan.document_'));
    expect(moves.slice(-2)).toEqual(
      expect.arrayContaining([
        {
          action: 'tax_plan.document_detached',
          metadata: { clientId: clients.c1, documentId: first },
        },
        {
          action: 'tax_plan.document_attached',
          metadata: { clientId: clients.c1, documentId: third },
        },
      ]),
    );
  });

  it('links only the plan client’s documents', async () => {
    const id = shared.planId;
    expectError(
      await call('post', `/plans/${id}/documents`, ownerA, { documentId: docs.c2 }),
      409,
      'DOCUMENT_NOT_ALLOWED',
    );
    expectError(
      await call('post', `/plans/${id}/documents`, ownerA, { documentId: randomUUID() }),
      409,
      'DOCUMENT_NOT_ALLOWED',
    );
    expectError(
      await call('post', `/plans/${id}/documents`, ownerA, {
        documentId: docs.c1,
        planStrategyId: randomUUID(),
      }),
      404,
      'NOT_FOUND',
    );
    const linked = TaxPlanDetail.parse(
      ok(
        await call('post', `/plans/${id}/documents`, ownerA, {
          documentId: docs.c1,
          category: 'Supporting',
        }),
        201,
      ),
    );
    expect(linked.documents).toHaveLength(1);
    expect(linked.documents[0]).toMatchObject({
      documentId: docs.c1,
      fileName: 'Fake plan document c1.pdf',
      category: 'Supporting',
      addedBy: { userId: ownerA.id },
    });
    ok(await call('post', `/plans/${id}/documents`, ownerA, { documentId: docs.c1 }), 201);
    expect((await plan(id)).documents).toHaveLength(1);
    const gone = TaxPlanDetail.parse(
      ok(await call('delete', `/plans/${id}/documents/${docs.c1}`, ownerA)),
    );
    expect(gone.documents).toEqual([]);
    expectError(
      await call('delete', `/plans/${id}/documents/${docs.c1}`, ownerA),
      404,
      'NOT_FOUND',
    );
  });

  it('moves the plan along only in ways that fit, and finalizes and sends it with immutable versions', async () => {
    const fresh = await createPlan({ name: mark('Empty plan') });
    const setStatus = async (pid: string, status: string, who: Who = ownerA) =>
      call('post', `/plans/${pid}/status`, who, await withEtag(pid, { status }));
    expectError(await setStatus(fresh.id, 'IMPLEMENTED'), 409, 'INVALID_STATUS');
    // Review 2 workflow: the status it already has changes nothing.
    expect(TaxPlanDetail.parse(ok(await setStatus(fresh.id, 'DRAFT'))).status).toBe('DRAFT');
    expectError(
      await call('post', `/plans/${fresh.id}/status`, ownerA, {
        status: 'SCHEDULED',
        etag: '2000-01-01T00:00:00.000Z',
      }),
      409,
      'SAVE_CONFLICT',
    );
    expect(TaxPlanDetail.parse(ok(await setStatus(fresh.id, 'IN_PROGRESS'))).status).toBe(
      'IN_PROGRESS',
    );
    // Nothing to finalize or send yet.
    const notReady = await call(
      'post',
      `/plans/${fresh.id}/finalize`,
      ownerA,
      await withEtag(fresh.id),
    );
    expectError(notReady, 409, 'PLAN_NOT_READY');
    expect(JSON.stringify(notReady.body)).toMatch(/Select at least one strategy/);
    // C08, C09 (Review 2): each blocker names where to fix it.
    expect(JSON.stringify(notReady.body)).toMatch(/in Goals & Strategies/);
    const unsent = await call('post', `/plans/${fresh.id}/send`, ownerA, {
      channel: 'PORTAL_MESSAGE',
    });
    expectError(unsent, 409, 'PLAN_NOT_READY');
    expect(JSON.stringify(unsent.body)).toMatch(/Finalize Plan in Review & Save/);

    // The main plan: finalize, change it, and find that it has to be finalized again before sending.
    const id = shared.planId;
    expectError(await setStatus(id, 'IMPLEMENTED'), 409, 'INVALID_STATUS');
    ok(await setStatus(id, 'IN_PROGRESS'));
    // Review 2 workflow: implementation only after the client's approval, in the API too.
    const early = await setStatus(id, 'IMPLEMENTED');
    expectError(early, 409, 'INVALID_STATUS');
    expect(JSON.stringify(early.body)).toMatch(/only after the client's approval/);
    ok(await setStatus(id, 'IN_PROGRESS'));
    expectError(
      await call('post', `/plans/${id}/send`, ownerA, { channel: 'PORTAL_MESSAGE' }),
      409,
      'PLAN_NOT_READY',
    );
    const finalized = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${id}/finalize`, ownerA, await withEtag(id))),
    );
    expect(finalized.version).toBe(1);
    expect(finalized).toMatchObject({ status: 'FINALIZED', canEdit: false, canTrack: true });
    expectError(await setStatus(id, 'DRAFT'), 409, 'INVALID_STATUS');
    // C27 (Review 2): from Finalized on, the content is not edited in place: Revise first.
    const firstStrategy = finalized.strategies[0]!.id;
    const other = finalized.strategies[0]!.priority === 'LOW' ? 'HIGH' : 'LOW';
    for (const refused of [
      await changePlan(id, { name: mark('Renamed in place') }),
      await call(
        'patch',
        `/plans/${id}/strategies/${firstStrategy}`,
        ownerA,
        await withEtag(id, { priority: other }),
      ),
      await call('post', `/plans/${id}/finalize`, ownerA, await withEtag(id)),
    ]) {
      expectError(refused, 409, 'INVALID_STATUS');
      expect(JSON.stringify(refused.body)).toContain('Use Revise to change a finalized plan');
    }
    // Internal notes are not the plan's content: taken, and they never block the send.
    ok(await changePlan(id, { notes: 'Edited after it was finalized (fake)' }));
    // Revise takes it back to work; a change of its content then needs Finalize again.
    ok(
      await call(
        'post',
        `/plans/${id}/revise`,
        ownerA,
        await withEtag(id, { reason: 'Client asked for another priority (fake)' }),
      ),
    );
    ok(
      await call(
        'patch',
        `/plans/${id}/strategies/${firstStrategy}`,
        ownerA,
        await withEtag(id, { priority: other }),
      ),
    );
    expectError(
      await call('post', `/plans/${id}/send`, ownerA, { channel: 'PORTAL_MESSAGE' }),
      409,
      'PLAN_NOT_READY',
    );
    const finalizedAgain = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${id}/finalize`, ownerA, await withEtag(id))),
    );
    expectError(
      await call('post', `/plans/${id}/send`, preparerA, { channel: 'EMAIL' }),
      403,
      'FORBIDDEN',
    );
    const unsigned = await call('post', `/plans/${id}/send`, ownerA, {
      channel: 'PORTAL_MESSAGE',
    });
    expectError(unsigned, 409, 'PLAN_NOT_READY');
    expect(JSON.stringify(unsigned.body)).toMatch(/Staff sign-off/);
    expectError(
      await call(
        'post',
        `/plans/${id}/staff-approvals`,
        preparerA,
        await withEtag(id, { version: finalizedAgain.workflow.finalizedVersion }),
      ),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call(
        'post',
        `/plans/${id}/staff-approvals`,
        ownerA,
        await withEtag(id, { version: (finalizedAgain.workflow.finalizedVersion ?? 1) - 1 }),
      ),
      409,
      'INVALID_STATUS',
    );
    const signed = TaxPlanDetail.parse(
      ok(
        await call(
          'post',
          `/plans/${id}/staff-approvals`,
          staffA,
          await withEtag(id, { version: finalizedAgain.workflow.finalizedVersion }),
        ),
      ),
    );
    expect(signed.workflow).toMatchObject({
      finalizedVersion: finalizedAgain.workflow.finalizedVersion,
      staffApproved: true,
      staffApprovals: [
        {
          version: finalizedAgain.workflow.finalizedVersion,
          approvedBy: { userId: staffA.id },
          approvedAt: expect.any(String),
        },
      ],
    });
    expect(signed.workflow.actions).toContain('SEND_TO_CLIENT');
    const staffEvent = TaxPlanEventList.parse(
      ok(await call('get', `/plans/${id}/events`, ownerA)),
    ).items.find((event) => event.kind === 'STAFF_APPROVED');
    expect(staffEvent).toMatchObject({
      fromStatus: 'FINALIZED',
      toStatus: 'FINALIZED',
      version: finalizedAgain.workflow.finalizedVersion,
      actor: { userId: staffA.id },
    });
    expect((await auditRows(id)).some((row) => row.action === 'tax_plan.staff_approved')).toBe(
      true,
    );
    expectError(
      await call(
        'post',
        `/plans/${id}/staff-approvals`,
        staffA,
        await withEtag(id, { version: finalizedAgain.workflow.finalizedVersion }),
      ),
      409,
      'INVALID_STATUS',
    );

    const v1Before = PlanVersionDetail.parse(
      ok(await call('get', `/plans/${id}/versions/1`, ownerA)),
    );
    const sent = TaxPlanDetail.parse(
      ok(
        await call('post', `/plans/${id}/send`, staffA, {
          channel: 'PORTAL_MESSAGE',
          message: 'Hello (fake)',
        }),
      ),
    );
    expect(sent.version).toBe(3);
    // C09 (Review 2): a sent plan is Awaiting Client Review, in every view.
    expect(sent.status).toBe('AWAITING_CLIENT');
    expect((await plan(id)).status).toBe('AWAITING_CLIENT');
    const sentAudit = (await auditRows(id)).filter((r) => r.action === 'tax_plan.sent');
    // C08 (Review 2): finalizing made it Finalized, so the send moved it on from there.
    expect(sentAudit.at(-1)?.metadata).toMatchObject({
      from: 'FINALIZED',
      to: 'AWAITING_CLIENT',
    });
    ok(await setStatus(id, 'IN_PROGRESS'));
    const versions = PlanVersionList.parse(ok(await call('get', `/plans/${id}/versions`, ownerA)));
    expect(versions.items.map((v) => [v.version, v.event])).toEqual([
      [3, 'SENT'],
      [2, 'FINALIZED'],
      [1, 'FINALIZED'],
    ]);

    // The client got the client-facing plan: client notes, strategies and the disclaimer, never the internal notes.
    const thread = await inFirm('a', (tx) =>
      tx.messageThread.findFirstOrThrow({
        where: { clientId: clients.c1, subject: { contains: '2026 tax plan' } },
        include: { messages: true },
      }),
    );
    const body = thread.messages[0]?.body ?? '';
    expect(body).toMatch(/We will talk in the spring/);
    expect(body).toMatch(/Hello \(fake\)/);
    expect(body).toMatch(/Estimates are based on the information provided/);
    expect(body).not.toMatch(/Edited after it was finalized|nervous/);

    // Later changes never rewrite what was delivered.
    const pid = (await plan(id)).strategies[0]?.id ?? '';
    ok(
      await call(
        'patch',
        `/plans/${id}/strategies/${pid}`,
        ownerA,
        await withEtag(id, {
          overrideSavingsCents: 123_456,
          overrideReason: 'Changed later (fake)',
        }),
      ),
    );
    const v1After = PlanVersionDetail.parse(
      ok(await call('get', `/plans/${id}/versions/1`, ownerA)),
    );
    expect(v1After).toEqual(v1Before);
    expect(v1After.strategies.length).toBeGreaterThan(0);
    expect(v1After.inputs?.length).toBeGreaterThan(0);
    expect(v1After.disclaimer).toMatch(/Estimates/);
    expectError(await call('get', `/plans/${id}/versions/9`, ownerA), 404, 'NOT_FOUND');
    // A role that cannot see the figures does not get them from a version either.
    const seen = PlanVersionDetail.parse(
      ok(await call('get', `/plans/${shared.prepPlan}/versions/1`, preparerA)),
    );
    expect(seen.inputs).toBeNull();

    // Archive and restore; an archived plan is not changed.
    const archived = TaxPlanDetail.parse(ok(await call('post', `/plans/${id}/archive`, ownerA)));
    expect(archived.archived).toBe(true);
    expectError(await changePlan(id, { notes: 'x' }), 409, 'PLAN_ARCHIVED');
    expectError(
      await call('post', `/plans/${id}/documents`, ownerA, { documentId: docs.c1 }),
      409,
      'PLAN_ARCHIVED',
    );
    expect(
      TaxPlanPage.parse(ok(await call('get', `/plans?clientId=${clients.c1}`, ownerA))).items.map(
        (p) => p.id,
      ),
    ).not.toContain(id);
    ok(await call('post', `/plans/${id}/restore`, ownerA));
    expect((await plan(id)).archived).toBe(false);
    const actions = (await auditRows(id)).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'tax_plan.finalized',
        'tax_plan.sent',
        'tax_plan.status_changed',
        'tax_plan.archived',
        'tax_plan.restored',
        'tax_plan.document_attached',
      ]),
    );
    expect(JSON.stringify(await auditRows(id))).not.toContain('Hello (fake)');
  });
});

const opp = async (id: string, who: Who = ownerA, query = '') =>
  TaxOpportunityDetail.parse(ok(await call('get', `/opportunities/${id}${query}`, who)));
const act = async (id: string, body: object, who: Who = ownerA) =>
  call('post', `/opportunities/${id}/actions`, who, body);
const acted = async (id: string, body: object, who: Who = ownerA) =>
  TaxOpportunityDetail.parse(ok(await act(id, body, who)));
const newOpp = async (over: object = {}, who: Who = ownerA) =>
  TaxOpportunityDetail.parse(
    ok(
      await call('post', '/opportunities', who, {
        clientId: clients.c1,
        name: mark('Opp'),
        category: 'RETIREMENT',
        taxYear: 2026,
        ...over,
      }),
      201,
    ),
  );

describe('opportunities', () => {
  const o = {} as { lib: string; high: string; mid: string; low: string };

  it('queues opportunities without recommending them, and reading one changes nothing', async () => {
    const lib = await createLibrary({
      name: mark('Opportunity strategy'),
      category: 'DEDUCTIONS',
      requiredInputs: [],
    });
    o.lib = lib.id;
    const mid = await newOpp(
      {
        strategyId: lib.id,
        estimatedSavingsCents: 250_000,
        estimateBasis: 'Based on current year data',
        recommendedActions: ['Call the client'],
        documentsNeeded: ['Statement', 'ID'],
      },
      staffA,
    );
    o.mid = mid.id;
    expect(mid).toMatchObject({
      status: 'NEW',
      source: 'STAFF',
      reviewed: false,
      reviewedBy: null,
      canReview: true,
      dataComplete: true,
      estimatedSavingsCents: 250_000,
      recommendedActions: ['Call the client'],
      documentsNeeded: [
        { index: 0, label: 'Statement', received: false },
        { index: 1, label: 'ID', received: false },
      ],
      clientDataUsed: [],
      planId: null,
    });
    expect(mid.estimate).toMatchObject({ cents: 250_000, dataYear: 2026, overridden: false });
    expect(mid.disclaimer).toMatch(/Estimates/);

    // One open opportunity per client, strategy and year.
    const dup = await call('post', '/opportunities', ownerA, {
      clientId: clients.c1,
      strategyId: lib.id,
      name: mark('Again'),
      category: 'DEDUCTIONS',
      taxYear: 2026,
    });
    expectError(dup, 409, 'DUPLICATE_OPPORTUNITY');
    expect(JSON.stringify(dup.body)).toContain(mid.id);
    expectError(
      await call('post', '/opportunities', staffA, {
        clientId: clients.c2,
        name: mark('Not mine'),
        category: 'CREDITS',
        taxYear: 2026,
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', '/opportunities', ownerA, {
        clientId: clients.c1,
        strategyId: randomUUID(),
        name: mark('No such strategy'),
        category: 'CREDITS',
        taxYear: 2026,
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', '/opportunities', preparerA, {
        clientId: clients.c3,
        name: mark('Read only'),
        category: 'CREDITS',
        taxYear: 2026,
      }),
      403,
      'FORBIDDEN',
    );

    const high = await newOpp({
      clientId: clients.c3,
      strategyId: lib.id,
      estimatedSavingsCents: 400_000,
      priority: 'HIGH',
    });
    const low = await newOpp({ estimatedSavingsCents: 100_000, priority: 'LOW' });
    o.high = high.id;
    o.low = low.id;
    expect(low).toMatchObject({ source: 'MANUAL', strategyId: null });

    const queue = `?search=${run}&sort=savings&direction=desc`;
    const page = TaxOpportunityPage.parse(ok(await call('get', `/opportunities${queue}`, ownerA)));
    expect(page.items.map((x) => x.id)).toEqual([high.id, mid.id, low.id]);
    const byClient = TaxOpportunityPage.parse(
      ok(await call('get', `/opportunities?clientId=${clients.c3}&group=open`, ownerA)),
    );
    expect(byClient.items.map((x) => x.id)).toEqual([high.id]);
    const staffPage = TaxOpportunityPage.parse(
      ok(await call('get', `/opportunities${queue}`, staffA)),
    );
    expect(staffPage.items.map((x) => x.id)).toEqual([mid.id, low.id]);
    expect(
      TaxOpportunityPage.parse(
        ok(await call('get', `/opportunities?search=${run}&sort=priority&direction=desc`, ownerA)),
      ).items[0]?.id,
    ).toBe(high.id);
    expect(
      TaxOpportunityPage.parse(
        ok(await call('get', `/opportunities?priority=LOW&search=${run}`, ownerA)),
      ).items.map((x) => x.id),
    ).toEqual([low.id]);

    // Previous and Next follow the queue the caller came from, and reading changes nothing.
    const first = await opp(mid.id, ownerA, queue);
    expect([first.previousId, first.nextId]).toEqual([high.id, low.id]);
    const second = await opp(mid.id, ownerA, queue);
    expect(second.etag).toBe(first.etag);
    expect(second.status).toBe('NEW');
    expect([
      (await opp(high.id, ownerA, queue)).previousId,
      (await opp(low.id, ownerA, queue)).nextId,
    ]).toEqual([null, null]);
    expectError(
      await call('get', `/opportunities/${mid.id}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(await call('get', `/opportunities/${high.id}`, staffA), 404, 'NOT_FOUND');
    expect(
      TaxOpportunityPage.parse(ok(await call('get', '/opportunities', ownerB, undefined, 'b')))
        .total,
    ).toBe(0);
  });

  it('changes an opportunity only by explicit, audited actions that fit its status', async () => {
    const id = o.mid;
    expectError(await act(id, { action: 'MARK_IMPLEMENTED', on: day(0) }), 409, 'INVALID_STATUS');
    expectError(await act(id, { action: 'CLOSE' }), 409, 'INVALID_STATUS');
    expectError(await act(id, { action: 'REOPEN' }), 409, 'INVALID_STATUS');
    expectError(await act(id, { action: 'MAKE_IT_SO' }), 400, 'VALIDATION_FAILED');
    expectError(await act(id, { action: 'DISMISS' }), 400, 'VALIDATION_FAILED');
    expectError(await act(id, { action: 'START_REVIEW' }, preparerA), 403, 'FORBIDDEN');
    expectError(await act(randomUUID(), { action: 'START_REVIEW' }), 404, 'NOT_FOUND');

    const started = await acted(id, { action: 'START_REVIEW' }, staffA);
    expect(started).toMatchObject({
      status: 'UNDER_REVIEW',
      reviewed: true,
      reviewedBy: { name: 'Fake R55t staffA' },
    });
    expectError(await act(id, { action: 'START_REVIEW' }, staffA), 409, 'INVALID_STATUS');
    expectError(
      await act(id, { action: 'ADD_NOTE', note: 'late', etag: '2000-01-01T00:00:00.000Z' }),
      409,
      'SAVE_CONFLICT',
    );

    // Assign, schedule a discussion, and the document checklist.
    expectError(await act(id, { action: 'ASSIGN', userId: ownerB.id }), 409, 'NOT_A_MEMBER');
    const assigned = await acted(id, { action: 'ASSIGN', userId: adminA.id });
    expect(assigned).toMatchObject({ status: 'ASSIGNED', assignedTo: { userId: adminA.id } });
    expect((await acted(id, { action: 'ASSIGN', userId: null })).status).toBe('UNDER_REVIEW');
    expectError(
      await act(id, { action: 'SCHEDULE_DISCUSSION', on: day(7), appointmentId: randomUUID() }),
      404,
      'NOT_FOUND',
    );
    // Another firm's appointment and plan are not found, whatever the id.
    const foreign = await inFirm('b', async (tx) => {
      const appointment = await tx.appointment.create({
        data: {
          businessId: firms.b,
          clientId: clients.cB,
          staffUserId: ownerB.id,
          startsAt: new Date(Date.now() + DAY),
          endsAt: new Date(Date.now() + DAY + 3_600_000),
          locationKind: 'PHONE',
        },
        select: { id: true },
      });
      const otherPlan = await tx.taxPlan.create({
        data: { businessId: firms.b, clientId: clients.cB, name: mark('B plan'), planYear: 2026 },
        select: { id: true },
      });
      return { appointment: appointment.id, plan: otherPlan.id };
    });
    expectError(
      await act(id, {
        action: 'SCHEDULE_DISCUSSION',
        on: day(7),
        appointmentId: foreign.appointment,
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await act(o.low, { action: 'ADD_TO_PLAN', planId: foreign.plan }),
      404,
      'NOT_FOUND',
    );
    const talk = await acted(id, { action: 'SCHEDULE_DISCUSSION', on: day(7) });
    expect(talk).toMatchObject({ status: 'DISCUSSION_SCHEDULED', discussionOn: day(7) });
    expectError(
      await act(id, { action: 'SET_DOCUMENT', index: 5, received: true }),
      400,
      'VALIDATION_FAILED',
    );
    const missing = await acted(id, { action: 'SET_DOCUMENT', index: 0, received: false });
    expect(missing.status).toBe('NEEDS_DOCUMENTS');
    await acted(id, { action: 'SET_DOCUMENT', index: 0, received: true });
    const complete = await acted(id, { action: 'SET_DOCUMENT', index: 1, received: true });
    expect(complete.status).toBe('UNDER_REVIEW');
    expect(complete.documentsNeeded.every((d) => d.received)).toBe(true);

    // Adding to a plan links it without a duplicate. The figure Staff typed on the opportunity is
    // not carried when Staff add it: they may not enter savings.
    const added = await acted(id, { action: 'ADD_TO_PLAN' }, staffA);
    expect(added.status).toBe('ADDED_TO_PLAN');
    expect(added.plan?.id).toBeTruthy();
    const target = await plan(added.plan?.id ?? '');
    const linked = target.strategies.filter((x) => x.strategyId === o.lib);
    expect(linked).toHaveLength(1);
    expect(linked[0]?.estimate).toMatchObject({ cents: null, overridden: false });
    expectError(await act(id, { action: 'ADD_TO_PLAN' }), 409, 'INVALID_STATUS');
    expectError(
      await act(o.low, { action: 'ADD_TO_PLAN', planId: randomUUID() }),
      404,
      'NOT_FOUND',
    );
    const custom = await acted(o.low, { action: 'ADD_TO_PLAN', planId: shared.planId });
    expect(custom.planId).toBe(shared.planId);
    const withCustom = await plan(shared.planId);
    expect(withCustom.strategies.find((x) => x.name === custom.name)?.estimate.cents).toBe(100_000);

    // Each way an opportunity's own figure reaches a plan, by who adds it.
    const typed = await createPlan({ name: mark('Typed savings'), planYear: 2030 });
    const addAs = async (who: Who, over: object) => {
      const made = await newOpp(
        { taxYear: 2030, estimatedSavingsCents: 5_000_000, ...over },
        staffA,
      );
      await acted(made.id, { action: 'ADD_TO_PLAN', planId: typed.id }, who);
      const now = await plan(typed.id);
      const line = now.strategies.find(
        (x) => x.name === made.name || (made.strategyId && x.strategyId === made.strategyId),
      );
      return { line, projected: now.projectedSavingsCents };
    };
    const byStaff = await addAs(staffA, { name: mark('Typed by staff') });
    expect(byStaff.line?.estimate).toMatchObject({ cents: null, overridden: false });
    expect(byStaff.projected ?? 0).toBe(0);
    const byOwner = await addAs(ownerA, { name: mark('Added by the owner') });
    expect(byOwner.line?.estimate).toMatchObject({ cents: 5_000_000, overridden: true });
    expect(byOwner.projected).toBe(5_000_000);
    const libraryByOwner = await addAs(ownerA, { strategyId: o.lib });
    expect(libraryByOwner.line?.estimate).toMatchObject({ cents: 5_000_000, dataYear: 2030 });
    ok(await call('post', `/plans/${typed.id}/archive`, ownerA));

    // C27: a finalized plan takes no new strategy until it is revised, so it is not offered; with
    // no plan chosen, a new draft is made next to it, under a name of its own.
    const frozen = await createPlan({ name: '2031 Tax Plan', planYear: 2031 });
    await inFirm('a', (tx) =>
      tx.taxPlan.update({ where: { id: frozen.id }, data: { status: 'FINALIZED' } }),
    );
    const late = await newOpp({ taxYear: 2031 });
    expect(late.candidatePlans.map((p) => p.id)).not.toContain(frozen.id);
    const refused = await act(late.id, { action: 'ADD_TO_PLAN', planId: frozen.id });
    expectError(refused, 409, 'INVALID_STATUS');
    expect(JSON.stringify(refused.body)).toContain('Use Revise to change a finalized plan');
    const draftMade = await acted(late.id, { action: 'ADD_TO_PLAN' });
    expect(draftMade.plan?.id).not.toBe(frozen.id);
    expect(draftMade.plan?.name).toBe('2031 Tax Plan 2');
    expect((await plan(frozen.id)).strategies).toEqual([]);
    // The client's plans are as they were for the lists checked further down.
    for (const planId of [frozen.id, draftMade.plan!.id])
      ok(await call('post', `/plans/${planId}/archive`, ownerA));

    // Dismissing needs a reason and may hold screening off; it can be reopened.
    const reason = 'Client already did this elsewhere (fake)';
    expectError(await act(o.high, { action: 'DISMISS', reason: '  ' }), 400, 'VALIDATION_FAILED');
    const dismissed = await acted(o.high, {
      action: 'DISMISS',
      reason,
      suppressedUntil: day(30),
    });
    expect(dismissed).toMatchObject({
      status: 'DISMISSED',
      dispositionReason: reason,
      suppressedUntil: day(30),
      reviewed: true,
    });
    expectError(
      await act(o.high, { action: 'MARK_NOT_APPLICABLE', reason: 'Again (fake)' }),
      409,
      'INVALID_STATUS',
    );
    expectError(await act(o.high, { action: 'CLOSE' }), 409, 'INVALID_STATUS');
    const reopened = await acted(o.high, { action: 'REOPEN' });
    expect(reopened).toMatchObject({
      status: 'UNDER_REVIEW',
      dispositionReason: null,
      suppressedUntil: null,
    });

    // Implemented, then closed: final.
    const done = await acted(o.high, {
      action: 'MARK_IMPLEMENTED',
      on: day(-1),
      note: 'Done (fake)',
    });
    expect(done).toMatchObject({ status: 'IMPLEMENTED', implementedOn: day(-1) });
    expectError(await act(o.high, { action: 'REOPEN' }), 409, 'INVALID_STATUS');
    expectError(
      await act(o.high, { action: 'DISMISS', reason: 'Too late (fake)' }),
      409,
      'INVALID_STATUS',
    );
    expect((await acted(o.high, { action: 'CLOSE', note: 'Filed away (fake)' })).status).toBe(
      'CLOSED',
    );
    expectError(await act(o.high, { action: 'CLOSE' }), 409, 'INVALID_STATUS');
    const noted = await acted(o.high, { action: 'ADD_NOTE', note: 'A last word (fake)' });
    expect(noted.status).toBe('CLOSED');
    // A closed opportunity frees its place: the same strategy and year can be raised again.
    const again = await newOpp({
      clientId: clients.c3,
      strategyId: o.lib,
      estimatedSavingsCents: 1,
    });
    expect(again.status).toBe('NEW');
    // C11 (Review 2): a closed one reopens, but not beside another open one of its strategy.
    expectError(await act(o.high, { action: 'REOPEN' }), 409, 'DUPLICATE_OPPORTUNITY');

    // The history, newest first, and what the audit log holds (ids, actions and statuses).
    const events = TaxOpportunityEventList.parse(
      ok(await call('get', `/opportunities/${o.high}/events`, ownerA)),
    ).items;
    expect(events.map((e) => e.kind)).toEqual(expect.arrayContaining(['STATUS', 'NOTE']));
    expect(events[0]).toMatchObject({ kind: 'NOTE', reason: 'A last word (fake)' });
    expect(events.find((e) => e.toStatus === 'DISMISSED')).toMatchObject({
      fromStatus: 'NEW',
      reason,
      actor: { userId: ownerA.id },
    });
    const rows = await auditRows(o.high);
    expect(rows.map((r) => r.action)).toContain('tax_opportunity.action');
    expect(JSON.stringify(rows)).not.toMatch(/already did this|Filed away|last word/);
    expect(
      (await auditRows(id)).some((r) =>
        JSON.stringify(r.metadata).includes('"action":"ADD_TO_PLAN"'),
      ),
    ).toBe(true);
    expectError(
      await call('get', `/opportunities/${o.high}/events`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
  });
});

describe('opportunity reasoning (Review 2 C10)', () => {
  it('takes the reasoning on create, and edits an open opportunity with its history and audit', async () => {
    const created = await newOpp({
      name: mark('Reasoned'),
      whyExplanation: 'Wages rose and the 401(k) is not maxed (fake).',
      clientDataUsed: [
        { label: '2025 W-2 wages', amountCents: 9_000_000 },
        { label: 'Plan type', text: '401(k)' },
      ],
      eligibility: [{ text: 'Has an employer plan', met: true }],
      recommendedActions: ['Raise the deferral'],
      documentsNeeded: ['Latest pay stub', 'Plan summary'],
    });
    expect(created).toMatchObject({
      whyExplanation: 'Wages rose and the 401(k) is not maxed (fake).',
      clientDataUsed: [
        { label: '2025 W-2 wages', amountCents: 9_000_000, text: null },
        { label: 'Plan type', amountCents: null, text: '401(k)' },
      ],
      eligibility: [{ text: 'Has an employer plan', met: true }],
    });
    // A received document keeps its mark through an edit that keeps it by name.
    ok(await act(created.id, { action: 'SET_DOCUMENT', index: 0, received: true }));
    const before = await opp(created.id);
    const edited = TaxOpportunityDetail.parse(
      ok(
        await call('patch', `/opportunities/${created.id}`, ownerA, {
          whyExplanation: 'Edited reasoning (fake).',
          eligibility: [
            { text: 'Has an employer plan', met: true },
            { text: 'Under 50', met: false },
          ],
          documentsNeeded: ['Latest pay stub', 'Beneficiary form'],
          etag: before.etag,
        }),
      ),
    );
    expect(edited.whyExplanation).toBe('Edited reasoning (fake).');
    expect(edited.eligibility).toHaveLength(2);
    // C10 (test gap): Client Data Used and the recommended actions are edited the same way.
    const data = TaxOpportunityDetail.parse(
      ok(
        await call('patch', `/opportunities/${created.id}`, ownerA, {
          clientDataUsed: [{ label: '2026 W-2 wages (projected)', amountCents: 9_500_000 }],
          recommendedActions: ['Raise the deferral', 'Add a catch-up contribution'],
          etag: edited.etag,
        }),
      ),
    );
    expect(data.clientDataUsed).toEqual([
      { label: '2026 W-2 wages (projected)', amountCents: 9_500_000, text: null },
    ]);
    expect(data.recommendedActions).toEqual(['Raise the deferral', 'Add a catch-up contribution']);
    expect((await opp(created.id)).recommendedActions).toEqual(data.recommendedActions);
    expect(edited.documentsNeeded.map((d) => [d.label, d.received])).toEqual([
      ['Latest pay stub', true],
      ['Beneficiary form', false],
    ]);
    const history = TaxOpportunityEventList.parse(
      ok(await call('get', `/opportunities/${created.id}/events`, ownerA)),
    ).items;
    expect(history.some((e) => e.kind === 'NOTE' && /Details edited/.test(e.reason ?? ''))).toBe(
      true,
    );
    const audit = (await auditRows(created.id)).find((r) => r.action === 'tax_opportunity.updated');
    expect(audit?.metadata).toMatchObject({
      fields: ['documentsNeeded', 'eligibility', 'whyExplanation'],
    });
    expect(JSON.stringify(audit)).not.toContain('Edited reasoning');
    // A stale etag, a role without Review, another firm and a closed opportunity are refused.
    expectError(
      await call('patch', `/opportunities/${created.id}`, ownerA, {
        name: 'x',
        etag: before.etag,
      }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await call('patch', `/opportunities/${created.id}`, preparerA, { name: 'x' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('patch', `/opportunities/${created.id}`, ownerB, { name: 'x' }, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('patch', `/opportunities/${created.id}`, ownerA, {}),
      400,
      'VALIDATION_FAILED',
    );
    ok(await act(created.id, { action: 'START_REVIEW' }));
    ok(await act(created.id, { action: 'CLOSE' }));
    expectError(
      await call('patch', `/opportunities/${created.id}`, ownerA, { name: 'x' }),
      409,
      'INVALID_STATUS',
    );
  });
});

describe('opportunity templates and eligibility reasons (Review 3 R13)', () => {
  it('links an opportunity to the library strategy it was made from and keeps each check’s reason', async () => {
    const lib = await createLibrary({
      name: mark('Template strategy'),
      category: 'DEDUCTIONS',
      requiredInputs: [],
      eligibility: ['Has self-employment income (fake)'],
    });
    const made = await newOpp({
      clientId: clients.c2,
      strategyId: lib.id,
      name: lib.name,
      category: 'DEDUCTIONS',
      eligibility: [
        {
          text: 'Has self-employment income (fake)',
          met: true,
          reason: 'Schedule C on the prior return (fake).',
        },
        { text: 'Keeps a mileage log (fake)', met: false },
      ],
    });
    expect(made.strategy).toEqual({ id: lib.id, name: lib.name });
    expect(made.strategyId).toBe(lib.id);
    expect(made.eligibility).toEqual([
      {
        text: 'Has self-employment income (fake)',
        met: true,
        reason: 'Schedule C on the prior return (fake).',
      },
      { text: 'Keeps a mileage log (fake)', met: false, reason: null },
    ]);
    // Kept as saved, and read back the same by another member who reaches the client.
    expect((await opp(made.id, adminA)).eligibility).toEqual(made.eligibility);

    // A reason is edited, added and cleared with the check; the audit names the field only.
    const edited = TaxOpportunityDetail.parse(
      ok(
        await call('patch', `/opportunities/${made.id}`, ownerA, {
          eligibility: [
            { text: 'Has self-employment income (fake)', met: true, reason: null },
            {
              text: 'Keeps a mileage log (fake)',
              met: true,
              reason: 'Log received on the call (fake).',
            },
          ],
          etag: made.etag,
        }),
      ),
    );
    expect(edited.eligibility).toEqual([
      { text: 'Has self-employment income (fake)', met: true, reason: null },
      { text: 'Keeps a mileage log (fake)', met: true, reason: 'Log received on the call (fake).' },
    ]);
    expect((await opp(made.id)).eligibility).toEqual(edited.eligibility);
    const audit = await auditRows(made.id);
    expect(audit.find((r) => r.action === 'tax_opportunity.updated')?.metadata).toMatchObject({
      fields: ['eligibility'],
    });
    expect(JSON.stringify(audit)).not.toMatch(/Schedule C|Log received/);

    // The link follows the library's name; one open opportunity per client, strategy and year.
    ok(await call('patch', `/strategies/${lib.id}`, ownerA, { name: `${lib.name} renamed` }));
    expect((await opp(made.id)).strategy).toEqual({ id: lib.id, name: `${lib.name} renamed` });
    expectError(
      await call('post', '/opportunities', ownerA, {
        clientId: clients.c2,
        strategyId: lib.id,
        name: mark('Again'),
        category: 'DEDUCTIONS',
        taxYear: 2026,
      }),
      409,
      'DUPLICATE_OPPORTUNITY',
    );
    // A custom opportunity has no template.
    expect((await newOpp({ clientId: clients.c2, name: mark('Custom') })).strategy).toBeNull();

    // A reason has its limit; another firm neither uses this library nor reads the opportunity.
    expectError(
      await call('patch', `/opportunities/${made.id}`, ownerA, {
        eligibility: [{ text: 'Too long (fake)', met: true, reason: 'x'.repeat(301) }],
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call(
        'post',
        '/opportunities',
        ownerB,
        {
          clientId: clients.cB,
          strategyId: lib.id,
          name: mark('Other firm'),
          category: 'DEDUCTIONS',
          taxYear: 2026,
        },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/opportunities/${made.id}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
  });
});

describe('plan lifecycle (Review 2 C08, C11, C27)', () => {
  const setStatus = async (pid: string, status: string) =>
    call('post', `/plans/${pid}/status`, ownerA, await withEtag(pid, { status }));

  it('finalizes to Finalized, revises and reopens with a reason, and keeps the history', async () => {
    const p = await createPlan({ clientId: clients.c3, planYear: 2025, name: mark('Lifecycle') });
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Custom strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    const finalized = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${p.id}/finalize`, ownerA, await withEtag(p.id))),
    );
    expect(finalized.status).toBe('FINALIZED');
    expectError(
      await call('post', `/plans/${p.id}/revise`, ownerA, await withEtag(p.id, { reason: ' ' })),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', `/plans/${p.id}/reopen`, ownerA, await withEtag(p.id, { reason: 'x' })),
      409,
      'INVALID_STATUS',
    );
    const revised = TaxPlanDetail.parse(
      ok(
        await call(
          'post',
          `/plans/${p.id}/revise`,
          ownerA,
          await withEtag(p.id, { reason: 'Client changed jobs (fake)' }),
        ),
      ),
    );
    expect(revised.status).toBe('IN_PROGRESS');

    // Closed: read-only until Reopen, which needs the permission and a reason.
    ok(await setStatus(p.id, 'CLOSED'));
    const closed = await plan(p.id);
    expect(closed).toMatchObject({ status: 'CLOSED', canEdit: false, canChangeStatus: true });
    expectError(await changePlan(p.id, { notes: 'Changed (fake)' }), 409, 'INVALID_STATUS');
    expectError(await setStatus(p.id, 'IN_PROGRESS'), 409, 'INVALID_STATUS');
    expectError(
      await call('post', `/plans/${p.id}/reopen`, preparerA, await withEtag(p.id, { reason: 'x' })),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', `/plans/${p.id}/reopen`, ownerB, { reason: 'x', etag: closed.etag }, 'b'),
      404,
      'NOT_FOUND',
    );
    const reopened = TaxPlanDetail.parse(
      ok(
        await call(
          'post',
          `/plans/${p.id}/reopen`,
          ownerA,
          await withEtag(p.id, { reason: 'More to do (fake)' }),
        ),
      ),
    );
    expect(reopened).toMatchObject({ status: 'IN_PROGRESS', canEdit: true });

    const history = TaxPlanEventList.parse(
      ok(await call('get', `/plans/${p.id}/events`, ownerA)),
    ).items;
    // Review 2 workflow: the first change started the work (STATUS, Draft to In Progress).
    expect(history.map((e) => e.kind)).toEqual([
      'REOPEN',
      'STATUS',
      'REVISE',
      'FINALIZE',
      'STATUS',
    ]);
    expect(history[0]).toMatchObject({
      fromStatus: 'CLOSED',
      toStatus: 'IN_PROGRESS',
      reason: 'More to do (fake)',
    });
    expect(history[2]).toMatchObject({
      fromStatus: 'FINALIZED',
      reason: 'Client changed jobs (fake)',
    });
    expect(history[3]).toMatchObject({ toStatus: 'FINALIZED', version: 1 });
    // The audit log has the statuses, never the reasons.
    expect(JSON.stringify(await auditRows(p.id))).not.toContain('More to do');
    expectError(
      await call('get', `/plans/${p.id}/events`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
  });

  it('reopens a closed opportunity to Under Review, with its history', async () => {
    const opp = await newOpp({ clientId: clients.c2, name: mark('Reopenable') });
    await acted(opp.id, { action: 'START_REVIEW' });
    await acted(opp.id, { action: 'CLOSE', note: 'Not now (fake)' });
    // C11 (test gap): a closed opportunity is found under the Closed filter, to reopen it there.
    const listed = async (group: 'open' | 'closed') =>
      TaxOpportunityPage.parse(
        ok(
          await call(
            'get',
            `/opportunities?group=${group}&clientId=${clients.c2}&pageSize=100`,
            ownerA,
          ),
        ),
      ).items.map((o) => o.id);
    expect(await listed('closed')).toContain(opp.id);
    expect(await listed('open')).not.toContain(opp.id);
    const reopened = await acted(opp.id, { action: 'REOPEN', note: 'Client asked again (fake)' });
    expect(reopened.status).toBe('UNDER_REVIEW');
    expect(await listed('open')).toContain(opp.id);
    expect(await listed('closed')).not.toContain(opp.id);
    const events = TaxOpportunityEventList.parse(
      ok(await call('get', `/opportunities/${opp.id}/events`, ownerA)),
    ).items;
    expect(events[0]).toMatchObject({ fromStatus: 'CLOSED', toStatus: 'UNDER_REVIEW' });
    expect(events.some((e) => e.toStatus === 'CLOSED')).toBe(true);
  });
});

describe("a plan's work and the firm's resources (Review 2 C12, C15, C17)", () => {
  it('lists the tasks and client discussions linked to the plan, only its own', async () => {
    const p = await createPlan({ clientId: clients.c3, planYear: 2024, name: mark('Work plan') });
    const ids = await inFirm('a', async (tx) => {
      const member = await tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: ownerA.id },
        select: { userId: true },
      });
      const task = await tx.task.create({
        data: {
          businessId: firms.a,
          clientId: clients.c3,
          taxPlanId: p.id,
          title: mark('Open the HSA'),
          dueOn: new Date('2026-12-15T00:00:00Z'),
          assignedUserId: member.userId,
        },
        select: { id: true },
      });
      // Another task of the client, not of the plan: never listed.
      await tx.task.create({
        data: { businessId: firms.a, clientId: clients.c3, title: mark('Unrelated') },
      });
      const startsAt = new Date(Date.now() + 7 * DAY);
      const appointment = await tx.appointment.create({
        data: {
          businessId: firms.a,
          clientId: clients.c3,
          staffUserId: member.userId,
          taxPlanId: p.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          locationKind: 'PHONE',
        },
        select: { id: true },
      });
      return { task: task.id, appointment: appointment.id };
    });
    const detail = await plan(p.id);
    expect(detail.tasks).toEqual([
      expect.objectContaining({ id: ids.task, dueOn: '2026-12-15', assignedTo: expect.anything() }),
    ]);
    expect(detail.discussions).toEqual([
      expect.objectContaining({ id: ids.appointment, staff: expect.anything() }),
    ]);
    expectError(await call('get', `/plans/${p.id}`, ownerB, undefined, 'b'), 404, 'NOT_FOUND');
  });

  it("edits a built-in resource in the firm's own words, used where it is listed and sent", async () => {
    // One the other resource tests do not read.
    const key = 'planning-meeting-prep-checklist';
    const body = {
      title: mark('Our meeting prep list'),
      category: 'Checklists',
      kind: 'CHECKLIST',
      summary: 'Our own words for the meeting prep list (fake).',
      clientFacing: true,
    };
    expectError(await call('put', `/resources/${key}`, staffA, body), 403, 'FORBIDDEN');
    expectError(await call('put', '/resources/no-such-resource', ownerA, body), 404, 'NOT_FOUND');
    const saved = PlanningResource.parse(ok(await call('put', `/resources/${key}`, ownerA, body)));
    expect(saved).toMatchObject({ key, title: body.title, summary: body.summary, edited: true });
    const listed = PlanningResourceList.parse(ok(await call('get', '/resources', ownerA))).items;
    expect(listed.find((r) => r.key === key)).toMatchObject({ title: body.title, edited: true });
    // Firm B keeps the built-in one.
    const bList = PlanningResourceList.parse(
      ok(await call('get', '/resources', ownerB, undefined, 'b')),
    ).items;
    expect(bList.find((r) => r.key === key)).toMatchObject({ edited: false });
    expect(bList.find((r) => r.key === key)?.title).not.toBe(body.title);
    // Sent, the client gets the firm's words.
    ok(
      await call('post', `/resources/${key}/send`, ownerA, {
        clientId: clients.c1,
        channel: 'PORTAL_MESSAGE',
      }),
    );
    const thread = await inFirm('a', (tx) =>
      tx.messageThread.findFirstOrThrow({
        where: { clientId: clients.c1, subject: body.title },
        include: { messages: true },
      }),
    );
    expect(thread.messages[0]?.body).toContain('Our own words for the meeting prep list');
    // Made staff-only, it can no longer be sent.
    ok(await call('put', `/resources/${key}`, ownerA, { ...body, clientFacing: false }));
    expectError(
      await call('post', `/resources/${key}/send`, ownerA, {
        clientId: clients.c1,
        channel: 'PORTAL_MESSAGE',
      }),
      400,
      'VALIDATION_FAILED',
    );

    // C17 (Review 2): the screening reference is for staff only: never made client-facing, and
    // one saved so before reads as staff-only and is never sent.
    const ref = 'staff-screening-rules-reference';
    const asStaff = {
      title: 'Opportunity Screening Rules (staff reference)',
      category: 'Staff references',
      kind: 'GUIDE',
      summary: 'The rules the screening applies.',
    };
    const flipped = await call('put', `/resources/${ref}`, ownerA, {
      ...asStaff,
      clientFacing: true,
    });
    expectError(flipped, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(flipped.body)).toContain('clientFacing');
    expect(JSON.stringify(flipped.body)).toContain('A staff reference stays for staff only');
    const kept = PlanningResource.parse(
      ok(await call('put', `/resources/${ref}`, ownerA, { ...asStaff, clientFacing: false })),
    );
    expect(kept).toMatchObject({ clientFacing: false, staffOnly: true, edited: true });
    await inFirm('a', (tx) =>
      tx.taxPlanningResource.updateMany({
        where: { catalogKey: ref },
        data: { clientFacing: true },
      }),
    );
    const read = PlanningResourceList.parse(ok(await call('get', '/resources', ownerA))).items;
    expect(read.find((r) => r.key === ref)).toMatchObject({ clientFacing: false, staffOnly: true });
    expect(read.find((r) => r.key === key)).toMatchObject({ staffOnly: false });
    expectError(
      await call('post', `/resources/${ref}/send`, ownerA, {
        clientId: clients.c1,
        channel: 'PORTAL_MESSAGE',
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('adds the firm’s own resource and checklist: listed, edited, sent with what they contain', async () => {
    const checklist = {
      title: mark('Our document checklist'),
      category: 'Checklists',
      kind: 'CHECKLIST',
      summary: 'What to bring (fake).',
      body: 'Last year’s return\nW-2 forms\nCharity receipts',
      clientFacing: true,
    };
    // Owner and Admin (and who manage strategies); Staff is refused, and a bad body too.
    expectError(await call('post', '/resources', staffA, checklist), 403, 'FORBIDDEN');
    expectError(
      await call('post', '/resources', ownerA, { ...checklist, body: 'x'.repeat(8_001) }),
      400,
      'VALIDATION_FAILED',
    );
    const own = PlanningResource.parse(
      ok(await call('post', '/resources', ownerA, checklist), 201),
    );
    expect(own).toMatchObject({
      title: checklist.title,
      kind: 'CHECKLIST',
      body: checklist.body,
      own: true,
      edited: false,
    });
    expect(own.key).toMatch(/^firm-[0-9a-f-]{36}$/);
    const listed = PlanningResourceList.parse(ok(await call('get', '/resources', ownerA))).items;
    expect(listed.find((r) => r.key === own.key)).toMatchObject({
      own: true,
      body: checklist.body,
    });
    // Edited in place; firm B never sees it, nor changes it.
    const edited = PlanningResource.parse(
      ok(
        await call('put', `/resources/${own.key}`, ownerA, {
          ...checklist,
          body: `${checklist.body}\n1099 forms`,
        }),
      ),
    );
    expect(edited.body).toContain('1099 forms');
    const bList = PlanningResourceList.parse(
      ok(await call('get', '/resources', ownerB, undefined, 'b')),
    ).items;
    expect(bList.some((r) => r.key === own.key)).toBe(false);
    expectError(
      await call('put', `/resources/${own.key}`, ownerB, checklist, 'b'),
      404,
      'NOT_FOUND',
    );
    // Sent, the client gets the summary and then the checklist's lines.
    ok(
      await call('post', `/resources/${own.key}/send`, ownerA, {
        clientId: clients.c1,
        channel: 'PORTAL_MESSAGE',
      }),
    );
    const thread = await inFirm('a', (tx) =>
      tx.messageThread.findFirstOrThrow({
        where: { clientId: clients.c1, subject: checklist.title },
        include: { messages: true },
      }),
    );
    expect(thread.messages[0]?.body).toContain('What to bring (fake).');
    expect(thread.messages[0]?.body).toContain('Charity receipts');
    expect(thread.messages[0]?.body).toContain('1099 forms');
  });
});

describe('screening', () => {
  it('finds opportunities from the plan’s figures, leaves reviewed ones alone and honours suppression', async () => {
    const screenPlan = await createPlan({
      clientId: clients.c3,
      planYear: 2025,
      name: mark('2025 plan'),
    });
    ok(
      await saveInputs(screenPlan.id, [
        money('taxable_income', 10_000_000, 'PROJECTED', 2025),
        money('retirement_contributions', 1_000_000, 'PROJECTED', 2025),
      ]),
    );
    const screen = (body: object, who: Who = ownerA) => call('post', '/screening/run', who, body);
    expectError(await screen({ clientId: clients.c3, taxYear: 2025 }, staffA), 403, 'FORBIDDEN');
    expectError(await screen({ clientId: randomUUID(), taxYear: 2025 }), 404, 'NOT_FOUND');
    expectError(await screen({ taxYear: 1999 }), 400, 'VALIDATION_FAILED');
    const first = RunScreeningResult.parse(
      ok(await screen({ clientId: clients.c3, taxYear: 2025 })),
    );
    expect(first).toEqual({
      taxYear: 2025,
      clientsScreened: 1,
      created: 1,
      updated: 0,
      skippedSuppressed: 0,
      queued: false,
    });
    const found = TaxOpportunityPage.parse(
      ok(await call('get', `/opportunities?clientId=${clients.c3}&taxYear=2025`, ownerA)),
    ).items;
    expect(found).toHaveLength(1);
    const detail = await opp(found[0]?.id ?? '');
    // $13,500 of room at 22%: $2,970. Not a recommendation until staff review it.
    expect(detail).toMatchObject({
      source: 'SYSTEM',
      ruleId: 'retirement-room',
      status: 'NEW',
      reviewed: false,
      dataComplete: true,
      estimatedSavingsCents: 297_000,
      impact: { suggestedActionCents: 1_350_000, newTaxableIncomeCents: 8_650_000 },
    });
    expect(detail.whyExplanation).toMatch(/below the annual limit/);
    expect(detail.clientDataUsed?.map((p) => p.label)).toEqual([
      'Taxable income',
      'Retirement contributions so far',
      'Room under the annual limit',
    ]);
    expect(detail.impact.effectiveRateBeforeBp).toBeGreaterThan(
      detail.impact.effectiveRateAfterBp ?? 0,
    );
    // R13 (Review 3): the check keeps why it is met (what was read, never an amount), and the
    // opportunity stays linked to the library strategy the rule fired for.
    expect(detail.eligibility).toEqual([
      {
        text: expect.stringMatching(/below the annual limit/),
        met: true,
        reason: expect.stringMatching(/^Screened on \d{4}-\d{2}-\d{2}: .* under the 2025 limit\.$/),
      },
    ]);
    expect(detail.eligibility[0]?.reason).not.toMatch(/\$|\d{3,},|10000|13500/);
    expect(detail.strategy).toEqual({ id: found[0]?.strategyId, name: expect.any(String) });

    // Same figures: nothing new. A changed figure refreshes an opportunity nobody has touched.
    expect(
      RunScreeningResult.parse(ok(await screen({ clientId: clients.c3, taxYear: 2025 }))),
    ).toMatchObject({ created: 0, updated: 0 });
    ok(
      await saveInputs(screenPlan.id, [
        money('retirement_contributions', 1_500_000, 'PROJECTED', 2025),
      ]),
    );
    expect(
      RunScreeningResult.parse(ok(await screen({ clientId: clients.c3, taxYear: 2025 }))),
    ).toMatchObject({ created: 0, updated: 1 });
    expect((await opp(detail.id)).estimatedSavingsCents).toBe(187_000);

    // Once a person has reviewed it, a new run leaves it as it is.
    await acted(detail.id, { action: 'START_REVIEW' });
    ok(
      await saveInputs(screenPlan.id, [
        money('retirement_contributions', 500_000, 'PROJECTED', 2025),
      ]),
    );
    expect(
      RunScreeningResult.parse(ok(await screen({ clientId: clients.c3, taxYear: 2025 }))),
    ).toMatchObject({ created: 0, updated: 0 });
    expect((await opp(detail.id)).estimatedSavingsCents).toBe(187_000);

    // A dismissed one is not raised again before its date.
    ok(await saveInputs(screenPlan.id, [money('hsa_contributions', 0, 'PROJECTED', 2025)]));
    const hsa = RunScreeningResult.parse(ok(await screen({ clientId: clients.c3, taxYear: 2025 })));
    expect(hsa.created).toBe(1);
    const hsaOpp = TaxOpportunityPage.parse(
      ok(
        await call('get', `/opportunities?clientId=${clients.c3}&taxYear=2025&status=NEW`, ownerA),
      ),
    ).items;
    expect(hsaOpp).toHaveLength(1);
    expect(hsaOpp[0]?.estimatedSavingsCents).toBe(94_600);
    await acted(hsaOpp[0]?.id ?? '', {
      action: 'DISMISS',
      reason: 'Not eligible (fake)',
      suppressedUntil: day(30),
    });
    expect(
      RunScreeningResult.parse(ok(await screen({ clientId: clients.c3, taxYear: 2025 }))),
    ).toMatchObject({ created: 0, updated: 0, skippedSuppressed: 1 });

    // A run across the firm.
    const all = RunScreeningResult.parse(ok(await screen({}, adminA)));
    expect(all.clientsScreened).toBeGreaterThanOrEqual(4);
    expect(all.queued).toBe(false);
    // With no year asked it screens the newest year that has tax tables, and says which; a year
    // without them is refused, never counted as screened.
    const thisYear = new Date().getUTCFullYear();
    expect(all.taxYear).toBe(Math.max(...TAX_TABLE_YEARS.filter((y) => y <= thisYear)));
    const noTable = await screen({ taxYear: 2035 });
    expectError(noTable, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(noTable.body)).toContain('Tax tables for 2035 are not loaded');
    expect(JSON.stringify(await auditRows(detail.id))).not.toMatch(/\b2970\b|\b297000\b/);
  });
});

describe('the Tax Savings Calculator', () => {
  const baseline = { wagesCents: 10_000_000 };
  const calc = (over: object = {}, who: Who = ownerA) =>
    call('post', '/calculator/calculate', who, {
      taxYear: 2026,
      filingStatus: 'SINGLE',
      baseline,
      strategy: { retirementContributionCents: 1_000_000 },
      ...over,
    });

  it('works out the saving from the tables, and says why when it cannot', async () => {
    // $100,000 of wages, $16,100 standard deduction: tax on $83,900 is $13,170; with $10,000 in a
    // retirement plan, on $73,900 it is $10,970.
    const result = CalculatorResult.parse(ok(await calc()));
    expect(result).toMatchObject({
      baselineTaxCents: 1_317_000,
      modeledTaxCents: 1_097_000,
      differenceCents: 220_000,
      unavailableReason: null,
    });
    expect(result.assumptions.join(' ')).toMatch(/Federal ordinary income tax only/);
    expect(result.disclaimer).toMatch(/Estimates/);
    // Credits are taken off both.
    expect(
      CalculatorResult.parse(
        ok(
          await calc({
            baseline: { ...baseline, creditsCents: 200_000 },
            strategy: { additionalCreditCents: 50_000 },
          }),
        ),
      ),
    ).toMatchObject({
      baselineTaxCents: 1_117_000,
      modeledTaxCents: 1_067_000,
      differenceCents: 50_000,
    });
    // Married filing jointly has its own bands and deduction: $100,000 - $32,200 = $67,800, taxed
    // 10% on $24,800 and 12% on $43,000.
    expect(
      CalculatorResult.parse(ok(await calc({ filingStatus: 'MARRIED_FILING_JOINTLY' })))
        .baselineTaxCents,
    ).toBe(248_000 + 516_000);

    for (const [over, reason] of [
      [{ filingStatus: undefined }, /filing status/],
      [{ taxYear: 2030 }, /Tax tables for 2030/],
      [{ baseline: {} }, /income figure/],
      [{ baseline: { wagesCents: 1, capitalGainsCents: 5 } }, /Capital gains/],
    ] as const) {
      const r = CalculatorResult.parse(ok(await calc(over)));
      expect(r.differenceCents, reason.source).toBeNull();
      expect(r.unavailableReason).toMatch(reason);
    }
    expect(
      CalculatorResult.parse(
        ok(await calc({ baseline: { ...baseline, state: 'GA' } })),
      ).assumptions.join(' '),
    ).toMatch(/State tax for GA is not modelled/);
    // C21 (Review 2): the year's limits are flagged, and the method says what is not checked.
    const over = CalculatorResult.parse(
      ok(
        await calc({
          strategy: { retirementContributionCents: 3_000_000, hsaContributionCents: 500_000 },
        }),
      ),
    );
    expect(over.assumptions[0]).toMatch(
      /^Check: the 401\(k\) contribution entered \(\$30,000\) is over the 2026 limit/,
    );
    expect(over.assumptions[1]).toMatch(/^Check: the HSA contribution entered/);
    expect(over.assumptions.join(' ')).toMatch(/overlap between strategies is not checked/);
    expect(
      CalculatorResult.parse(ok(await calc({ strategy: { homeOfficeCents: 100_000 } })))
        .assumptions[0],
    ).toMatch(/need business or self-employment income/);
    expect(result.assumptions.some((a) => a.startsWith('Check:'))).toBe(false);
    expectError(await calc({ baseline: { wagesCents: -1 } }), 400, 'VALIDATION_FAILED');
    expectError(await calc({ surprise: 1 }), 400, 'VALIDATION_FAILED');
    expectError(await calc({ clientId: clients.c2 }, staffA), 404, 'NOT_FOUND');
    expectError(await calc({}, preparerA), 403, 'FORBIDDEN');
    expectError(
      await call('get', '/calculator/scenarios', preparerA),
      403,
      'FINANCIAL_INPUTS_RESTRICTED',
    );
  });

  it('saves scenarios, to a plan as snapshots, and shows them only to who may see them', async () => {
    const standalone = TaxScenario.parse(
      ok(
        await call('post', '/calculator/scenarios', ownerA, {
          name: mark('What if'),
          calculation: {
            taxYear: 2026,
            filingStatus: 'SINGLE',
            baseline,
            strategy: { hsaContributionCents: 430_000 },
          },
        }),
        201,
      ),
    );
    expect(standalone).toMatchObject({
      client: null,
      plan: null,
      savedToPlanAt: null,
      baseline,
      strategy: { hsaContributionCents: 430_000 },
      result: { unavailableReason: null },
    });
    expect(standalone.result.differenceCents).toBe(
      (standalone.result.baselineTaxCents ?? 0) - (standalone.result.modeledTaxCents ?? 0),
    );

    const toPlan = TaxScenario.parse(
      ok(
        await call('post', '/calculator/scenarios', staffA, {
          planId: shared.planId,
          calculation: {
            taxYear: 2026,
            filingStatus: 'SINGLE',
            baseline,
            strategy: { retirementContributionCents: 1_000_000 },
          },
        }),
        201,
      ),
    );
    expect(toPlan).toMatchObject({
      client: { id: clients.c1 },
      plan: { id: shared.planId },
      result: { differenceCents: 220_000 },
    });
    expect(toPlan.savedToPlanAt).not.toBeNull();
    expectError(
      await call('post', '/calculator/scenarios', ownerA, {
        planId: shared.planId,
        calculation: {
          clientId: clients.c2,
          taxYear: 2026,
          filingStatus: 'SINGLE',
          baseline,
          strategy: {},
        },
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/calculator/scenarios', staffA, {
        planId: randomUUID(),
        calculation: { taxYear: 2026, baseline, strategy: {} },
      }),
      404,
      'NOT_FOUND',
    );

    // An unavailable result is kept as unavailable, with the reason.
    const unavailable = TaxScenario.parse(
      ok(
        await call('post', '/calculator/scenarios', ownerA, {
          calculation: { taxYear: 2030, filingStatus: 'SINGLE', baseline, strategy: {} },
        }),
        201,
      ),
    );
    expect(unavailable.result).toMatchObject({ baselineTaxCents: null, differenceCents: null });
    expect(unavailable.result.unavailableReason).toMatch(/2030/);

    // Staff see their clients' and their own; Owner sees all; firm B none; the audit log no figures.
    const staffList = TaxScenarioPage.parse(ok(await call('get', '/calculator/scenarios', staffA)));
    expect(staffList.items.map((s) => s.id)).toEqual([toPlan.id]);
    const ownerList = TaxScenarioPage.parse(ok(await call('get', '/calculator/scenarios', ownerA)));
    expect(ownerList.items.map((s) => s.id)).toEqual(
      expect.arrayContaining([standalone.id, toPlan.id, unavailable.id]),
    );
    expect(
      TaxScenarioPage.parse(
        ok(await call('get', `/calculator/scenarios?planId=${shared.planId}`, ownerA)),
      ).items.map((s) => s.id),
    ).toEqual([toPlan.id]);
    expectError(
      await call('get', `/calculator/scenarios/${standalone.id}`, staffA),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/calculator/scenarios/${standalone.id}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expect(
      TaxScenario.parse(ok(await call('get', `/calculator/scenarios/${toPlan.id}`, staffA))).id,
    ).toBe(toPlan.id);
    expect(JSON.stringify(await auditRows(toPlan.id))).not.toMatch(
      /\b1317000\b|\b10000000\b|\b220000\b/,
    );
  });
});

describe('the overview, Clients tab, calendar and resources', () => {
  it('shows the overview, to Staff for their clients only', async () => {
    const overview = TaxPlanningOverview.parse(ok(await call('get', '/overview', ownerA)));
    expect(overview.activePlanningClients.value).toBeGreaterThanOrEqual(3);
    expect(overview.recentClients.length).toBeLessThanOrEqual(5);
    expect(overview.recentClients[0]?.planId).toBeTruthy();
    expect(overview.deadlines.map((d) => d.kind)).toContain('PLANNING_MILESTONE');
    expect(overview.resources).toHaveLength(5);
    expect(overview).toMatchObject({ canCreatePlan: true, canSend: true });
    expect(overview.disclaimer).toMatch(/Estimates/);
    expect(overview.projectedSavings.value).toBeGreaterThan(0);

    const staffView = TaxPlanningOverview.parse(ok(await call('get', '/overview', staffA)));
    expect(staffView.recentClients.every((r) => r.client.id === clients.c1)).toBe(true);
    expect(staffView.activePlanningClients.value).toBe(1);
    const reader = TaxPlanningOverview.parse(ok(await call('get', '/overview', preparerA)));
    expect(reader).toMatchObject({ canCreatePlan: false, canSend: false });
    const b = TaxPlanningOverview.parse(ok(await call('get', '/overview', ownerB, undefined, 'b')));
    // Firm B has the one plan the opportunity test made there, and none of firm A's.
    expect(b.activePlanningClients.value).toBe(1);
    expect(b.recentClients.map((r) => r.client.id)).toEqual([clients.cB]);
    expect(b.topOpportunities).toEqual([]);
  });

  it('lists the clients in planning with filters and sorting', async () => {
    const all = PlanningClientPage.parse(ok(await call('get', '/clients?pageSize=100', ownerA)));
    expect(all.items.map((r) => r.client.id)).toEqual(
      expect.arrayContaining([clients.c1, clients.c2, clients.c3, clients.c4]),
    );
    const none = PlanningClientPage.parse(ok(await call('get', '/clients?hasPlan=false', ownerA)));
    expect(none.items.map((r) => r.client.id)).toContain(clients.c4);
    expect(none.items.every((r) => r.planId === null)).toBe(true);
    const c1 = all.items.find((r) => r.client.id === clients.c1);
    expect(c1).toMatchObject({
      status: 'IN_PROGRESS',
      planYear: 2026,
      entityLabel: 'Individual',
    });
    expect(c1?.openOpportunities).toBeGreaterThanOrEqual(1);
    expect(all.items.find((r) => r.client.id === clients.c2)?.entityLabel).toBe('Business');
    const byStatus = PlanningClientPage.parse(
      ok(await call('get', '/clients?status=IN_PROGRESS', ownerA)),
    );
    expect(byStatus.items.every((r) => r.status === 'IN_PROGRESS')).toBe(true);
    const bySavings = PlanningClientPage.parse(
      ok(await call('get', '/clients?sort=savings&direction=desc&pageSize=100', ownerA)),
    );
    const figures = bySavings.items.map((r) => r.potentialSavingsCents);
    const known = figures.filter((f): f is number => f !== null);
    expect(known).toEqual([...known].sort((x, y) => y - x));
    expect(figures.slice(known.length).every((f) => f === null)).toBe(true);
    const paged = PlanningClientPage.parse(
      ok(await call('get', '/clients?pageSize=1&page=2', ownerA)),
    );
    expect(paged).toMatchObject({ page: 2, pageSize: 1 });
    expect(paged.items).toHaveLength(1);
    expect(
      PlanningClientPage.parse(ok(await call('get', '/clients?search=jamie', ownerA))).items.map(
        (r) => r.client.id,
      ),
    ).toEqual([clients.c1]);
    const staffClients = PlanningClientPage.parse(ok(await call('get', '/clients', staffA)));
    expect(staffClients.items.map((r) => r.client.id)).toEqual([clients.c1]);
    const bClients = PlanningClientPage.parse(
      ok(await call('get', '/clients', ownerB, undefined, 'b')),
    );
    expect(bClients.items.map((r) => r.client.id)).toEqual([clients.cB]);
    expectError(await call('get', '/clients?status=NOPE', ownerA), 400, 'VALIDATION_FAILED');
  });

  it('C08 and C22 (test gaps): each row shows its plan’s own status; year, staff and entity filter the list', async () => {
    const page = async (q = '') =>
      PlanningClientPage.parse(ok(await call('get', `/clients?pageSize=100${q}`, ownerA))).items;
    const all = await page();
    // C08: one status everywhere: the Clients list says what the plan itself says.
    const withPlan = all.filter((r) => r.planId !== null);
    expect(withPlan.length).toBeGreaterThan(0);
    for (const r of withPlan) {
      expect([r.client.id, r.status]).toEqual([r.client.id, (await plan(r.planId!)).status]);
    }
    const ids = (rows: typeof all) => rows.map((r) => r.client.id).sort();
    // C22: the plan year.
    const year = await page('&planYear=2026');
    expect(ids(year)).toEqual(ids(all.filter((r) => r.planYear === 2026)));
    expect(year.length).toBeGreaterThan(0);
    expect(await page('&planYear=2031')).toEqual([]);
    // The staff member.
    const staffId = withPlan.find((r) => r.assignedTo)?.assignedTo?.userId;
    expect(staffId).toBeTruthy();
    const byStaff = await page(`&assignedUserId=${staffId}`);
    expect(ids(byStaff)).toEqual(ids(all.filter((r) => r.assignedTo?.userId === staffId)));
    // The entity, as the screen labels it.
    const business = await page('&entityType=Business');
    expect(ids(business)).toContain(clients.c2);
    expect(business.every((r) => r.entityLabel === 'Business')).toBe(true);
    expect(ids(await page('&entityType=Individual'))).toEqual(
      ids(all.filter((r) => r.entityLabel === 'Individual')),
    );
  });

  it("opens the overview's KPI lists, finds a plan by its name and names the planning service (Review 2 C01, C02, C22)", async () => {
    const overview = TaxPlanningOverview.parse(ok(await call('get', '/overview', ownerA)));
    // C01: each KPI's list counts the clients the KPI counts.
    const active = PlanningClientPage.parse(
      ok(await call('get', '/clients?active=true&pageSize=100', ownerA)),
    );
    expect(active.total).toBe(overview.activePlanningClients.value);
    expect(active.items.every((r) => r.planId !== null)).toBe(true);
    // A plan under internal review, or approved by the client and not delivered, is active too.
    const waiting = await createPlan({ clientId: clients.c4, name: mark('Waiting plan') });
    for (const status of ['UNDER_REVIEW', 'CLIENT_APPROVED'] as const) {
      await inFirm('a', (tx) => tx.taxPlan.update({ where: { id: waiting.id }, data: { status } }));
      const now = PlanningClientPage.parse(
        ok(await call('get', '/clients?active=true&pageSize=100', ownerA)),
      );
      expect(now.items.map((r) => r.client.id)).toContain(clients.c4);
      expect(
        TaxPlanningOverview.parse(ok(await call('get', '/overview', ownerA))).activePlanningClients
          .value,
      ).toBe(overview.activePlanningClients.value + 1);
    }
    ok(await call('post', `/plans/${waiting.id}/archive`, ownerA));
    const working = PlanningClientPage.parse(
      ok(await call('get', '/clients?strategyStatus=IN_PROGRESS&pageSize=100', ownerA)),
    );
    expect(working.total).toBeLessThanOrEqual(overview.strategiesInProgress.value);
    expect(working.total > 0).toBe(overview.strategiesInProgress.value > 0);
    const soon = PlanningClientPage.parse(
      ok(await call('get', '/clients?upcomingAppointment=true&pageSize=100', ownerA)),
    );
    const until = Date.now() + 31 * 86_400_000;
    expect(
      soon.items.every((r) => r.nextAppointmentAt && Date.parse(r.nextAppointmentAt) <= until),
    ).toBe(true);
    // Staff see only their clients in these lists too, and firm B none of firm A's.
    const staffActive = PlanningClientPage.parse(
      ok(await call('get', '/clients?active=true', staffA)),
    );
    expect(staffActive.items.every((r) => r.client.id === clients.c1)).toBe(true);
    const bActive = PlanningClientPage.parse(
      ok(await call('get', '/clients?active=true', ownerB, undefined, 'b')),
    );
    expect(bActive.items.map((r) => r.client.id)).toEqual([clients.cB]);
    expectError(
      await call('get', '/clients?strategyStatus=NOPE', ownerA),
      400,
      'VALIDATION_FAILED',
    );

    // C22: the search finds a client by one of its plans' names.
    const named = await createPlan({ clientId: clients.c3, name: mark('Findable Harbor') });
    const found = PlanningClientPage.parse(
      ok(await call('get', `/clients?search=${encodeURIComponent(named.name)}`, ownerA)),
    );
    expect(found.items.map((r) => r.client.id)).toEqual([clients.c3]);
    expect(
      PlanningClientPage.parse(
        ok(
          await call(
            'get',
            `/clients?search=${encodeURIComponent(named.name)}`,
            ownerB,
            undefined,
            'b',
          ),
        ),
      ).items,
    ).toEqual([]);

    // C02: the firm's oldest active Tax Planning service, for Schedule a Planning Consultation.
    const service = await inFirm('a', (tx) =>
      tx.service.create({
        data: { businessId: firms.a, kind: 'TAX_PLANNING', name: mark('Planning service') },
        select: { id: true },
      }),
    );
    const expected = await inFirm('a', (tx) =>
      tx.service.findFirst({
        where: { businessId: firms.a, kind: 'TAX_PLANNING', status: 'ACTIVE', archivedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true },
      }),
    );
    const after = TaxPlanningOverview.parse(ok(await call('get', '/overview', ownerA)));
    expect(after.planningServiceId).toBe(expected?.id ?? service.id);
    const b = TaxPlanningOverview.parse(ok(await call('get', '/overview', ownerB, undefined, 'b')));
    expect(b.planningServiceId).not.toBe(service.id);
  });

  it('shows tax deadlines and planning milestones in a range', async () => {
    const name = `Form 1040 ${run}`;
    await inFirm('a', async (tx) => {
      for (const clientId of [clients.c1, clients.c2]) {
        await tx.complianceDeadline.create({
          data: {
            businessId: firms.a,
            clientId,
            name,
            type: 'TAX_FILING',
            dueOn: new Date(`${day(20)}T00:00:00.000Z`),
          },
        });
      }
      await tx.complianceDeadline.create({
        data: {
          businessId: firms.a,
          clientId: clients.c1,
          name: `Payroll ${run}`,
          type: 'PAYROLL',
          dueOn: new Date(`${day(21)}T00:00:00.000Z`),
        },
      });
    });
    const range = `from=${day(0)}&to=${day(60)}`;
    const owner = PlanningCalendar.parse(ok(await call('get', `/calendar?${range}`, ownerA))).items;
    const filing = owner.filter((d) => d.title === name);
    expect(filing).toHaveLength(1);
    expect(filing[0]).toMatchObject({
      kind: 'TAX_DEADLINE',
      date: day(20),
      scope: 'Business & Individual Clients (2)',
    });
    // C04 (Review 2): the clients it affects, each with its own deadline, for the details.
    expect(filing[0]?.clientCount).toBe(2);
    expect(filing[0]?.clients.map((c) => c.client.id).sort()).toEqual(
      [clients.c1, clients.c2].sort(),
    );
    expect(filing[0]?.clients.every((c) => c.deadlineId && c.planId === null)).toBe(true);
    expect(owner.some((d) => d.title.startsWith('Payroll'))).toBe(false);
    expect(owner.filter((d) => d.kind === 'PLANNING_MILESTONE').length).toBeGreaterThan(0);
    const milestone = owner.find((d) => d.kind === 'PLANNING_MILESTONE');
    expect(milestone?.clientCount).toBe(1);
    expect(milestone?.clients[0]).toMatchObject({ deadlineId: null });
    expect(milestone?.clients[0]?.planId).toBe(milestone?.id.split(':')[0]);
    expect(owner.map((d) => d.date)).toEqual([...owner.map((d) => d.date)].sort());
    const staff = PlanningCalendar.parse(ok(await call('get', `/calendar?${range}`, staffA))).items;
    expect(staff.find((d) => d.title === name)?.scope).toBe('Individual Clients (1)');
    // Staff see only their own client among the affected ones.
    expect(staff.find((d) => d.title === name)?.clients.map((c) => c.client.id)).toEqual([
      clients.c1,
    ]);
    const one = PlanningCalendar.parse(
      ok(await call('get', `/calendar?${range}&clientId=${clients.c1}`, ownerA)),
    ).items;
    expect(one.find((d) => d.title === name)?.scope).toBeNull();
    expectError(
      await call('get', `/calendar?${range}&clientId=${clients.c2}`, staffA),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/calendar?from=${day(0)}&to=${day(500)}`, ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('get', `/calendar?from=${day(5)}&to=${day(0)}`, ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expect(
      PlanningCalendar.parse(ok(await call('get', `/calendar?${range}`, ownerB, undefined, 'b')))
        .items,
    ).toEqual([]);
  });

  it('lists the approved resources and sends a client-facing one to a client', async () => {
    const all = PlanningResourceList.parse(ok(await call('get', '/resources', staffA))).items;
    expect(all.length).toBeGreaterThanOrEqual(5);
    expect(all.some((r) => !r.clientFacing)).toBe(true);
    // C17 (Review 2): View shows what each one says.
    expect(all.every((r) => typeof r.summary === 'string' && r.summary.length > 0)).toBe(true);
    expect(
      PlanningResourceList.parse(
        ok(await call('get', '/resources?kind=CHECKLIST', staffA)),
      ).items.every((r) => r.kind === 'CHECKLIST'),
    ).toBe(true);
    expect(
      PlanningResourceList.parse(ok(await call('get', '/resources?search=retirement', staffA)))
        .items,
    ).toHaveLength(1);

    const key = 'year-end-planning-checklist';
    const sent = OkResponse.parse(
      ok(
        await call('post', `/resources/${key}/send`, staffA, {
          clientId: clients.c1,
          channel: 'PORTAL_MESSAGE',
          message: 'For our meeting (fake)',
        }),
      ),
    );
    expect(sent.ok).toBe(true);
    const thread = await inFirm('a', (tx) =>
      tx.messageThread.findFirstOrThrow({
        where: { clientId: clients.c1, subject: 'Year-End Tax Planning Checklist' },
        include: { messages: true },
      }),
    );
    expect(thread.messages[0]?.body).toMatch(/For our meeting/);
    expectError(
      await call('post', '/resources/staff-screening-rules-reference/send', ownerA, {
        clientId: clients.c1,
        channel: 'EMAIL',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/resources/no-such-resource/send', ownerA, {
        clientId: clients.c1,
        channel: 'EMAIL',
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/resources/${key}/send`, staffA, {
        clientId: clients.c2,
        channel: 'EMAIL',
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/resources/${key}/send`, preparerA, {
        clientId: clients.c3,
        channel: 'EMAIL',
      }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', `/resources/${key}/send`, ownerA, {
        clientId: clients.cB,
        channel: 'EMAIL',
      }),
      404,
      'NOT_FOUND',
    );
  });

  it('C22 (Review 3 R05): a search by a plan name stands the matching plan on the row, and each row lists the client’s plans', async () => {
    // Two plans for one client: the original edited last, so it is the client's default plan,
    // and a QA copy of it found only by its own name.
    const original = await createPlan({ clientId: clients.c4, name: mark('Harbor Base') });
    const copyName = `${original.name} (Copy for QA)`;
    const copy = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${original.id}/duplicate`, ownerA, { name: copyName }), 201),
    );
    ok(await changePlan(original.id, { notes: 'Edited after the copy (fake)' }));
    const rowsFor = async (search: string) =>
      PlanningClientPage.parse(
        ok(await call('get', `/clients?search=${encodeURIComponent(search)}`, ownerA)),
      ).items;

    // The client's name alone keeps the default plan (the one worked on last).
    const byClient = (await rowsFor('Nora Nobody')).find((r) => r.client.id === clients.c4);
    expect([byClient?.planId, byClient?.planName]).toEqual([original.id, original.name]);

    // The observed failure: the exact copy name returned the original plan's row. The matching
    // plan must stand on the row, so opening it opens the copy, not the client's default plan.
    const byCopy = (await rowsFor(copyName)).find((r) => r.client.id === clients.c4);
    expect([byCopy?.planId, byCopy?.planName, byCopy?.status]).toEqual([
      copy.id,
      copyName,
      'DRAFT',
    ]);

    // An exact name wins over a plan whose name merely contains the search.
    const byOriginal = (await rowsFor(original.name)).find((r) => r.client.id === clients.c4);
    expect(byOriginal?.planId).toBe(original.id);

    // Each row lists the client's own plans, each with its year, status and version.
    const listed = byCopy?.plans ?? [];
    expect(listed.map((p) => p.id)).toEqual(expect.arrayContaining([original.id, copy.id]));
    expect(listed.find((p) => p.id === copy.id)).toMatchObject({
      name: copyName,
      planYear: 2026,
      status: 'DRAFT',
      version: 0,
    });
    expect(listed.find((p) => p.id === original.id)).toMatchObject({
      name: original.name,
      planYear: 2026,
    });

    // Staff reach stays: Staff see none of this client's plans (not assigned to them).
    const staffRows = PlanningClientPage.parse(
      ok(await call('get', `/clients?search=${encodeURIComponent(copyName)}`, staffA)),
    );
    expect(staffRows.items).toEqual([]);
  });
});

describe('the approved workflow (Review 2)', () => {
  const setStatus = async (pid: string, status: string) =>
    call('post', `/plans/${pid}/status`, ownerA, await withEtag(pid, { status }));
  const step = async (pid: string, path: string, body: object = {}, who: Who = ownerA) =>
    TaxPlanDetail.parse(ok(await call('post', `/plans/${pid}/${path}`, who, body)));

  it('runs from work to internal review, client review, a request, revision, approval, implementation and delivery', async () => {
    const p = await createPlan({ clientId: clients.c3, planYear: 2026, name: mark('Workflow') });
    expect(p.status).toBe('DRAFT');
    expect(p.workflow.actions).toContain('START_WORK');
    expect(p.workflow.readiness.find((r) => r.key === 'strategy')).toMatchObject({ done: false });
    // Work begins by itself on the first change.
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Workflow strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    const working = await plan(p.id);
    expect(working.status).toBe('IN_PROGRESS');
    expect(working.workflow.actions).toEqual(
      expect.arrayContaining(['SEND_FOR_REVIEW', 'FINALIZE']),
    );
    expect(working.workflow.actions).not.toContain('SEND_TO_CLIENT');

    // Internal review by a chosen reviewer of the firm: Under Review, the reviewer's to act on.
    const outsider = await call(
      'post',
      `/plans/${p.id}/review`,
      ownerA,
      await withEtag(p.id, { reviewerUserId: ownerB.id }),
    );
    expect(outsider.status).toBeGreaterThanOrEqual(400);
    const reviewing = await step(
      p.id,
      'review',
      await withEtag(p.id, { reviewerUserId: adminA.id }),
    );
    expect(reviewing.status).toBe('UNDER_REVIEW');
    expect(reviewing.workflow).toMatchObject({
      reviewer: { userId: adminA.id },
      owner: { userId: adminA.id },
    });
    expect(reviewing.workflow.actions).toContain('RETURN_TO_WORK');
    expect(reviewing.workflow.actions).not.toContain('SEND_TO_CLIENT');

    // Sent for the client's review: Awaiting Client Review, their move; not yet implementable
    // or deliverable.
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    const signed = await step(
      p.id,
      'staff-approvals',
      await withEtag(p.id, { version: finalized.workflow.finalizedVersion }),
      adminA,
    );
    expect(signed.workflow.staffApproved).toBe(true);
    expect(signed.workflow.actions).toContain('SEND_TO_CLIENT');
    const sent = await step(p.id, 'send', { channel: 'PORTAL_MESSAGE' });
    expect(sent.status).toBe('AWAITING_CLIENT');
    expect(sent.workflow).toMatchObject({ waitingOnClient: true, owner: null });
    const firstSent = sent.workflow.sentVersion ?? 0;
    expect(firstSent).toBeGreaterThan(0);
    expectError(await setStatus(p.id, 'IMPLEMENTED'), 409, 'INVALID_STATUS');
    expectError(
      await call('post', `/plans/${p.id}/send`, ownerA, {
        channel: 'PORTAL_MESSAGE',
        purpose: 'DELIVERY',
      }),
      409,
      'INVALID_STATUS',
    );

    // The client asks for a change: Needs Review; the revision is In Progress again.
    const asked = await step(p.id, 'requests', {
      direction: 'CLIENT_TO_FIRM',
      kind: 'REVISION',
      body: 'Please add the HSA (fake).',
    });
    expect(asked.status).toBe('READY_FOR_REVIEW');
    expect(asked.workflow.requests[0]).toMatchObject({
      direction: 'CLIENT_TO_FIRM',
      kind: 'REVISION',
      status: 'OPEN',
    });
    expect(asked.workflow.actions).toContain('START_REVISION');
    // R10: the request itself is not a change of the plan; opened to revise, it is to be finalized.
    const finalizedNow = async () =>
      (await plan(p.id)).workflow.readiness.find((r) => r.key === 'finalized')?.done;
    expect(await finalizedNow()).toBe(true);
    // C27: the client's request is answered by Start Revision, never by editing in place.
    const notYet = await changePlan(p.id, { name: mark('Edited before the revision') });
    expectError(notYet, 409, 'INVALID_STATUS');
    expect(JSON.stringify(notYet.body)).toContain('Use Start Revision to change the plan');
    expect(TaxPlanDetail.parse(ok(await setStatus(p.id, 'IN_PROGRESS'))).status).toBe(
      'IN_PROGRESS',
    );
    expect(await finalizedNow()).toBe(false);
    const finalizedAgain = await step(p.id, 'finalize', await withEtag(p.id));
    await step(
      p.id,
      'staff-approvals',
      await withEtag(p.id, { version: finalizedAgain.workflow.finalizedVersion }),
      adminA,
    );
    const resent = await step(p.id, 'send', { channel: 'PORTAL_MESSAGE' });
    const sentAgain = resent.workflow.sentVersion ?? 0;
    expect(sentAgain).toBeGreaterThan(firstSent);

    // The client's approval of that exact version, documented; never after today; once.
    expectError(
      await call(
        'post',
        `/plans/${p.id}/approvals`,
        ownerA,
        await withEtag(p.id, {
          manualMethod: 'PHONE',
          approvedOn: '2099-01-01',
          note: 'By phone (fake).',
        }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    const approved = await step(
      p.id,
      'approvals',
      // Yesterday: day() is a UTC date, the firm's today may be a day behind.
      await withEtag(p.id, {
        manualMethod: 'PHONE',
        approvedOn: day(-1),
        note: 'Approved by phone (fake).',
      }),
    );
    expect(approved.status).toBe('CLIENT_APPROVED');
    expect(approved.workflow.approvedVersion).toBe(sentAgain);
    expect(approved.workflow.approvals[0]).toMatchObject({
      version: sentAgain,
      method: 'MANUAL',
      manualMethod: 'PHONE',
      approvedOn: day(-1),
      recordedBy: { userId: ownerA.id },
    });

    // Each step's audit row names the status it moved (Automations: Plan status changed).
    const moves = (await auditRows(p.id)).flatMap((a) => {
      const m = a.metadata as { from?: string; to?: string } | null;
      return m?.to ? [[a.action, m.from, m.to]] : [];
    });
    expect(moves).toEqual([
      ['tax_plan.review_requested', 'IN_PROGRESS', 'UNDER_REVIEW'],
      ['tax_plan.finalized', 'UNDER_REVIEW', 'FINALIZED'],
      ['tax_plan.sent', 'FINALIZED', 'AWAITING_CLIENT'],
      ['tax_plan.client_request_recorded', 'AWAITING_CLIENT', 'READY_FOR_REVIEW'],
      ['tax_plan.status_changed', 'READY_FOR_REVIEW', 'IN_PROGRESS'],
      ['tax_plan.finalized', 'IN_PROGRESS', 'FINALIZED'],
      ['tax_plan.sent', 'FINALIZED', 'AWAITING_CLIENT'],
      ['tax_plan.approval_recorded', 'AWAITING_CLIENT', 'CLIENT_APPROVED'],
    ]);

    // C27: the approved content is frozen, while its implementation is tracked.
    expect(approved).toMatchObject({ canEdit: false, canTrack: true });
    const frozen = await changePlan(p.id, { goals: ['PURCHASE_HOME'] });
    expectError(frozen, 409, 'INVALID_STATUS');
    expect(JSON.stringify(frozen.body)).toContain('Use Revise to change a finalized plan');
    ok(await changePlan(p.id, { notes: 'Implementation started (fake)' }));

    // Implemented only now; delivery is its own step, and neither implies the other.
    const strategyId = approved.strategies[0]?.id ?? '';
    ok(
      await call(
        'patch',
        `/plans/${p.id}/strategies/${strategyId}`,
        ownerA,
        await withEtag(p.id, { status: 'IN_PROGRESS' }),
      ),
    );
    // C27: Implemented is the content the client approved, unchanged since. A change that went
    // around the API (here, straight in the database) is caught.
    const before = await inFirm('a', (tx) =>
      tx.taxPlanStrategy.findFirstOrThrow({
        where: { id: strategyId },
        select: { assumptions: true },
      }),
    );
    await inFirm('a', (tx) =>
      tx.taxPlanStrategy.update({
        where: { id: strategyId },
        data: { assumptions: 'Changed around the API (fake)' },
      }),
    );
    const changed = await setStatus(p.id, 'IMPLEMENTED');
    expectError(changed, 409, 'INVALID_STATUS');
    expect(JSON.stringify(changed.body)).toContain(
      `The plan changed after the client approved version ${sentAgain}`,
    );
    await inFirm('a', (tx) =>
      tx.taxPlanStrategy.update({ where: { id: strategyId }, data: before }),
    );
    const done = TaxPlanDetail.parse(ok(await setStatus(p.id, 'IMPLEMENTED')));
    expect(done.status).toBe('IMPLEMENTED');
    expect(done.workflow.delivered).toBeNull();
    const delivered = await step(p.id, 'send', {
      channel: 'PORTAL_MESSAGE',
      purpose: 'DELIVERY',
    });
    expect(delivered.status).toBe('IMPLEMENTED');
    expect(delivered.workflow.delivered?.version ?? 0).toBeGreaterThan(sentAgain);
    const kinds = TaxPlanEventList.parse(
      ok(await call('get', `/plans/${p.id}/events`, ownerA)),
    ).items.map((e) => e.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['REVIEW_REQUESTED', 'CLIENT_REQUEST', 'APPROVED', 'DELIVERED']),
    );
    // Another firm reaches none of it.
    expectError(
      await call(
        'post',
        `/plans/${p.id}/approvals`,
        ownerB,
        { manualMethod: 'PHONE', approvedOn: day(0), note: 'x', etag: 'x' },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
  });

  it('asks the client for information by a portal message and answers the request', async () => {
    const p = await createPlan({ clientId: clients.c3, planYear: 2027, name: mark('Ask') });
    const asked = await step(p.id, 'requests', {
      direction: 'FIRM_TO_CLIENT',
      kind: 'DOCUMENT',
      body: mark('Please upload your 1099'),
    });
    const r = asked.workflow.requests[0];
    expect(r).toMatchObject({
      direction: 'FIRM_TO_CLIENT',
      kind: 'DOCUMENT',
      status: 'OPEN',
      requestedBy: { userId: ownerA.id },
    });
    const thread = await inFirm('a', (tx) =>
      tx.messageThread.findFirst({
        where: { clientId: clients.c3, subject: 'A question about your 2027 tax plan' },
        select: { id: true },
      }),
    );
    expect(thread).not.toBeNull();
    const answered = TaxPlanDetail.parse(
      ok(
        await call('patch', `/plans/${p.id}/requests/${r?.id ?? ''}`, ownerA, {
          status: 'ANSWERED',
          response: 'Received by email (fake).',
        }),
      ),
    );
    expect(answered.workflow.requests[0]).toMatchObject({
      status: 'ANSWERED',
      response: 'Received by email (fake).',
    });
    // The firm asks only for information or a document.
    expectError(
      await call('post', `/plans/${p.id}/requests`, ownerA, {
        direction: 'FIRM_TO_CLIENT',
        kind: 'MEETING',
        body: 'x',
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('duplicates a plan as an editable Draft, the original unchanged', async () => {
    const p = await createPlan({ clientId: clients.c3, planYear: 2028, name: mark('Original') });
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Copied strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    const original = await plan(p.id);
    const copy = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${p.id}/duplicate`, ownerA, {}), 201),
    );
    expect(copy).toMatchObject({
      status: 'DRAFT',
      name: `${original.name} (copy)`,
      planYear: 2028,
      version: 0,
      documents: [],
    });
    expect(copy.workflow.approvals).toEqual([]);
    expect(copy.workflow.requests).toEqual([]);
    expect(copy.id).not.toBe(p.id);
    expect(copy.strategies.map((s) => [s.name, s.status])).toEqual(
      original.strategies.map((s) => [s.name, s.status === 'DECLINED' ? 'DECLINED' : 'PROPOSED']),
    );
    expect((await plan(p.id)).etag).toBe(original.etag);
  });
});

describe("the client's plans in the portal (P4-8)", () => {
  // Casey (c3) has a portal login; Nora (c4) has one too, and never sees Casey's plans.
  const login = { id: randomUUID(), email: `r55t-portal-c3-${run}@r55.test` };
  const other = { id: randomUUID(), email: `r55t-portal-c4-${run}@r55.test` };
  const slugOf = (firm: 'a' | 'b') => `r55t-${firm}-${run}`;
  const portal = async (
    method: 'get' | 'post',
    path: string,
    who: { email: string },
    body?: object,
    firm: 'a' | 'b' = 'a',
  ) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1/portal/${slugOf(firm)}/me/tax-plans${path}`)
      .set('authorization', `Bearer ${await tokenFor(who.email)}`)
      .set('x-forwarded-for', viewer());
    return body === undefined ? req : req.send(body);
  };
  const step = async (pid: string, path: string, body: object = {}) =>
    TaxPlanDetail.parse(ok(await call('post', `/plans/${pid}/${path}`, ownerA, body)));
  const bells = (planId: string, event: NotificationEvent) =>
    inFirm('a', (tx) =>
      tx.notification.findMany({
        where: { businessId: firms.a, entityId: planId, type: storedType(event) },
        select: { recipientUserId: true },
      }),
    );

  beforeAll(async () => {
    await asOwner({ kind: 'platform' }, async (tx) => {
      for (const [p, key] of [
        [login, 'c3'],
        [other, 'c4'],
      ] as const) {
        await tx.user.create({
          data: { id: p.id, cognitoSub: p.id, pool: 'CLIENT', email: p.email, name: `Fake ${key}` },
        });
      }
    });
    await inFirm('a', async (tx) => {
      for (const [p, key] of [
        [login, 'c3'],
        [other, 'c4'],
      ] as const) {
        await tx.clientAccount.create({
          data: {
            businessId: firms.a,
            userId: p.id,
            clientId: clients[key],
            email: p.email,
            status: 'ACTIVE',
          },
        });
      }
    });
  });

  /** A plan of Casey's, assigned to the Admin, finalized and sent for review. */
  const sentPlan = async (before?: (id: string) => Promise<void>) => {
    const p = await createPlan({
      clientId: clients.c3,
      name: mark('Portal plan'),
      assignedUserId: adminA.id,
    });
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Portal strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    await before?.(p.id);
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    await step(
      p.id,
      'staff-approvals',
      await withEtag(p.id, { version: finalized.workflow.finalizedVersion }),
    );
    const sent = await step(p.id, 'send', { channel: 'PORTAL_MESSAGE' });
    expect(sent.status).toBe('AWAITING_CLIENT');
    return { id: p.id, version: sent.workflow.sentVersion ?? 0, name: sent.name };
  };

  it('lists only the plans sent to the client, opens the version sent, and links it from the message', async () => {
    const draft = await createPlan({ clientId: clients.c3, name: mark('Never sent') });
    const p = await sentPlan();
    const list = MyTaxPlanList.parse(ok(await portal('get', '', login)));
    expect(list.items.map((r) => r.id)).toContain(p.id);
    expect(list.items.map((r) => r.id)).not.toContain(draft.id);
    expect(list.items.find((r) => r.id === p.id)).toMatchObject({
      version: p.version,
      state: 'AWAITING_REVIEW',
    });
    expectError(await portal('get', `/${draft.id}`, login), 404, 'NOT_FOUND');

    const res = await portal('get', `/${p.id}`, login);
    const mine = MyTaxPlan.parse(ok(res));
    expect(mine).toMatchObject({
      id: p.id,
      version: p.version,
      state: 'AWAITING_REVIEW',
      approval: null,
      requests: [],
      can: { approve: true, request: true },
    });
    expect(mine.strategies.map((s) => s.name)).toEqual([
      expect.stringContaining('Portal strategy'),
    ]);
    // Only what the client may see: no notes, sources, overrides or screening.
    expect(Object.keys(res.body as object).sort()).toEqual(Object.keys(mine).sort());
    for (const word of ['internalNotes', 'overrideReason', 'source', 'opportunit', 'note']) {
      expect(JSON.stringify(res.body)).not.toContain(word);
    }

    // The plan's message opens it in the portal.
    const linked = await inFirm('a', (tx) =>
      tx.message.count({
        where: { businessId: firms.a, body: { contains: `/${slugOf('a')}/tax-plans/${p.id}` } },
      }),
    );
    expect(linked).toBe(1);

    // Another client, and another firm, never reach it.
    expect(MyTaxPlanList.parse(ok(await portal('get', '', other))).items).toEqual([]);
    expectError(await portal('get', `/${p.id}`, other), 404, 'NOT_FOUND');
    expect((await portal('get', `/${p.id}`, login, undefined, 'b')).status).toBeGreaterThanOrEqual(
      400,
    );
  });

  it("takes the client's request: Needs Review, the staff's bell, audited; nothing on a closed plan", async () => {
    const p = await sentPlan();
    expectError(
      await portal('post', `/${p.id}/requests`, login, { kind: 'REVISION', body: ' ' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await portal('post', `/${p.id}/requests`, login, { kind: 'DOCUMENT', body: 'Fake' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await portal('post', `/${p.id}/requests`, other, { kind: 'QUESTION', body: 'Fake' }),
      404,
      'NOT_FOUND',
    );
    const asked = MyTaxPlan.parse(
      ok(
        await portal('post', `/${p.id}/requests`, login, {
          kind: 'REVISION',
          body: 'Please add the HSA (fake).',
        }),
      ),
    );
    expect(asked.state).toBe('REQUEST_WITH_FIRM');
    expect(asked.requests).toEqual([
      expect.objectContaining({
        kind: 'REVISION',
        body: 'Please add the HSA (fake).',
        status: 'OPEN',
      }),
    ]);
    const staff = await plan(p.id);
    expect(staff.status).toBe('READY_FOR_REVIEW');
    expect(staff.workflow.requests[0]).toMatchObject({
      direction: 'CLIENT_TO_FIRM',
      kind: 'REVISION',
      status: 'OPEN',
    });
    expect(
      (await auditRows(p.id)).find((a) => a.action === 'tax_plan.client_request')?.metadata,
    ).toMatchObject({ from: 'AWAITING_CLIENT', to: 'READY_FOR_REVIEW' });
    expect(await bells(p.id, 'tax-plan.client-request')).toEqual([{ recipientUserId: adminA.id }]);

    const meeting = MyTaxPlan.parse(
      ok(
        await portal('post', `/${p.id}/requests`, login, {
          kind: 'MEETING',
          body: 'Call me (fake).',
        }),
      ),
    );
    expect(meeting.requests.map((r) => r.kind)).toEqual(['MEETING', 'REVISION']);
    expect((await plan(p.id)).status).toBe('READY_FOR_REVIEW');

    await call('post', `/plans/${p.id}/status`, ownerA, await withEtag(p.id, { status: 'CLOSED' }));
    expectError(
      await portal('post', `/${p.id}/requests`, login, { kind: 'QUESTION', body: 'Fake?' }),
      409,
      'INVALID_STATUS',
    );
  });

  it('approves exactly the version sent, once, dated today: Client Approved, the bell, audited', async () => {
    const p = await sentPlan();
    expectError(
      await portal('post', `/${p.id}/approve`, other, { version: p.version }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await portal('post', `/${p.id}/approve`, login, { version: p.version + 1 }),
      409,
      'INVALID_STATUS',
    );
    const approved = MyTaxPlan.parse(
      ok(await portal('post', `/${p.id}/approve`, login, { version: p.version })),
    );
    expect(approved).toMatchObject({
      state: 'APPROVED',
      approval: { version: p.version, method: 'PORTAL', approvedOn: firmDay() },
      can: { approve: false, request: true },
    });
    const staff = await plan(p.id);
    expect(staff.status).toBe('CLIENT_APPROVED');
    // R10: the approval is not a change of the plan, so it is still finalized after its last one.
    expect(staff.workflow.readiness.find((r) => r.key === 'finalized')?.done).toBe(true);
    expect(staff.workflow.approvals).toEqual([
      expect.objectContaining({ version: p.version, method: 'PORTAL' }),
    ]);
    expect(
      (await auditRows(p.id)).find((a) => a.action === 'tax_plan.approval_recorded')?.metadata,
    ).toMatchObject({ from: 'AWAITING_CLIENT', to: 'CLIENT_APPROVED', by: 'CLIENT' });
    expect(await bells(p.id, 'tax-plan.client-approved')).toEqual([{ recipientUserId: adminA.id }]);
    expectError(
      await portal('post', `/${p.id}/approve`, login, { version: p.version }),
      409,
      'INVALID_STATUS',
    );
    // Review 3 R11-R12: the client's own approval in the portal has no manual method.
    expect(
      await inFirm('a', (tx) =>
        tx.taxPlanApproval.findMany({ where: { planId: p.id }, select: { manualMethod: true } }),
      ),
    ).toEqual([{ manualMethod: null }]);
  });

  // ---------- Tax Planning Review 3: R13 custom goals, R04 shared files, R11-R12 method ----------

  it('R13: keeps a plan’s custom goals as a list, with OTHER following them, and an older Other goal readable', async () => {
    const stored = (id: string) =>
      inFirm('a', async (tx) => {
        const row = await tx.taxPlan.findUniqueOrThrow({ where: { id } });
        return { goals: row.goals, otherGoal: row.otherGoal, customGoals: row.customGoals };
      });
    // A new plan with several custom goals: kept in order, trimmed; OTHER follows them.
    const created = await createPlan({
      name: mark('Goals plan'),
      goals: ['REDUCE_TAXABLE_INCOME'],
      customGoals: ['Buy a boat (fake)', '  Sell the shop in five years (fake)  '],
    });
    expect(created).toMatchObject({
      goals: ['REDUCE_TAXABLE_INCOME', 'OTHER'],
      customGoals: ['Buy a boat (fake)', 'Sell the shop in five years (fake)'],
      otherGoal: 'Buy a boat (fake)',
    });
    expect(await stored(created.id)).toEqual({
      goals: ['REDUCE_TAXABLE_INCOME', 'OTHER'],
      otherGoal: 'Buy a boat (fake)',
      customGoals: ['Buy a boat (fake)', 'Sell the shop in five years (fake)'],
    });

    // The list is replaced as a whole: edited, reordered, added to.
    const changed = TaxPlanDetail.parse(
      ok(
        await changePlan(created.id, {
          customGoals: ['Sell the shop in five years (fake)', 'Buy a cabin (fake)', 'Retire at 60'],
        }),
      ),
    );
    expect(changed.customGoals).toEqual([
      'Sell the shop in five years (fake)',
      'Buy a cabin (fake)',
      'Retire at 60',
    ]);
    expect(changed.otherGoal).toBe('Sell the shop in five years (fake)');
    expect(changed.goals).toEqual(['REDUCE_TAXABLE_INCOME', 'OTHER']);
    expect((await auditRows(created.id)).at(-1)).toMatchObject({
      action: 'tax_plan.updated',
      metadata: { fields: ['customGoals'] },
    });
    // The audit names the field, never the client's words.
    expect(JSON.stringify(await auditRows(created.id))).not.toContain('cabin');

    // Refused: the same goal twice (ignoring case and spaces), an empty one, one too long, 21.
    for (const customGoals of [
      ['Buy a cabin (fake)', ' buy a CABIN (fake) '],
      ['Buy a cabin (fake)', '   '],
      ['x'.repeat(201)],
      Array.from({ length: 21 }, (_, i) => `Goal ${i + 1}`),
    ]) {
      expectError(await changePlan(created.id, { customGoals }), 400, 'VALIDATION_FAILED');
    }
    expect((await plan(created.id)).customGoals).toEqual(changed.customGoals);
    // 20 is the cap, and it saves.
    const twenty = Array.from({ length: 20 }, (_, i) => `Goal ${i + 1} (fake)`);
    expect(
      TaxPlanDetail.parse(ok(await changePlan(created.id, { customGoals: twenty }))).customGoals,
    ).toEqual(twenty);

    // A copy takes the whole list.
    const copy = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${created.id}/duplicate`, ownerA, {}), 201),
    );
    expect(copy.customGoals).toEqual(twenty);
    expect((await stored(copy.id)).customGoals).toEqual(twenty);

    // Removing every custom goal clears OTHER and the old column with it.
    const cleared = TaxPlanDetail.parse(ok(await changePlan(created.id, { customGoals: [] })));
    expect(cleared).toMatchObject({
      goals: ['REDUCE_TAXABLE_INCOME'],
      customGoals: [],
      otherGoal: null,
    });
    expect(await stored(created.id)).toEqual({
      goals: ['REDUCE_TAXABLE_INCOME'],
      otherGoal: null,
      customGoals: [],
    });

    // A plan kept before R13 (one Other goal, mirrored by the migration) reads as its first
    // custom goal, and the old single field still saves as the one custom goal.
    const older = await createPlan({
      name: mark('Older goals plan'),
      goals: ['REDUCE_TAXABLE_INCOME', 'OTHER'],
      otherGoal: 'Open a second office (fake)',
    });
    expect(older).toMatchObject({
      otherGoal: 'Open a second office (fake)',
      customGoals: ['Open a second office (fake)'],
    });
    const renamed = TaxPlanDetail.parse(
      ok(await changePlan(older.id, { otherGoal: 'Open a third office (fake)' })),
    );
    expect(renamed.customGoals).toEqual(['Open a third office (fake)']);
    const dropped = TaxPlanDetail.parse(
      ok(await changePlan(older.id, { goals: ['REDUCE_TAXABLE_INCOME'] })),
    );
    expect(dropped).toMatchObject({ otherGoal: null, customGoals: [] });

    // A finalized plan's goals are content: frozen until it is revised.
    const frozen = await sentPlan();
    expectError(
      await changePlan(frozen.id, { customGoals: ['Too late (fake)'] }),
      409,
      'INVALID_STATUS',
    );
    // Preparers may not change a plan; another firm reaches none of it.
    expectError(
      await call('patch', `/plans/${created.id}`, preparerA, { etag: 'x', customGoals: ['x'] }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('patch', `/plans/${created.id}`, ownerB, { etag: 'x', customGoals: ['x'] }, 'b'),
      404,
      'NOT_FOUND',
    );
  });

  it('R04: staff share plan files one by one; the client sees only the shared ones, as sent, and loses one that is unshared', async () => {
    // Casey's own files: two for the client, one firm-only.
    const engagementId = await inFirm('a', async (tx) => {
      const service = await tx.service.create({
        data: { businessId: firms.a, kind: 'OTHER', name: mark('Plan files service') },
        select: { id: true },
      });
      const engagement = await tx.engagement.create({
        data: {
          businessId: firms.a,
          clientId: clients.c3,
          serviceId: service.id,
          title: 'Plan files (fake)',
        },
        select: { id: true },
      });
      return engagement.id;
    });
    const file = (
      name: string,
      direction: 'FIRM_TO_CLIENT' | 'INTERNAL',
      contentType = 'application/pdf',
    ) =>
      inFirm('a', async (tx) => {
        const doc = await tx.document.create({
          data: {
            businessId: firms.a,
            clientId: clients.c3,
            engagementId,
            direction,
            fileName: name,
            contentType,
            sizeBytes: 1234,
            sha256: 'e'.repeat(64),
            s3Key: `tenant/${firms.a}/documents/${randomUUID()}`,
          },
          select: { id: true },
        });
        return doc.id;
      });
    const summary = await file('Fake plan summary.pdf', 'FIRM_TO_CLIENT');
    const worksheet = await file('Fake worksheet.pdf', 'FIRM_TO_CLIENT');
    const workpaper = await file('Fake internal workpaper.pdf', 'INTERNAL');

    const p = await createPlan({
      clientId: clients.c3,
      name: mark('Shared files plan'),
      assignedUserId: adminA.id,
    });
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Shared files strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    ok(
      await changePlan(p.id, {
        notes: 'Internal only (fake).',
        clientNotes: 'Please read the summary first (fake).',
      }),
    );
    for (const documentId of [summary, worksheet, workpaper])
      ok(await call('post', `/plans/${p.id}/documents`, ownerA, { documentId }), 201);
    const share = (documentId: string, sharedWithClient: boolean, who: Who = ownerA) =>
      call('patch', `/plans/${p.id}/documents/${documentId}`, who, { sharedWithClient });
    const clientView = async () =>
      TaxPlanClientView.parse(ok(await call('get', `/plans/${p.id}/client-view`, ownerA)));

    // Attached is not shared; a firm-only document cannot be.
    const attached = await plan(p.id);
    expect(attached.documents.map((d) => [d.fileName, d.sharedWithClient, d.shareable])).toEqual([
      ['Fake plan summary.pdf', false, true],
      ['Fake worksheet.pdf', false, true],
      ['Fake internal workpaper.pdf', false, false],
    ]);
    expectError(await share(workpaper, true), 409, 'DOCUMENT_NOT_ALLOWED');
    expectError(await share(randomUUID(), true), 404, 'NOT_FOUND');
    expectError(
      await call('patch', `/plans/${p.id}/documents/${summary}`, ownerA, {}),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await share(summary, true, preparerA), 403, 'FORBIDDEN');
    // Another firm reaches neither the plan's files nor its Client Plan.
    expectError(
      await call(
        'patch',
        `/plans/${p.id}/documents/${summary}`,
        ownerB,
        { sharedWithClient: true },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/plans/${p.id}/client-view`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );

    const shared = TaxPlanDetail.parse(ok(await share(summary, true)));
    expect(shared.documents.find((d) => d.documentId === summary)?.sharedWithClient).toBe(true);
    expect((await auditRows(p.id)).at(-1)).toMatchObject({
      action: 'tax_plan.document_shared',
      metadata: { clientId: clients.c3, documentId: summary },
    });
    // The same answer again changes nothing and writes nothing.
    ok(await share(summary, true));
    expect(
      (await auditRows(p.id)).filter((r) => r.action === 'tax_plan.document_shared'),
    ).toHaveLength(1);

    // The Client Plan before a send: the client's content only, and nothing is with them yet.
    const preview = await clientView();
    expect(preview).toMatchObject({
      planName: p.name,
      planYear: 2026,
      clientNotes: 'Please read the summary first (fake).',
      documents: [{ documentId: summary, fileName: 'Fake plan summary.pdf', category: null }],
      sent: null,
    });
    expect(preview.strategies.map((s) => s.name)).toEqual([
      expect.stringContaining('Shared files strategy'),
    ]);
    expect(JSON.stringify(preview)).not.toContain('Internal only');
    expect(JSON.stringify(preview)).not.toContain('workpaper');
    expect((await auditRows(p.id)).at(-1)).toMatchObject({
      action: 'tax_plan.client_view_viewed',
      metadata: { clientId: clients.c3 },
    });
    // Not sent: the portal has no such plan, and no file of it.
    expectError(await portal('get', `/${p.id}`, login), 404, 'NOT_FOUND');
    expectError(
      await portal('get', `/${p.id}/documents/${summary}/download`, login),
      404,
      'NOT_FOUND',
    );

    // Sent: the version keeps the files shared at that moment.
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    await step(
      p.id,
      'staff-approvals',
      await withEtag(p.id, { version: finalized.workflow.finalizedVersion }),
    );
    // Sharing a file is not a change of the plan's content: it stays finalized after its last
    // change, and the etag others work from stays good.
    const signedOff = await plan(p.id);
    ok(await share(worksheet, true));
    const unshared = TaxPlanDetail.parse(ok(await share(worksheet, false)));
    expect(unshared.etag).toBe(signedOff.etag);
    expect(unshared.workflow.readiness.find((r) => r.key === 'finalized')?.done).toBe(true);
    const sent = await step(p.id, 'send', { channel: 'PORTAL_MESSAGE' });
    const version = sent.workflow.sentVersion ?? 0;
    const kept = PlanVersionDetail.parse(
      ok(await call('get', `/plans/${p.id}/versions/${version}`, ownerA)),
    );
    expect(kept.clientNotes).toBe('Please read the summary first (fake).');
    expect(kept.sharedDocuments).toEqual([
      { documentId: summary, fileName: 'Fake plan summary.pdf', category: null },
    ]);

    const res = await portal('get', `/${p.id}`, login);
    const mine = MyTaxPlan.parse(ok(res));
    expect(mine.clientNotes).toBe('Please read the summary first (fake).');
    expect(mine.documents).toEqual([
      { documentId: summary, fileName: 'Fake plan summary.pdf', category: null },
    ]);
    expect(JSON.stringify(res.body)).not.toContain('Internal only');
    expect(JSON.stringify(res.body)).not.toContain('worksheet');
    expect(JSON.stringify(res.body)).not.toContain('workpaper');
    // The shared file opens (found, and still being scanned here); the others are 404, as is
    // every file for another client and another firm.
    expectError(
      await portal('get', `/${p.id}/documents/${summary}/download`, login),
      409,
      'SCAN_PENDING',
    );
    for (const documentId of [worksheet, workpaper, randomUUID()]) {
      expectError(
        await portal('get', `/${p.id}/documents/${documentId}/download`, login),
        404,
        'NOT_FOUND',
      );
    }
    expectError(
      await portal('get', `/${p.id}/documents/${summary}/download`, other),
      404,
      'NOT_FOUND',
    );
    expect((await portal('get', `/${p.id}/documents/nope/download`, login)).status).toBe(400);

    // A file shared after the send goes with the next version: the client does not have it yet.
    ok(await share(worksheet, true));
    const after = await clientView();
    expect(after.documents.map((d) => d.documentId)).toEqual([summary, worksheet]);
    expect(after.sent).toMatchObject({ version, changedSince: true });
    expect(after.sent?.documents.map((d) => d.documentId)).toEqual([summary]);
    expect(
      MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login))).documents.map(
        (d) => d.documentId,
      ),
    ).toEqual([summary]);
    expectError(
      await portal('get', `/${p.id}/documents/${worksheet}/download`, login),
      404,
      'NOT_FOUND',
    );

    // A file no longer shared is gone for the client at once, and comes back when shared again.
    ok(await share(summary, false));
    expect((await auditRows(p.id)).at(-1)).toMatchObject({
      action: 'tax_plan.document_unshared',
      metadata: { clientId: clients.c3, documentId: summary },
    });
    expect(MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login))).documents).toEqual([]);
    expectError(
      await portal('get', `/${p.id}/documents/${summary}/download`, login),
      404,
      'NOT_FOUND',
    );
    ok(await share(summary, true));
    expect(
      MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login))).documents.map(
        (d) => d.documentId,
      ),
    ).toEqual([summary]);
    // As in My Documents, once the login has a grant on the file the grant decides: a view-only
    // one opens it and refuses the download, and a revoked or ended one takes it away.
    const account = await inFirm('a', (tx) =>
      tx.clientAccount.findFirstOrThrow({
        where: { businessId: firms.a, userId: login.id },
        select: { id: true },
      }),
    );
    const grant = await inFirm('a', (tx) =>
      tx.documentShare.create({
        data: {
          businessId: firms.a,
          documentId: summary,
          recipientKind: 'CLIENT',
          clientAccountId: account.id,
          canDownload: false,
          grantedByUserId: ownerA.id,
        },
        select: { id: true },
      }),
    );
    const changeGrant = (data: object) =>
      inFirm('a', (tx) => tx.documentShare.update({ where: { id: grant.id }, data }));
    const filesNow = async () =>
      MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login))).documents;
    const link = (query = '') =>
      portal('get', `/${p.id}/documents/${summary}/download${query}`, login);
    expect(await filesNow()).toEqual([
      { documentId: summary, fileName: 'Fake plan summary.pdf', category: null, viewOnly: true },
    ]);
    expectError(await link(), 403, 'VIEW_ONLY');
    expectError(await link('?view=1'), 409, 'SCAN_PENDING');
    expect((await clientView()).sent?.documents.map((d) => d.documentId)).toEqual([summary]);
    await changeGrant({ revokedAt: new Date(), revokedByUserId: ownerA.id });
    expect(await filesNow()).toEqual([]);
    for (const query of ['', '?view=1']) expectError(await link(query), 404, 'NOT_FOUND');
    // The Client Plan says so: the file is not with the client now, as their access was ended.
    const ended = await clientView();
    expect(ended.sent?.documents).toEqual([]);
    expect(ended.documents.find((d) => d.documentId === summary)?.accessEnded).toBe(true);
    await inFirm('a', (tx) =>
      tx.documentShare.create({
        data: {
          businessId: firms.a,
          documentId: summary,
          recipientKind: 'CLIENT',
          clientAccountId: account.id,
          grantedByUserId: ownerA.id,
        },
      }),
    );
    expect(await filesNow()).toEqual([
      { documentId: summary, fileName: 'Fake plan summary.pdf', category: null },
    ]);
    expectError(await link(), 409, 'SCAN_PENDING');

    // A file detached from the plan is gone too.
    ok(await call('delete', `/plans/${p.id}/documents/${summary}`, ownerA));
    expect(MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login))).documents).toEqual([]);

    // A Word file would be saved by View too: to view only, it is refused either way.
    const letter = await file('Fake letter.docx', 'FIRM_TO_CLIENT', DOCX);
    const withLetter = await sentPlan(async (id) => {
      ok(await call('post', `/plans/${id}/documents`, ownerA, { documentId: letter }), 201);
      ok(
        await call('patch', `/plans/${id}/documents/${letter}`, ownerA, { sharedWithClient: true }),
      );
    });
    const letterFile = async () =>
      MyTaxPlan.parse(ok(await portal('get', `/${withLetter.id}`, login))).documents[0];
    const letterLink = (query: string) =>
      portal('get', `/${withLetter.id}/documents/${letter}/download${query}`, login);
    expect(await letterFile()).toEqual({
      documentId: letter,
      fileName: 'Fake letter.docx',
      category: null,
      downloadOnly: true,
    });
    for (const query of ['', '?view=1']) expectError(await letterLink(query), 409, 'SCAN_PENDING');
    await inFirm('a', (tx) =>
      tx.documentShare.create({
        data: {
          businessId: firms.a,
          documentId: letter,
          recipientKind: 'CLIENT',
          clientAccountId: account.id,
          canDownload: false,
          grantedByUserId: ownerA.id,
        },
      }),
    );
    expect(await letterFile()).toMatchObject({ viewOnly: true, downloadOnly: true });
    for (const query of ['', '?view=1']) expectError(await letterLink(query), 403, 'VIEW_ONLY');

    // A plan sent with no file shared lists none.
    const plain = await sentPlan();
    expect(MyTaxPlan.parse(ok(await portal('get', `/${plain.id}`, login))).documents).toEqual([]);
  });

  it('R11-R12: a manual approval is recorded with the method staff chose, and never without one', async () => {
    const manualMethods = (id: string) =>
      inFirm('a', (tx) =>
        tx.taxPlanApproval.findMany({
          where: { planId: id },
          select: { method: true, manualMethod: true },
        }),
      );
    const record = async (id: string, body: object) =>
      call(
        'post',
        `/plans/${id}/approvals`,
        ownerA,
        await withEtag(id, { approvedOn: day(-1), note: 'Signed copy on file (fake).', ...body }),
      );
    const signed = await sentPlan();
    // No method, or one that is not on the list: refused, nothing recorded, the plan stays put.
    expectError(await record(signed.id, {}), 400, 'VALIDATION_FAILED');
    expectError(await record(signed.id, { manualMethod: 'FAX' }), 400, 'VALIDATION_FAILED');
    expectError(await record(signed.id, { manualMethod: null }), 400, 'VALIDATION_FAILED');
    expect(await manualMethods(signed.id)).toEqual([]);
    expect((await plan(signed.id)).status).toBe('AWAITING_CLIENT');

    const approved = TaxPlanDetail.parse(
      ok(await record(signed.id, { manualMethod: 'SIGNED_DOCUMENT' })),
    );
    expect(approved.status).toBe('CLIENT_APPROVED');
    expect(approved.workflow.approvals[0]).toMatchObject({
      version: signed.version,
      method: 'MANUAL',
      manualMethod: 'SIGNED_DOCUMENT',
      note: 'Signed copy on file (fake).',
    });
    expect(await manualMethods(signed.id)).toEqual([
      { method: 'MANUAL', manualMethod: 'SIGNED_DOCUMENT' },
    ]);
    expect((await auditRows(signed.id)).at(-1)).toMatchObject({
      action: 'tax_plan.approval_recorded',
      metadata: { version: signed.version, method: 'MANUAL', manualMethod: 'SIGNED_DOCUMENT' },
    });
    // Each method on the list is taken as chosen.
    for (const manualMethod of ['EMAIL', 'PHONE', 'IN_PERSON', 'OTHER'] as const) {
      const next = await sentPlan();
      const done = TaxPlanDetail.parse(ok(await record(next.id, { manualMethod })));
      expect(done.workflow.approvals[0]?.manualMethod).toBe(manualMethod);
    }
    // The client's own approval in the portal has no manual method.
    const own = await sentPlan();
    ok(await portal('post', `/${own.id}/approve`, login, { version: own.version }));
    expect((await plan(own.id)).workflow.approvals[0]).toMatchObject({
      method: 'PORTAL',
      manualMethod: null,
    });
    // The client sees that they approved with the firm, not how the firm filed it.
    const mine = await portal('get', `/${signed.id}`, login);
    expect(MyTaxPlan.parse(ok(mine)).approval).toMatchObject({ method: 'MANUAL' });
    expect(JSON.stringify(mine.body)).not.toContain('SIGNED_DOCUMENT');
    // Another firm reaches none of it.
    expectError(await call('get', `/plans/${signed.id}`, ownerB, undefined, 'b'), 404, 'NOT_FOUND');
  });

  // ---------- Review 3 R11 and R12 ----------

  const firmRequests = async (who: { email: string }) =>
    MyTaxPlanFirmRequestList.parse(ok(await portal('get', '/firm-requests', who))).items;
  const ask = async (pid: string, kind: 'INFORMATION' | 'DOCUMENT', body: string) => {
    const detail = await step(pid, 'requests', { direction: 'FIRM_TO_CLIENT', kind, body });
    const made = detail.workflow.requests.find((r) => r.body === body);
    return made?.id ?? '';
  };

  it('R12: the client answers what the firm asked, on a plan not sent yet: Needs Review, then In Progress', async () => {
    const p = await createPlan({
      clientId: clients.c3,
      name: mark('Asked before sending'),
      assignedUserId: adminA.id,
    });
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('Asked strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    expect((await plan(p.id)).status).toBe('IN_PROGRESS');
    const question = `What did you pay for child care in 2026 (fake ${run})?`;
    const requestId = await ask(p.id, 'INFORMATION', question);
    // The firm's message says where to answer it.
    expect(
      await inFirm('a', (tx) =>
        tx.message.count({
          where: {
            businessId: firms.a,
            AND: [
              { body: { contains: question } },
              { body: { contains: `/${slugOf('a')}/tax-plans` } },
            ],
          },
        }),
      ),
    ).toBe(1);

    // The client sees what was asked, never the name or the content of a plan not sent.
    const mine = (await firmRequests(login)).find((r) => r.id === requestId);
    expect(mine).toMatchObject({
      onPlanId: p.id,
      planId: null,
      planName: null,
      planYear: p.planYear,
      kind: 'INFORMATION',
      body: question,
      status: 'OPEN',
      response: null,
      canAnswer: true,
    });
    expectError(await portal('get', `/${p.id}`, login), 404, 'NOT_FOUND');
    // Another client, and another firm, never see it or answer it.
    expect((await firmRequests(other)).map((r) => r.id)).not.toContain(requestId);
    const answerPath = `/${p.id}/requests/${requestId}/answer`;
    expectError(
      await portal('post', answerPath, other, { response: 'Fake answer' }),
      404,
      'NOT_FOUND',
    );
    expect(
      (await portal('post', answerPath, login, { response: 'Fake answer' }, 'b')).status,
    ).toBeGreaterThanOrEqual(400);
    expectError(
      await portal('post', answerPath, login, { response: ' ' }),
      400,
      'VALIDATION_FAILED',
    );
    // A document that is not the client's own is refused like an unknown one.
    expectError(
      await portal('post', answerPath, login, { response: 'Fake', documentId: docs.c1 }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await portal('post', `/${p.id}/requests/${randomUUID()}/answer`, login, { response: 'Fake' }),
      404,
      'NOT_FOUND',
    );
    expect((await plan(p.id)).status).toBe('IN_PROGRESS');

    const answered = MyTaxPlanFirmRequest.parse(
      ok(await portal('post', answerPath, login, { response: ' $4,200 for the year (fake). ' })),
    );
    expect(answered).toMatchObject({
      id: requestId,
      status: 'ANSWERED',
      response: '$4,200 for the year (fake).',
      canAnswer: false,
    });
    expect(answered.answeredAt).not.toBeNull();

    // The firm: Needs Review, the answer with the request, the client's information, the bell.
    const staff = await plan(p.id);
    expect(staff.status).toBe('READY_FOR_REVIEW');
    expect(staff.workflow.requests.find((r) => r.id === requestId)).toMatchObject({
      direction: 'FIRM_TO_CLIENT',
      status: 'ANSWERED',
      response: '$4,200 for the year (fake).',
    });
    expect(staff.workflow.requests.find((r) => r.direction === 'CLIENT_TO_FIRM')).toMatchObject({
      kind: 'INFORMATION',
      status: 'OPEN',
      body: '$4,200 for the year (fake).',
    });
    expect(staff.workflow.actions[0]).toBe('START_REVISION');
    // R10 with R12: the client's answer is the record of this status, so nothing needs attention
    // on a plan never finalized or sent, in the plan and in the list, and its actions stay whole.
    expect(staff.workflow.conflict).toBeNull();
    expect(staff.workflow.nextAction).toContain("Answer the client's request");
    expect(staff.workflow.actions).toContain('REQUEST_INFORMATION');
    const row = TaxPlanPage.parse(
      ok(await call('get', `/plans?pageSize=100&status=READY_FOR_REVIEW`, ownerA)),
    ).items.find((r) => r.id === p.id);
    expect(row).toMatchObject({ status: 'READY_FOR_REVIEW', statusConflict: null });
    const audit = (await auditRows(p.id)).find((a) => a.action === 'tax_plan.information_provided');
    expect(audit).toBeDefined();
    // Ids only: never what the client wrote.
    expect(JSON.stringify(audit)).not.toContain('4,200');
    expect(await bells(p.id, 'tax-plan.client-request')).toEqual([{ recipientUserId: adminA.id }]);
    const history = TaxPlanEventList.parse(ok(await call('get', `/plans/${p.id}/events`, ownerA)));
    expect(history.items[0]).toMatchObject({
      kind: 'CLIENT_REQUEST',
      fromStatus: 'IN_PROGRESS',
      toStatus: 'READY_FOR_REVIEW',
    });

    // Answered once.
    expectError(
      await portal('post', answerPath, login, { response: 'Again' }),
      409,
      'INVALID_STATUS',
    );
    // The content is frozen until the plan is opened for work: then it is In Progress.
    expectError(await changePlan(p.id, { name: mark('Too early') }), 409, 'INVALID_STATUS');
    const opened = TaxPlanDetail.parse(
      ok(
        await call(
          'post',
          `/plans/${p.id}/status`,
          ownerA,
          await withEtag(p.id, { status: 'IN_PROGRESS' }),
        ),
      ),
    );
    expect(opened.status).toBe('IN_PROGRESS');
    expect(opened.canEdit).toBe(true);
  });

  it("R12: a sent plan shows the firm's request with it, and takes the client's own document", async () => {
    const p = await sentPlan();
    const requestId = await ask(p.id, 'DOCUMENT', `Your 2026 W-2 (fake ${run}).`);
    const documentId = await inFirm('a', async (tx) => {
      const service = await tx.service.findFirstOrThrow({
        where: { businessId: firms.a },
        select: { id: true },
      });
      const engagement = await tx.engagement.create({
        data: {
          businessId: firms.a,
          clientId: clients.c3,
          serviceId: service.id,
          title: 'Tax Planning (fake)',
        },
        select: { id: true },
      });
      const doc = await tx.document.create({
        data: {
          businessId: firms.a,
          clientId: clients.c3,
          engagementId: engagement.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'Fake W-2.pdf',
          contentType: 'application/pdf',
          sizeBytes: 1234,
          sha256: 'd'.repeat(64),
          s3Key: `tenant/${firms.a}/documents/${randomUUID()}`,
          uploadedByUserId: login.id,
        },
        select: { id: true },
      });
      return doc.id;
    });
    const view = MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login)));
    expect(view.firmRequests).toEqual([
      expect.objectContaining({
        id: requestId,
        planId: p.id,
        planName: p.name,
        kind: 'DOCUMENT',
        status: 'OPEN',
        canAnswer: true,
      }),
    ]);
    const answered = MyTaxPlanFirmRequest.parse(
      ok(
        await portal('post', `/${p.id}/requests/${requestId}/answer`, login, {
          response: 'Attached (fake).',
          documentId,
        }),
      ),
    );
    expect(answered).toMatchObject({ status: 'ANSWERED', documentId, planId: p.id });
    const staff = await plan(p.id);
    expect(staff.status).toBe('READY_FOR_REVIEW');
    expect(staff.workflow.requests.find((r) => r.id === requestId)).toMatchObject({
      status: 'ANSWERED',
      documentId,
    });
    expect(MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login))).state).toBe(
      'REQUEST_WITH_FIRM',
    );

    // A closed plan takes no answer.
    const closedRequest = await ask(p.id, 'INFORMATION', `One more thing (fake ${run}).`);
    await call('post', `/plans/${p.id}/status`, ownerA, await withEtag(p.id, { status: 'CLOSED' }));
    expectError(
      await portal('post', `/${p.id}/requests/${closedRequest}/answer`, login, {
        response: 'Late',
      }),
      409,
      'INVALID_STATUS',
    );
    expect((await firmRequests(login)).find((r) => r.id === closedRequest)).toMatchObject({
      canAnswer: false,
    });
  });

  it('R11: a revision the client was not sent is never approved, by the client or on record', async () => {
    const p = await sentPlan();
    // The client asks for a change; the firm opens the plan for work (Start Revision).
    ok(
      await portal('post', `/${p.id}/requests`, login, {
        kind: 'REVISION',
        body: 'Please add the HSA (fake).',
      }),
    );
    ok(
      await call(
        'post',
        `/plans/${p.id}/status`,
        ownerA,
        await withEtag(p.id, { status: 'IN_PROGRESS' }),
      ),
    );
    // Mid-revision the firm asks for information; the client's answer makes it Needs Review again.
    const requestId = await ask(p.id, 'INFORMATION', `Your HSA contribution (fake ${run})?`);
    ok(
      await portal('post', `/${p.id}/requests/${requestId}/answer`, login, {
        response: '$3,000 (fake).',
      }),
    );
    expect((await plan(p.id)).status).toBe('READY_FOR_REVIEW');

    // The version sent before the revision is no longer up for approval.
    const view = MyTaxPlan.parse(ok(await portal('get', `/${p.id}`, login)));
    expect(view.can.approve).toBe(false);
    expectError(
      await portal('post', `/${p.id}/approve`, login, { version: p.version }),
      409,
      'INVALID_STATUS',
    );
    const early = await call(
      'post',
      `/plans/${p.id}/approvals`,
      ownerA,
      await withEtag(p.id, {
        manualMethod: 'PHONE',
        approvedOn: day(-1),
        note: 'By phone (fake).',
      }),
    );
    expectError(early, 409, 'INVALID_STATUS');
    expect(JSON.stringify(early.body)).toContain('opened for revision');
    const still = await plan(p.id);
    expect(still.status).toBe('READY_FOR_REVIEW');
    expect(still.workflow.approvals).toEqual([]);
    expectError(
      await call(
        'post',
        `/plans/${p.id}/status`,
        ownerA,
        await withEtag(p.id, { status: 'IMPLEMENTED' }),
      ),
      409,
      'INVALID_STATUS',
    );
    expectError(
      await call('post', `/plans/${p.id}/send`, ownerA, {
        channel: 'PORTAL_MESSAGE',
        purpose: 'DELIVERY',
      }),
      409,
      'INVALID_STATUS',
    );

    // The revision is finalized, signed off and sent: a new version, Awaiting Client Review.
    ok(
      await call(
        'post',
        `/plans/${p.id}/status`,
        ownerA,
        await withEtag(p.id, { status: 'IN_PROGRESS' }),
      ),
    );
    ok(
      await call('post', `/plans/${p.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: mark('HSA strategy'),
        category: 'DEDUCTIONS',
      }),
      201,
    );
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    await step(
      p.id,
      'staff-approvals',
      await withEtag(p.id, { version: finalized.workflow.finalizedVersion }),
    );
    const resent = await step(p.id, 'send', { channel: 'EMAIL' });
    const revised = resent.workflow.sentVersion ?? 0;
    expect(resent.status).toBe('AWAITING_CLIENT');
    expect(revised).toBeGreaterThan(p.version);

    // An approval of the version it replaced does not advance the plan.
    const old = await call(
      'post',
      `/plans/${p.id}/approvals`,
      ownerA,
      await withEtag(p.id, {
        version: p.version,
        manualMethod: 'PHONE',
        approvedOn: day(-1),
        note: 'By phone (fake).',
      }),
    );
    expectError(old, 409, 'INVALID_STATUS');
    expect(JSON.stringify(old.body)).toContain(`replaced by version ${revised}`);
    expect((await plan(p.id)).status).toBe('AWAITING_CLIENT');
    expectError(
      await portal('post', `/${p.id}/approve`, login, { version: p.version }),
      409,
      'INVALID_STATUS',
    );

    // The version sent last is approved, with its date and how it was given.
    const approved = await step(
      p.id,
      'approvals',
      await withEtag(p.id, {
        manualMethod: 'EMAIL',
        approvedOn: day(-1),
        note: 'Email: confirmed by the client (fake).',
      }),
    );
    expect(approved.status).toBe('CLIENT_APPROVED');
    expect(approved.workflow.approvedVersion).toBe(revised);
    expect(approved.workflow.approvals).toEqual([
      expect.objectContaining({
        version: revised,
        method: 'MANUAL',
        manualMethod: 'EMAIL',
        approvedOn: day(-1),
        note: 'Email: confirmed by the client (fake).',
      }),
    ]);
  });
});
