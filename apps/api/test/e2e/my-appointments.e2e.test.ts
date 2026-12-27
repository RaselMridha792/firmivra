// End-to-end: R12 step 2, the client's own appointments in the portal (contract in
// packages/types/src/appointments): bookable types, free starts without staff, booking (the
// client's assigned staff member when free, else the free member with the fewest appointments
// that day), reschedule and cancel until the start (Client Portal Review 3 R17; 409 CHANGE_WINDOW_CLOSED after it;
// the firm can still change it), and the history the firm reads. The client comes from the
// session, never the URL: another client or another firm's client gets 404 and changes nothing.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import {
  Appointment,
  AppointmentDetail,
  AppointmentType,
  AppointmentTypeList,
  BookableTypeList,
  MyAppointment,
  MyAppointmentList,
  MySlotList,
  RESCHEDULE_CLOSED_MESSAGE,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { AuditService } from '../../src/audit/audit.service.js';
import { addDays, minutesOf, zonedDate, zonedInstant } from '../../src/appointments/calendar.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
/** No daylight saving, so firm-local times are exact on any day. */
const TZ = 'Asia/Kolkata';
const HOUR = 60 * 60_000;
const person = (key: string) => ({ id: randomUUID(), email: `r12p-${key}-${run}@r12.test` });
const people = {
  ownerP: person('owner-p'),
  staffP1: person('staff-p1'),
  staffP2: person('staff-p2'),
  /** Client cA's login; cA is assigned to staffP1. */
  clientA: person('client-a'),
  /** Client cB's login; cB is assigned to no one. */
  clientB: person('client-b'),
  /** A login not linked to a client record yet. */
  clientC: person('client-c'),
  /** The login of an archived client record. */
  clientZ: person('client-z'),
  ownerQ: person('owner-q'),
  clientQ: person('client-q'),
  /** A client login of a suspended firm. */
  clientS: person('client-s'),
};
type Key = keyof typeof people;
const names = Object.fromEntries(Object.keys(people).map((k) => [k, `Fake R12p ${k}`])) as Record<
  Key,
  string
>;
const CLIENT_LOGINS: readonly Key[] = [
  'clientA',
  'clientB',
  'clientC',
  'clientZ',
  'clientQ',
  'clientS',
];
const ids = {
  firmP: '',
  firmQ: '',
  firmS: '',
  slugP: `r12p-p-${run}`,
  slugQ: `r12p-q-${run}`,
  slugS: `r12p-s-${run}`,
  cA: '',
  cB: '',
  /** Clients without a login, for the firm's own bookings. */
  cX: '',
  cY: '',
  cQ: '',
  typeQ: '',
  accountA: '',
};

let app: INestApplication;
const outbox: NotifyMessage[] = [];
const tokens = new Map<string, string>();
let viewers = 0;
/** A new viewer IP per call, so no test meets the per-IP rate limit. */
const viewer = () => {
  viewers += 1;
  return `203.0.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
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

type Who = { email: string };
type Method = 'get' | 'post';

/** A portal route of the signed-in client: /api/v1/portal/{slug}/me/appointments... */
async function portal(
  method: Method,
  path: string,
  who: Who,
  body?: object,
  slug = ids.slugP,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/portal/${slug}/me/appointments${path}`)
    .set('authorization', `Bearer ${await tokenFor(who.email)}`)
    .set('x-forwarded-for', viewer());
  return body === undefined ? req : req.send(body);
}

/** A firm route: /api/v1/business/... */
async function firm(
  method: Method | 'put' | 'patch',
  path: string,
  body?: object,
  who: Who = people.ownerP,
  businessId = ids.firmP,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('authorization', `Bearer ${await tokenFor(who.email)}`)
    .set('x-forwarded-for', viewer());
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

/** Parses with the contract and refuses anything it does not name (a leaked field fails). */
function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

const today = zonedDate(TZ, Date.now());
const day = (n: number) => addDays(today, n);
/** An instant on firm-local day `n` at a firm-local time ("10:30"). */
const at = (n: number, time: string) =>
  new Date(zonedInstant(TZ, day(n), minutesOf(time))).toISOString();
// R17: the client may change an appointment until its start.
const untilStart = (iso: string) => new Date(Date.parse(iso)).toISOString();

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

/** The firm books (any time that is free; working hours are a guide for the firm). */
const firmBook = async (body: {
  clientId: string;
  staffUserId: string;
  startsAt: string;
  typeId?: string;
  durationMinutes?: number;
}) =>
  exact(
    Appointment,
    await firm('post', '/appointments', body.typeId ? body : { durationMinutes: 30, ...body }),
    201,
  );
const book = async (who: Who, typeId: string, startsAt: string) =>
  exact(MyAppointment, await portal('post', '', who, { typeId, startsAt }), 201);
const firmDetail = async (id: string) =>
  exact(AppointmentDetail, await firm('get', `/appointments/${id}`));

let consult: AppointmentType;
let long: AppointmentType;
let internal: AppointmentType;
let retired: AppointmentType;

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: CLIENT_LOGINS.includes(key as Key) ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: names[key as Key],
        },
      });
    }
    ids.firmP = (
      await tx.business.create({ data: { slug: ids.slugP, name: ids.slugP, status: 'ACTIVE' } })
    ).id;
    ids.firmQ = (
      await tx.business.create({ data: { slug: ids.slugQ, name: ids.slugQ, status: 'ACTIVE' } })
    ).id;
    ids.firmS = (
      await tx.business.create({
        data: { slug: ids.slugS, name: ids.slugS, status: 'SUSPENDED' },
      })
    ).id;
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmS }, async (tx) => {
    const S = { businessId: ids.firmS };
    const record = await tx.client.create({ data: { ...S, displayName: 'S Client (fake)' } });
    await tx.clientAccount.create({
      data: {
        ...S,
        userId: people.clientS.id,
        clientId: record.id,
        email: people.clientS.email,
        status: 'ACTIVE',
      },
    });
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmP }, async (tx) => {
    const P = { businessId: ids.firmP };
    await tx.businessSettings.create({ data: { ...P, timezone: TZ } });
    for (const [userId, role] of [
      [people.ownerP.id, 'OWNER'],
      [people.staffP1.id, 'STAFF'],
      [people.staffP2.id, 'STAFF'],
    ] as const) {
      await tx.membership.create({ data: { ...P, userId, role, status: 'ACTIVE' } });
    }
    const client = (displayName: string, assignedUserId: string | null) =>
      tx.client.create({ data: { ...P, displayName, assignedUserId } });
    ids.cA = (await client('Jamie Sample (fake)', people.staffP1.id)).id;
    ids.cB = (await client('Riley Example (fake)', null)).id;
    ids.cX = (await client('Casey Walkin (fake)', null)).id;
    ids.cY = (await client('Drew Walkin (fake)', null)).id;
    const login = (who: Who & { id: string }, clientId: string | null) =>
      tx.clientAccount.create({
        data: { ...P, userId: who.id, clientId, email: who.email, status: 'ACTIVE' },
      });
    ids.accountA = (await login(people.clientA, ids.cA)).id;
    await login(people.clientB, ids.cB);
    await login(people.clientC, null);
    const archived = await tx.client.create({
      data: { ...P, displayName: 'Former Client (fake)', archivedAt: new Date() },
    });
    await login(people.clientZ, archived.id);
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmQ }, async (tx) => {
    const Q = { businessId: ids.firmQ };
    await tx.membership.create({
      data: { ...Q, userId: people.ownerQ.id, role: 'OWNER', status: 'ACTIVE' },
    });
    ids.cQ = (await tx.client.create({ data: { ...Q, displayName: 'Q Client (fake)' } })).id;
    await tx.clientAccount.create({
      data: {
        ...Q,
        userId: people.clientQ.id,
        clientId: ids.cQ,
        email: people.clientQ.email,
        status: 'ACTIVE',
      },
    });
    ids.typeQ = (
      await tx.appointmentType.create({
        data: { ...Q, name: 'Q consult', durationMinutes: 30, clientBookable: true },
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

  const type = async (body: object) =>
    exact(AppointmentType, await firm('post', '/appointment-types', body), 201);
  consult = await type({ name: `Consult ${run}`, durationMinutes: 30, clientBookable: true });
  long = await type({
    name: `Long review ${run}`,
    durationMinutes: 60,
    locationKind: 'PHONE',
    clientBookable: true,
  });
  internal = await type({ name: `Internal ${run}`, durationMinutes: 30 });
  retired = await type({ name: `Retired ${run}`, durationMinutes: 30, clientBookable: true });
  exact(AppointmentType, await firm('post', `/appointment-types/${retired.id}/archive`, {}));
  // staffP1 and staffP2 work 09:00-12:00 every day (firm time); the owner has no hours.
  const hours = {
    hours: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      startsAt: '09:00',
      endsAt: '12:00',
    })),
  };
  for (const who of [people.staffP1, people.staffP2]) {
    const res = await firm('put', `/availability/${who.id}/working-hours`, hours);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  }
});

