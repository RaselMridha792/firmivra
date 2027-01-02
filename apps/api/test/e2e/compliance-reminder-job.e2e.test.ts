// End-to-end: the scheduled Compliance reminders (firmivra-team #91): the job sends a deadline's
// saved reminders on the firm's own day, once per deadline, date, reminder day and person, to who
// Send Reminder Now reaches. The database and the outbox are real; only the mail provider is not.
// Synthetic data only; fixed future dates, so nothing depends on the time of day.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, type Database, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { ComplianceDeadline, ReminderNowPreview } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import {
  COMPLIANCE_REMINDER_LOCK_KEY,
  complianceJobsOn,
  ComplianceReminderJob,
} from '../../src/compliance/compliance-reminder.job.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { DATABASE } from '../../src/database/database.module.js';
import { ReminderJobs } from '../../src/notifications/reminder-jobs.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `crem-${key}-${run}@crem.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  adminA: person('admin-a'),
  ownerB: person('owner-b'),
  clientA: person('client-a'),
  spouseA: person('spouse-a'),
};
type Who = { id: string; email: string };
const ids = { firmA: '', firmB: '' };
const s = { a: '', b: '' };
let accountA = '';

const outbox: NotifyMessage[] = [];
const delivery = { failing: false };
let app: INestApplication;
let job: ComplianceReminderJob;
const tokens = new Map<string, string>();

