// Templates M19: the permission grid decides who sees, uses and changes templates. A role whose
// grid gives Templates view only (Manager and Tax Preparer by default) uses a template where it
// works (the pickers' preview, with sample or a client's values) and marks favorites, but never
// saves, edits or archives one; a role without Templates (Bookkeeper) is refused; another firm's
// template is 404. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { MembershipRole } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `m19-${key}-${run}@m19.test` });
const people = {
  ownerA: person('owner-a'),
  managerA: person('manager-a'),
  preparerA: person('preparer-a'),
  bookkeeperA: person('bookkeeper-a'),
  ownerB: person('owner-b'),
};
type Who = keyof typeof people;
const ROLE: Record<Who, MembershipRole> = {
  ownerA: 'OWNER',
  managerA: 'MANAGER',
  preparerA: 'TAX_PREPARER',
  bookkeeperA: 'BOOKKEEPER',
  ownerB: 'OWNER',
};
const firms = { a: { id: '', client: '' }, b: { id: '', client: '' } };
let templateId = '';

let app: INestApplication;
let appOrigin = '';
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

const call = async (
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  path: string,
  who: Who,
  body?: object,
): Promise<Response> => {
  const { token } = await app.get(TokenService).signLocal(people[who].id, 'STAFF');
  const firm = who === 'ownerB' ? firms.b : firms.a;
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firm.id)
    .set('authorization', `Bearer ${token}`)
    .set('origin', appOrigin);
  return body ? req.send(body) : req;
};
const expectStatus = (res: Response, status: number) =>
  expect(res.status, JSON.stringify(res.body)).toBe(status);
const stored = () =>
  runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
    tx.messageTemplate.findUniqueOrThrow({
      where: { id: templateId },
      select: { name: true, status: true, archivedAt: true },
    }),
  );

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const p of Object.values(people)) {
      await tx.user.create({
        data: { ...p, cognitoSub: p.id, pool: 'STAFF', name: 'Fake M19 person' },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `m19-${key}-${run}`;
      firms[key].id = (
        await tx.business.create({
          data: { slug, name: `Fake firm ${key}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const key of ['a', 'b'] as const) {
    await runInScope(db, { kind: 'business', businessId: firms[key].id }, async (tx) => {
      for (const who of Object.keys(people) as Who[]) {
        if ((who === 'ownerB') !== (key === 'b')) continue;
        await tx.membership.create({
          data: {
            businessId: firms[key].id,
            userId: people[who].id,
            role: ROLE[who],
            status: 'ACTIVE',
          },
        });
      }
      firms[key].client = (
        await tx.client.create({
          data: {
            businessId: firms[key].id,
            displayName: `Fake Client${key.toUpperCase()}`,
            email: `m19-client-${key}-${run}@m19.test`,
            assignedUserId: key === 'a' ? people.managerA.id : people.ownerB.id,
          },
          select: { id: true },
        })
      ).id;
    });
  }

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  appOrigin = new URL(env.APP_BASE_URL).origin;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  const made = await call('post', '/templates', 'ownerA', {
    kind: 'PORTAL_MESSAGE',
    name: `Fake shared words ${run}`,
    status: 'ACTIVE',
    access: 'TEAM',
    body: '<p>Hello [Client First Name], fake words from a template.</p>',
  });
  expectStatus(made, 201);
  templateId = (made.body as { id: string }).id;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('Templates M19: the grid controls who sees, uses and changes templates', () => {
  it('a view-only role (Manager, Tax Preparer) lists, uses and favorites a team template', async () => {
    for (const who of ['managerA', 'preparerA'] as const) {
      const list = await call('get', '/templates?kind=PORTAL_MESSAGE', who);
      expectStatus(list, 200);
      expect((list.body as { items: { id: string }[] }).items.map((t) => t.id)).toContain(
        templateId,
      );
      const sample = await call('post', `/templates/${templateId}/preview`, who, {});
      expectStatus(sample, 200);
      expectStatus(await call('put', `/templates/${templateId}/favorite`, who), 200);
      expectStatus(await call('delete', `/templates/${templateId}/favorite`, who), 200);
    }
    // The Manager's own client: the client's values fill the words.
    const live = await call('post', `/templates/${templateId}/preview`, 'managerA', {
      clientId: firms.a.client,
    });
    expectStatus(live, 200);
    expect(JSON.stringify(live.body)).toContain('Hello Fake');
  });

  it('a view-only role never saves, edits or archives a template', async () => {
    const before = await stored();
    expectStatus(
      await call('post', '/templates', 'managerA', {
        kind: 'PORTAL_MESSAGE',
        name: `Fake manager words ${run}`,
        status: 'ACTIVE',
        access: 'TEAM',
        body: '<p>Fake.</p>',
      }),
      403,
    );
    expectStatus(
      await call('patch', `/templates/${templateId}`, 'managerA', { name: 'Fake renamed' }),
      403,
    );
    expectStatus(await call('post', `/templates/${templateId}/archive`, 'preparerA', {}), 403);
    expect(await stored()).toEqual(before);
  });

  it('a role without Templates in its grid (Bookkeeper) can neither see nor use one', async () => {
    expectStatus(await call('get', '/templates', 'bookkeeperA'), 403);
    expectStatus(await call('post', `/templates/${templateId}/preview`, 'bookkeeperA', {}), 403);
    expectStatus(await call('put', `/templates/${templateId}/favorite`, 'bookkeeperA'), 403);
  });

  it("another firm's template is 404 to preview or favorite", async () => {
    expectStatus(await call('post', `/templates/${templateId}/preview`, 'ownerB', {}), 404);
    expectStatus(await call('put', `/templates/${templateId}/favorite`, 'ownerB'), 404);
  });
});
