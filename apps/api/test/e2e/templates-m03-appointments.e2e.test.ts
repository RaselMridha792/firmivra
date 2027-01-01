// Templates M03: an Appointment template's words in a cancel, a no-show and a change of time.
// The words reach the client's notice for that one action (a no-show's and a change's are never
// kept on the appointment); the template must be this firm's, active, of the Appointment kind and
// one the member may use, else 404 and nothing changes; each use is recorded on the appointment.
// Synthetic data only.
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
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const person = (key: string) => ({ id: randomUUID(), email: `m03-${key}-${run}@m03.test` });
const people = { ownerA: person('owner-a'), staffA: person('staff-a'), ownerB: person('owner-b') };
type Who = keyof typeof people;
const firms = { a: { id: '', client: '' }, b: { id: '', client: '' } };
const outbox: NotifyMessage[] = [];

let app: INestApplication;
let appOrigin = '';
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

const call = async (
  method: 'get' | 'post' | 'patch',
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

let slot = 0;
/** A scheduled appointment of the firm's client, `hours` from now (negative: started). */
const appointment = (firm: 'a' | 'b', hours: number) => {
  slot += 1;
  const at = Date.now() + hours * HOUR + slot * HOUR;
  const f = firms[firm];
  const staffUserId = firm === 'a' ? people.ownerA.id : people.ownerB.id;
  return runInScope(db, { kind: 'business', businessId: f.id }, async (tx) => {
    const a = await tx.appointment.create({
      data: {
        businessId: f.id,
        clientId: f.client,
        staffUserId,
        startsAt: new Date(at),
        endsAt: new Date(at + HOUR / 2),
        locationKind: 'PHONE',
      },
      select: { id: true },
    });
    return a.id;
  });
};
const template = async (body: object = {}, who: Who = 'ownerA') => {
  const res = await call('post', '/templates', who, {
    kind: 'APPOINTMENT',
    name: `Fake appointment words ${randomUUID().slice(0, 8)}`,
    status: 'ACTIVE',
    access: 'TEAM',
    body: '<p>Fake words from a template.</p>',
    ...body,
  });
  expectStatus(res, 201);
  return (res.body as { id: string }).id;
};
const usesOf = (firm: 'a' | 'b', templateId: string) =>
  runInScope(db, { kind: 'business', businessId: firms[firm].id }, (tx) =>
    tx.messageTemplateUse.findMany({
      where: { templateId },
      select: { entityType: true, entityId: true, usedByUserId: true, purpose: true },
    }),
  );
const statusOf = (id: string) =>
  runInScope(db, { kind: 'business', businessId: firms.a.id }, (tx) =>
    tx.appointment.findUniqueOrThrow({ where: { id }, select: { status: true, startsAt: true } }),
  );
const sentFor = (template: string) =>
  outbox.filter((m) => m.template === template && m.to === `m03-client-a-${run}@m03.test`);

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const p of Object.values(people)) {
      await tx.user.create({
        data: { ...p, cognitoSub: p.id, pool: 'STAFF', name: 'Fake M03 person' },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `m03-${key}-${run}`;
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
      const members =
        key === 'a'
          ? [
              [people.ownerA.id, 'OWNER'],
              [people.staffA.id, 'STAFF'],
            ]
          : [[people.ownerB.id, 'OWNER']];
      for (const [userId, role] of members) {
        await tx.membership.create({
          data: {
            businessId: firms[key].id,
            userId: userId!,
            role: role as 'OWNER' | 'STAFF',
            status: 'ACTIVE',
          },
        });
      }
      firms[key].client = (
        await tx.client.create({
          data: {
            businessId: firms[key].id,
            displayName: `Fake client ${key}`,
            email: `m03-client-${key}-${run}@m03.test`,
            // Staff reach their assigned clients' appointments.
            ...(key === 'a' ? { assignedUserId: people.staffA.id } : {}),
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({
      send: (message: NotifyMessage) => {
        outbox.push(message);
        return Promise.resolve();
      },
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app?.close();
  await db.$disconnect();
});

describe('M03: Appointment templates in a cancel, a no-show and a change', () => {
  it("a cancel's reason from a template is recorded on the appointment", async () => {
    const t = await template();
    const id = await appointment('a', 48);
    const res = await call('post', `/appointments/${id}/cancel`, 'staffA', {
      reason: 'Fake words from a template.',
      templateId: t,
    });
    expectStatus(res, 200);
    expect((await statusOf(id)).status).toBe('CANCELLED');
    expect(await usesOf('a', t)).toEqual([
      {
        entityType: 'appointment',
        entityId: id,
        usedByUserId: people.staffA.id,
        purpose: 'message',
      },
    ]);
  });

  it("a no-show's words reach the client's notice only, and the use is recorded", async () => {
    const t = await template();
    const id = await appointment('a', -100);
    const res = await call('post', `/appointments/${id}/no-show`, 'ownerA', {
      message: 'Fake: please book a new time.',
      templateId: t,
    });
    expectStatus(res, 200);
    expect((await statusOf(id)).status).toBe('NO_SHOW');
    const notice = sentFor('appointment.no-show').find(
      (m) => (m.data as { appointmentId?: string }).appointmentId === id,
    );
    expect((notice?.data as { message?: string }).message).toBe('Fake: please book a new time.');
    expect(await usesOf('a', t)).toHaveLength(1);
    // A no-show without a body still works, as before.
    expectStatus(
      await call('post', `/appointments/${await appointment('a', -100)}/no-show`, 'ownerA'),
      200,
    );
  });

  it("a new time's words reach the reschedule notice, and are not kept", async () => {
    const t = await template();
    const id = await appointment('a', 72);
    const record = await call('get', `/appointments/${id}/record`, 'ownerA');
    expectStatus(record, 200);
    const { version, startsAt, endsAt } = record.body as {
      version: string;
      startsAt: string;
      endsAt: string;
    };
    const res = await call('patch', `/appointments/${id}/details`, 'ownerA', {
      version,
      startsAt: new Date(Date.parse(startsAt) + HOUR).toISOString(),
      endsAt: new Date(Date.parse(endsAt) + HOUR).toISOString(),
      changeMessage: 'Fake: we moved it an hour later.',
      changeTemplateId: t,
      overrideConflicts: { reason: 'Fake test time outside working hours' },
    });
    expectStatus(res, 200);
    const notice = sentFor('appointment.changed').find(
      (m) => (m.data as { appointmentId?: string }).appointmentId === id,
    );
    expect(notice?.data).toMatchObject({
      noticeKind: 'RESCHEDULE',
      message: 'Fake: we moved it an hour later.',
    });
    expect(await usesOf('a', t)).toHaveLength(1);
    expect(
      JSON.stringify((await call('get', `/appointments/${id}/record`, 'ownerA')).body),
    ).not.toContain('we moved it an hour later');
  });

  it("a draft, another kind, a private one of another member, or another firm's is 404; nothing changes", async () => {
    const draft = await template({ status: 'DRAFT' });
    const email = await template({ kind: 'EMAIL', subject: 'Fake' });
    const privateOne = await template({ access: 'PRIVATE' });
    const theirs = await template({}, 'ownerB');
    const id = await appointment('a', 96);
    for (const templateId of [draft, email, privateOne, theirs, randomUUID()]) {
      const res = await call('post', `/appointments/${id}/cancel`, 'staffA', {
        reason: 'Fake reason.',
        templateId,
      });
      expect([res.status, (res.body as { error?: { code?: string } }).error?.code]).toEqual([
        404,
        'NOT_FOUND',
      ]);
    }
    expect((await statusOf(id)).status).toBe('SCHEDULED');
    const past = await appointment('a', -100);
    const res = await call('post', `/appointments/${past}/no-show`, 'staffA', {
      message: 'Fake.',
      templateId: theirs,
    });
    expect(res.status).toBe(404);
    expect((await statusOf(past)).status).toBe('SCHEDULED');
    // Another firm cannot use this firm's template on its own appointment either.
    const shared = await template();
    const bAppointment = await appointment('b', 48);
    const cross = await call('post', `/appointments/${bAppointment}/cancel`, 'ownerB', {
      reason: 'Fake.',
      templateId: shared,
    });
    expect(cross.status).toBe(404);
    expect(await usesOf('a', shared)).toHaveLength(0);
  });

  it('words kept on the appointment record each template once; an unusable one changes nothing', async () => {
    const words = await template();
    const agenda = await template();
    const id = await appointment('a', 120);
    const versionOf = async () =>
      ((await call('get', `/appointments/${id}/record`, 'ownerA')).body as { version: string })
        .version;
    const refused = await call('patch', `/appointments/${id}/details`, 'ownerA', {
      version: await versionOf(),
      confirmationMessage: 'Fake words.',
      usedTemplateIds: [words, await template({}, 'ownerB')],
    });
    expect(refused.status).toBe(404);
    expect(await usesOf('a', words)).toHaveLength(0);
    expectStatus(
      await call('patch', `/appointments/${id}/details`, 'ownerA', {
        version: await versionOf(),
        confirmationMessage: 'Fake words.',
        clientInstructions: 'Fake agenda.',
        usedTemplateIds: [words, agenda, words],
      }),
      200,
    );
    for (const t of [words, agenda]) {
      expect(await usesOf('a', t)).toEqual([
        {
          entityType: 'appointment',
          entityId: id,
          usedByUserId: people.ownerA.id,
          purpose: 'message',
        },
      ]);
    }
  });

  it('M14: a document request records the Document Request template its instructions came from', async () => {
    const businessId = firms.a.id;
    const serviceId = await runInScope(db, { kind: 'business', businessId }, async (tx) => {
      const service = await tx.service.create({
        data: { businessId, kind: 'BOOKKEEPING', name: `Fake service ${run}` },
        select: { id: true },
      });
      const engagement = await tx.engagement.create({
        data: {
          businessId,
          clientId: firms.a.client,
          serviceId: service.id,
          title: 'Fake engagement',
        },
        select: { id: true },
      });
      return engagement.id;
    });
    const ask = (title: string, messageTemplateId: string) =>
      call('post', `/clients/${firms.a.client}/document-requests`, 'ownerA', {
        serviceId,
        title,
        instructions: 'Fake instructions.',
        messageTemplateId,
      });
    const wrongKind = await template();
    const theirs = await template({ kind: 'DOCUMENT_REQUEST' }, 'ownerB');
    for (const id of [wrongKind, theirs]) expectStatus(await ask('Fake refused', id), 404);
    const t = await template({ kind: 'DOCUMENT_REQUEST' });
    const made = await ask('Fake statement', t);
    expectStatus(made, 200);
    expect(await usesOf('a', t)).toEqual([
      {
        entityType: 'document_request',
        entityId: (made.body as { id: string }).id,
        usedByUserId: people.ownerA.id,
        purpose: 'message',
      },
    ]);
    const left = await runInScope(db, { kind: 'business', businessId }, (tx) =>
      tx.documentRequest.count({ where: { title: 'Fake refused' } }),
    );
    expect(left).toBe(0);
  });

  it('words longer than 500 characters are refused', async () => {
    const id = await appointment('a', -100);
    const res = await call('post', `/appointments/${id}/no-show`, 'ownerA', {
      message: 'x'.repeat(501),
    });
    expect(res.status).toBe(400);
  });
});
