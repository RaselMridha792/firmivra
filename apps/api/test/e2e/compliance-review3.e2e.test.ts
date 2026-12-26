// End-to-end: Compliance & Deadlines Review 3 (firmivra-team #91, part 1). Each row's endpoints,
// who may use them, the audit rows they write, and that firm B never reaches firm A's records.
// Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import { ComplianceDeadline } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `cr3-${key}-${run}@cr3.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  /** Staff: reaches only client 1 (assigned to them). */
  staffA: person('staff-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = { email: string };
const ids = { firmA: '', firmB: '' };
const s = { c1: '', c2: '', b1: '' };

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => {
  viewers += 1;
  return `198.54.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
};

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
  method: 'get' | 'post' | 'patch' | 'put' | 'delete',
  path: string,
  who: Who | undefined,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

async function asOwner<T>(
  businessId: string,
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId }, work);
  } finally {
    await owner.$disconnect();
  }
}

const auditMetadata = (entityId: string, action: string, businessId = ids.firmA) =>
  asOwner(businessId, async (tx) =>
    (
      await tx.auditLog.findMany({ where: { entityId, action }, orderBy: { createdAt: 'asc' } })
    ).map((r) => r.metadata as Record<string, unknown>),
  );

const DAY = 86_400_000;
const today = () => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (n: number) => iso(new Date(today().getTime() + n * DAY));

let n = 0;
const name = (what: string) => `Fake ${what} ${run} ${(n += 1)}`;

const mkDeadline = async (body: object = {}, who: Who = people.ownerA) =>
  exact(
    ComplianceDeadline,
    await call('post', '/compliance/deadlines', who, {
      clientId: s.c1,
      name: name('deadline'),
      type: 'TAX_FILING',
      dueOn: plus(40),
      ...body,
    }),
    201,
  );
const act = async (id: string, action: string, body?: object, who: Who = people.ownerA) =>
  call('post', `/compliance/deadlines/${id}/${action}`, who, body);

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake review3 ${key}`,
        },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `cr3-${key.toLowerCase()}-${run}`;
      ids[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  const members = [
    [ids.firmA, people.ownerA.id, 'OWNER'],
    [ids.firmA, people.adminA.id, 'ADMIN'],
    [ids.firmA, people.staffA.id, 'STAFF'],
    [ids.firmB, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    const mk = (displayName: string, assignedUserId?: string) =>
      tx.client.create({
        data: { businessId: ids.firmA, displayName, accountType: 'BUSINESS', assignedUserId },
      });
    s.c1 = (await mk(`Fake Client One ${run}`, people.staffA.id)).id;
    s.c2 = (await mk(`Fake Client Two ${run}`)).id;
    await tx.clientAccount.create({
      data: {
        businessId: ids.firmA,
        clientId: s.c1,
        userId: people.clientA.id,
        email: people.clientA.email,
        status: 'ACTIVE',
        portalRole: 'PRIMARY',
      },
    });
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmB }, async (tx) => {
    s.b1 = (
      await tx.client.create({
        data: { businessId: ids.firmB, displayName: `Fake B ${run}`, accountType: 'BUSINESS' },
      })
    ).id;
  });
  await owner.$disconnect();

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app?.close();
});

describe('R06: reopen keeps the filing record and its entry shows the values', () => {
  it('writes the kept filed-on day and confirmation number; the deadline still shows them', async () => {
    const d = await mkDeadline();
    exact(
      ComplianceDeadline,
      await act(d.id, 'complete', { filedOn: plus(-2), confirmationNumber: 'FAKE-R06-77' }),
    );
    const reopened = exact(ComplianceDeadline, await act(d.id, 'reopen'));
    expect(reopened).toMatchObject({
      status: 'UPCOMING',
      filedOn: plus(-2),
      confirmationNumber: 'FAKE-R06-77',
    });
    const [row] = await auditMetadata(d.id, 'compliance.deadline.reopened');
    expect(row).toMatchObject({
      from: 'COMPLETED',
      to: 'UPCOMING',
      kept: ['filedOn', 'confirmationNumber'],
      retainedFiledOn: plus(-2),
      retainedConfirmationNumber: 'FAKE-R06-77',
    });
    // Firm B never reaches it.
    expectError(await act(d.id, 'reopen', undefined, people.ownerB), 404, 'NOT_FOUND');
  });
});