afterAll(async () => {
  await app.close();
});

describe('who may call', () => {
  it('only the firm’s own client logins: staff are signed out here, another firm’s client is 404', async () => {
    expect((await portal('get', '', people.ownerP)).status).toBe(401);
    expect((await portal('get', '', people.staffP1)).status).toBe(401);
    expectError(await portal('get', '', people.clientQ), 404, 'NOT_FOUND');
    expectError(await portal('get', '/types', people.clientQ), 404, 'NOT_FOUND');
    // A client is not a firm member.
    expect((await firm('get', '/appointments/slots', undefined, people.clientA)).status).toBe(403);
  });

  it('a suspended firm’s portal is 403 BUSINESS_INACTIVE for its own clients', async () => {
    for (const [method, path, body] of [
      ['get', '', undefined],
      ['get', '/types', undefined],
      ['get', `/slots?typeId=${randomUUID()}&from=${day(2)}&to=${day(2)}`, undefined],
      ['post', '', { typeId: randomUUID(), startsAt: at(2, '09:00') }],
    ] as const) {
      expectError(
        await portal(method, path, people.clientS, body, ids.slugS),
        403,
        'BUSINESS_INACTIVE',
      );
    }
  });
});

describe('bookable types', () => {
  it('lists only client-bookable, active types, each changeable until the start (R17)', async () => {
    const items = exact(BookableTypeList, await portal('get', '/types', people.clientA)).items;
    expect(items).toEqual([
      {
        id: consult.id,
        name: consult.name,
        serviceName: null,
        durationMinutes: 30,
        locationKind: 'VIDEO',
        methods: ['VIDEO'],
        rescheduleCutoffHours: 0,
      },
      {
        id: long.id,
        name: long.name,
        serviceName: null,
        durationMinutes: 60,
        locationKind: 'PHONE',
        methods: ['PHONE'],
        rescheduleCutoffHours: 0,
      },
    ]);
    const theirs = exact(
      BookableTypeList,
      await portal('get', '/types', people.clientQ, undefined, ids.slugQ),
    ).items;
    expect(theirs.map((t) => t.id)).toEqual([ids.typeQ]);
  });
});

describe('free starts', () => {
  const slots = async (who: Who, query: string) =>
    exact(MySlotList, await portal('get', `/slots?${query}`, who));
  const times = (list: z.output<typeof MySlotList>) =>
    list.slots.map((s) => s.startsAt.slice(0, 16));
  const local = (n: number, list: string[]) => list.map((t) => at(n, t).slice(0, 16));

  it('are the union of every member’s free starts, without staff, minus the client’s own appointments', async () => {
    const query = `typeId=${consult.id}&from=${day(2)}&to=${day(2)}`;
    const before = await slots(people.clientA, query);
    expect(before.timezone).toBe(TZ);
    expect(times(before)).toEqual(
      local(2, [
        '09:00',
        '09:15',
        '09:30',
        '09:45',
        '10:00',
        '10:15',
        '10:30',
        '10:45',
        '11:00',
        '11:15',
        '11:30',
      ]),
    );
    expect(before.slots[0]).toEqual({ startsAt: at(2, '09:00'), endsAt: at(2, '09:30') });
    // Both members busy at 09:00; the client herself at 10:00 (with the owner, who has no hours).
    await firmBook({ clientId: ids.cX, staffUserId: people.staffP1.id, startsAt: at(2, '09:00') });
    await firmBook({ clientId: ids.cY, staffUserId: people.staffP2.id, startsAt: at(2, '09:00') });
    const own = await firmBook({
      clientId: ids.cA,
      staffUserId: people.ownerP.id,
      typeId: consult.id,
      startsAt: at(2, '10:00'),
    });
    const forB = local(2, [
      '09:30',
      '09:45',
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
      '11:15',
      '11:30',
    ]);
    expect(times(await slots(people.clientA, query))).toEqual(
      local(2, ['09:30', '10:30', '10:45', '11:00', '11:15', '11:30']),
    );
    expect(times(await slots(people.clientB, query))).toEqual(forB);
    // Rescheduling: the client's own appointment's time counts as free.
    expect(times(await slots(people.clientA, `${query}&excludeAppointmentId=${own.id}`))).toEqual(
      forB,
    );
    // An hour-long type fits fewer starts.
    expect(
      times(await slots(people.clientB, `typeId=${long.id}&from=${day(2)}&to=${day(2)}`)),
    ).toEqual(local(2, ['09:30', '09:45', '10:00', '10:15', '10:30', '10:45', '11:00']));
    // A past day has none.
    expect(
      (await slots(people.clientB, `typeId=${consult.id}&from=${day(-3)}&to=${day(-1)}`)).slots,
    ).toEqual([]);
    // Someone else's appointment cannot be excluded.
    expectError(
      await portal('get', `/slots?${query}&excludeAppointmentId=${own.id}`, people.clientB),
      404,
      'NOT_FOUND',
    );
  });

  it('are 404 for types the client cannot book and 400 for bad queries', async () => {
    for (const typeId of [internal.id, retired.id, ids.typeQ, randomUUID()]) {
      expectError(
        await portal('get', `/slots?typeId=${typeId}&from=${day(2)}&to=${day(2)}`, people.clientA),
        404,
        'NOT_FOUND',
      );
    }
    for (const query of [
      `typeId=${consult.id}&from=${day(3)}&to=${day(2)}`,
      `typeId=${consult.id}&from=${day(1)}&to=${day(40)}`,
      `typeId=${consult.id}&from=${encodeURIComponent(at(1, '09:00'))}&to=${day(2)}`,
      `typeId=${consult.id}&from=${day(1)}&to=${day(2)}&staffUserId=${people.staffP1.id}`,
      `from=${day(1)}&to=${day(2)}`,
      `typeId=not-a-uuid&from=${day(1)}&to=${day(2)}`,
      // Outside the calendar's years (2000 to 2100).
      `typeId=${consult.id}&from=9999-12-01&to=9999-12-31`,
      `typeId=${consult.id}&from=0000-01-01&to=0000-01-02`,
    ]) {
      expectError(await portal('get', `/slots?${query}`, people.clientA), 400, 'VALIDATION_FAILED');
    }
  });

  it('open a type the client cannot book only while moving their own scheduled appointment of it', async () => {
    const own = await firmBook({
      clientId: ids.cA,
      staffUserId: people.staffP2.id,
      typeId: internal.id,
      startsAt: at(14, '09:00'),
    });
    const query = `typeId=${internal.id}&from=${day(15)}&to=${day(15)}`;
    expectError(await portal('get', `/slots?${query}`, people.clientA), 404, 'NOT_FOUND');
    const moving = await slots(people.clientA, `${query}&excludeAppointmentId=${own.id}`);
    expect(moving.slots.length).toBeGreaterThan(0);
    // Once it is cancelled (or finished, or past the cutoff) it opens nothing.
    exact(Appointment, await firm('post', `/appointments/${own.id}/cancel`, {}));
    expectError(
      await portal('get', `/slots?${query}&excludeAppointmentId=${own.id}`, people.clientA),
      404,
      'NOT_FOUND',
    );
  });
});

