// End-to-end: Tax Planning Review 3 R02 database table (migration tax_plan_layouts). A plan with a
// saved working-copy layout and a layout frozen with a kept version reads, finalizes, shows its
// versions and their PDF, duplicates, archives and restores: finalizing again freezes a copy of the
// working copy with the new version, and nothing changes the layouts already there. Another firm
// reaches neither the plan nor its layouts. Saving a layout is in tax-plan-layout-editing.
// Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { PlanVersionDetail, PlanVersionList, TaxPlanDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t76l-${key}-${run}@t76l.test` });
const people = { ownerA: person('owner-a'), ownerB: person('owner-b') };
type Who = (typeof people)[keyof typeof people];
const { ownerA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
let clientId = '';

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
/** As the API connects (the app role, under row-level security), in one firm. */
async function asApp<T>(firm: 'a' | 'b', work: Parameters<typeof runInScope<T>>[2]): Promise<T> {
  const client = createPrismaClient(fx.appUrl, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(client, { kind: 'business', businessId: firms[firm] }, work);
  } finally {
    await client.$disconnect();
  }
}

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

async function call(
  method: 'get' | 'post' | 'patch',
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const plan = async (id: string) =>
  TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, ownerA)));
const withEtag = async (id: string, body: object = {}) => ({
  ...body,
  etag: (await plan(id)).etag,
});

const WORKING = {
  v: 1,
  logo: 'center',
  margins: 'wide',
  texts: { title: 'Our plan for you (fake)' },
  boxes: [],
  pictures: [],
};
const KEPT = { ...WORKING, logo: 'right', margins: 'narrow' };
const layoutsOf = (planId: string) =>
  inFirm('a', (tx) =>
    tx.taxPlanLayout.findMany({
      where: { planId },
      select: { version: true, content: true, updatedByUserId: true },
      orderBy: { createdAt: 'asc' },
    }),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `t76l-${key}-${run}`;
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
  await inFirm('a', async (tx) => {
    await tx.businessSettings.create({
      data: { businessId: firms.a, timezone: 'America/New_York' },
    });
    clientId = (
      await tx.client.create({
        data: { businessId: firms.a, displayName: 'Jamie Sample (fake)' },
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

describe('a plan with saved layouts', () => {
  it('keeps the saved layouts and freezes the working copy with each new version', async () => {
    const created = TaxPlanDetail.parse(
      ok(
        await call('post', '/plans', ownerA, {
          clientId,
          planYear: 2026,
          name: `Layout plan ${run}`,
          filingStatus: 'SINGLE',
        }),
        201,
      ),
    );
    ok(
      await call('post', `/plans/${created.id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: `Strategy ${run}`,
        category: 'DEDUCTIONS',
      }),
      201,
    );
    const finalized = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${created.id}/finalize`, ownerA, await withEtag(created.id))),
    );
    const kept = finalized.workflow.finalizedVersion;
    expect(kept).toBe(1);
    await inFirm('a', async (tx) => {
      for (const [version, content] of [
        [null, WORKING],
        [kept, KEPT],
      ] as const)
        await tx.taxPlanLayout.create({
          data: {
            businessId: firms.a,
            planId: created.id,
            version,
            content,
            updatedByUserId: ownerA.id,
          },
        });
    });

    // Reads, revises, changes, keeps another version, and shows the versions and their PDF.
    expect((await plan(created.id)).name).toBe(`Layout plan ${run}`);
    ok(
      await call(
        'post',
        `/plans/${created.id}/revise`,
        ownerA,
        await withEtag(created.id, { reason: 'The client asked for a change (fake)' }),
      ),
    );
    ok(
      await call(
        'patch',
        `/plans/${created.id}`,
        ownerA,
        await withEtag(created.id, { clientNotes: 'A note for the client (fake).' }),
      ),
    );
    const again = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${created.id}/finalize`, ownerA, await withEtag(created.id))),
    );
    expect(again.workflow.finalizedVersion).toBe(2);
    const versions = PlanVersionList.parse(
      ok(await call('get', `/plans/${created.id}/versions`, ownerA)),
    );
    expect(versions.items.map((v) => v.version).sort()).toEqual([1, 2]);
    expect(
      PlanVersionDetail.parse(ok(await call('get', `/plans/${created.id}/versions/1`, ownerA)))
        .version,
    ).toBe(1);
    const pdf = await call('get', `/plans/${created.id}/versions/1/pdf`, ownerA);
    expect([pdf.status, pdf.headers['content-type']]).toEqual([200, 'application/pdf']);

    // Duplicate, archive and restore.
    ok(await call('post', `/plans/${created.id}/duplicate`, ownerA, {}), 201);
    ok(await call('post', `/plans/${created.id}/archive`, ownerA, {}));
    ok(await call('post', `/plans/${created.id}/restore`, ownerA, {}));

    await expect(layoutsOf(created.id)).resolves.toEqual([
      { version: null, content: WORKING, updatedByUserId: ownerA.id },
      { version: 1, content: KEPT, updatedByUserId: ownerA.id },
      { version: 2, content: WORKING, updatedByUserId: ownerA.id },
    ]);

    // Another firm reaches neither the plan nor its layouts (as the API connects); firm A does.
    const theirs = await call('get', `/plans/${created.id}`, ownerB, undefined, 'b');
    expect([theirs.status, codeOf(theirs)]).toEqual([404, 'NOT_FOUND']);
    await expect(
      asApp('b', (tx) => tx.taxPlanLayout.findMany({ where: { planId: created.id } })),
    ).resolves.toEqual([]);
    await expect(
      asApp('a', (tx) => tx.taxPlanLayout.count({ where: { planId: created.id } })),
    ).resolves.toBe(3);
  });
});
