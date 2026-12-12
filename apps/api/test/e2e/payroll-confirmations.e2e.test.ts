// End-to-end: Payroll Review 3 Flow-N3, the client's pay-period confirmation (contract in
// packages/types/src/payroll/confirmations.ts). The firm asks on a run; it is Awaiting until a
// client login answers No Changes or Submit Changes in the portal; the answer is final and keeps
// who answered and when. A Spouse login reads only; another client's, another firm's or an
// unassigned Staff member's is 404. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { z } from 'zod';
import { MyPayrollConfirmation, PayrollPeriodConfirmation } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

// Strict copies, so a leaked field (the requesting staff member in the portal) fails.
const Mine = z.strictObject(MyPayrollConfirmation.shape);
const MyList = z.strictObject({ items: z.array(Mine) });
const FirmOne = z.strictObject({
  confirmation: z.strictObject(PayrollPeriodConfirmation.shape).nullable(),
  mode: z.enum(['FIRM', 'EMPLOYER']).optional(),
});

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `n3-${key}-${run}@r3.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  clientA: person('client-a'),
  spouseA: person('spouse-a'),
  authorizedA: person('authorized-a'),
  clientA2: person('client-a2'),
  ownerB: person('owner-b'),
  clientB: person('client-b'),
};
type Who = (typeof people)[keyof typeof people];
const { ownerA, staffA, clientA, spouseA, authorizedA, clientA2, ownerB, clientB } = people;
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
/** Runs: c1's ready, in-progress and completed ones, c2's, and firm B's. */
const runs = {} as Record<'ready' | 'working' | 'done' | 'c2' | 'b', string>;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.68.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
  asOwner({ kind: 'business', businessId: firms[firm].id }, work);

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

/** A firm call on a run's confirmation. */
async function firm(
  method: 'get' | 'post',
  runId: string,
  who: Who = ownerA,
  at: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/payroll/runs/${runId}/confirmation`)
    .set('x-business-id', firms[at].id)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return method === 'post' ? req.send({}) : req;
}

