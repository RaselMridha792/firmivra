// Templates M20: each use of a template is an Audit Log entry (`message_template.used`): the
// template, the version, the purpose and the record it went into, never the words. The firm's
// Audit Log names the template and links to it, under its own Templates view; another firm's log
// never shows it. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `m20-${key}-${run}@m20.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = 'ownerA' | 'staffA' | 'ownerB';
const firms = { a: { id: '', client: '' }, b: { id: '', client: '' } };
const WORDS = 'Fake secret-free words from an M20 template.';
let templateId = '';
let templateName = '';

let app: INestApplication;
let appOrigin = '';
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

const call = async (
  method: 'get' | 'post',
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
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const usedRows = (firm: 'a' | 'b') =>
  runInScope(db, { kind: 'business', businessId: firms[firm].id }, (tx) =>
    tx.auditLog.findMany({
      where: { businessId: firms[firm].id, action: 'message_template.used' },
      select: {
        actorUserId: true,
        entityType: true,
        entityId: true,
        metadata: true,
      },
    }),
  );

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          ...p,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          name: 'Fake M20 person',
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `m20-${key}-${run}`;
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
      const members: [string, 'OWNER' | 'STAFF'][] =
        key === 'a'
          ? [
              [people.ownerA.id, 'OWNER'],
              [people.staffA.id, 'STAFF'],
            ]
          : [[people.ownerB.id, 'OWNER']];
      for (const [userId, role] of members) {
        await tx.membership.create({
          data: { businessId: firms[key].id, userId, role, status: 'ACTIVE' },
        });
      }
      firms[key].client = (
        await tx.client.create({
          data: {
            businessId: firms[key].id,
            displayName: `Fake Client${key.toUpperCase()}`,
            email: `m20-client-${key}-${run}@m20.test`,
            assignedUserId: key === 'a' ? people.staffA.id : people.ownerB.id,
          },
          select: { id: true },
        })
      ).id;
      if (key === 'a') {
        await tx.clientAccount.create({
          data: {
            businessId: firms.a.id,
            userId: people.clientA.id,
            email: people.clientA.email,
            clientId: firms.a.client,
            status: 'ACTIVE',
          },
        });
      }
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

  templateName = `Fake M20 words ${run}`;
  const made = ok(
    await call('post', '/templates', 'ownerA', {
      kind: 'PORTAL_MESSAGE',
      name: templateName,
      status: 'ACTIVE',
      access: 'TEAM',
      body: `<p>${WORDS}</p>`,
    }),
    201,
  ) as { id: string };
  templateId = made.id;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('Templates M20: the Audit Log records each use of a template', () => {
  it('a message sent from a template writes one used entry: version, purpose, record, never the words', async () => {
    const draft = ok(
      await call('post', '/outbound-messages', 'staffA', {
        channel: 'PORTAL',
        subject: 'From a template (fake)',
        body: WORDS,
        clientIds: [firms.a.client],
        templateId,
      }),
      201,
    ) as { id: string; updatedAt: string };
    // A draft is not a use: nothing is recorded until it goes out.
    expect(await usedRows('a')).toEqual([]);
    ok(
      await call('post', `/outbound-messages/${draft.id}/send`, 'staffA', {
        version: draft.updatedAt,
      }),
    );
    const rows = await usedRows('a');
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      actorUserId: people.staffA.id,
      entityType: 'message_template',
      entityId: templateId,
      metadata: { version: 1, purpose: 'MESSAGE', usedFor: 'outbound_message' },
    });
    expect(JSON.stringify(row!.metadata)).not.toContain(WORDS);
  });

  it("the firm's Audit Log names the template, links it, and lists it under Templates", async () => {
    const page = ok(await call('get', '/audit-log?action=message_template.', 'ownerA')) as {
      items: {
        action: string;
        entity: { type: string; id: string; name: string | null; linked?: boolean };
      }[];
    };
    const used = page.items.filter((e) => e.action === 'message_template.used');
    expect(used).toHaveLength(1);
    expect(used[0]!.entity).toMatchObject({
      type: 'message_template',
      id: templateId,
      name: templateName,
      linked: true,
    });
    expect(page.items.every((e) => e.action.startsWith('message_template.'))).toBe(true);
    expect(page.items.map((e) => e.action)).toContain('message_template.created');
  });

  it("another firm's Audit Log never shows the use, and Staff cannot read the log", async () => {
    const other = ok(await call('get', '/audit-log?action=message_template.used', 'ownerB')) as {
      items: { entity: { id: string } }[];
    };
    expect(other.items.map((e) => e.entity.id)).not.toContain(templateId);
    expect(await usedRows('b')).toEqual([]);
    expect((await call('get', '/audit-log', 'staffA')).status).toBe(403);
  });
});
