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
import { noticeWords } from '../../src/appointments/notice-words.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { Notifier } from '../../src/notifications/notifier.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const HOUR = 3_600_000;
const person = (key: string) => ({ id: randomUUID(), email: `m03-${key}-${run}@m03.test` });
const people = { ownerA: person('owner-a'), staffA: person('staff-a'), ownerB: person('owner-b') };
type Who = keyof typeof people;
const firms = { a: { id: '', client: '' }, b: { id: '', client: '' } };
const outbox: NotifyMessage[] = [];
/** True while the mail service is down: each email is refused. */
let mailDown = false;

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
/** `over`: another client or staff member, set when it is made (the client can never change). */
const appointment = (
  firm: 'a' | 'b',
  hours: number,
  over: { clientId?: string; staffUserId?: string } = {},
) => {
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
        ...over,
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
        return mailDown ? Promise.reject(new Error('Fake: mail is down')) : Promise.resolve();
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

describe('M03: words that go out later, for other visits or to other attendees', () => {
  const inA = <T>(fn: Parameters<typeof runInScope<T>>[2]) =>
    runInScope(db, { kind: 'business', businessId: firms.a.id }, fn);
  const dayOf = (at: Date) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(at);
  /** A client of firm A with a portal login, assigned to its Owner (not to the Staff member). */
  const portalClient = async (name: string) => {
    const user = { id: randomUUID(), email: `m03-${randomUUID().slice(0, 8)}@m03.test` };
    await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.user.create({ data: { ...user, cognitoSub: user.id, pool: 'CLIENT', name } }),
    );
    return inA(async (tx) => {
      const { id } = await tx.client.create({
        data: {
          businessId: firms.a.id,
          displayName: name,
          email: user.email,
          assignedUserId: people.ownerA.id,
        },
        select: { id: true },
      });
      await tx.clientAccount.create({
        data: {
          businessId: firms.a.id,
          userId: user.id,
          clientId: id,
          email: user.email,
          status: 'ACTIVE',
        },
      });
      return { id, email: user.email, userId: user.id };
    });
  };
  const move = async (id: string, hours: number, body: object = {}) => {
    const record = await call('get', `/appointments/${id}/record`, 'ownerA');
    expectStatus(record, 200);
    const r = record.body as { version: string; startsAt: string; endsAt: string };
    expectStatus(
      await call('patch', `/appointments/${id}/details`, 'ownerA', {
        version: r.version,
        startsAt: new Date(Date.parse(r.startsAt) + hours * HOUR).toISOString(),
        endsAt: new Date(Date.parse(r.endsAt) + hours * HOUR).toISOString(),
        overrideConflicts: { reason: 'Fake test time outside working hours' },
        ...body,
      }),
      200,
    );
  };
  /** A notice of this appointment; a cancellation's email names no id, and each person gets one. */
  const noticeOf = (template: string, to: string, id: string) => {
    const sent = outbox.filter((m) => m.template === template && m.to === to);
    return (sent as { data: Record<string, unknown> }[]).find(
      (m) => m.data['appointmentId'] === id || template === 'appointment.cancelled',
    )?.data;
  };

  it("a reminder note's appointment fields are filled when it is sent, from the time as it is then", async () => {
    const id = await appointment('a', 200);
    const notes = {
      EMAIL: 'See you on [Appointment Date] at [Appointment Time]. Bring [two copies].',
      SMS: 'Fake plain note, January 12.',
      PORTAL: 'We meet at [Appointment Location/Link].',
    };
    await inA((tx) =>
      tx.appointmentReminder.createMany({
        data: Object.entries(notes).map(([channel, note]) => ({
          businessId: firms.a.id,
          appointmentId: id,
          channel: channel as 'EMAIL',
          offsetMinutes: 1440,
          note,
        })),
      }),
    );
    const old = (await statusOf(id)).startsAt;
    await move(id, 72);
    const { startsAt } = await statusOf(id);
    expect(dayOf(startsAt)).not.toBe(dayOf(old));
    const due = new Date(startsAt.getTime() - 24 * HOUR);
    const words = (channel: 'EMAIL' | 'SMS' | 'PORTAL', attendee = false) =>
      inA((tx) =>
        noticeWords(tx, firms.a.id, id, 'appointment.reminder', due, channel, attendee),
      ).then((w) => w.message);
    const time = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hour: 'numeric',
      minute: '2-digit',
    }).format(startsAt);
    expect(await words('EMAIL')).toBe(
      `See you on ${dayOf(startsAt)} at ${time}. Bring [two copies].`,
    );
    // A note already kept as plain text goes out as it is.
    expect(await words('SMS')).toBe('Fake plain note, January 12.');
    // No place on the appointment: the standard reminder, never the field itself.
    expect(await words('PORTAL')).toBeNull();
    // Written for the appointment's own client: another attendee gets the standard reminder.
    expect(await words('EMAIL', true)).toBeNull();
  });

  it('a series: the words of a change go with that visit only; a cancel names each visit’s own date', async () => {
    const t = await template();
    const seriesId = await inA(
      async (tx) =>
        (
          await tx.appointmentSeries.create({
            data: {
              businessId: firms.a.id,
              frequency: 'WEEKLY',
              occurrenceCount: 3,
              timeZone: 'America/New_York',
            },
            select: { id: true },
          })
        ).id,
    );
    const ids = [
      await appointment('a', 400),
      await appointment('a', 400 + 7 * 24),
      await appointment('a', 400 + 14 * 24),
    ];
    await inA((tx) =>
      tx.appointment.updateMany({ where: { id: { in: ids } }, data: { seriesId } }),
    );
    await move(ids[0]!, 1, {
      scope: 'FOLLOWING',
      changeMessage: 'Fake: now on January 12.',
      changeTemplateId: t,
    });
    const messages = ids.map(
      (id) =>
        sentFor('appointment.changed').find(
          (m) => (m.data as { appointmentId?: string }).appointmentId === id,
        )?.data as { message?: string | null } | undefined,
    );
    expect(messages.map((m) => m?.message ?? null)).toEqual([
      'Fake: now on January 12.',
      null,
      null,
    ]);
    expect(messages.every((m) => m !== undefined)).toBe(true);
    expect(await usesOf('a', t)).toHaveLength(1);

    // A field with no value is refused, and nothing is cancelled.
    const refused = await call('post', `/appointments/${ids[0]}/cancel`, 'ownerA', {
      reason: 'We cannot meet at [Appointment Location/Link].',
      scope: 'SERIES',
    });
    expectStatus(refused, 400);
    expect((await statusOf(ids[0]!)).status).toBe('SCHEDULED');

    expectStatus(
      await call('post', `/appointments/${ids[0]}/cancel`, 'ownerA', {
        reason: 'Fake: [Appointment Date] is cancelled.',
        scope: 'SERIES',
      }),
      200,
    );
    const rows = await inA((tx) =>
      tx.appointment.findMany({
        where: { seriesId },
        orderBy: { startsAt: 'asc' },
        select: { startsAt: true, cancelReason: true },
      }),
    );
    expect(rows.map((r) => r.cancelReason)).toEqual(
      rows.map((r) => `Fake: ${dayOf(r.startsAt)} is cancelled.`),
    );
    expect(new Set(rows.map((r) => r.cancelReason)).size).toBe(3);
  });

  it("the client's words never reach another attendee: they get the standard wording", async () => {
    const jamie = await portalClient('Jamie Fake');
    const dana = await portalClient('Dana Fake');
    const withDana = async (hours: number) => {
      const id = await appointment('a', hours, { clientId: jamie.id });
      await inA((tx) =>
        tx.appointmentAttendee.create({
          data: { businessId: firms.a.id, appointmentId: id, clientId: dana.id },
        }),
      );
      return id;
    };
    const both = (template: string, id: string, key: 'message' | 'reason') =>
      [jamie.email, dana.email].map((to) => {
        const data = noticeOf(template, to, id);
        expect(
          data,
          `${template} to ${to === jamie.email ? 'the client' : 'the attendee'}`,
        ).toBeDefined();
        return data![key] ?? null;
      });

    const changed = await withDana(800);
    await move(changed, 1, { changeMessage: 'Hello Jamie, we moved it.' });
    expect(both('appointment.changed', changed, 'message')).toEqual([
      'Hello Jamie, we moved it.',
      null,
    ]);

    const missed = await withDana(-300);
    expectStatus(
      await call('post', `/appointments/${missed}/no-show`, 'ownerA', {
        message: 'Hello Jamie, we missed you.',
      }),
      200,
    );
    expect(both('appointment.no-show', missed, 'message')).toEqual([
      'Hello Jamie, we missed you.',
      null,
    ]);

    // The mail service is down for this one: both emails fail.
    const cancelled = await withDana(900);
    mailDown = true;
    expectStatus(
      await call('post', `/appointments/${cancelled}/cancel`, 'ownerA', {
        reason: 'Hello Jamie, we are closed that day.',
      }),
      200,
    );
    mailDown = false;
    const reasons = ['Hello Jamie, we are closed that day.', null];
    expect(both('appointment.cancelled', cancelled, 'reason')).toEqual(reasons);

    // Sent again later, each still has its own words.
    outbox.length = 0;
    for (const { userId } of [jamie, dana]) {
      const { id, attempts } = await inA((tx) =>
        tx.notificationDelivery.findFirstOrThrow({
          where: {
            businessId: firms.a.id,
            channel: 'EMAIL',
            status: 'FAILED',
            notification: { entityId: cancelled, recipientUserId: userId },
          },
        }),
      );
      expect(await app.get(Notifier).retryDelivery(firms.a.id, id, attempts)).toBe('sent');
    }
    expect(both('appointment.cancelled', cancelled, 'reason')).toEqual(reasons);
  });

  it('Staff fill a template for the client of an appointment they run, and for no other', async () => {
    const t = await template({
      body: '<p>Hello [Client Full Name], your visit on [Appointment Date].</p>',
    });
    const client = await portalClient('Morgan Fake');
    const other = await portalClient('Riley Fake');
    const own = (clientId: string, staffUserId: string) =>
      appointment('a', 1000, { clientId, staffUserId });
    const mine = await own(client.id, people.staffA.id);
    const owners = await own(client.id, people.ownerA.id);
    const fill = (body: object) =>
      call('post', `/templates/${t}/preview`, 'staffA', { live: true, ...body });
    const filled = await fill({ clientId: client.id, appointmentId: mine });
    expectStatus(filled, 200);
    expect(filled.body).toMatchObject({ unresolved: [] });
    expect((filled.body as { body: string }).body).toContain('Hello Morgan Fake, your visit on ');
    for (const body of [
      { clientId: client.id },
      { clientId: client.id, appointmentId: owners },
      { clientId: other.id, appointmentId: mine },
    ]) {
      expectStatus(await fill(body), 404);
    }
  });
});