describe('booking', () => {
  it('takes the client’s assigned member when free; the firm sees it booked by the client', async () => {
    outbox.length = 0;
    const mine = await book(people.clientA, consult.id, at(3, '09:00'));
    expect(mine).toEqual({
      id: mine.id,
      type: { id: consult.id, name: consult.name },
      staffName: names.staffP1,
      startsAt: at(3, '09:00'),
      endsAt: at(3, '09:30'),
      status: 'SCHEDULED',
      locationKind: 'VIDEO',
      locationDetails: null,
      cancellableUntil: untilStart(at(3, '09:00')),
      reschedulableUntil: untilStart(at(3, '09:00')),
      // Review 2 (B9): the type gives no client instructions.
      instructions: null,
      // A1: the client's own, not one they attend.
      attending: false,
      // Review 2 (row 8): the client booked it, so it never asks them to confirm.
      needsConfirmation: false,
    });
    const seen = await firmDetail(mine.id);
    expect(seen).toMatchObject({
      client: { id: ids.cA },
      staff: { userId: people.staffP1.id },
      bookedByClient: true,
      engagementId: null,
    });
    // Client Portal Review 3 R16: a free slot the client books is confirmed at once, so the
    // firm's calendar shows Confirmed, not Pending.
    const stored = await asOwner(ids.firmP, (tx) =>
      tx.appointment.findFirstOrThrow({
        where: { businessId: ids.firmP, id: mine.id },
        select: { confirmedAt: true },
      }),
    );
    expect(stored.confirmedAt).not.toBeNull();
    expect(seen.history.map((e) => [e.action, e.by.kind, e.by.name, e.from, e.reason])).toEqual([
      ['BOOKED', 'CLIENT', names.clientA, null, null],
    ]);
    expect(seen.history[0]?.to).toEqual({
      startsAt: at(3, '09:00'),
      endsAt: at(3, '09:30'),
      staff: { userId: people.staffP1.id, name: names.staffP1 },
    });
    // The confirmation goes to the login that booked, with their preferences.
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      template: 'appointment.booked',
      to: people.clientA.email,
      businessId: ids.firmP,
      recipient: { clientAccountId: ids.accountA },
      data: {
        name: names.clientA,
        firmName: ids.slugP,
        title: consult.name,
        startsAt: new Date(at(3, '09:00')),
        timeZone: TZ,
        // Client Portal Review 3 R02: the confirmation opens that appointment.
        link: expect.stringMatching(
          new RegExp(`/${ids.slugP}/appointments\\?action=view&id=${mine.id}$`),
        ),
      },
    });
  });

  it('R16: keeps the type’s service on the record, so the firm sees what was booked', async () => {
    const service = await asOwner(ids.firmP, (tx) =>
      tx.service.create({
        data: { businessId: ids.firmP, name: `Tax planning ${run}`, kind: 'OTHER' },
        select: { id: true },
      }),
    );
    const typed = exact(
      AppointmentType,
      await firm('post', '/appointment-types', {
        name: `Planning call ${run}`,
        durationMinutes: 30,
        clientBookable: true,
      }),
      201,
    );
    await asOwner(ids.firmP, (tx) =>
      tx.appointmentType.update({ where: { id: typed.id }, data: { serviceId: service.id } }),
    );
    const mine = await book(people.clientB, typed.id, at(45, '09:00'));
    const other = await book(people.clientB, consult.id, at(45, '10:00'));
    const stored = await asOwner(ids.firmP, (tx) =>
      tx.appointment.findMany({
        where: { businessId: ids.firmP, id: { in: [mine.id, other.id] } },
        orderBy: { startsAt: 'asc' },
        select: { serviceId: true, typeId: true },
      }),
    );
    expect(stored).toEqual([
      { serviceId: service.id, typeId: typed.id },
      { serviceId: null, typeId: consult.id },
    ]);
  });

  it('R16: a type is offered and booked only while its service is active', async () => {
    const service = await asOwner(ids.firmP, (tx) =>
      tx.service.create({
        data: { businessId: ids.firmP, name: `Payroll setup ${run}`, kind: 'OTHER' },
        select: { id: true },
      }),
    );
    const typed = exact(
      AppointmentType,
      await firm('post', '/appointment-types', {
        name: `Payroll call ${run}`,
        durationMinutes: 30,
        clientBookable: true,
      }),
      201,
    );
    expect(typed.serviceInactive).toBe(false);
    await asOwner(ids.firmP, (tx) =>
      tx.appointmentType.update({ where: { id: typed.id }, data: { serviceId: service.id } }),
    );
    const set = (data: {
      status?: 'DRAFT' | 'ACTIVE' | 'INACTIVE';
      archivedAt?: Date | null;
      clientVisible?: boolean;
    }) => asOwner(ids.firmP, (tx) => tx.service.update({ where: { id: service.id }, data }));
    const offered = async () =>
      exact(BookableTypeList, await portal('get', '/types', people.clientB)).items.find(
        (t) => t.id === typed.id,
      );
    const startsAt = at(46, '09:00');
    const slots = `/slots?typeId=${typed.id}&from=${startsAt.slice(0, 10)}&to=${startsAt.slice(0, 10)}`;

    // Active: offered. Its name is the client's only once the firm shows the service to clients.
    expect((await offered())?.serviceName).toBeNull();
    await set({ clientVisible: true });
    expect((await offered())?.serviceName).toBe(`Payroll setup ${run}`);
    const mine = await book(people.clientB, typed.id, startsAt);

    for (const state of [
      { status: 'INACTIVE' as const },
      { status: 'DRAFT' as const },
      { status: 'ACTIVE' as const, archivedAt: new Date() },
    ]) {
      await set(state);
      expect(await offered()).toBeUndefined();
      expectError(await portal('get', slots, people.clientB), 404, 'NOT_FOUND');
      expectError(
        await portal('post', '', people.clientB, { typeId: typed.id, startsAt: at(46, '11:00') }),
        404,
        'NOT_FOUND',
      );
      const listed = exact(AppointmentTypeList, await firm('get', '/appointment-types')).items;
      expect(listed.find((t) => t.id === typed.id)?.serviceInactive).toBe(true);
    }
    // One already booked can still be moved: its own times stay open to it.
    const moving = await portal('get', `${slots}&excludeAppointmentId=${mine.id}`, people.clientB);
    expect(exact(MySlotList, moving).slots.length).toBeGreaterThan(0);

    await set({ status: 'ACTIVE', archivedAt: null });
    expect((await offered())?.id).toBe(typed.id);
    // The other tests count this firm's bookable types.
    expect((await firm('post', `/appointment-types/${typed.id}/archive`)).status).toBe(200);
  });

  it('R16: clients see and book only the type’s assigned staff, and a move goes to them too', async () => {
    const { id: p1 } = people.staffP1;
    const { id: p2 } = people.staffP2;
    const type = exact(
      AppointmentType,
      await firm('post', '/appointment-types', {
        name: `Assigned ${run}`,
        durationMinutes: 30,
        clientBookable: true,
        staffUserIds: [p2],
      }),
      201,
    );
    const assign = async (staffUserIds: string[]) =>
      exact(
        AppointmentType,
        await firm('patch', `/appointment-types/${type.id}`, { staffUserIds }),
      );
    const starts = async (typeId = type.id) =>
      exact(
        MySlotList,
        await portal(
          'get',
          `/slots?typeId=${typeId}&from=${day(60)}&to=${day(60)}`,
          people.clientB,
        ),
      ).slots.map((s) => s.startsAt);

    // staffP2 is busy at 9: that time is not offered, though staffP1 is free (and any type without
    // assigned staff still offers it).
    await firmBook({ clientId: ids.cA, staffUserId: p2, startsAt: at(60, '09:00') });
    expect(await starts()).not.toContain(at(60, '09:00'));
    expect(await starts()).toContain(at(60, '09:30'));
    expect(await starts(consult.id)).toContain(at(60, '09:00'));
    const nine = { typeId: type.id, startsAt: at(60, '09:00') };
    expectError(await portal('post', '', people.clientB, nine), 409, 'SLOT_UNAVAILABLE');
    const mine = await book(people.clientB, type.id, at(60, '10:00'));
    expect(mine.staffName).toBe(names.staffP2);

    // Now staffP1 only: the client's move goes to staffP1, though staffP2 is free.
    await assign([p1]);
    const moved = exact(
      MyAppointment,
      await portal('post', `/${mine.id}/reschedule`, people.clientB, {
        startsAt: at(60, '11:00'),
      }),
    );
    expect(moved.staffName).toBe(names.staffP1);

    // The one person assigned leaves the firm: no times, never everyone else.
    const status = (value: 'ACTIVE' | 'DEACTIVATED') =>
      asOwner(ids.firmP, (tx) =>
        tx.membership.updateMany({
          where: { businessId: ids.firmP, userId: p1 },
          data: { status: value },
        }),
      );
    await status('DEACTIVATED');
    try {
      expect(await starts()).toEqual([]);
      const ten = { typeId: type.id, startsAt: at(60, '10:00') };
      expectError(await portal('post', '', people.clientB, ten), 409, 'SLOT_UNAVAILABLE');
    } finally {
      await status('ACTIVE');
    }
    // The firm itself still books anyone for it.
    await firmBook({
      clientId: ids.cY,
      staffUserId: p2,
      typeId: type.id,
      startsAt: at(60, '10:30'),
    });
    // No one chosen again: every active member, as before.
    expect((await assign([])).staff).toEqual([]);
    expect(await starts()).toContain(at(60, '10:00'));
  });

  it('otherwise the free member with the fewest appointments that day (then by name)', async () => {
    await firmBook({ clientId: ids.cX, staffUserId: people.staffP1.id, startsAt: at(4, '11:00') });
    // staffP1 has one that day, staffP2 none: staffP2.
    expect((await book(people.clientB, consult.id, at(4, '09:00'))).staffName).toBe(names.staffP2);
    // One each: the first by name.
    expect((await book(people.clientB, consult.id, at(4, '10:00'))).staffName).toBe(names.staffP1);
    // The assigned member is busy: someone else who is free.
    await firmBook({ clientId: ids.cX, staffUserId: people.staffP1.id, startsAt: at(5, '09:00') });
    expect((await book(people.clientA, consult.id, at(5, '09:00'))).staffName).toBe(names.staffP2);
  });

  it('refuses a time that is not a free start (409 SLOT_UNAVAILABLE)', async () => {
    await firmBook({ clientId: ids.cX, staffUserId: people.staffP1.id, startsAt: at(6, '10:00') });
    await firmBook({ clientId: ids.cY, staffUserId: people.staffP2.id, startsAt: at(6, '10:00') });
    for (const startsAt of [
      at(6, '09:05'), // off the 15-minute grid
      at(6, '15:00'), // outside everyone's hours
      at(6, '11:45'), // would end after 12:00
      at(-1, '09:00'), // past
      at(6, '10:00'), // nobody free
      at(6, '10:15'),
    ]) {
      expectError(
        await portal('post', '', people.clientA, { typeId: consult.id, startsAt }),
        409,
        'SLOT_UNAVAILABLE',
      );
    }
  });

  it('refuses a time when the client already has an appointment (409 SLOT_TAKEN)', async () => {
    await firmBook({
      clientId: ids.cA,
      staffUserId: people.ownerP.id,
      startsAt: at(6, '11:00'),
    });
    for (const startsAt of [at(6, '11:00'), at(6, '10:45')]) {
      expectError(
        await portal('post', '', people.clientA, { typeId: consult.id, startsAt }),
        409,
        'SLOT_TAKEN',
      );
    }
    // Back to back is fine.
    expect((await book(people.clientA, consult.id, at(6, '11:30'))).startsAt).toBe(at(6, '11:30'));
  });

  it('two clients booking the same start at once both get it, with different members', async () => {
    const [a, b] = await Promise.all([
      portal('post', '', people.clientA, { typeId: consult.id, startsAt: at(7, '10:00') }),
      portal('post', '', people.clientB, { typeId: consult.id, startsAt: at(7, '10:00') }),
    ]);
    const both = [exact(MyAppointment, a, 201), exact(MyAppointment, b, 201)];
    expect(both.map((x) => x.staffName).sort()).toEqual([names.staffP1, names.staffP2]);
    // A third time overlapping both: nobody is free any more.
    expectError(
      await portal('post', '', people.clientA, { typeId: consult.id, startsAt: at(7, '10:15') }),
      409,
      'SLOT_UNAVAILABLE',
    );
  });

  it('is 404 for types the client cannot book or a login without a client record; 400 for bad input', async () => {
    for (const typeId of [internal.id, retired.id, ids.typeQ, randomUUID()]) {
      expectError(
        await portal('post', '', people.clientA, { typeId, startsAt: at(8, '11:00') }),
        404,
        'NOT_FOUND',
      );
    }
    expectError(
      await portal('post', '', people.clientC, { typeId: consult.id, startsAt: at(8, '11:00') }),
      404,
      'NOT_FOUND',
    );
    // An archived client books through the firm.
    expectError(
      await portal('post', '', people.clientZ, { typeId: consult.id, startsAt: at(8, '11:00') }),
      409,
      'CLIENT_ARCHIVED',
    );
    for (const body of [
      { typeId: consult.id },
      { startsAt: at(8, '11:00') },
      { typeId: consult.id, startsAt: '2026-10-20T10:00:00' },
      { typeId: consult.id, startsAt: at(8, '11:00'), staffUserId: people.staffP2.id },
      { typeId: consult.id, startsAt: at(8, '11:00'), clientId: ids.cB },
      { typeId: consult.id, startsAt: '9999-12-31T23:00:00Z' },
      { typeId: consult.id, startsAt: '0000-01-01T00:00:00+14:00' },
    ]) {
      expectError(await portal('post', '', people.clientA, body), 400, 'VALIDATION_FAILED');
    }
  });
});

