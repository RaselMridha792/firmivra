// End-to-end: the Tax Planning Review 3 follow-ups. R10: the "Check status" note of a plan whose
// status and record disagree also reaches the Clients tab and the client's Services tab. R01: a
// closed plan's own PDF is a working copy that names its final version. R11-R12: Send for Internal
// Review puts an item in the chosen reviewer's bell. R13: a plan is only ever for a client, a lead
// converted in Clients can be planned at once, and the Clients tab carries the entity preset the
// client's own entity type maps to. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  ANNUAL_TAX_FORM,
  ClientServiceList,
  ConvertLeadResponse,
  PlanningClientPage,
  TaxPlanDetail,
  TaxPlanPage,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { notificationText, storedType } from '../../src/notifications/notification-text.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';
import { pdfPages } from '../plan-pdf-text.js';
import { submitLeadVersion } from '../submitted-lead.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t76f-${key}-${run}@t76f.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  preparerA: person('preparer-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const { ownerA, adminA, preparerA, staffA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
const ids = { client: '', otherClient: '', lead: '', leadService: '' };

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.59.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
/** A firm route under /api/v1/business (`/tax-planning/...`, `/clients/...`, `/leads/...`). */
async function api(
  method: Method,
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const call = (method: Method, path: string, who: Who, body?: object, firm: 'a' | 'b' = 'a') =>
  api(method, `/tax-planning${path}`, who, body, firm);
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;

const plan = async (id: string, who: Who = ownerA) =>
  TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, who)));
const withEtag = async (id: string, body: object = {}) => ({
  ...body,
  etag: (await plan(id)).etag,
});
const step = async (id: string, path: string, body: object = {}, who: Who = ownerA) =>
  TaxPlanDetail.parse(ok(await call('post', `/plans/${id}/${path}`, who, body)));
/** A plan in progress for the client: assigned, with one figure and one strategy. */
const workingPlan = async (name: string, clientId = ids.client) => {
  const created = TaxPlanDetail.parse(
    ok(
      await call('post', '/plans', ownerA, {
        clientId,
        planYear: 2026,
        name: mark(name),
        filingStatus: 'SINGLE',
        assignedUserId: adminA.id,
      }),
      201,
    ),
  );
  ok(
    await call('post', `/plans/${created.id}/strategies`, ownerA, {
      kind: 'CUSTOM',
      name: mark('Strategy'),
      category: 'DEDUCTIONS',
    }),
    201,
  );
  ok(
    await call(
      'put',
      `/plans/${created.id}/inputs`,
      ownerA,
      await withEtag(created.id, {
        inputs: [
          {
            key: 'wages',
            kind: 'PROJECTED',
            taxYear: 2026,
            amountCents: 9_000_000,
            source: 'Client estimate',
          },
        ],
      }),
    ),
  );
  return plan(created.id);
};
/** An older record: the status as an earlier release left it, set without its steps. */
const leftAt = (id: string, status: 'IMPLEMENTED') =>
  inFirm(
    'a',
    (tx) =>
      tx.$executeRaw`UPDATE tax_plans SET status = ${status}::"TaxPlanStatus" WHERE id = ${id}::uuid`,
  );
const clientsTab = async (query = '', who: Who = ownerA) =>
  PlanningClientPage.parse(ok(await call('get', `/clients?pageSize=100${query}`, who))).items;
const services = async (clientId: string, who: Who = ownerA) =>
  ClientServiceList.parse(ok(await api('get', `/clients/${clientId}/services`, who))).items;

