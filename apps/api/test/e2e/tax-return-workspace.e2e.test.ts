// End-to-end: R55, the Tax Returns workspace part 1 (contract packages/types/src/tax-returns/
// workspace.ts): the overview (tabs, filters, search, KPI cards), Create New Return, a return's
// workspace (Next Steps, Change Status with the database's rules), Edit Details, history,
// activity, archive, amend and carry forward. Staff reach their own clients; firm B sees nothing.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  TaxReturnActivityList,
  TaxReturnDetail,
  TaxReturnDocumentList,
  TaxReturnHistoryList,
  TaxReturnPage,
  TaxReturnSummary,
  TAX_RETURN_IN_PROGRESS_STATUSES,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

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
let app: INestApplication;
const tokens = new Map<string, string>();
const ids = {} as Record<string, string>;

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

async function call(
  method: 'get' | 'post' | 'patch' | 'put',
  path: string,
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm]);
  if (who) {
    let token = tokens.get(who.email);
    if (!token) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/dev/token')
        .send({ email: who.email })
        .expect(200);
      token = (res.body as { token: string }).token;
      tokens.set(who.email, token);
    }
    req = req.set('authorization', `Bearer ${token}`);
  }
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = <T>(res: Response, parse: { parse: (v: unknown) => T }, status = 200): T => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return parse.parse(res.body);
};
const { ownerA, adminA, staffA, preparerA, ownerB } = people;

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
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
    const c1 = await tx.client.create({
      data: { businessId, displayName: 'Cora One (fake)', assignedUserId: staffA.id },
    });
    await tx.clientProfile.create({ data: { businessId, clientId: c1.id, ssnLast4: '1234' } });
    const c2 = await tx.client.create({
      data: { businessId, displayName: 'Bayside Bakery (fake)', accountType: 'BUSINESS' },
    });
    ids.c1 = c1.id;
    ids.c2 = c2.id;
    // A 2024 return already filed (R10's way: status FILED with its date).
    ids.filed = (
      await tx.taxReturn.create({
        data: {
          businessId,
          clientId: c1.id,
          taxYear: 2024,
          filingType: 'INDIVIDUAL',
          formType: '1040',
          status: 'FILED',
          filedOn: new Date('2025-04-10T00:00:00Z'),
        },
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

describe('Create New Return and the overview', () => {
  it('creates returns, refuses a duplicate and what the member does not reach', async () => {
    const r = ok(
      await call('post', '/tax-returns', adminA, {
        clientId: ids.c1,
        taxYear: 2025,
        filingType: 'INDIVIDUAL',
        formType: '1040',
        filingStatus: 'SINGLE',
        states: ['NY'],
        preparerUserId: staffA.id,
        reviewerUserId: adminA.id,
        dueOn: '2026-04-15',
      }),
      TaxReturnDetail,
      201,
    );
    ids.r = r.id;
    expect(r).toMatchObject({
      workflowStatus: 'IN_PREPARATION',
      status: 'IN_PROGRESS',
      client: { id: ids.c1, maskedId: '***-**-1234', accountType: 'INDIVIDUAL' },
      preparer: { userId: staffA.id },
      reviewer: { userId: adminA.id },
      filingStatus: 'SINGLE',
      blockers: [],
      estimate: null,
    });
    expect(r.canMoveTo).toContain('READY_FOR_REVIEW');
    expectError(
      await call('post', '/tax-returns', ownerA, {
        clientId: ids.c1,
        taxYear: 2025,
        filingType: 'INDIVIDUAL',
        formType: '1040',
      }),
      409,
      'DUPLICATE_RETURN',
    );
    expectError(
      await call('post', '/tax-returns', staffA, {
        clientId: ids.c2,
        taxYear: 2025,
        filingType: 'BUSINESS',
      }),
      404,
      'NOT_FOUND',
    );
    expect(
      (
        await call('post', '/tax-returns', ownerA, {
          clientId: ids.c2,
          taxYear: 2025,
          filingType: 'BUSINESS',
          filingStatus: 'SINGLE',
        })
      ).status,
    ).toBe(400);
    const q = ok(
      await call('post', '/tax-returns', ownerA, {
        clientId: ids.c2,
        taxYear: 2025,
        filingType: 'BUSINESS',
        formType: '941',
        quarter: 1,
        dueOn: '2025-04-30',
      }),
      TaxReturnDetail,
      201,
    );
    ids.q = q.id;
    expect(q.estimate).toMatchObject({ amountCents: null, overdue: true });
  });

  it('lists by tab, filter and search, within reach, and counts the cards', async () => {
    const list = async (query: string, who: Who = ownerA) =>
      ok(await call('get', `/tax-returns?${query}`, who), TaxReturnPage).items.map((r) => r.id);
    expect((await list('pageSize=100')).sort()).toEqual([ids.r, ids.q, ids.filed].sort());
    expect(await list('tab=quarterly')).toEqual([ids.q]);
    expect((await list('tab=personal')).sort()).toEqual([ids.r, ids.filed].sort());
    expect((await list('search=1234')).sort()).toEqual([ids.r, ids.filed].sort());
    expect(await list('clientType=BUSINESS')).toEqual([ids.q]);
    expect(await list(`assignedUserId=${staffA.id}`)).toEqual([ids.r]);
    expect((await list('pageSize=100', staffA)).sort()).toEqual([ids.r, ids.filed].sort());
    expect((await call('get', '/tax-returns?tab=nope', ownerA)).status).toBe(400);
    const s = ok(await call('get', '/tax-returns/summary?taxYear=2025', ownerA), TaxReturnSummary);
    expect(s).toMatchObject({ taxYear: 2025, total: { value: 2 }, inPreparation: { value: 2 } });
    expect(s.progress).toEqual([{ workflowStatus: 'IN_PREPARATION', count: 2 }]);
  });
});

describe('a return', () => {
  it('edits details and estimates within the rules', async () => {
    ok(
      await call('patch', `/tax-returns/${ids.r}/details`, ownerA, { preparerUserId: adminA.id }),
      TaxReturnDetail,
    );
    expectError(
      await call('patch', `/tax-returns/${ids.r}/details`, ownerA, {
        estimateStatus: 'CALCULATED',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('patch', `/tax-returns/${ids.q}/details`, ownerA, { estimateStatus: 'PAID' }),
      400,
      'VALIDATION_FAILED',
    );
    const paid = ok(
      await call('patch', `/tax-returns/${ids.q}/details`, ownerA, {
        estimateAmountCents: 125000,
        estimateStatus: 'PAID',
        estimatePaidOn: '2025-04-20',
      }),
      TaxReturnDetail,
    );
    expect(paid.estimate).toEqual({
      amountCents: 125000,
      status: 'PAID',
      paidOn: '2025-04-20',
      overdue: false,
    });
    expectError(
      await call('patch', `/tax-returns/${ids.r}/details`, ownerA, { reviewerUserId: ownerB.id }),
      409,
      'NOT_A_MEMBER',
    );
    const activity = ok(
      await call('get', `/tax-returns/${ids.r}/activity`, ownerA),
      TaxReturnActivityList,
    );
    expect(activity.items.map((a) => a.kind)).toEqual(['ASSIGNED', 'CREATED']);
  });

  it('moves through the workflow as the database allows', async () => {
    const id = ids.r!;
    ok(
      await call('post', `/tax-returns/${id}/status`, staffA, {
        workflowStatus: 'READY_FOR_REVIEW',
      }),
      TaxReturnDetail,
    );
    expectError(
      await call('post', `/tax-returns/${id}/status`, staffA, { workflowStatus: 'IN_PREPARATION' }),
      400,
      'REASON_REQUIRED',
    );
    const back = ok(
      await call('post', `/tax-returns/${id}/status`, staffA, {
        workflowStatus: 'IN_PREPARATION',
        reason: 'Missing a 1099',
      }),
      TaxReturnDetail,
    );
    expect(back).toMatchObject({
      workflowStatus: 'IN_PREPARATION',
      statusReason: 'Missing a 1099',
    });
    expectError(
      await call('post', `/tax-returns/${id}/status`, staffA, { workflowStatus: 'READY_TO_FILE' }),
      403,
      'FORBIDDEN',
    );
    const ready = ok(
      await call('post', `/tax-returns/${id}/status`, adminA, { workflowStatus: 'READY_TO_FILE' }),
      TaxReturnDetail,
    );
    expect(ready.blockers).toEqual(['NO_FILING_TRANSMITTED']);
    const blocked = await call('post', `/tax-returns/${id}/status`, adminA, {
      workflowStatus: 'TRANSMITTED',
    });
    expectError(blocked, 409, 'STATUS_BLOCKED');
    expect(
      (blocked.body as { error: { details: { blockers: string[] } } }).error.details.blockers,
    ).toEqual(['NO_FILING_TRANSMITTED']);
    const history = ok(
      await call('get', `/tax-returns/${id}/history`, ownerA),
      TaxReturnHistoryList,
    );
    expect(history.items.map((h) => h.workflowStatus).slice(0, 4)).toEqual([
      'READY_TO_FILE',
      'IN_PREPARATION',
      'READY_FOR_REVIEW',
      'IN_PREPARATION',
    ]);
    expect(history.items[1]?.reason).toBe('Missing a 1099');
    const filed = ok(await call('get', `/tax-returns/${ids.filed}`, ownerA), TaxReturnDetail);
    expect(filed.canMoveTo).toEqual(['ACCEPTED', 'REJECTED', 'CLOSED']);
    expectError(
      await call('post', `/tax-returns/${ids.filed}/status`, ownerA, {
        workflowStatus: 'IN_PREPARATION',
        reason: 'x',
      }),
      409,
      'STATUS_BLOCKED',
    );
  });

  it('amends a filed return, carries forward, archives and restores', async () => {
    expectError(
      await call('post', `/tax-returns/${ids.r}/amend`, ownerA, { reason: 'x' }),
      409,
      'ORIGINAL_NOT_FILED',
    );
    const amended = ok(
      await call('post', `/tax-returns/${ids.filed}/amend`, ownerA, {
        reason: 'Missed a 1099-INT',
      }),
      TaxReturnDetail,
      201,
    );
    expect(amended).toMatchObject({
      amends: { id: ids.filed, taxYear: 2024 },
      amendReason: 'Missed a 1099-INT',
      workflowStatus: 'IN_PREPARATION',
    });
    expect(
      ok(await call('get', '/tax-returns?tab=amended', ownerA), TaxReturnPage).items.map(
        (r) => r.id,
      ),
    ).toEqual([amended.id]);
    const next = ok(
      await call('post', `/tax-returns/${ids.r}/carry-forward`, ownerA, { taxYear: 2026 }),
      TaxReturnDetail,
      201,
    );
    expect(next).toMatchObject({
      taxYear: 2026,
      formType: '1040',
      preparer: { userId: adminA.id },
    });
    expectError(
      await call('post', `/tax-returns/${ids.r}/carry-forward`, ownerA, { taxYear: 2026 }),
      409,
      'DUPLICATE_RETURN',
    );
    expect(
      (await call('post', `/tax-returns/${ids.r}/carry-forward`, ownerA, { taxYear: 2025 })).status,
    ).toBe(400);
    const archived = ok(
      await call('post', `/tax-returns/${next.id}/archive`, ownerA),
      TaxReturnDetail,
    );
    expect(archived.archivedAt).toBeTruthy();
    expect(
      ok(await call('get', '/tax-returns?archived=true', ownerA), TaxReturnPage).items.map(
        (r) => r.id,
      ),
    ).toEqual([next.id]);
    expectError(
      await call('patch', `/tax-returns/${next.id}/details`, ownerA, { dueOn: '2027-04-15' }),
      409,
      'RETURN_LOCKED',
    );
    expect(
      ok(await call('post', `/tax-returns/${next.id}/restore`, ownerA), TaxReturnDetail).archivedAt,
    ).toBeNull();
  });
});

describe('another firm', () => {
  it('reaches none of it', async () => {
    for (const [method, path, body] of [
      ['get', `/tax-returns/${ids.r}`, undefined],
      ['patch', `/tax-returns/${ids.r}/details`, { dueOn: '2026-04-15' }],
      ['post', `/tax-returns/${ids.r}/status`, { workflowStatus: 'WAITING_ON_CLIENT' }],
      ['get', `/tax-returns/${ids.r}/history`, undefined],
      ['post', `/tax-returns/${ids.r}/archive`, undefined],
      ['post', `/tax-returns/${ids.filed}/amend`, { reason: 'x' }],
      ['post', `/tax-returns/${ids.r}/carry-forward`, { taxYear: 2030 }],
    ] as const) {
      expectError(await call(method, path, ownerB, body, 'b'), 404, 'NOT_FOUND');
    }
    expectError(
      await call(
        'post',
        '/tax-returns',
        ownerB,
        { clientId: ids.c1, taxYear: 2025, filingType: 'INDIVIDUAL' },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    expect(ok(await call('get', '/tax-returns', ownerB, undefined, 'b'), TaxReturnPage).total).toBe(
      0,
    );
  });
});

describe("the dashboard's drill-downs (Octavia's K4 and K5)", () => {
  it('filters to the in-progress statuses, and to Accepted by the day it was accepted', async () => {
    const list = async (query: string) =>
      ok(await call('get', `/tax-returns?${query}`, ownerA), TaxReturnPage).items;
    const idsOf = async (query: string) => (await list(query)).map((r) => r.id).sort();
    const inProgress: readonly string[] = TAX_RETURN_IN_PROGRESS_STATUSES;
    const want = (await list('pageSize=100'))
      .filter((r) => inProgress.includes(r.workflowStatus))
      .map((r) => r.id)
      .sort();
    expect(want.length).toBeGreaterThan(0);
    expect(await idsOf('workflowGroup=IN_PROGRESS&pageSize=100')).toEqual(want);
    expect((await call('get', '/tax-returns?workflowGroup=DONE', ownerA)).status).toBe(400);

    // Accepted today: the status history dates it.
    const accepted = await inFirm('a', async (tx) => {
      const r = await tx.taxReturn.create({
        data: {
          businessId: firms.a,
          clientId: ids.c2!,
          taxYear: 2023,
          filingType: 'INDIVIDUAL',
          formType: '1040',
        },
      });
      await tx.taxReturn.update({
        where: { id: r.id },
        data: { workflowStatus: 'ACCEPTED', filedOn: new Date('2024-04-10T00:00:00Z') },
      });
      return r.id;
    });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    expect(
      await idsOf(`workflowStatus=ACCEPTED&acceptedFrom=${today}&acceptedTo=${today}`),
    ).toEqual([accepted]);
    expect(await idsOf('workflowStatus=ACCEPTED&acceptedTo=2020-01-01')).toEqual([]);
    expect(await idsOf('workflowGroup=IN_PROGRESS&pageSize=100')).not.toContain(accepted);
    expect((await call('get', '/tax-returns?acceptedFrom=today', ownerA)).status).toBe(400);
  });
});

describe("a business return's own identity (Octavia's TX-F31, F32; R1's #1176)", () => {
  it('is copied at creation, shown on the return, correctable until the first filing', async () => {
    await inFirm('a', (tx) =>
      tx.clientProfile.create({
        data: {
          businessId: firms.a,
          clientId: ids.c2!,
          businessName: 'Bayside Bakery LLC (fake)',
          addressLine1: '12 Fake Harbor Way',
          city: 'Savannah',
          state: 'GA',
          postalCode: '31401',
        },
      }),
    );
    const created = ok(
      await call('post', '/tax-returns', ownerA, {
        clientId: ids.c2,
        taxYear: 2024,
        filingType: 'BUSINESS',
        formType: '1120',
      }),
      TaxReturnDetail,
      201,
    );
    expect(created.businessIdentity).toEqual({
      name: 'Bayside Bakery LLC (fake)',
      einLast4: null,
      addressLine1: '12 Fake Harbor Way',
      addressLine2: null,
      city: 'Savannah',
      state: 'GA',
      postalCode: '31401',
      correctable: true,
    });
    // An individual return has none, and none to correct.
    const individual = ok(await call('get', `/tax-returns/${ids.r}`, ownerA), TaxReturnDetail);
    expect(individual.businessIdentity).toBeNull();
    expectError(
      await call('put', `/tax-returns/${ids.r}/business-identity`, ownerA, { name: 'X' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(
      (await call('put', `/tax-returns/${created.id}/business-identity`, ownerA, {})).status,
    ).toBe(400);

    const corrected = ok(
      await call('put', `/tax-returns/${created.id}/business-identity`, ownerA, {
        name: 'Bayside Bakery Holdings (fake)',
        ein: '00-0006789',
        addressLine2: 'Suite 4',
      }),
      TaxReturnDetail,
    );
    expect(corrected.businessIdentity).toMatchObject({
      name: 'Bayside Bakery Holdings (fake)',
      einLast4: '6789',
      addressLine1: '12 Fake Harbor Way',
      addressLine2: 'Suite 4',
    });
    // Sealed, never returned whole; the client's own profile stays as it was.
    const rows = await inFirm('a', async (tx) => ({
      ret: await tx.taxReturn.findUniqueOrThrow({
        where: { id: created.id },
        select: { businessEinEnc: true },
      }),
      profile: await tx.clientProfile.findUniqueOrThrow({
        where: { clientId: ids.c2! },
        select: { businessName: true, einLast4: true },
      }),
    }));
    expect(rows.ret.businessEinEnc).not.toBeNull();
    expect(JSON.stringify(corrected)).not.toContain('000006789');
    expect(rows.profile).toEqual({ businessName: 'Bayside Bakery LLC (fake)', einLast4: null });
    // F32a: the audit keeps each changed field's old and new value, the EIN as its last 4 only,
    // and Activity shows the correction.
    const identityAudit = await inFirm('a', (tx) =>
      tx.auditLog.findFirstOrThrow({
        where: {
          businessId: firms.a,
          action: 'tax_return.business_identity_corrected',
          entityId: created.id,
        },
        select: { metadata: true },
      }),
    );
    expect(identityAudit.metadata).toEqual({
      fields: ['addressLine2', 'ein', 'name'],
      changes: {
        addressLine2: { from: null, to: 'Suite 4' },
        // Audit Log Review 2, M03: a tax id keeps its last 4 only, masked.
        ein: { from: null, to: '•••6789' },
        name: { from: 'Bayside Bakery LLC (fake)', to: 'Bayside Bakery Holdings (fake)' },
      },
    });
    expect(JSON.stringify(identityAudit.metadata)).not.toContain('000006789');
    const identityActivity = ok(
      await call('get', `/tax-returns/${created.id}/activity`, ownerA),
      TaxReturnActivityList,
    );
    expect(identityActivity.items.map((i) => i.label)).toContain('Business identity corrected');

    // Filed (R10's way: status FILED with its date): the copy is the filed return's for good.
    const filedId = (
      await inFirm('a', (tx) =>
        tx.taxReturn.create({
          data: {
            businessId: firms.a,
            clientId: ids.c2!,
            taxYear: 2023,
            filingType: 'BUSINESS',
            formType: '1120',
            status: 'FILED',
            filedOn: new Date('2024-04-10T00:00:00Z'),
          },
        }),
      )
    ).id;
    const filed = ok(await call('get', `/tax-returns/${filedId}`, ownerA), TaxReturnDetail);
    expect(filed.businessIdentity).toMatchObject({
      name: 'Bayside Bakery LLC (fake)',
      correctable: false,
    });
    expectError(
      await call('put', `/tax-returns/${filedId}/business-identity`, ownerA, { name: 'Y' }),
      409,
      'RETURN_LOCKED',
    );
  });

  // Tax Returns Review 2 (F32b): the role decides who may correct the return's own copy.
  it('lets only a member who may edit tax returns correct the business identity', async () => {
    // The Tax Preparer role views and creates returns but does not edit them; their own client.
    const clientId = await inFirm('a', async (tx) => {
      const c = await tx.client.create({
        data: {
          businessId: firms.a,
          displayName: 'Harbor Kiln Co (fake)',
          accountType: 'BUSINESS',
          assignedUserId: preparerA.id,
        },
      });
      await tx.clientProfile.create({
        data: { businessId: firms.a, clientId: c.id, businessName: 'Harbor Kiln Co LLC (fake)' },
      });
      return c.id;
    });
    const created = ok(
      await call('post', '/tax-returns', ownerA, {
        clientId,
        taxYear: 2024,
        filingType: 'BUSINESS',
        formType: '1120',
      }),
      TaxReturnDetail,
      201,
    );
    const path = `/tax-returns/${created.id}/business-identity`;
    const seen = ok(await call('get', `/tax-returns/${created.id}`, preparerA), TaxReturnDetail);
    expect(seen.businessIdentity).toMatchObject({
      name: 'Harbor Kiln Co LLC (fake)',
      correctable: true,
    });
    expectError(
      await call('put', path, preparerA, { name: 'Harbor Kiln Renamed (fake)' }),
      403,
      'FORBIDDEN',
    );
    expect(
      ok(await call('get', `/tax-returns/${created.id}`, ownerA), TaxReturnDetail).businessIdentity
        ?.name,
    ).toBe('Harbor Kiln Co LLC (fake)');
    const corrections = () =>
      inFirm('a', (tx) =>
        tx.auditLog.findMany({
          where: { entityId: created.id, action: 'tax_return.business_identity_corrected' },
          select: { actorUserId: true },
        }),
      );
    expect(await corrections()).toEqual([]);
    // A member whose role may edit returns corrects it.
    expect(
      ok(await call('put', path, adminA, { name: 'Harbor Kiln Renamed (fake)' }), TaxReturnDetail)
        .businessIdentity?.name,
    ).toBe('Harbor Kiln Renamed (fake)');
    expect(await corrections()).toEqual([{ actorUserId: adminA.id }]);
  });
});

// Tax Returns Review 2 (F35a): archiving only puts a return away; Restore brings all of it back.
describe('archive and restore (Review 2)', () => {
  it('restores the return with its details and its linked document, and audits both steps', async () => {
    const documentId = await inFirm('a', async (tx) => {
      const service = await tx.service.create({
        data: { businessId: firms.a, kind: 'ANNUAL_TAX', name: `Tax ${run}`, status: 'ACTIVE' },
      });
      const e = await tx.engagement.create({
        data: { businessId: firms.a, clientId: ids.c1!, serviceId: service.id, title: 'Tax 2020' },
      });
      const tag = randomUUID();
      return (
        await tx.document.create({
          data: {
            businessId: firms.a,
            clientId: ids.c1!,
            engagementId: e.id,
            direction: 'FIRM_TO_CLIENT',
            fileName: '2020-draft-return.pdf',
            contentType: 'application/pdf',
            sizeBytes: 100,
            sha256: createHash('sha256').update(tag).digest('hex'),
            s3Key: `tenant/${firms.a}/e2e/${tag}.pdf`,
          },
        })
      ).id;
    });
    const created = ok(
      await call('post', '/tax-returns', ownerA, {
        clientId: ids.c1,
        taxYear: 2020,
        filingType: 'INDIVIDUAL',
        formType: '1040',
        filingStatus: 'MARRIED_FILING_JOINTLY',
        states: ['NY'],
        preparerUserId: staffA.id,
        reviewerUserId: adminA.id,
        dueOn: '2021-05-17',
      }),
      TaxReturnDetail,
      201,
    );
    const id = created.id;
    ok(
      await call('post', `/tax-returns/${id}/documents`, ownerA, {
        documentId,
        kind: 'DRAFT_RETURN',
      }),
      TaxReturnDocumentList,
    );
    const before = ok(await call('get', `/tax-returns/${id}`, ownerA), TaxReturnDetail);
    const docsBefore = ok(
      await call('get', `/tax-returns/${id}/documents`, ownerA),
      TaxReturnDocumentList,
    ).items;
    expect(docsBefore.map((d) => [d.document.id, d.kind])).toEqual([[documentId, 'DRAFT_RETURN']]);

    expect(
      ok(await call('post', `/tax-returns/${id}/archive`, ownerA), TaxReturnDetail).archivedAt,
    ).toBeTruthy();
    const restored = ok(await call('post', `/tax-returns/${id}/restore`, adminA), TaxReturnDetail);
    // Every field as it was before the archive, but the archive stamp and the last change.
    const { archivedAt: _was, updatedAt: _changed, ...kept } = before;
    const { archivedAt: now, updatedAt: _restoredAt, ...back } = restored;
    expect(now).toBeNull();
    expect(back).toEqual(kept);
    expect(back).toMatchObject({
      filingStatus: 'MARRIED_FILING_JOINTLY',
      preparer: { userId: staffA.id },
      reviewer: { userId: adminA.id },
      dueOn: '2021-05-17',
      workflowStatus: 'IN_PREPARATION',
    });
    expect(
      ok(await call('get', `/tax-returns/${id}/documents`, ownerA), TaxReturnDocumentList).items,
    ).toEqual(docsBefore);

    // Both steps are in the audit log, by who did them, and in the return's Activity.
    const rows = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: {
          businessId: firms.a,
          entityId: id,
          action: { in: ['tax_return.archived', 'tax_return.restored'] },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { action: true, actorUserId: true },
      }),
    );
    expect(rows).toEqual([
      { action: 'tax_return.archived', actorUserId: ownerA.id },
      { action: 'tax_return.restored', actorUserId: adminA.id },
    ]);
    const activity = ok(
      await call('get', `/tax-returns/${id}/activity`, ownerA),
      TaxReturnActivityList,
    ).items;
    expect(activity.slice(0, 2).map((a) => [a.kind, a.by])).toEqual([
      ['RESTORED', 'Fake adminA'],
      ['ARCHIVED', 'Fake ownerA'],
    ]);
  });
});

describe('a return its Staff preparer or reviewer opens without the client (F18, DECISIONS Nov 17)', () => {
  it('reaches that return and its linked documents only, never the client or its other returns', async () => {
    const { clientId, documentId } = await inFirm('a', async (tx) => {
      // A client no one is assigned to: Staff reach none of its records by the client.
      const client = await tx.client.create({
        data: { businessId: firms.a, displayName: 'Dale Unassigned (fake)' },
      });
      const service = await tx.service.create({
        data: { businessId: firms.a, kind: 'ANNUAL_TAX', name: `Tax F18 ${run}`, status: 'ACTIVE' },
      });
      const e = await tx.engagement.create({
        data: {
          businessId: firms.a,
          clientId: client.id,
          serviceId: service.id,
          title: 'Tax 2019',
        },
      });
      const tag = randomUUID();
      const d = await tx.document.create({
        data: {
          businessId: firms.a,
          clientId: client.id,
          engagementId: e.id,
          direction: 'FIRM_TO_CLIENT',
          fileName: '2019-draft-return.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: createHash('sha256').update(tag).digest('hex'),
          s3Key: `tenant/${firms.a}/e2e/${tag}.pdf`,
        },
      });
      return { clientId: client.id, documentId: d.id };
    });
    const make = async (preparerUserId: string) =>
      ok(
        await call('post', '/tax-returns', ownerA, {
          clientId,
          taxYear: preparerUserId === staffA.id ? 2019 : 2018,
          filingType: 'INDIVIDUAL',
          formType: '1040',
          preparerUserId,
          reviewerUserId: adminA.id,
          dueOn: '2020-07-15',
        }),
        TaxReturnDetail,
        201,
      );
    const mine = await make(staffA.id);
    const other = await make(adminA.id);
    ok(
      await call('post', `/tax-returns/${mine.id}/documents`, ownerA, {
        documentId,
        kind: 'DRAFT_RETURN',
      }),
      TaxReturnDocumentList,
    );
    // The return and its documents: the preparer opens them.
    expect(ok(await call('get', `/tax-returns/${mine.id}`, staffA), TaxReturnDetail).id).toBe(
      mine.id,
    );
    const docs = ok(
      await call('get', `/tax-returns/${mine.id}/documents`, staffA),
      TaxReturnDocumentList,
    );
    expect(docs.items.map((d) => d.document.id)).toEqual([documentId]);
    // Its download passes the reach (the file is still being scanned, so 409, not 404).
    expectError(
      await call('get', `/tax-returns/${mine.id}/documents/${documentId}/download`, staffA),
      409,
      'SCAN_PENDING',
    );
    // That return only: not the client's other return, not the client, not the document by the
    // client's documents.
    expectError(await call('get', `/tax-returns/${other.id}`, staffA), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/tax-returns/${other.id}/documents/${documentId}/download`, staffA),
      404,
      'NOT_FOUND',
    );
    expectError(await call('get', `/clients/${clientId}`, staffA), 404, 'NOT_FOUND');
    expectError(await call('get', `/documents/${documentId}/download`, staffA), 404, 'NOT_FOUND');
    // A document not linked to the return is not reached through it.
    expectError(
      await call('get', `/tax-returns/${mine.id}/documents/${randomUUID()}/download`, staffA),
      404,
      'NOT_FOUND',
    );
  });
});

// Tax Returns Review 3 (lead, Dec 12): the queues over every page, what a return waits on, a filed
// return's form and service, the identity lock at the first filing, rounding shown on the return,
// and a staff-only rejection.
describe('Tax Returns Review 3', () => {
  it('filters the Due Soon, Overdue and Unassigned queues on the server, and says what a return waits on', async () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000);
    const made = await inFirm('a', async (tx) => {
      const base = { businessId: firms.a, clientId: ids.c1!, filingType: 'INDIVIDUAL' as const };
      const overdue = await tx.taxReturn.create({
        data: {
          ...base,
          taxYear: 2041,
          formType: 'R3Q',
          dueOn: day(-3),
          preparerUserId: preparerA.id,
        },
      });
      const soon = await tx.taxReturn.create({
        data: {
          ...base,
          taxYear: 2042,
          formType: 'R3Q',
          dueOn: day(5),
          preparerUserId: preparerA.id,
        },
      });
      // Extended: the new deadline (far ahead) counts, not the original one already past.
      const extended = await tx.taxReturn.create({
        data: {
          ...base,
          taxYear: 2043,
          formType: 'R3Q',
          dueOn: day(-10),
          extensionFiledOn: day(-20),
          extendedDueOn: day(150),
          preparerUserId: preparerA.id,
        },
      });
      const nobody = await tx.taxReturn.create({
        data: { ...base, taxYear: 2044, formType: 'R3Q', dueOn: day(60) },
      });
      await tx.taxReturnAuthorization.create({
        data: {
          businessId: firms.a,
          taxReturnId: nobody.id,
          kind: 'FEDERAL_EFILE',
          required: true,
        },
      });
      return { overdue: overdue.id, soon: soon.id, extended: extended.id, nobody: nobody.id };
    });
    const list = async (queue: string) =>
      ok(
        await call('get', `/tax-returns?queue=${queue}&formType=R3Q&pageSize=100`, ownerA),
        TaxReturnPage,
      );
    const overdue = await list('overdue');
    expect(overdue.items.map((r) => r.id)).toEqual([made.overdue]);
    expect(overdue.total).toBe(1);
    expect((await list('due_soon')).items.map((r) => r.id)).toEqual([made.soon]);
    const unassigned = await list('unassigned');
    expect(unassigned.items.map((r) => r.id)).toEqual([made.nobody]);
    expect(unassigned.items[0]!.waitingOn).toEqual(['SIGNATURE']);
    expect(overdue.items[0]!.waitingOn).toEqual([]);
    expectError(await call('get', '/tax-returns?queue=later', ownerA), 400, 'VALIDATION_FAILED');
  });

  it("changes a filed return's form and service only as its reviewer, or an Owner or Admin who approves", async () => {
    await inFirm('a', (tx) =>
      tx.taxReturn.update({ where: { id: ids.filed! }, data: { preparerUserId: staffA.id } }),
    );
    // The preparer (Staff, the client's assignee) may edit the return (a due date goes through), not its form once filed.
    ok(
      await call('patch', `/tax-returns/${ids.filed}/details`, staffA, { dueOn: '2025-04-15' }),
      TaxReturnDetail,
    );
    expectError(
      await call('patch', `/tax-returns/${ids.filed}/details`, staffA, { formType: '1040-SR' }),
      403,
      'FORBIDDEN',
    );
    // The older route keeps the same rule.
    expectError(
      await call('patch', `/tax-returns/${ids.filed}`, staffA, { formType: '1040-SR' }),
      403,
      'FORBIDDEN',
    );
    const changed = ok(
      await call('patch', `/tax-returns/${ids.filed}/details`, ownerA, { formType: '1040-SR' }),
      TaxReturnDetail,
    );
    expect(changed.formType).toBe('1040-SR');
    ok(
      await call('patch', `/tax-returns/${ids.filed}/details`, ownerA, { formType: '1040' }),
      TaxReturnDetail,
    );
  });

  it('locks a business return identity at its first recorded filing, whatever the workflow says', async () => {
    const id = await inFirm('a', async (tx) => {
      const r = await tx.taxReturn.create({
        data: {
          businessId: firms.a,
          clientId: ids.c2!,
          taxYear: 2045,
          filingType: 'BUSINESS',
          formType: '1120',
        },
      });
      await tx.taxReturnFiling.create({
        data: {
          businessId: firms.a,
          taxReturnId: r.id,
          jurisdiction: 'GA',
          filingMethod: 'PAPER',
          status: 'PAPER_FILED',
          paperFiledOn: new Date(),
        },
      });
      return r.id;
    });
    const detail = ok(await call('get', `/tax-returns/${id}`, ownerA), TaxReturnDetail);
    expect(detail.workflowStatus).toBe('IN_PREPARATION');
    expect(detail.businessIdentity?.correctable).toBe(false);
    expect(detail.amountRounding).toBe('EXACT');
    expectError(
      await call('put', `/tax-returns/${id}/business-identity`, ownerA, { name: 'Z (fake)' }),
      409,
      'RETURN_LOCKED',
    );
  });

  it('keeps a rejection staff-only by default: In Correction at once, In progress for the client', async () => {
    const id = await inFirm('a', async (tx) => {
      const r = await tx.taxReturn.create({
        data: {
          businessId: firms.a,
          clientId: ids.c1!,
          taxYear: 2023,
          filingType: 'INDIVIDUAL',
          formType: '1040',
          status: 'FILED',
          filedOn: new Date('2026-04-10T00:00:00Z'),
        },
      });
      const f = await tx.taxReturnFiling.create({
        // An e-file filing's status follows its attempts: the rejected attempt below sets it.
        data: { businessId: firms.a, taxReturnId: r.id, jurisdiction: 'US' },
      });
      await tx.taxReturnFilingAttempt.create({
        data: {
          businessId: firms.a,
          filingId: f.id,
          submissionId: `R3-${run}`,
          transmittedAt: new Date('2026-04-10T12:00:00Z'),
          ackStatus: 'REJECTED',
          acknowledgedAt: new Date('2026-04-11T12:00:00Z'),
          rejectingAgency: 'IRS',
          rejectCode: 'IND-031',
          correctiveAction: 'Fix the prior-year AGI',
          recordedByUserId: ownerA.id,
        },
      });
      return r.id;
    });
    const moved = ok(
      await call('post', `/tax-returns/${id}/status`, ownerA, { workflowStatus: 'REJECTED' }),
      TaxReturnDetail,
    );
    expect(moved).toMatchObject({ workflowStatus: 'IN_CORRECTION', status: 'IN_PROGRESS' });
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a, action: 'tax_return.status_changed', entityId: id },
        orderBy: { createdAt: 'asc' },
        select: { metadata: true },
      }),
    );
    expect(audit.map((a) => a.metadata)).toEqual([
      { from: 'TRANSMITTED', to: 'REJECTED', clientNotified: false },
      { from: 'REJECTED', to: 'IN_CORRECTION', clientNotified: false },
    ]);
  });
});