describe('the client’s list', () => {
  it('upcoming soonest first, past newest first; only their own', async () => {
    const soon = await book(people.clientB, consult.id, at(8, '09:00'));
    const later = await book(people.clientB, consult.id, at(9, '09:00'));
    const dropped = await book(people.clientB, consult.id, at(9, '10:00'));
    exact(MyAppointment, await portal('post', `/${dropped.id}/cancel`, people.clientB, {}));
    const before = await firmBook({
      clientId: ids.cB,
      staffUserId: people.ownerP.id,
      startsAt: at(-2, '10:00'),
    });

    const upcoming = exact(MyAppointmentList, await portal('get', '', people.clientB)).items;
    const upcomingIds = upcoming.map((i) => i.id);
    expect(upcomingIds).toEqual(expect.arrayContaining([soon.id, later.id]));
    expect(upcomingIds.indexOf(soon.id)).toBeLessThan(upcomingIds.indexOf(later.id));
    expect(upcoming.map((i) => i.startsAt)).toEqual(upcoming.map((i) => i.startsAt).sort());
    expect(upcoming.every((i) => i.status === 'SCHEDULED')).toBe(true);
    expect(upcomingIds).not.toContain(dropped.id);
    expect(upcoming.find((i) => i.id === soon.id)?.cancellableUntil).toBe(
      untilStart(at(8, '09:00')),
    );

    const past = exact(MyAppointmentList, await portal('get', '?when=past', people.clientB)).items;
    expect(past.map((i) => i.id)).toEqual([dropped.id, before.id]);
    expect(past.map((i) => [i.status, i.cancellableUntil])).toEqual([
      ['CANCELLED', null],
      ['SCHEDULED', null],
    ]);

    // Another client sees none of these; a login without a client record sees nothing.
    const theirs = exact(MyAppointmentList, await portal('get', '?when=upcoming', people.clientA));
    expect(theirs.items.map((i) => i.id)).not.toContain(soon.id);
    expect(exact(MyAppointmentList, await portal('get', '', people.clientC)).items).toEqual([]);
    expectError(await portal('get', '?when=soon', people.clientB), 400, 'VALIDATION_FAILED');
  });
});