/** A PDF route's answer, with the file's bytes. */
async function pdf(path: string) {
  const res = await request(app.getHttpServer())
    .get(`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms.a)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
    .buffer(true)
    .parse((incoming, done) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => done(null, Buffer.concat(chunks)));
    });
  const bytes = res.body as Buffer;
  expect(res.status, bytes.toString('utf8').slice(0, 300)).toBe(200);
  return {
    disposition: String(res.headers['content-disposition']),
    pages: await pdfPages(new Uint8Array(bytes)),
  };
}

const bells = (planId: string) =>
  inFirm('a', (tx) =>
    tx.notification.findMany({
      where: {
        businessId: firms.a,
        entityId: planId,
        type: storedType('tax-plan.review-requested'),
      },
      select: {
        recipientUserId: true,
        category: true,
        type: true,
        payload: true,
        entityType: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
  );

/** A lead as Begin Online leaves it once the visitor has sent it (SUBMITTED). */
async function seedLead(tx: TxClient, businessId: string, serviceId: string, ownerId: string) {
  const form = await tx.intakeForm.create({
    data: {
      businessId,
      serviceId,
      version: 1,
      title: ANNUAL_TAX_FORM.title,
      definition: ANNUAL_TAX_FORM,
      status: 'PUBLISHED',
      publishedAt: new Date(),
    },
    select: { id: true },
  });
  const lead = await tx.lead.create({
    data: {
      businessId,
      serviceId,
      firstName: 'Leadplan',
      lastName: `Sample ${run}`,
      email: `lead-plan-${run}@example.test`,
      phone: '+15550100100',
      taxYear: 2026,
    },
    select: { id: true },
  });
  const intake = await tx.intake.create({
    data: { businessId, formId: form.id, leadId: lead.id, status: 'IN_PROGRESS' },
    select: { id: true },
  });
  const v1 = await tx.intakeSubmission.create({
    data: { businessId, intakeId: intake.id, version: 1, answers: { firstName: 'Leadplan' } },
    select: { id: true },
  });
  await submitLeadVersion(tx, {
    businessId,
    ownerId,
    leadId: lead.id,
    intakeId: intake.id,
    submissionId: v1.id,
  });
  return lead.id;
}

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake T76f ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `t76f-${key}-${run}`;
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
    ['a', preparerA.id, 'TAX_PREPARER'],
    ['a', staffA.id, 'STAFF'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    await tx.businessSettings.create({ data: { businessId, timezone: 'America/New_York' } });
    const planning = await tx.service.create({
      data: { businessId, kind: 'TAX_PLANNING', name: `Tax Planning ${run}` },
      select: { id: true },
    });
    ids.leadService = (
      await tx.service.create({
        data: { businessId, kind: 'ANNUAL_TAX', name: `Annual Tax ${run}`, beginOnline: true },
        select: { id: true },
      })
    ).id;
    ids.client = (
      await tx.client.create({
        data: {
          businessId,
          displayName: `Jamie Sample ${run} (fake)`,
          email: `c1-${run}@client.test`,
          assignedUserId: preparerA.id,
        },
        select: { id: true },
      })
    ).id;
    // A second client with no plan: its services carry no note.
    ids.otherClient = (
      await tx.client.create({
        data: { businessId, displayName: `Robin Sample ${run} (fake)` },
        select: { id: true },
      })
    ).id;
    for (const clientId of [ids.client, ids.otherClient]) {
      await tx.engagement.create({
        data: { businessId, clientId, serviceId: planning.id, title: 'Tax Planning (fake)' },
      });
    }
    ids.lead = await seedLead(tx, businessId, ids.leadService, ownerA.id);
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    // No email leaves a test: the converted lead's invite and any notice copy stop here.
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve() })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('R10: "Check status" outside the plan and the Reports list', () => {
  it('names the same conflict in the Clients tab, its plan list and the client’s Services tab', async () => {
    const backed = await workingPlan('Backed plan');
    const older = await workingPlan('Older plan');
    // Nothing disagrees yet: no note anywhere.
    let row = (await clientsTab()).find((r) => r.client.id === ids.client);
    expect(row?.statusConflict).toBeNull();
    expect(row?.plans?.map((p) => p.statusConflict)).toEqual([null, null]);
    expect((await services(ids.client))[0]?.workspace).toMatchObject({
      module: 'TAX_PLANNING',
      statusConflict: null,
    });

    await leftAt(older.id, 'IMPLEMENTED');
    const message = (await plan(older.id)).workflow.conflict;
    expect(message).toContain('This plan shows Implemented');
    // The Reports list (PR #1985) and the new places all carry the plan's own words.
    const listed = TaxPlanPage.parse(ok(await call('get', '/plans?pageSize=100', ownerA))).items;
    expect(listed.find((p) => p.id === older.id)?.statusConflict).toBe(message);

    // The Clients tab: searching the plan by name makes it the row's plan.
    row = (await clientsTab(`&search=${encodeURIComponent(older.name)}`)).find(
      (r) => r.client.id === ids.client,
    );
    expect(row).toMatchObject({ planId: older.id, status: 'IMPLEMENTED', statusConflict: message });
    // Each plan the row lists has its own note: only the older one disagrees.
    row = (await clientsTab()).find((r) => r.client.id === ids.client);
    expect(row?.plans?.find((p) => p.id === older.id)?.statusConflict).toBe(message);
    expect(row?.plans?.find((p) => p.id === backed.id)?.statusConflict).toBeNull();

    // The client's Services tab opens the client's newest plan: make the older one the newest.
    await inFirm(
      'a',
      (tx) =>
        tx.$executeRaw`UPDATE tax_plans SET updated_at = now() + interval '1 minute' WHERE id = ${older.id}::uuid`,
    );
    const service = (await services(ids.client))[0];
    expect(service?.workspace).toEqual({
      module: 'TAX_PLANNING',
      id: older.id,
      statusConflict: message,
    });
    // A Staff member assigned to the client sees the same note; a client with no plan has none.
    expect((await services(ids.client, preparerA))[0]?.workspace?.statusConflict).toBe(message);
    expect((await services(ids.otherClient))[0]?.workspace).toEqual({
      module: 'TAX_PLANNING',
      id: null,
      statusConflict: null,
    });
    // Reads only: the note changes nothing on the plan.
    expect((await plan(older.id)).status).toBe('IMPLEMENTED');
  });

  it('keeps the note inside the firm and the member’s own clients', async () => {
    // Staff not assigned to the client: the Clients tab has no row, the Services tab is 404.
    expect((await clientsTab('', staffA)).some((r) => r.client.id === ids.client)).toBe(false);
    expect((await api('get', `/clients/${ids.client}/services`, staffA)).status).toBe(404);
    // Another firm: nothing of firm A.
    const other = PlanningClientPage.parse(
      ok(await call('get', '/clients?pageSize=100', ownerB, undefined, 'b')),
    ).items;
    expect(other).toEqual([]);
    expect(
      (await api('get', `/clients/${ids.client}/services`, ownerB, undefined, 'b')).status,
    ).toBe(404);
  });
});

describe('R01: a closed plan’s own PDF', () => {
  it('is a working copy that names the final version, never a Draft; kept versions stay as they were', async () => {
    const p = await workingPlan('Closed PDF plan');
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    const version = finalized.workflow.finalizedVersion;
    expect(version).toBe(1);
    const keptBefore = await pdf(`/plans/${p.id}/versions/1/pdf`);
    ok(
      await call(
        'post',
        `/plans/${p.id}/status`,
        ownerA,
        await withEtag(p.id, { status: 'CLOSED' }),
      ),
    );
    expect((await plan(p.id)).status).toBe('CLOSED');

    const fileName = p.name.replace(/[^A-Za-z0-9]+/g, '-');
    const now = await pdf(`/plans/${p.id}/pdf`);
    expect(now.disposition).toBe(`inline; filename="${fileName}-2026-working-copy.pdf"`);
    const text = now.pages.join(' ');
    for (const part of [
      'Working copy (not the sent version): this plan is closed',
      "The final PDF is Version 1 in the plan's Version History.",
      'Working copy as of',
      'Tax year 2026 - Working copy (not the sent version)',
    ])
      expect(text).toContain(part);
    for (const page of now.pages) expect(page).toContain('WORKING COPY');
    expect(text).not.toMatch(/draft/i);
    const download = await pdf(`/plans/${p.id}/pdf?mode=download`);
    expect(download.disposition).toBe(`attachment; filename="${fileName}-2026-working-copy.pdf"`);

    // The final PDF in Version History is the file it was, with no working-copy mark.
    const kept = await pdf(`/plans/${p.id}/versions/1/pdf`);
    expect(kept.disposition).toBe(`inline; filename="${fileName}-2026-v1.pdf"`);
    expect(kept.pages).toEqual(keptBefore.pages);
    expect(kept.pages.join(' ')).not.toMatch(/working copy|draft/i);

    // Audited as before: the plan, the client and the version, never the content.
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { entityId: p.id, action: 'tax_plan.pdf_previewed' },
        select: { metadata: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audit.map((a) => a.metadata)).toContainEqual({
      clientId: ids.client,
      version: null,
      draft: true,
    });
  });

  it('says so when a closed plan never kept a version, and a plan in progress is still a Draft', async () => {
    const p = await workingPlan('Closed unkept plan');
    const draft = await pdf(`/plans/${p.id}/pdf`);
    expect(draft.disposition).toMatch(/-2026-draft\.pdf"$/);
    expect(draft.pages.join(' ')).toContain('DRAFT');
    expect(draft.pages.join(' ')).not.toMatch(/working copy/i);

    ok(
      await call(
        'post',
        `/plans/${p.id}/status`,
        ownerA,
        await withEtag(p.id, { status: 'CLOSED' }),
      ),
    );
    const now = await pdf(`/plans/${p.id}/pdf`);
    expect(now.disposition).toMatch(/-2026-working-copy\.pdf"$/);
    expect(now.pages.join(' ')).toContain('No final version was kept.');
  });
});

describe('R11-R12: Send for Internal Review tells the reviewer', () => {
  it('puts one item in the chosen reviewer’s bell, naming the plan and its client', async () => {
    const p = await workingPlan('Review bell plan');
    const reviewing = await step(
      p.id,
      'review',
      await withEtag(p.id, { reviewerUserId: adminA.id }),
    );
    expect(reviewing.status).toBe('UNDER_REVIEW');
    const items = await bells(p.id);
    expect(items.map((n) => n.recipientUserId)).toEqual([adminA.id]);
    expect(items[0]).toMatchObject({ category: 'SERVICES', entityType: 'tax_plan' });
    // The words a bell item shows: the plan and its client, as the other tax plan items.
    const shown = notificationText(
      items[0]!.type,
      items[0]!.category,
      items[0]!.payload as Record<string, string | number | null>,
      'staff',
    );
    expect(shown).toEqual({
      title: 'Tax plan sent for your review',
      body: `Jamie Sample ${run} (fake): ${p.name} is waiting for your internal review.`,
    });
    // Nothing of the plan's content or figures is kept in the item.
    expect(JSON.stringify(items[0]!.payload)).not.toMatch(/9000000|Strategy/);
  });

  it('a Staff reviewer assigned to the client is told; the sender is never told of their own send', async () => {
    const mine = await workingPlan('Own review plan');
    await step(mine.id, 'review', await withEtag(mine.id, { reviewerUserId: ownerA.id }));
    expect(await bells(mine.id)).toEqual([]);

    const theirs = await workingPlan('Preparer review plan');
    await step(theirs.id, 'review', await withEtag(theirs.id, { reviewerUserId: preparerA.id }));
    expect((await bells(theirs.id)).map((n) => n.recipientUserId)).toEqual([preparerA.id]);
  });

  it('a refused send tells nobody', async () => {
    const p = await workingPlan('Refused review plan');
    // A reviewer of another firm is refused like an unknown one.
    const outsider = await call(
      'post',
      `/plans/${p.id}/review`,
      ownerA,
      await withEtag(p.id, { reviewerUserId: ownerB.id }),
    );
    expect(outsider.status).toBeGreaterThanOrEqual(400);
    // A stale etag is refused too.
    const stale = await call('post', `/plans/${p.id}/review`, ownerA, {
      reviewerUserId: adminA.id,
      etag: '2000-01-01T00:00:00.000Z',
    });
    expect([stale.status, codeOf(stale)]).toEqual([409, 'SAVE_CONFLICT']);
    expect(await bells(p.id)).toEqual([]);
    expect(
      await inFirm('b', (tx) => tx.notification.count({ where: { businessId: firms.b } })),
    ).toBe(0);
  });
});

describe('R13: the shared Clients conversion rule', () => {
  it('refuses a plan for a lead, and plans the lead at once after it is converted in Clients', async () => {
    const body = (clientId: string) => ({
      clientId,
      planYear: 2026,
      name: mark('Lead plan'),
      filingStatus: 'SINGLE',
    });
    // A lead is not a client: Tax Planning has no plan for it and does not list it.
    const refused = await call('post', '/plans', ownerA, body(ids.lead));
    expect([refused.status, codeOf(refused)]).toEqual([404, 'NOT_FOUND']);
    expect(
      await inFirm('a', (tx) => tx.taxPlan.count({ where: { name: { contains: 'Lead plan' } } })),
    ).toBe(0);
    expect((await clientsTab()).some((r) => r.client.name.includes('Leadplan'))).toBe(false);

    // Converted where every lead is converted: the Clients/Leads conversion.
    const converted = ConvertLeadResponse.parse(
      ok(
        await api('post', `/leads/${ids.lead}/convert`, ownerA, {
          accountType: 'BUSINESS',
          sendPortalInvite: false,
        }),
      ),
    );
    expect(converted.lead.status).toBe('CONVERTED');

    // The new client is in the Clients tab and can be planned at once, with no other step.
    const row = (await clientsTab()).find((r) => r.client.id === converted.clientId);
    expect(row).toMatchObject({ planId: null, status: null, statusConflict: null });
    const created = TaxPlanDetail.parse(
      ok(await call('post', '/plans', ownerA, body(converted.clientId)), 201),
    );
    expect(created).toMatchObject({ status: 'DRAFT', client: { id: converted.clientId } });
    // The lead's own id is still no client.
    expect((await call('post', '/plans', ownerA, body(ids.lead))).status).toBe(404);
  });

  it('gives the entity preset the client’s own entity type maps to, and none where it maps to none', async () => {
    const preset = async (clientId: string) =>
      (await clientsTab()).find((r) => r.client.id === clientId)?.entityPreset;
    // An Individual client is Individual.
    expect(await preset(ids.client)).toBe('Individual');

    const business = await inFirm('a', (tx) =>
      tx.client.create({
        data: {
          businessId: firms.a,
          displayName: `Fake Bakery ${run} LLC`,
          accountType: 'BUSINESS',
        },
        select: { id: true },
      }),
    );
    // No entity type on the client's record: nothing to prefill.
    expect(await preset(business.id)).toBeNull();
    // Set in Clients (the client's profile), each value as Clients offers it.
    for (const [entityType, expected] of [
      ['S Corporation', 'S Corp'],
      ['Sole Proprietorship', 'Sole Proprietor'],
      ['LLC', 'LLC'],
      ['Professional Corporation', null],
      ['Family trust (typed)', null],
    ] as const) {
      ok(await api('put', `/clients/${business.id}/profile`, ownerA, { entityType }));
      expect(await preset(business.id), entityType).toBe(expected);
    }
  });
});