/** A portal call under /api/v1/portal/{slug}/me/payroll-confirmations. */
async function portal(
  method: 'get' | 'post',
  path: string,
  who: Who,
  body?: object,
  at: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/portal/${firms[at].slug}/me/payroll-confirmations${path}`)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const asked = async (runId: string, who: Who = ownerA, at: 'a' | 'b' = 'a') =>
  FirmOne.parse(ok(await firm('post', runId, who, at))).confirmation!;
const seen = async (runId: string, who: Who = ownerA) =>
  FirmOne.parse(ok(await firm('get', runId, who))).confirmation;
const mine = async (who: Who, at: 'a' | 'b' = 'a') =>
  MyList.parse(ok(await portal('get', '', who, undefined, at))).items;

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people))
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: /client|spouse|authorized/i.test(key) ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake N3 ${key}`,
        },
      });
    for (const key of ['a', 'b'] as const) {
      const slug = `n3-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  for (const [at, who, role] of [
    ['a', ownerA, 'OWNER'],
    ['a', staffA, 'STAFF'],
    ['b', ownerB, 'OWNER'],
  ] as const)
    await inFirm(at, (tx) =>
      tx.membership.create({
        data: { businessId: firms[at].id, userId: who.id, role, status: 'ACTIVE' },
      }),
    );
  let month = 0;
  for (const at of ['a', 'b'] as const)
    await inFirm(at, async (tx) => {
      const businessId = firms[at].id;
      const serviceId = (
        await tx.service.create({
          data: { businessId, kind: 'PAYROLL', name: `Fake payroll ${run}`, status: 'ACTIVE' },
        })
      ).id;
      const login = (who: Who, clientId: string, portalRole: 'PRIMARY' | 'SPOUSE' | 'AUTHORIZED') =>
        tx.clientAccount.create({
          data: {
            businessId,
            userId: who.id,
            email: who.email,
            clientId,
            portalRole,
            status: 'ACTIVE',
          },
        });
      /** A payroll client for a new client; its runs, one per month from 2031. */
      const payroll = async (name: string) => {
        const clientId = (
          await tx.client.create({ data: { businessId, displayName: `${name} ${run}` } })
        ).id;
        const engagement = await tx.engagement.create({
          data: { businessId, clientId, serviceId, title: 'Fake payroll' },
        });
        const pc = await tx.payrollClient.create({
          data: {
            businessId,
            clientId,
            engagementId: engagement.id,
            status: 'ON_TRACK',
            frequency: 'SEMI_MONTHLY',
            providerKey: 'gusto',
          },
        });
        const newRun = async (status: 'IN_PROGRESS' | 'READY_FOR_REVIEW' | 'COMPLETED') => {
          month += 1;
          const m = String((month % 12) + 1).padStart(2, '0');
          const y = 2031 + Math.floor(month / 12);
          const stamp = new Date(`${y}-${m}-20T00:00:00.000Z`);
          return (
            await tx.payrollRun.create({
              data: {
                businessId,
                payrollClientId: pc.id,
                periodStart: new Date(`${y}-${m}-01T00:00:00.000Z`),
                periodEnd: new Date(`${y}-${m}-15T00:00:00.000Z`),
                payDate: new Date(`${y}-${m}-19T00:00:00.000Z`),
                frequency: 'SEMI_MONTHLY',
                status,
                ...(status === 'IN_PROGRESS' ? {} : { readyAt: stamp }),
                ...(status === 'COMPLETED'
                  ? {
                      approvedAt: stamp,
                      approvedByUserId: at === 'a' ? ownerA.id : ownerB.id,
                      submittedAt: stamp,
                      submittedByUserId: at === 'a' ? ownerA.id : ownerB.id,
                      completedAt: stamp,
                    }
                  : {}),
              },
            })
          ).id;
        };
        return { clientId, newRun };
      };
      if (at === 'a') {
        const c1 = await payroll('Fake Willow Bakery');
        runs.ready = await c1.newRun('READY_FOR_REVIEW');
        runs.working = await c1.newRun('IN_PROGRESS');
        runs.done = await c1.newRun('COMPLETED');
        await login(clientA, c1.clientId, 'PRIMARY');
        await login(spouseA, c1.clientId, 'SPOUSE');
        await login(authorizedA, c1.clientId, 'AUTHORIZED');
        const c2 = await payroll('Fake Turner Group');
        runs.c2 = await c2.newRun('READY_FOR_REVIEW');
        await login(clientA2, c2.clientId, 'PRIMARY');
      } else {
        const cB = await payroll('Fake Other Firm Client');
        runs.b = await cB.newRun('READY_FOR_REVIEW');
        await login(clientB, cB.clientId, 'PRIMARY');
      }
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

describe('Flow-N3: the client confirms each pay period', () => {
  let readyId: string;

  it('the firm asks once per run; Awaiting until the client answers', async () => {
    expect(await seen(runs.ready)).toBeNull();
    const made = await asked(runs.ready);
    readyId = made.id;
    expect(made).toMatchObject({
      runId: runs.ready,
      status: 'AWAITING',
      respondedAt: null,
      respondedByName: null,
      changesNote: null,
      periodStart: expect.stringMatching(/^2031-/) as string,
      requestedBy: { userId: ownerA.id },
    });
    expectError(await firm('post', runs.ready), 409, 'CONFIRMATION_EXISTS');
    // A completed run has nothing left to confirm.
    expectError(await firm('post', runs.done), 409, 'RUN_STATE');
    // Silence is never an answer: it stays Awaiting.
    expect((await seen(runs.ready))?.status).toBe('AWAITING');
  });

  it("is 404 for an unassigned Staff member and another firm's owner", async () => {
    expectError(await firm('get', runs.ready, staffA), 404, 'NOT_FOUND');
    expectError(await firm('post', runs.working, staffA), 404, 'NOT_FOUND');
    expectError(await firm('get', runs.ready, ownerB, 'b'), 404, 'NOT_FOUND');
    expectError(await firm('post', runs.ready, ownerB, 'b'), 404, 'NOT_FOUND');
  });

  it('every login of the client reads it; the Spouse login cannot answer; no one else sees it', async () => {
    const primary = await mine(clientA);
    expect(primary.map((c) => [c.id, c.status, c.canAnswer])).toEqual([
      [readyId, 'AWAITING', true],
    ]);
    expect(primary[0]!.clientName).toContain('Fake Willow Bakery');
    expect((await mine(authorizedA)).map((c) => c.canAnswer)).toEqual([true]);
    expect((await mine(spouseA)).map((c) => c.canAnswer)).toEqual([false]);
    expect(await mine(clientA2)).toEqual([]);
    await asked(runs.b, ownerB, 'b');
    expect((await mine(clientB, 'b')).map((c) => c.runId)).toEqual([runs.b]);
    // Firm B's client never sees firm A's, and firm A's client never firm B's.
    expect((await mine(clientA)).map((c) => c.runId)).not.toContain(runs.b);
  });

  it('an Authorized contact answers No Changes: final, with who and when', async () => {
    expectError(
      await portal('post', `/${readyId}`, spouseA, { answer: 'NO_CHANGES' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await portal('post', `/${readyId}`, clientA2, { answer: 'NO_CHANGES' }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await portal('post', `/${readyId}`, clientB, { answer: 'NO_CHANGES' }, 'b'),
      404,
      'NOT_FOUND',
    );
    // Submit Changes says what changed.
    expectError(
      await portal('post', `/${readyId}`, clientA, { answer: 'CHANGES_SUBMITTED' }),
      400,
      'VALIDATION_FAILED',
    );
    const answered = Mine.parse(
      ok(await portal('post', `/${readyId}`, authorizedA, { answer: 'NO_CHANGES' })),
    );
    expect(answered).toMatchObject({
      status: 'NO_CHANGES',
      respondedByName: 'Fake N3 authorizedA',
      changesNote: null,
      canAnswer: false,
    });
    expect(answered.respondedAt).not.toBeNull();
    expectError(
      await portal('post', `/${readyId}`, clientA, {
        answer: 'CHANGES_SUBMITTED',
        note: 'Fake late change',
      }),
      409,
      'ALREADY_ANSWERED',
    );
    expect(await seen(runs.ready)).toMatchObject({
      status: 'NO_CHANGES',
      respondedByName: 'Fake N3 authorizedA',
    });
  });

  it('the Primary login submits changes; the firm reads them; the audit keeps no note', async () => {
    const made = await asked(runs.working);
    // Awaiting comes first in the portal list.
    expect((await mine(clientA)).map((c) => c.id)).toEqual([made.id, readyId]);
    const note = `Fake: Ana worked 6 extra hours ${run}`;
    const answered = Mine.parse(
      ok(await portal('post', `/${made.id}`, clientA, { answer: 'CHANGES_SUBMITTED', note })),
    );
    expect(answered).toMatchObject({
      status: 'CHANGES_SUBMITTED',
      changesNote: note,
      respondedByName: 'Fake N3 clientA',
    });
    expect(await seen(runs.working)).toMatchObject({
      status: 'CHANGES_SUBMITTED',
      changesNote: note,
    });
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: {
          businessId: firms.a.id,
          action: 'payroll.confirmation.answered',
          entityId: made.id,
        },
        select: { metadata: true },
      }),
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit[0]!.metadata)).not.toContain('Fake: Ana');
    expect(audit[0]!.metadata).toMatchObject({ answer: 'CHANGES_SUBMITTED' });
  });
  it('Employer mode: the team answers on the run, final; Firm mode refuses that', async () => {
    const answer = (runId: string, body: object, who: Who = ownerA) =>
      tokenFor(who.email).then((t) =>
        request(app.getHttpServer())
          .post(`/api/v1/business/payroll/runs/${runId}/confirmation/answer`)
          .set('x-business-id', firms.a.id)
          .set('x-forwarded-for', viewer())
          .set('authorization', `Bearer ${t}`)
          .send(body),
      );
    // Firm mode (the default): only the client answers.
    expectError(await answer(runs.c2, { answer: 'NO_CHANGES' }), 409, 'NOT_EMPLOYER_MODE');
    expect(FirmOne.parse(ok(await firm('get', runs.c2))).mode).toBe('FIRM');
    await inFirm('a', (tx) =>
      tx.payrollSettings.upsert({
        where: { businessId: firms.a.id },
        create: { businessId: firms.a.id, mode: 'EMPLOYER' },
        update: { mode: 'EMPLOYER' },
      }),
    );
    try {
      expect(FirmOne.parse(ok(await firm('get', runs.c2))).mode).toBe('EMPLOYER');
      const done = FirmOne.parse(
        ok(await answer(runs.c2, { answer: 'CHANGES_SUBMITTED', note: `Fake: new hire ${run}` })),
      ).confirmation!;
      expect(done).toMatchObject({
        status: 'CHANGES_SUBMITTED',
        changesNote: `Fake: new hire ${run}`,
        respondedByName: 'Fake N3 ownerA (internal)',
        requestedBy: { userId: ownerA.id },
      });
      expect(done.respondedAt).not.toBeNull();
      // Final.
      expectError(await answer(runs.c2, { answer: 'NO_CHANGES' }), 409, 'ALREADY_ANSWERED');
      // A completed run has nothing left to confirm.
      expectError(await answer(runs.done, { answer: 'NO_CHANGES' }), 409, 'RUN_STATE');
    } finally {
      await inFirm('a', (tx) =>
        tx.payrollSettings.update({ where: { businessId: firms.a.id }, data: { mode: 'FIRM' } }),
      );
    }
  });

  it('a removed payroll asks no more: its periods leave the portal and cannot be answered', async () => {
    // A run of its own on the same payroll (the others are answered by now).
    const later = await inFirm('a', async (tx) => {
      const r = await tx.payrollRun.findFirstOrThrow({ where: { id: runs.working } });
      return (
        await tx.payrollRun.create({
          data: {
            businessId: r.businessId,
            payrollClientId: r.payrollClientId,
            periodStart: new Date('2035-01-01T00:00:00.000Z'),
            periodEnd: new Date('2035-01-15T00:00:00.000Z'),
            payDate: new Date('2035-01-19T00:00:00.000Z'),
            frequency: 'SEMI_MONTHLY',
            status: 'IN_PROGRESS',
          },
        })
      ).id;
    });
    const open = await asked(later);
    expect((await mine(clientA)).map((c) => c.id)).toContain(open.id);
    await inFirm('a', (tx) =>
      tx.payrollClient.updateMany({
        where: { businessId: firms.a.id, runs: { some: { id: later } } },
        data: { status: 'ARCHIVED', archivedAt: new Date() },
      }),
    );
    expect((await mine(clientA)).map((c) => c.id)).not.toContain(open.id);
    expectError(
      await portal('post', `/${open.id}`, clientA, { answer: 'NO_CHANGES' }),
      404,
      'NOT_FOUND',
    );
    // The firm still reads it on the run, Awaiting.
    expect((await seen(later))?.status).toBe('AWAITING');
  });
});