describe('reschedule and cancel', () => {
  it('moves the time (same member when free, else another), with history and a notice', async () => {
    const mine = await book(people.clientA, consult.id, at(10, '09:00'));
    outbox.length = 0;
    const moved = exact(
      MyAppointment,
      await portal('post', `/${mine.id}/reschedule`, people.clientA, {
        startsAt: at(10, '10:00'),
      }),
    );
    expect(moved).toMatchObject({
      id: mine.id,
      staffName: names.staffP1,
      startsAt: at(10, '10:00'),
      endsAt: at(10, '10:30'),
      cancellableUntil: untilStart(at(10, '10:00')),
      reschedulableUntil: untilStart(at(10, '10:00')),
    });
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['appointment.changed', people.clientA.email],
    ]);
    // The same time again changes nothing.
    exact(
      MyAppointment,
      await portal('post', `/${mine.id}/reschedule`, people.clientA, {
        startsAt: at(10, '10:00'),
      }),
    );
    // Its member is busy at the new time: another free member takes it.
    await firmBook({ clientId: ids.cX, staffUserId: people.staffP1.id, startsAt: at(10, '11:00') });
    const again = exact(
      MyAppointment,
      await portal('post', `/${mine.id}/reschedule`, people.clientA, {
        startsAt: at(10, '11:00'),
      }),
    );
    expect(again.staffName).toBe(names.staffP2);
    // Not a free start: refused, and nothing changes.
    expectError(
      await portal('post', `/${mine.id}/reschedule`, people.clientA, {
        startsAt: at(10, '13:00'),
      }),
      409,
      'SLOT_UNAVAILABLE',
    );
    const seen = await firmDetail(mine.id);
    expect([seen.startsAt, seen.rescheduleCount, seen.staff.userId]).toEqual([
      at(10, '11:00'),
      2,
      people.staffP2.id,
    ]);
    expect(seen.history.map((e) => [e.action, e.by.kind, e.by.name])).toEqual([
      ['BOOKED', 'CLIENT', names.clientA],
      ['RESCHEDULED', 'CLIENT', names.clientA],
      ['RESCHEDULED', 'CLIENT', names.clientA],
    ]);
    expect(seen.history[2]).toMatchObject({
      from: { startsAt: at(10, '10:00'), staff: { userId: people.staffP1.id } },
      to: { startsAt: at(10, '11:00'), staff: { userId: people.staffP2.id } },
    });
  });

  it('R17: a move that fails leaves the original as it was: time, member, status, history', async () => {
    const mine = await book(people.clientA, consult.id, at(46, '09:00'));
    const second = await book(people.clientA, consult.id, at(46, '11:00'));
    const before = await firmDetail(mine.id);
    outbox.length = 0;
    // Outside working hours; then over the client's own other appointment.
    for (const [startsAt, code] of [
      [at(46, '13:00'), 'SLOT_UNAVAILABLE'],
      [second.startsAt, 'SLOT_TAKEN'],
    ] as const) {
      expectError(
        await portal('post', `/${mine.id}/reschedule`, people.clientA, { startsAt }),
        409,
        code,
      );
    }
    expect(await firmDetail(mine.id)).toEqual(before);
    expect(outbox).toEqual([]);
    const listed = exact(MyAppointmentList, await portal('get', '', people.clientA)).items;
    expect(listed.find((i) => i.id === mine.id)).toEqual(mine);
  });

  it('cancels with a reason the firm reads; final after that (409 APPOINTMENT_CLOSED)', async () => {
    const mine = await book(people.clientA, long.id, at(11, '09:00'));
    outbox.length = 0;
    const res = await portal('post', `/${mine.id}/cancel`, people.clientA, {
      reason: 'Need to travel that week',
    });
    const cancelled = exact(MyAppointment, res);
    expect([cancelled.status, cancelled.cancellableUntil]).toEqual(['CANCELLED', null]);
    expect(JSON.stringify(res.body)).not.toContain('travel');
    expect(outbox).toEqual([]);
    const seen = await firmDetail(mine.id);
    expect([seen.status, seen.cancelReason]).toEqual(['CANCELLED', 'Need to travel that week']);
    expect(seen.history.map((e) => [e.action, e.by.kind, e.reason])).toEqual([
      ['BOOKED', 'CLIENT', null],
      ['CANCELLED', 'CLIENT', 'Need to travel that week'],
    ]);
    for (const [path, body] of [
      ['cancel', {}],
      ['reschedule', { startsAt: at(11, '10:00') }],
    ] as const) {
      expectError(
        await portal('post', `/${mine.id}/${path}`, people.clientA, body),
        409,
        'APPOINTMENT_CLOSED',
      );
    }
  });

  /** A client-bookable type with a reschedule rule, set by the firm. */
  const ruled = async (name: string, rule: object) => {
    const type = exact(
      AppointmentType,
      await firm('post', '/appointment-types', {
        name: `${name} ${run}`,
        durationMinutes: 30,
        clientBookable: true,
        ...rule,
      }),
      201,
    );
    expect(type).toMatchObject({ rescheduleCutoffHours: 0, rescheduleNoticeHours: 0, ...rule });
    return type;
  };

  it('R17: the client may cancel the same day, until the start', async () => {
    // Three hours from now, on the minute: the firm may book any free time.
    const startsAt = new Date(Math.ceil((Date.now() + 3 * HOUR) / 60_000) * 60_000).toISOString();
    const soon = await firmBook({
      clientId: ids.cA,
      staffUserId: people.ownerP.id,
      typeId: consult.id,
      startsAt,
    });
    const listed = exact(MyAppointmentList, await portal('get', '', people.clientA)).items;
    expect(listed.find((i) => i.id === soon.id)?.cancellableUntil).toBe(startsAt);
    const cancelled = exact(
      MyAppointment,
      await portal('post', `/${soon.id}/cancel`, people.clientA, {}),
    );
    expect(cancelled.status).toBe('CANCELLED');
    expect((await firmDetail(soon.id)).status).toBe('CANCELLED');
  });

  it('R17: a type’s reschedule cutoff closes Reschedule only; Cancel stays until the start', async () => {
    const type = await ruled('Cutoff 48h', { rescheduleCutoffHours: 48 });
    const near = new Date(Math.ceil((Date.now() + 30 * HOUR) / 60_000) * 60_000).toISOString();
    const soon = await firmBook({
      clientId: ids.cA,
      staffUserId: people.ownerP.id,
      typeId: type.id,
      startsAt: near,
    });
    const far = await book(people.clientA, type.id, at(50, '09:00'));
    const listed = exact(MyAppointmentList, await portal('get', '', people.clientA)).items;
    const row = (id: string) => listed.find((i) => i.id === id)!;
    expect([row(soon.id).cancellableUntil, row(soon.id).reschedulableUntil]).toEqual([near, null]);
    expect(row(far.id)).toMatchObject({
      cancellableUntil: far.startsAt,
      reschedulableUntil: new Date(Date.parse(far.startsAt) - 48 * HOUR).toISOString(),
    });

    const refused = await portal('post', `/${soon.id}/reschedule`, people.clientA, {
      startsAt: at(51, '09:00'),
    });
    expectError(refused, 409, 'CHANGE_WINDOW_CLOSED');
    expect((refused.body as { error: { message: string } }).error.message).toBe(
      RESCHEDULE_CLOSED_MESSAGE,
    );
    // The original is as it was, with no change in its history.
    const kept = await firmDetail(soon.id);
    expect([kept.status, kept.startsAt, kept.history.length]).toEqual(['SCHEDULED', near, 1]);
    // Before its cutoff the other one moves; the first can still be cancelled.
    const moved = exact(
      MyAppointment,
      await portal('post', `/${far.id}/reschedule`, people.clientA, { startsAt: at(51, '09:00') }),
    );
    expect(moved.startsAt).toBe(at(51, '09:00'));
    const cancelled = exact(
      MyAppointment,
      await portal('post', `/${soon.id}/cancel`, people.clientA, {}),
    );
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('R17: a new time inside the type’s reschedule notice is not offered, and is 409 if sent', async () => {
    const type = await ruled('Notice 720h', { rescheduleNoticeHours: 720 });
    const mine = await book(people.clientA, type.id, at(52, '09:00'));
    const slots = async (days: number, moving: boolean) => {
      const day = at(days, '09:00').slice(0, 10);
      const own = moving ? `&excludeAppointmentId=${mine.id}` : '';
      return exact(
        MySlotList,
        await portal('get', `/slots?typeId=${type.id}&from=${day}&to=${day}${own}`, people.clientA),
      ).slots.map((s) => s.startsAt);
    };
    // Booking anew keeps only the Minimum Notice; moving keeps the reschedule notice too.
    expect((await slots(20, false)).length).toBeGreaterThan(0);
    expect(await slots(20, true)).toEqual([]);
    expect((await slots(53, true)).length).toBeGreaterThan(0);
    expectError(
      await portal('post', `/${mine.id}/reschedule`, people.clientA, { startsAt: at(20, '09:00') }),
      409,
      'SLOT_UNAVAILABLE',
    );
    const kept = await firmDetail(mine.id);
    expect([kept.startsAt, kept.history.length]).toEqual([at(52, '09:00'), 1]);
    exact(
      MyAppointment,
      await portal('post', `/${mine.id}/reschedule`, people.clientA, { startsAt: at(53, '09:00') }),
    );
  });

  it('R17: once it has started, the client can no longer change or cancel it (409 CHANGE_WINDOW_CLOSED)', async () => {
    const startsAt = new Date(Math.ceil((Date.now() + 4 * HOUR) / 60_000) * 60_000).toISOString();
    const started = await firmBook({
      clientId: ids.cA,
      staffUserId: people.ownerP.id,
      typeId: consult.id,
      startsAt,
    });
    // It began ten minutes ago (written directly: nobody books in the past).
    const begun = new Date(Math.floor((Date.now() - 10 * 60_000) / 60_000) * 60_000);
    await asOwner(ids.firmP, (tx) =>
      tx.appointment.updateMany({
        where: { id: started.id },
        data: { startsAt: begun, endsAt: new Date(begun.getTime() + 30 * 60_000) },
      }),
    );
    const listed = exact(MyAppointmentList, await portal('get', '', people.clientA)).items;
    expect(listed.find((i) => i.id === started.id)?.cancellableUntil ?? null).toBeNull();
    for (const [path, body] of [
      ['cancel', {}],
      ['reschedule', { startsAt: at(12, '14:00') }],
    ] as const) {
      expectError(
        await portal('post', `/${started.id}/${path}`, people.clientA, body),
        409,
        'CHANGE_WINDOW_CLOSED',
      );
    }
    expect((await firmDetail(started.id)).status).toBe('SCHEDULED');
  });

  it('another client, or another firm’s client, gets 404 and changes nothing; bad input is 400', async () => {
    const mine = await book(people.clientA, consult.id, at(12, '10:00'));
    for (const [who, slug] of [
      [people.clientB, ids.slugP],
      [people.clientC, ids.slugP],
      [people.clientQ, ids.slugQ],
    ] as const) {
      for (const [path, body] of [
        ['reschedule', { startsAt: at(12, '11:00') }],
        ['cancel', {}],
      ] as const) {
        expectError(await portal('post', `/${mine.id}/${path}`, who, body, slug), 404, 'NOT_FOUND');
      }
      const listed = exact(MyAppointmentList, await portal('get', '', who, undefined, slug));
      expect(listed.items.map((i) => i.id)).not.toContain(mine.id);
    }
    const seen = await firmDetail(mine.id);
    expect([seen.status, seen.startsAt, seen.history.length]).toEqual([
      'SCHEDULED',
      at(12, '10:00'),
      1,
    ]);
    for (const [path, body] of [
      [`/${mine.id}/reschedule`, {}],
      [`/${mine.id}/reschedule`, { startsAt: at(12, '11:00'), staffUserId: people.staffP2.id }],
      [`/${mine.id}/reschedule`, { startsAt: '2101-01-01T09:00:00Z' }],
      [`/${mine.id}/cancel`, { reason: 'x'.repeat(501) }],
      [`/${mine.id}/cancel`, { reason: 'ok', extra: true }],
      // Text Postgres cannot hold: a NUL, or half of a surrogate pair.
      [`/${mine.id}/cancel`, { reason: 'Busy\u0000day' }],
      [`/${mine.id}/cancel`, { reason: 'Half \ud800 pair' }],
      [`/${mine.id}/cancel`, { reason: '\udc00' }],
      ['/not-a-uuid/cancel', {}],
    ] as const) {
      expectError(await portal('post', path, people.clientA, body), 400, 'VALIDATION_FAILED');
    }
    const after = await firmDetail(mine.id);
    expect([after.status, after.cancelReason, after.history.length]).toEqual([
      'SCHEDULED',
      null,
      1,
    ]);
    // A whole pair (an emoji) is ordinary text.
    exact(
      MyAppointment,
      await portal('post', `/${mine.id}/cancel`, people.clientA, { reason: 'Sick 🤒 (fake)' }),
    );
    expect((await firmDetail(mine.id)).cancelReason).toBe('Sick 🤒 (fake)');
  });
});