async function call(
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  body?: object,
  firm: 'firmA' | 'firmB' = 'firmA',
): Promise<Response> {
  const { email } = firm === 'firmA' ? people.ownerA : people.ownerB;
  if (!tokens.has(email)) {
    const res = await request(app.getHttpServer()).post('/api/v1/dev/token').send({ email });
    tokens.set(email, (res.body as { token: string }).token);
  }
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/compliance${path}`)
    .set('x-business-id', ids[firm])
    .set('authorization', `Bearer ${tokens.get(email)}`);
  const res = await (body ? req.send(body) : req);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res;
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

const EMAIL_APP = { inApp: true, channels: ['EMAIL'] };
let n = 0;
/** A deadline due on 2031-05-20 with one reminder 7 days before (2031-05-13), unless said. */
async function mk(body: object = {}, firm: 'firmA' | 'firmB' = 'firmA') {
  const res = await call(
    'post',
    '/deadlines',
    {
      clientId: firm === 'firmA' ? s.a : s.b,
      name: `Fake deadline ${run} ${(n += 1)}`,
      type: 'TAX_FILING',
      dueOn: '2031-05-20',
      assignedUserId: firm === 'firmA' ? people.staffA.id : people.ownerB.id,
      reminders: [{ daysBefore: 7, ...EMAIL_APP }],
      ...body,
    },
    firm,
  );
  return ComplianceDeadline.parse(res.body);
}
const change = (id: string, data: object) =>
  asOwner(ids.firmA, (tx) => tx.complianceDeadline.update({ where: { id }, data }));
const sends = (id: string, businessId = ids.firmA) =>
  asOwner(businessId, (tx) =>
    tx.complianceReminderSend.findMany({
      where: { deadlineId: id },
      orderBy: [{ createdAt: 'asc' }, { channel: 'asc' }],
    }),
  );
const bells = (id: string, businessId = ids.firmA) =>
  asOwner(businessId, (tx) => tx.notification.findMany({ where: { entityId: id } }));
/** Noon in New York (firm A's zone) on that day. */
const noon = (day: string) => new Date(`${day}T16:00:00Z`);
const runAt = (now: Date | string, ...firms: string[]) =>
  job.run({
    now: typeof now === 'string' ? noon(now) : now,
    businessIds: firms.length ? firms : [ids.firmA],
  });
const mailed = (d: ComplianceDeadline) =>
  outbox.filter((m) => (m.data as { title?: string }).title === d.name).map((m) => m.to);

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      const pool = key === 'clientA' || key === 'spouseA' ? 'CLIENT' : 'STAFF';
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool, email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `crem-${key.toLowerCase()}-${run}`;
      ids[key] = (await tx.business.create({ data: { slug, name: slug, status: 'ACTIVE' } })).id;
    }
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    const businessId = ids.firmA;
    for (const [p, role] of [
      [people.ownerA, 'OWNER'],
      [people.adminA, 'ADMIN'],
      [people.staffA, 'STAFF'],
    ] as const) {
      await tx.membership.create({
        data: { businessId, userId: p.id, role, status: 'ACTIVE' },
      });
    }
    await tx.businessSettings.upsert({
      where: { businessId },
      create: { businessId, timezone: 'America/New_York' },
      update: { timezone: 'America/New_York' },
    });
    s.a = (
      await tx.client.create({
        data: {
          businessId,
          displayName: `Fake Client ${run}`,
          accountType: 'BUSINESS',
          assignedUserId: people.staffA.id,
        },
      })
    ).id;
    const login = async (p: Who, portalRole: 'PRIMARY' | 'SPOUSE') =>
      (
        await tx.clientAccount.create({
          data: {
            businessId,
            clientId: s.a,
            userId: p.id,
            email: p.email,
            status: 'ACTIVE',
            portalRole,
          },
        })
      ).id;
    accountA = await login(people.clientA, 'PRIMARY');
    await login(people.spouseA, 'SPOUSE');
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmB }, async (tx) => {
    const businessId = ids.firmB;
    await tx.membership.create({
      data: { businessId, userId: people.ownerB.id, role: 'OWNER', status: 'ACTIVE' },
    });
    await tx.businessSettings.upsert({
      where: { businessId },
      create: { businessId, timezone: 'Asia/Dhaka' },
      update: { timezone: 'Asia/Dhaka' },
    });
    s.b = (
      await tx.client.create({
        data: { businessId, displayName: `Fake B ${run}`, accountType: 'BUSINESS' },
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
        if (delivery.failing) return Promise.reject(new Error('provider down'));
        outbox.push(message);
        return Promise.resolve();
      },
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  job = app.get(ComplianceReminderJob);
});
afterAll(async () => {
  await app?.close();
});
beforeEach(() => {
  outbox.length = 0;
  delivery.failing = false;
});

describe('the scheduled compliance reminders', () => {
  it('reach the assigned member on the day, by bell and email, recorded and audited once', async () => {
    const d = await mk({ clientVisible: true });
    await runAt('2031-05-12');
    expect(await sends(d.id)).toEqual([]);
    expect(await runAt('2031-05-13')).toEqual({ skipped: false, reminded: 1 });
    expect(mailed(d)).toEqual([people.staffA.email]);
    // Later that day, a new job after a restart, and two at once.
    await runAt('2031-05-13');
    await Promise.all([runAt('2031-05-13'), runAt('2031-05-13')]);
    await runAt('2031-05-14');
    expect(mailed(d)).toHaveLength(1);
    expect((await bells(d.id)).map((b) => b.recipientUserId)).toEqual([people.staffA.id]);
    expect(
      (await sends(d.id)).map((r) => [r.kind, r.channel, r.status, r.recipientUserId]),
    ).toEqual([
      ['SCHEDULED', 'IN_APP', 'SENT', people.staffA.id],
      ['SCHEDULED', 'EMAIL', 'SENT', people.staffA.id],
    ]);
    const audits = await asOwner(ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: d.id, action: 'compliance.deadline.reminder-sent' },
      }),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorUserId: null,
      metadata: { actor: 'job', daysBefore: 7, recipientId: people.staffA.id },
    });
    expect(JSON.stringify(audits[0]!.metadata)).not.toContain('@');
    // The history of the deadline shows it, sent by nobody by hand.
    const seen = await call('get', `/deadlines/${d.id}/reminder-now`);
    const { history } = ReminderNowPreview.parse(seen.body);
    expect(history.map((h) => [h.channel, h.sentBy, h.status])).toContainEqual([
      'EMAIL',
      null,
      'SENT',
    ]);
  });

  it('use the firm’s own day, from 9:00', async () => {
    const d = await mk();
    // 9 pm on May 12 in New York is already May 13 in UTC.
    await runAt(new Date('2031-05-13T01:00:00Z'));
    await runAt(new Date('2031-05-13T12:59:00Z'));
    expect(await bells(d.id)).toEqual([]);
    await runAt(new Date('2031-05-13T13:00:00Z'));
    expect(await bells(d.id)).toHaveLength(1);
  });

  it('go once per reminder day, also when the reminders are saved again', async () => {
    const reminders = [
      { daysBefore: 7, ...EMAIL_APP },
      { daysBefore: 0, inApp: true },
    ];
    const d = await mk({ reminders });
    await runAt('2031-05-13');
    await call('put', `/deadlines/${d.id}/reminders`, { reminders });
    await runAt('2031-05-13');
    expect(mailed(d)).toHaveLength(1);
    // The due day's is in-app only.
    await runAt('2031-05-20');
    expect(await bells(d.id)).toHaveLength(2);
    expect(mailed(d)).toHaveLength(1);
    expect((await sends(d.id)).map((r) => r.channel)).toEqual(['IN_APP', 'EMAIL', 'IN_APP']);
  });

  it('move with a changed due date and count from an extension', async () => {
    const d = await mk();
    await call('patch', `/deadlines/${d.id}`, { dueOn: '2031-06-20' });
    await runAt('2031-05-13');
    expect(await bells(d.id)).toEqual([]);
    await runAt('2031-06-13');
    expect(await bells(d.id)).toHaveLength(1);
    await change(d.id, {
      extensionFiledOn: new Date('2031-06-14'),
      extendedDueOn: new Date('2031-10-15'),
    });
    await runAt('2031-10-08');
    const rows = await sends(d.id);
    expect(new Set(rows.map((r) => r.firedFor?.toISOString().slice(0, 10)))).toEqual(
      new Set(['2031-06-20', '2031-10-15']),
    );
  });

  it('follow the firm default while inherited, and a deadline’s own replace it', async () => {
    await call('patch', '/settings', { defaultReminders: [{ daysBefore: 30, ...EMAIL_APP }] });
    const inherits = await mk({ reminders: undefined });
    const own = await mk();
    await call('patch', '/settings', { defaultReminders: [{ daysBefore: 21, ...EMAIL_APP }] });
    await runAt('2031-04-20');
    await runAt('2031-04-29');
    expect(await bells(inherits.id)).toHaveLength(1);
    expect((await sends(inherits.id)).map((r) => r.channel)).toEqual(['IN_APP', 'EMAIL']);
    expect(await bells(own.id)).toEqual([]);
    await call('patch', '/settings', { defaultReminders: [] });
  });

  it('send nothing for a closed or archived deadline, an archived client or no assignee', async () => {
    const closed = [];
    for (const status of ['COMPLETED', 'NOT_APPLICABLE', 'CANCELLED']) {
      const d = await mk();
      await change(d.id, {
        status,
        ...(status === 'COMPLETED' ? { completedAt: new Date() } : {}),
        ...(status === 'NOT_APPLICABLE' ? { notApplicableReason: 'Fake reason' } : {}),
      });
      closed.push(d);
    }
    const archived = await mk();
    await change(archived.id, { archivedAt: new Date() });
    const alone = await mk({ assignedUserId: undefined });
    const gone = await mk({ dueOn: '2031-08-20' });
    await runAt('2031-05-13');
    const archive = (archivedAt: Date | null) =>
      asOwner(ids.firmA, (tx) => tx.client.update({ where: { id: s.a }, data: { archivedAt } }));
    await archive(new Date());
    await runAt('2031-08-13');
    await archive(null);
    for (const d of [...closed, archived, alone, gone]) {
      expect(await bells(d.id)).toEqual([]);
      expect(await sends(d.id)).toEqual([]);
    }
    expect(outbox.map((m) => (m.data as { title: string }).title)).not.toContain(closed[0]!.name);
  });

  it('reach the client’s main login only when the recurring definition says so', async () => {
    const made = async (remindClient: boolean, clientVisible: boolean) => {
      const d = await mk({ clientVisible });
      const { id: recurrenceId } = await asOwner(ids.firmA, (tx) =>
        tx.complianceRecurrence.create({
          data: {
            businessId: ids.firmA,
            name: `Fake recurring ${run} ${(n += 1)}`,
            type: 'TAX_FILING',
            frequency: 'ANNUAL',
            startOn: new Date('2031-01-01'),
            clientVisible: true,
            remindClient,
          },
        }),
      );
      await change(d.id, { recurrenceId });
      return d;
    };
    const chosen = await made(true, true);
    const hidden = await made(true, false);
    const not = await made(false, true);
    await runAt('2031-05-13');
    await runAt('2031-05-13');
    expect(mailed(chosen).sort()).toEqual([people.clientA.email, people.staffA.email].sort());
    expect(mailed(hidden)).toEqual([people.staffA.email]);
    expect(mailed(not)).toEqual([people.staffA.email]);
    const rows = await sends(chosen.id);
    expect(rows.filter((r) => r.recipientClientAccountId === accountA)).toHaveLength(2);
    expect(rows).toHaveLength(4);
  });

  it('record a failed email, and its delivery once the outbox retried it', async () => {
    const d = await mk();
    delivery.failing = true;
    await runAt('2031-05-13');
    await runAt('2031-05-13');
    expect((await sends(d.id)).map((r) => [r.channel, r.status, r.errorCode])).toEqual([
      ['IN_APP', 'SENT', null],
      ['EMAIL', 'FAILED', 'NOT_DELIVERED'],
    ]);
    delivery.failing = false;
    await app.get(ReminderJobs).run('email-retries', {
      now: new Date(Date.now() + 60 * 60_000),
      businessIds: [ids.firmA],
    });
    await runAt('2031-05-13');
    expect(mailed(d)).toHaveLength(1);
    expect((await sends(d.id)).map((r) => [r.channel, r.status])).toEqual([
      ['IN_APP', 'SENT'],
      ['EMAIL', 'FAILED'],
      ['EMAIL', 'SENT'],
    ]);
  });

  it('record the retried email as sent when the provider already confirmed or returned it', async () => {
    // Clients Review 3 R01: SES's event can move the email past SENT before the next run reads it.
    for (const event of [
      { status: 'DELIVERED' as const, deliveredAt: new Date() },
      { status: 'BOUNCED' as const, bouncedAt: new Date(), lastError: 'BOUNCE_PERMANENT' },
    ]) {
      const d = await mk();
      delivery.failing = true;
      await runAt('2031-05-13');
      delivery.failing = false;
      await app.get(ReminderJobs).run('email-retries', {
        now: new Date(Date.now() + 60 * 60_000),
        businessIds: [ids.firmA],
      });
      const { count } = await app
        .get<Database>(DATABASE)
        .forBusiness(ids.firmA)
        .notificationDelivery.updateMany({
          where: {
            businessId: ids.firmA,
            channel: 'EMAIL',
            status: 'SENT',
            notification: { entityId: d.id },
          },
          data: event,
        });
      expect(count).toBe(1);
      await runAt('2031-05-13');
      expect((await sends(d.id)).map((r) => [r.channel, r.status])).toEqual([
        ['IN_APP', 'SENT'],
        ['EMAIL', 'FAILED'],
        ['EMAIL', 'SENT'],
      ]);
      expect(mailed(d)).toHaveLength(1);
    }
  });

  it('say that a text was not sent, and still write the bell item', async () => {
    const d = await mk({ reminders: [{ daysBefore: 7, inApp: false, channels: ['SMS'] }] });
    await runAt('2031-05-13');
    expect(await bells(d.id)).toHaveLength(1);
    expect(mailed(d)).toEqual([]);
    expect((await sends(d.id)).map((r) => [r.channel, r.errorCode])).toEqual([
      ['IN_APP', null],
      ['SMS', 'NOT_AVAILABLE'],
    ]);
  });

  it('keep each firm to its own deadlines, people and day', async () => {
    const a = await mk();
    const b = await mk({}, 'firmB');
    // 5 am UTC on May 13: 11:00 in Dhaka, 1:00 in New York.
    await runAt(new Date('2031-05-13T05:00:00Z'), ids.firmA, ids.firmB);
    expect(await bells(a.id)).toEqual([]);
    expect((await bells(b.id, ids.firmB)).map((x) => x.recipientUserId)).toEqual([
      people.ownerB.id,
    ]);
    expect(mailed(b)).toEqual([people.ownerB.email]);
    await runAt('2031-05-13');
    expect(mailed(a)).toEqual([people.staffA.email]);
    // Neither firm's scope sees the other's records.
    expect(await sends(b.id, ids.firmB)).toHaveLength(2);
    const database = app.get<Database>(DATABASE);
    const under = (firm: string, id: string) =>
      database.forBusiness(firm).complianceReminderSend.count({ where: { deadlineId: id } });
    expect(await under(ids.firmA, b.id)).toBe(0);
    expect(await under(ids.firmB, a.id)).toBe(0);
    expect(await under(ids.firmA, a.id)).toBe(2);
  });

  /** The firm's past due switches, put back after. */
  const withSettings = async (body: object, work: () => Promise<void>) => {
    await call('patch', '/settings', body);
    try {
      await work();
    } finally {
      await call('patch', '/settings', { sendPastDueNotice: false, escalateToManager: false });
    }
  };
  const recurring = async (id: string, switches: object) => {
    const { id: recurrenceId } = await asOwner(ids.firmA, (tx) =>
      tx.complianceRecurrence.create({
        data: {
          businessId: ids.firmA,
          name: `Fake recurring ${run} ${(n += 1)}`,
          type: 'TAX_FILING',
          frequency: 'ANNUAL',
          startOn: new Date('2031-01-01'),
          ...switches,
        },
      }),
    );
    await change(id, { recurrenceId });
  };
  const managers = [people.ownerA.email, people.adminA.email].sort();

  it('a past due notice goes to the assigned member once, the day after the due date', async () => {
    const d = await mk({ reminders: [] });
    await runAt('2031-05-21');
    expect(mailed(d)).toEqual([]);
    await withSettings({ sendPastDueNotice: true }, async () => {
      await runAt('2031-05-20');
      // 8 AM in New York: before the firm's reminders go out.
      await runAt(new Date('2031-05-21T12:00:00Z'));
      expect(mailed(d)).toEqual([]);
      await runAt('2031-05-21');
      await runAt('2031-05-21');
      await runAt('2031-05-22');
      await runAt('2031-06-03');
    });
    expect(mailed(d)).toEqual([people.staffA.email]);
    expect((await bells(d.id)).map((b) => [b.type, b.recipientUserId])).toEqual([
      ['compliance_deadline.past_due', people.staffA.id],
    ]);
    expect((await sends(d.id)).map((r) => [r.kind, r.channel, r.status])).toEqual([
      ['SCHEDULED', 'IN_APP', 'SENT'],
      ['SCHEDULED', 'EMAIL', 'SENT'],
    ]);
    const audits = await asOwner(ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: d.id, action: 'compliance.deadline.reminder-sent' },
      }),
    );
    expect(audits.map((a) => a.metadata)).toEqual([
      expect.objectContaining({ notice: 'PAST_DUE', daysPastDue: 1 }),
    ]);
  });

  it('a past due notice goes to the Owners and Admins when nobody has the deadline, and never once it is completed', async () => {
    const open = await mk({ reminders: [], assignedUserId: null });
    const done = await mk({ reminders: [] });
    await change(done.id, { status: 'COMPLETED', completedAt: new Date() });
    const extended = await mk({ reminders: [] });
    await change(extended.id, {
      extensionFiledOn: new Date('2031-05-10'),
      extendedDueOn: new Date('2031-06-20'),
    });
    await withSettings({ sendPastDueNotice: true }, async () => {
      await runAt('2031-05-21');
    });
    expect(mailed(open).sort()).toEqual(managers);
    expect(mailed(done)).toEqual([]);
    expect(mailed(extended)).toEqual([]);
  });

  it('escalates to the Owners and Admins after the firm’s number of days, once', async () => {
    const d = await mk({ reminders: [] });
    await withSettings({ escalateToManager: true, escalateAfterDays: 4 }, async () => {
      await runAt('2031-05-23');
      expect(mailed(d)).toEqual([]);
      await runAt('2031-05-24');
      await runAt('2031-05-25');
      await runAt('2031-06-04');
    });
    expect(mailed(d).sort()).toEqual(managers);
  });

  it('a recurring deadline’s own switches send them while the firm’s are off', async () => {
    const own = await mk({ reminders: [] });
    await recurring(own.id, { sendPastDueNotice: true });
    const none = await mk({ reminders: [] });
    await recurring(none.id, {});
    await runAt('2031-05-21');
    await runAt('2031-05-22');
    expect(mailed(own)).toEqual([people.staffA.email]);
    expect(mailed(none)).toEqual([]);
  });

  it('tells the team of a new recurring deadline once, in the bell only, when it says to', async () => {
    const told = await mk({ reminders: [] });
    await recurring(told.id, { notifyTeam: true });
    const quiet = await mk({ reminders: [] });
    await recurring(quiet.id, {});
    await runAt(new Date());
    await runAt(new Date());
    const items = await bells(told.id);
    expect(items.map((b) => b.recipientUserId).sort()).toEqual(
      [people.ownerA.id, people.adminA.id, people.staffA.id].sort(),
    );
    expect(new Set(items.map((b) => b.type))).toEqual(new Set(['compliance_deadline.created']));
    expect(mailed(told)).toEqual([]);
    expect(await bells(quiet.id)).toEqual([]);
  });

  it('skip a run while another task holds the lock', async () => {
    const database = app.get<Database>(DATABASE);
    const result = await database.withScope({ kind: 'platform' }, async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${COMPLIANCE_REMINDER_LOCK_KEY}::bigint)::text`;
      return runAt('2031-05-13');
    });
    expect(result).toEqual({ skipped: true });
  });

  it('run unless COMPLIANCE_JOBS=off, and not in tests unless on', () => {
    expect(complianceJobsOn({ NODE_ENV: 'production' })).toBe(true);
    expect(complianceJobsOn({ NODE_ENV: 'production', COMPLIANCE_JOBS: 'off' })).toBe(false);
    expect(complianceJobsOn({ NODE_ENV: 'test' })).toBe(false);
    expect(() => complianceJobsOn({ COMPLIANCE_JOBS: 'yes' })).toThrow('COMPLIANCE_JOBS');
  });
});
