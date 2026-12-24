// End-to-end: Staff Review 3 R05 and R06's columns (migration staff_photo_and_workload_switch)
// under the existing staff API. GET and PATCH /api/v1/business/staff/:id keep working: a new
// member has no photo and the workload switch off, a saved maximum turns the switch on, and
// clearing the maximum turns it off instead of failing the database rule. Firm B reaches none of
// firm A's members. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { StaffDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3wl-${key}-${run}@r3wl.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  staff2A: person('staff2-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const member = {} as Record<keyof typeof people, string>;

let app: INestApplication;
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const inFirmA = <T>(work: Parameters<typeof runInScope<T>>[2]) =>
  runInScope(db, { kind: 'business', businessId: firms.a }, work);

async function call(
  method: 'get' | 'patch',
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const { token } = await app.get(TokenService).signLocal(who.id, 'STAFF');
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response) => {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as unknown;
};
const detail = async (id: string) =>
  StaffDetail.parse(ok(await call('get', `/staff/${id}`, people.ownerA)));
const save = async (id: string, details: object) =>
  StaffDetail.parse(
    ok(
      await call('patch', `/staff/${id}`, people.ownerA, {
        version: (await detail(id)).version,
        details,
      }),
    ),
  );
const row = (id: string) =>
  inFirmA((tx) =>
    tx.staffProfile.findUnique({
      where: { businessId_membershipId: { businessId: firms.a, membershipId: id } },
      select: { maxWorkload: true, workloadLimitEnabled: true },
    }),
  );

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    await tx.user.createMany({
      data: Object.entries(people).map(([key, p]) => ({
        id: p.id,
        email: p.email,
        cognitoSub: p.id,
        pool: 'STAFF' as const,
        name: `Fake R3wl ${key}`,
      })),
    });
    for (const key of ['a', 'b'] as const) {
      const slug = `r3wl-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, key, role] of [
    ['a', 'ownerA', 'OWNER'],
    ['a', 'staffA', 'STAFF'],
    ['a', 'staff2A', 'STAFF'],
    ['b', 'ownerB', 'OWNER'],
  ] as const) {
    member[key] = (
      await runInScope(db, { kind: 'business', businessId: firms[firm] }, (tx) =>
        tx.membership.create({
          data: { businessId: firms[firm], userId: people[key].id, role, status: 'ACTIVE' },
          select: { id: true },
        }),
      )
    ).id;
  }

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
  await db.$disconnect();
});

describe('the staff API with the photo and workload switch columns', () => {
  it('reads a member with no photo, no maximum and the switch off', async () => {
    const d = await detail(member.staffA);
    expect(d.avatarUrl ?? null).toBeNull();
    expect(d.profile).toMatchObject({
      maxWorkload: null,
      workloadLimitEnabled: false,
      acceptsNewClients: true,
    });
    await expect(
      inFirmA((tx) =>
        tx.membership.findUniqueOrThrow({
          where: { id: member.staffA },
          select: { photoKey: true },
        }),
      ),
    ).resolves.toEqual({ photoKey: null });
  });

  it('turns the switch on with a saved maximum, and keeps it through other changes', async () => {
    const saved = await save(member.staffA, { maxWorkload: 40 });
    expect(saved.profile).toMatchObject({ maxWorkload: 40, workloadLimitEnabled: true });
    expect(await row(member.staffA)).toEqual({ maxWorkload: 40, workloadLimitEnabled: true });

    const other = await save(member.staffA, { office: `North ${run}`, acceptsNewClients: false });
    expect(other.profile).toMatchObject({
      office: `North ${run}`,
      maxWorkload: 40,
      workloadLimitEnabled: true,
      acceptsNewClients: false,
    });
    const changed = await save(member.staffA, { maxWorkload: 25 });
    expect(changed.profile).toMatchObject({ maxWorkload: 25, workloadLimitEnabled: true });
  });

  it('turns the switch off when the maximum is cleared', async () => {
    const cleared = await save(member.staffA, { maxWorkload: null });
    expect(cleared.profile).toMatchObject({ maxWorkload: null, workloadLimitEnabled: false });
    expect(await row(member.staffA)).toEqual({ maxWorkload: null, workloadLimitEnabled: false });
  });

  it('clears the maximum of a member the migration switched on', async () => {
    // The shape the backfill leaves: a saved maximum with the switch on.
    await inFirmA((tx) =>
      tx.staffProfile.create({
        data: {
          businessId: firms.a,
          membershipId: member.staff2A,
          maxWorkload: 30,
          workloadLimitEnabled: true,
        },
      }),
    );
    expect((await detail(member.staff2A)).profile).toMatchObject({
      maxWorkload: 30,
      workloadLimitEnabled: true,
    });
    const cleared = await save(member.staff2A, { maxWorkload: null });
    expect(cleared.profile).toMatchObject({ maxWorkload: null, workloadLimitEnabled: false });
  });

  it("firm B reads and changes none of firm A's members", async () => {
    await save(member.staffA, { maxWorkload: 12 });
    const read = await call('get', `/staff/${member.staffA}`, people.ownerB, undefined, 'b');
    expect(read.status).toBe(404);
    const write = await call(
      'patch',
      `/staff/${member.staffA}`,
      people.ownerB,
      { version: 'x', details: { maxWorkload: null } },
      'b',
    );
    expect(write.status).toBe(404);
    expect(await row(member.staffA)).toEqual({ maxWorkload: 12, workloadLimitEnabled: true });
  });
});