describe('audit', () => {
  it('records the client’s reads and changes with ids and times only', async () => {
    const mine = await book(people.clientB, consult.id, at(13, '09:00'));
    exact(
      MyAppointment,
      await portal('post', `/${mine.id}/cancel`, people.clientB, { reason: 'Private matter' }),
    );
    exact(MyAppointmentList, await portal('get', '?when=past', people.clientB));
    const rows = await asOwner(ids.firmP, (tx) =>
      tx.auditLog.findMany({ where: { businessId: ids.firmP }, orderBy: { createdAt: 'asc' } }),
    );
    const forIt = rows.filter((r) => r.entityId === mine.id);
    expect(forIt.map((r) => [r.action, r.actorUserId])).toEqual([
      ['appointment.booked', people.clientB.id],
      // Review 2 (B8): the confirmation it sent, for the notice history.
      ['appointment.confirmation_sent', people.clientB.id],
      ['appointment.cancelled', people.clientB.id],
    ]);
    expect(forIt[2]?.metadata).toEqual({
      by: 'CLIENT',
      clientId: ids.cB,
      from: {
        startsAt: at(13, '09:00'),
        endsAt: at(13, '09:30'),
        staffUserId: expect.any(String),
      },
      to: null,
      reasonGiven: true,
    });
    const viewed = rows.filter(
      (r) => r.action === 'portal.appointments_viewed' && r.actorUserId === people.clientB.id,
    );
    expect(viewed.at(-1)).toMatchObject({
      entityType: 'client',
      entityId: ids.cB,
      metadata: { when: 'past', count: expect.any(Number) },
    });
    const text = JSON.stringify(rows.map((r) => r.metadata));
    for (const secret of ['Private matter', 'travel', 'Fake R12p', 'Jamie', '@r12.test']) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('#108 review, on the portal', () => {
  it('takes ids in any letter case: a same-time reschedule in capitals changes nothing', async () => {
    const mine = await book(people.clientB, consult.id.toUpperCase(), at(20, '09:00'));
    outbox.length = 0;
    const same = exact(
      MyAppointment,
      await portal('post', `/${mine.id.toUpperCase()}/reschedule`, people.clientB, {
        startsAt: at(20, '09:00'),
      }),
    );
    expect(same.startsAt).toBe(at(20, '09:00'));
    expect((await firmDetail(mine.id)).history.map((e) => e.action)).toEqual(['BOOKED']);
    expect(outbox).toEqual([]);
    exact(
      MyAppointment,
      await portal('post', `/${mine.id.toUpperCase()}/cancel`, people.clientB, {}),
    );
  });

  it('writes the history row in the change: when it fails, nothing is booked, and the retry books', async () => {
    const audit = app.get(AuditService);
    const failing = vi
      .spyOn(audit, 'logIn')
      .mockRejectedValueOnce(new Error('The audit insert failed'));
    try {
      const res = await portal('post', '', people.clientB, {
        typeId: consult.id,
        startsAt: at(21, '09:00'),
      });
      expect(res.status).toBe(500);
    } finally {
      failing.mockRestore();
    }
    const retried = await book(people.clientB, consult.id, at(21, '09:00'));
    expect((await firmDetail(retried.id)).history.map((e) => e.action)).toEqual(['BOOKED']);
  });
});

describe('meeting methods (A1), on the portal', () => {
  const detailsOf = (res: Response) =>
    (res.body as { error?: { details?: { path: string; message: string }[] } }).error?.details;
  const notOffered = [
    {
      path: 'locationKind',
      message: 'This appointment type is not offered that way. Choose another method.',
    },
  ];
  let ways: AppointmentType;
  const setMethods = async (methods: string[]) => {
    const res = await firm('put', `/appointment-types/${ways.id}/config`, { methods });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  const bookable = async () =>
    exact(BookableTypeList, await portal('get', '/types', people.clientA)).items.find(
      (t) => t.id === ways.id,
    );
  const bookWith = (who: Who, startsAt: string, locationKind?: string) =>
    portal('post', '', who, {
      typeId: ways.id,
      startsAt,
      ...(locationKind ? { locationKind } : {}),
    });

  beforeAll(async () => {
    ways = exact(
      AppointmentType,
      await firm('post', '/appointment-types', {
        name: `Phone or office ${run}`,
        durationMinutes: 30,
        clientBookable: true,
        methods: ['PHONE', 'IN_PERSON', 'VIDEO'],
      }),
      201,
    );
  });

  it('lists every method of a bookable type, in the firm’s order', async () => {
    expect(await bookable()).toEqual({
      id: ways.id,
      name: ways.name,
      serviceName: null,
      durationMinutes: 30,
      locationKind: 'PHONE',
      methods: ['PHONE', 'IN_PERSON', 'VIDEO'],
      rescheduleCutoffHours: 0,
    });
    await setMethods(['VIDEO', 'PHONE']);
    expect(await bookable()).toMatchObject({ locationKind: 'VIDEO', methods: ['VIDEO', 'PHONE'] });
  });

  it('books in the method the client chooses, else the first; one the type does not offer is 400', async () => {
    await setMethods(['VIDEO', 'PHONE']);
    const refused = await bookWith(people.clientA, at(25, '09:00'), 'IN_PERSON');
    expectError(refused, 400, 'VALIDATION_FAILED');
    expect(detailsOf(refused)).toEqual(notOffered);
    const first = exact(MyAppointment, await bookWith(people.clientA, at(25, '09:00')), 201);
    expect(first.locationKind).toBe('VIDEO');
    const phone = exact(
      MyAppointment,
      await bookWith(people.clientA, at(25, '10:00'), 'PHONE'),
      201,
    );
    expect([phone.locationKind, phone.locationDetails]).toEqual(['PHONE', null]);
    expect((await firmDetail(phone.id)).locationKind).toBe('PHONE');
    const rows = await asOwner(ids.firmP, (tx) =>
      tx.appointment.findMany({
        where: { businessId: ids.firmP, typeId: ways.id, clientId: ids.cA },
        orderBy: { startsAt: 'asc' },
        select: { id: true, locationKind: true },
      }),
    );
    expect(rows).toEqual([
      { id: first.id, locationKind: 'VIDEO' },
      { id: phone.id, locationKind: 'PHONE' },
    ]);
  });

  it('keeps a booked method when the type stops offering it; the client still moves it', async () => {
    await setMethods(['VIDEO', 'PHONE']);
    const a = exact(MyAppointment, await bookWith(people.clientB, at(26, '09:00'), 'PHONE'), 201);
    await setMethods(['VIDEO']);
    const moved = exact(
      MyAppointment,
      await portal('post', `/${a.id}/reschedule`, people.clientB, { startsAt: at(26, '10:00') }),
    );
    expect([moved.locationKind, moved.startsAt]).toEqual(['PHONE', at(26, '10:00')]);
    const refused = await bookWith(people.clientB, at(27, '09:00'), 'PHONE');
    expectError(refused, 400, 'VALIDATION_FAILED');
    expect(detailsOf(refused)).toEqual(notOffered);
  });
});

describe('confirmation (Review 2, row 8)', () => {
  const mineNow = async (who: Who) => exact(MyAppointmentList, await portal('get', '', who)).items;
  const confirm = (id: string, who: Who = people.clientA) => portal('post', `/${id}/confirm`, who);

  it('the firm books it and the client is asked; once they confirm, the firm sees it and reminders stop asking', async () => {
    outbox.length = 0;
    const a = await firmBook({
      clientId: ids.cA,
      staffUserId: people.staffP1.id,
      typeId: consult.id,
      startsAt: at(20, '09:00'),
    });
    // The booking email asks the client to confirm, and the portal shows it waiting.
    const booked = outbox.find((m) => m.template === 'appointment.booked');
    expect((booked?.data as { confirmAsk?: boolean }).confirmAsk).toBe(true);
    expect((await mineNow(people.clientA)).find((m) => m.id === a.id)?.needsConfirmation).toBe(
      true,
    );

    const confirmed = exact(MyAppointment, await confirm(a.id));
    expect([confirmed.id, confirmed.needsConfirmation]).toEqual([a.id, false]);
    expect(outbox).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          template: 'appointment.booked',
          data: expect.objectContaining({
            noticeKind: 'CONFIRMED',
            confirmAsk: false,
            appointmentId: a.id,
            link: expect.any(String),
          }),
        }),
      ]),
    );
    // Again changes nothing.
    expect(exact(MyAppointment, await confirm(a.id)).needsConfirmation).toBe(false);
    // The firm's calendar has it Confirmed.
    const record = await firm('get', `/appointments/${a.id}/record`);
    expect((record.body as { status: string }).status).toBe('CONFIRMED');
    // A reminder now just reminds.
    outbox.length = 0;
    expect((await firm('post', `/appointments/${a.id}/send-reminder`, {})).status).toBe(200);
    const reminder = outbox.find((m) => m.template === 'appointment.reminder');
    expect((reminder?.data as { confirmAsk?: boolean }).confirmAsk).toBe(false);
    // Audited once, with ids only.
    const rows = await asOwner(ids.firmP, (tx) =>
      tx.auditLog.findMany({
        where: { businessId: ids.firmP, action: 'appointment.confirmed', entityId: a.id },
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.metadata).toMatchObject({ by: 'CLIENT' });
    // Client Portal Review 3 R17: the firm sees the confirmation in the appointment's history,
    // and the assigned staff member gets one bell (a second confirm adds none).
    const history = (await firmDetail(a.id)).history;
    expect(history.filter((e) => e.action === 'CONFIRMED')).toEqual([
      expect.objectContaining({
        action: 'CONFIRMED',
        by: expect.objectContaining({ kind: 'CLIENT' }),
      }),
    ]);
    const bells = await asOwner(ids.firmP, (tx) =>
      tx.notification.findMany({
        where: { businessId: ids.firmP, type: 'appointment.confirmed', entityId: a.id },
        select: { recipientUserId: true },
      }),
    );
    expect(bells.map((b) => b.recipientUserId)).toContain(people.staffP1.id);
    expect(new Set(bells.map((b) => b.recipientUserId)).size).toBe(bells.length);
  });

  it("one the client booked never asks; another client's is 404; a cancelled one is 409", async () => {
    const own = await book(people.clientA, consult.id, at(21, '09:00'));
    expect(own.needsConfirmation).toBe(false);
    const theirs = await firmBook({
      clientId: ids.cA,
      staffUserId: people.staffP1.id,
      typeId: consult.id,
      startsAt: at(21, '11:00'),
    });
    expectError(await confirm(theirs.id, people.clientB), 404, 'NOT_FOUND');
    exact(Appointment, await firm('post', `/appointments/${theirs.id}/cancel`, {}));
    expectError(await confirm(theirs.id), 409, 'APPOINTMENT_CLOSED');
  });
});

describe('booking rules (Review 2 row 2): Minimum Notice and Booking Window, on the portal', () => {
  // Days of margin keep these independent of the time of day the test runs: day 1 and day 2 are
  // always less than 72 hours away and more than 12 hours away; day 28 is always within 30 days
  // and more than 72 hours away; day 31 is always more than 30 days away.
  let notice: AppointmentType;
  let days: AppointmentType;
  let hours: AppointmentType;
  let buffered: AppointmentType;
  const starts = async (typeId: string, n: number) =>
    exact(
      MySlotList,
      await portal('get', `/slots?typeId=${typeId}&from=${day(n)}&to=${day(n)}`, people.clientB),
    ).slots.map((s) => s.startsAt);
  const refused = async (res: Response) => expectError(res, 409, 'SLOT_UNAVAILABLE');

  beforeAll(async () => {
    const make = async (name: string, config: object) => {
      const made = exact(
        AppointmentType,
        await firm('post', '/appointment-types', {
          name: `${name} ${run}`,
          durationMinutes: 30,
          clientBookable: true,
        }),
        201,
      );
      const res = await firm('put', `/appointment-types/${made.id}/config`, config);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      return made;
    };
    notice = await make('Notice 72h', { minNoticeHours: 72 });
    days = await make('Window 30d', { maxWindowDays: 30 });
    hours = await make('Window 12h', { maxWindowHours: 12 });
    buffered = await make('Buffered 30', { bufferBeforeMinutes: 30, bufferAfterMinutes: 30 });
  });

  it('free starts begin after the notice and end with the window', async () => {
    const all = await starts(consult.id, 28);
    expect(all).toHaveLength(11);
    expect(await starts(notice.id, 2)).toEqual([]);
    expect(await starts(notice.id, 28)).toEqual(all);
    expect(await starts(days.id, 28)).toEqual(all);
    expect(await starts(days.id, 31)).toEqual([]);
    expect(await starts(consult.id, 31)).toHaveLength(11);
    expect(await starts(hours.id, 2)).toEqual([]);
    expect(await starts(hours.id, 28)).toEqual([]);
  });

  it('Book and Reschedule refuse a start outside them (409 SLOT_UNAVAILABLE)', async () => {
    const book = (typeId: string, startsAt: string) =>
      portal('post', '', people.clientB, { typeId, startsAt });
    await refused(await book(notice.id, at(1, '11:30')));
    await refused(await book(days.id, at(31, '10:00')));
    await refused(await book(hours.id, at(28, '10:00')));
    // The same starts are free for a type without rules.
    exact(MyAppointment, await book(consult.id, at(31, '10:00')), 201);
    const mine = exact(MyAppointment, await book(notice.id, at(28, '10:00')), 201);
    // A new time of the type's appointment keeps to its rules too.
    await refused(
      await portal('post', `/${mine.id}/reschedule`, people.clientB, { startsAt: at(1, '11:30') }),
    );
    const moved = exact(
      MyAppointment,
      await portal('post', `/${mine.id}/reschedule`, people.clientB, { startsAt: at(28, '11:00') }),
    );
    expect(moved.startsAt).toBe(at(28, '11:00'));
  });

  it('R4: free starts and Book keep the type’s buffers free around the staff’s appointments', async () => {
    // Both members busy 10:00-10:30 on day 29; a 30-minute type with 30 minutes before and after.
    await firmBook({ clientId: ids.cX, staffUserId: people.staffP1.id, startsAt: at(29, '10:00') });
    await firmBook({ clientId: ids.cY, staffUserId: people.staffP2.id, startsAt: at(29, '10:00') });
    const local = (list: string[]) => list.map((t) => at(29, t));
    expect(await starts(consult.id, 29)).toEqual(
      local(['09:00', '09:15', '09:30', '10:30', '10:45', '11:00', '11:15', '11:30']),
    );
    // 09:00 ends at 09:30 and its buffer at 10:00 (touching); 11:00's buffer starts at 10:30.
    expect(await starts(buffered.id, 29)).toEqual(local(['09:00', '11:00', '11:15', '11:30']));
    await refused(
      await portal('post', '', people.clientB, { typeId: buffered.id, startsAt: at(29, '10:45') }),
    );
    const booked = exact(
      MyAppointment,
      await portal('post', '', people.clientB, { typeId: buffered.id, startsAt: at(29, '11:00') }),
      201,
    );
    // The booking keeps the type's buffers, as one the firm makes.
    const kept = await asOwner(ids.firmP, (tx) =>
      tx.appointment.findUniqueOrThrow({
        where: { id: booked.id },
        select: { bufferBeforeMinutes: true, bufferAfterMinutes: true },
      }),
    );
    expect(kept).toEqual({ bufferBeforeMinutes: 30, bufferAfterMinutes: 30 });
  });
});

describe('Block same-day rescheduling (Appointments Review 4 R13), on the portal', () => {
  const setBlock = async (on: boolean) => {
    const res = await firm('put', '/appointments/settings', { blockSameDayReschedule: on });
    expect([
      res.status,
      (res.body as { blockSameDayReschedule?: boolean }).blockSameDayReschedule,
    ]).toEqual([200, on]);
  };
  const slotsFor = async (id: string, n: number) =>
    exact(
      MySlotList,
      await portal(
        'get',
        `/slots?typeId=${consult.id}&from=${day(n)}&to=${day(n)}&excludeAppointmentId=${id}`,
        people.clientA,
      ),
    );
  const move = (id: string, startsAt: string) =>
    portal('post', `/${id}/reschedule`, people.clientA, { startsAt });

  beforeAll(() => setBlock(true));
  afterAll(() => setBlock(false));

  it('lists no other time on the same day and refuses one (409); another day moves; cancel stays', async () => {
    const mine = await book(people.clientA, consult.id, at(17, '09:00'));
    // The picker: no time of its own day, which it names; the next day lists its times.
    const sameDay = await slotsFor(mine.id, 17);
    expect([sameDay.slots, sameDay.blockedDay]).toEqual([[], day(17)]);
    const nextDay = await slotsFor(mine.id, 18);
    expect(nextDay.blockedDay).toBe(day(17));
    expect(nextDay.slots.map((s) => s.startsAt)).toContain(at(18, '10:00'));
    outbox.length = 0;
    const refused = await move(mine.id, at(17, '10:00'));
    expectError(refused, 409, 'SAME_DAY_RESCHEDULE_BLOCKED');
    expect((refused.body as { error: { message: string } }).error.message).toBe(
      "Your firm doesn't allow moving an appointment to another time on the same day. Choose another day.",
    );
    expect(outbox).toEqual([]);
    const kept = await firmDetail(mine.id);
    expect([kept.startsAt, kept.rescheduleCount, kept.history.length]).toEqual([
      at(17, '09:00'),
      0,
      1,
    ]);
    // Its own time again is no move, so nothing to refuse.
    expect(exact(MyAppointment, await move(mine.id, at(17, '09:00'))).startsAt).toBe(
      at(17, '09:00'),
    );
    const moved = exact(MyAppointment, await move(mine.id, at(18, '10:00')));
    expect(moved.startsAt).toBe(at(18, '10:00'));
    // On its new day the rule follows it: another time that day is refused too.
    expectError(await move(mine.id, at(18, '11:00')), 409, 'SAME_DAY_RESCHEDULE_BLOCKED');
    const cancelled = exact(
      MyAppointment,
      await portal('post', `/${mine.id}/cancel`, people.clientA, {}),
    );
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('staff still move it to another time the same day', async () => {
    const theirs = await firmBook({
      clientId: ids.cA,
      staffUserId: people.staffP1.id,
      typeId: consult.id,
      startsAt: at(19, '09:00'),
    });
    // Its staff member moves it within the day (the firm app is not limited).
    const moved = exact(
      Appointment,
      await firm(
        'post',
        `/appointments/${theirs.id}/reschedule`,
        { startsAt: at(19, '10:00') },
        people.staffP1,
      ),
    );
    expect(moved.startsAt).toBe(at(19, '10:00'));
    // The client cannot move it within that day.
    expectError(await move(theirs.id, at(19, '11:00')), 409, 'SAME_DAY_RESCHEDULE_BLOCKED');
  });

  it('with the setting off, the client moves within the day as before', async () => {
    await setBlock(false);
    try {
      const mine = await book(people.clientA, consult.id, at(22, '09:00'));
      const list = await slotsFor(mine.id, 22);
      expect(list.blockedDay).toBeUndefined();
      expect(list.slots.map((s) => s.startsAt)).toContain(at(22, '10:00'));
      expect(exact(MyAppointment, await move(mine.id, at(22, '10:00'))).startsAt).toBe(
        at(22, '10:00'),
      );
    } finally {
      await setBlock(true);
    }
  });
});
