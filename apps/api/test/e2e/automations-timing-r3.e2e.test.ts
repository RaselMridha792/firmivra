// Automations Review 3 R20, R21, R22: a delay in business days (the firm's zone, hours and closed
// days), a delay that counts from the previous action, and Time Saved that keeps past figures
// at the minutes in force when each action finished. Synthetic firms, people and clients only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AutomationEventConfirmation,
  AutomationExplanation,
  AutomationMatches,
  AutomationOverview,
  AutomationPreview,
  AutomationRuleDetail,
  AutomationRunDetail,
  AutomationRunPage,
  AutomationSettingsView,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { addDays, zonedDate, zonedInstant } from '../../src/appointments/calendar.js';
import { dueMoment } from '../../src/automations/matching.js';
import { AUTOMATION_FILES, type AutomationFiles } from '../../src/automations/automation-files.js';
import {
  type BusinessCalendar,
  STANDARD_HOURS,
  businessDaysLater,
  isBusinessDay,
} from '../../src/automations/business-days.js';
import { AutomationsReadService } from '../../src/automations/automations-read.service.js';
import { AutomationEngine } from '../../src/automations/engine.service.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

const files: AutomationFiles = {
  put: () => Promise.resolve(),
  presignDownload: (input: { key: string }) => Promise.resolve(`memory:${input.key}`),
};

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const owner = { id: randomUUID(), email: `r3t-owner-${run}@r3t.test` };
const NY = 'America/New_York';
let firm = '';

let app: INestApplication;
let engine: AutomationEngine;
let token = '';
let viewers = 0;
const viewer = () => `198.61.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

async function asOwner<T>(
  scope: Parameters<typeof runInScope>[1],
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(db, scope, work);
  } finally {
    await db.$disconnect();
  }
}
const inFirm = <T>(work: Parameters<typeof runInScope<T>>[2]) =>
  asOwner({ kind: 'business', businessId: firm }, work);

async function call(method: 'get' | 'post' | 'put', path: string, body?: object) {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/automations${path}`)
    .set('x-business-id', firm)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const createRule = async (
  actions: object[],
  trigger: object = { module: 'CLIENTS', event: 'client.created' },
) =>
  AutomationRuleDetail.parse(
    ok(
      await call('post', '/rules', {
        name: mark('Timing'),
        category: 'CLIENTS',
        definition: { trigger, actions },
      }),
      201,
    ),
  );
const activate = async (id: string) => ok(await call('post', `/rules/${id}/activate`, {}));
const runsOf = async (ruleId: string) =>
  AutomationRunPage.parse(ok(await call('get', `/runs?ruleId=${ruleId}`)));
const detail = async (id: string) =>
  AutomationRunDetail.parse(ok(await call('get', `/runs/${id}`)));
const newClient = (name: string) =>
  inFirm(
    async (tx) =>
      (
        await tx.client.create({
          data: { businessId: firm, displayName: `${name} ${run} (fake)` },
          select: { id: true },
        })
      ).id,
  );
const timeSaved = async () =>
  AutomationOverview.parse(ok(await call('get', '/overview'))).timeSavedMinutes.value;

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    await tx.user.create({
      data: {
        id: owner.id,
        cognitoSub: owner.id,
        pool: 'STAFF',
        email: owner.email,
        name: 'Fake R3 Timing Owner',
      },
    });
    firm = (
      await tx.business.create({
        data: { slug: `r3t-${run}`, name: `Firm r3t-${run}`, status: 'ACTIVE' },
        select: { id: true },
      })
    ).id;
  });
  await inFirm((tx) =>
    tx.membership.create({
      data: { businessId: firm, userId: owner.id, role: 'OWNER', status: 'ACTIVE' },
    }),
  );
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(AUTOMATION_FILES)
    .useValue(files)
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: () => Promise.resolve() })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  engine = nest.get(AutomationEngine, { strict: false });
  token = (
    (
      await request(app.getHttpServer())
        .post('/api/v1/dev/token')
        .set('x-forwarded-for', viewer())
        .send({ email: owner.email })
        .expect(200)
    ).body as { token: string }
  ).token;
});

afterAll(async () => {
  await app?.close();
});

describe('action timing (Automations Review 3 R20, R21)', () => {
  it('uses firm midnight for date reminders and business days for confirmed-event offsets', async () => {
    const clientId = await newClient('Date offset');
    await inFirm((tx) =>
      tx.complianceDeadline.create({
        data: {
          businessId: firm,
          clientId,
          name: mark('Date deadline'),
          type: 'OTHER',
          dueOn: new Date('2027-01-06T00:00:00Z'),
        },
      }),
    );
    const reminder = await createRule(
      [{ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Two firm days before' } }],
      {
        module: 'COMPLIANCE_DEADLINES',
        event: 'deadline.approaching',
        timing: 'BEFORE',
        offsetValue: 2,
        offsetUnit: 'DAY',
      },
    );
    await activate(reminder.id);
    const firmDayStart = new Date(zonedInstant(NY, '2027-01-04', 0));
    expect(
      dueMoment(
        { timing: 'BEFORE', offsetValue: 2, offsetUnit: 'DAY' },
        new Date('2027-01-06T00:00:00Z'),
        NY,
        undefined,
        true,
      ),
    ).toBe(firmDayStart.getTime());
    expect(
      await engine.scanRule(firm, reminder.id, new Date(firmDayStart.getTime() - 1)),
    ).toMatchObject({
      started: 0,
    });
    expect(await engine.scanRule(firm, reminder.id, firmDayStart)).toMatchObject({ started: 1 });

    await inFirm((tx) =>
      tx.businessSettings.upsert({
        where: { businessId: firm },
        create: { businessId: firm, timezone: NY },
        update: { timezone: NY },
      }),
    );
    ok(await call('put', '/settings', { manualConfirmationEnabled: true }));
    const custom = await createRule(
      [{ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'One business day later' } }],
      {
        module: 'CLIENTS',
        event: 'client.custom_event',
        timing: 'AFTER',
        offsetValue: 1,
        offsetUnit: 'BUSINESS_DAY',
      },
    );
    expect(custom.definition?.trigger.offsetUnit).toBe('BUSINESS_DAY');
    await activate(custom.id);
    const customClientId = await newClient('Business offset');
    const confirmation = AutomationEventConfirmation.parse(
      ok(
        await call('post', '/confirmations', {
          event: 'client.custom_event',
          recordId: customClientId,
          occurrence: mark('Business offset'),
          reference: 'Business offset',
        }),
        201,
      ),
    );
    const start = new Date(confirmation.confirmedAt);
    expect(await engine.scanRule(firm, custom.id, start)).toMatchObject({ started: 0 });
    const expected = businessDaysLater(start, 1, {
      timezone: NY,
      hours: STANDARD_HOURS,
      closed: [],
    });
    expect(await engine.scanRule(firm, custom.id, new Date(expected.getTime() + 1))).toMatchObject({
      started: 1,
    });
  });

  it('refuses a first action counted from a previous one, and part of a business day', async () => {
    const bad = async (actions: object[], path: RegExp) => {
      const res = await call('post', '/rules', {
        name: mark('Bad timing'),
        category: 'CLIENTS',
        definition: { trigger: { module: 'CLIENTS', event: 'client.created' }, actions },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(400);
      expect(JSON.stringify(res.body)).toMatch(path);
    };
    const note = { type: 'ADD_CLIENT_NOTE', config: { body: 'Fake note' } };
    await bad([{ id: 'one', ...note, delayFrom: 'PREVIOUS_ACTION' }], /actions\.0\.delayFrom/);
    await bad(
      [{ id: 'one', ...note, delayMinutes: 90, delayUnit: 'BUSINESS_DAYS' }],
      /actions\.0\.delayMinutes/,
    );
  });

  it('uses past firm holidays for business-day match, preview, explain and runtime', async () => {
    await inFirm((tx) =>
      tx.businessSettings.upsert({
        where: { businessId: firm },
        create: { businessId: firm, timezone: NY },
        update: { timezone: NY },
      }),
    );
    ok(await call('put', '/settings', { manualConfirmationEnabled: true }));

    const today = zonedDate(NY, Date.now());
    const anchorDay = addDays(today, -6);
    const anchor = new Date(zonedInstant(NY, anchorDay, 10 * 60));
    const plain: BusinessCalendar = { timezone: NY, hours: STANDARD_HOURS, closed: [] };
    const holidayDay = zonedDate(NY, businessDaysLater(anchor, 1, plain).getTime());
    const block = {
      startsAt: new Date(zonedInstant(NY, holidayDay, 0)),
      endsAt: new Date(zonedInstant(NY, addDays(holidayDay, 1), 0)),
    };
    await inFirm((tx) =>
      tx.blockedTime.create({
        data: {
          businessId: firm,
          userId: null,
          ...block,
          reason: 'Past business-day test holiday',
        },
      }),
    );

    const trigger = {
      module: 'CLIENTS',
      event: 'client.custom_event',
      timing: 'AFTER',
      offsetValue: 2,
      offsetUnit: 'BUSINESS_DAY',
    } as const;
    const actions = [
      { id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Past holiday test' } },
    ];
    const rule = await createRule(actions, trigger);
    await activate(rule.id);
    const clientId = await newClient('Past holiday');
    const occurrence = mark('Past holiday');
    await inFirm(async (tx) => {
      await tx.automationEventConfirmation.create({
        data: {
          businessId: firm,
          sourceModule: 'CLIENTS',
          eventCode: 'client.custom_event',
          recordKind: 'client',
          recordId: clientId,
          occurrenceKey: `client.custom_event:${clientId}:${occurrence}`,
          clientId,
          confirmedByUserId: owner.id,
          confirmedAt: anchor,
          reference: 'Past holiday',
        },
      });
      await tx.automationRuleVersion.updateMany({
        where: { businessId: firm, ruleId: rule.id },
        data: { createdAt: new Date(anchor.getTime() - 60_000) },
      });
    });

    const due = businessDaysLater(anchor, 2, { ...plain, closed: [block] });
    expect(due.getTime()).toBeLessThan(Date.now());
    const matches = AutomationMatches.parse(
      ok(await call('post', '/rules/matches', { trigger, sample: 5 })),
    );
    expect(matches.matchCount).toBe(1);
    const preview = AutomationPreview.parse(
      ok(
        await call('post', '/rules/validate', {
          definition: { trigger, actions },
        }),
      ),
    );
    expect(preview.matchCount).toBe(1);
    const explanation = AutomationExplanation.parse(
      ok(await call('get', `/rules/${rule.id}/explain?clientId=${clientId}`)),
    );
    expect(explanation.outcome).toBe('DUE_NEXT_CHECK');
    expect(await engine.scanRule(firm, rule.id, due)).toMatchObject({ started: 1 });
  });

  it('counts a delay from when the previous action finished, and business days on the firm calendar', async () => {
    // The firm calendar closes the whole firm on the business day the delay would land on.
    const plain: BusinessCalendar = { timezone: NY, hours: STANDARD_HOURS, closed: [] };
    const closedDay = zonedDate(NY, businessDaysLater(new Date(), 1, plain).getTime());
    const block = {
      startsAt: new Date(zonedInstant(NY, closedDay, 0)),
      endsAt: new Date(zonedInstant(NY, addDays(closedDay, 1), 0)),
    };
    await inFirm((tx) =>
      tx.blockedTime.create({
        data: { businessId: firm, userId: null, ...block, reason: 'Fake firm holiday' },
      }),
    );
    const rule = await createRule([
      { id: 'first', type: 'ADD_CLIENT_NOTE', config: { body: 'First' } },
      {
        id: 'second',
        type: 'ADD_CLIENT_NOTE',
        config: { body: 'An hour after the first' },
        delayMinutes: 60,
        delayFrom: 'PREVIOUS_ACTION',
      },
      {
        id: 'third',
        type: 'ADD_CLIENT_NOTE',
        config: { body: 'One business day on' },
        delayMinutes: 1_440,
        delayUnit: 'BUSINESS_DAYS',
      },
    ]);
    // The definition keeps how each delay was entered.
    expect(rule.definition?.actions.map((a) => [a.delayUnit, a.delayFrom])).toEqual([
      [undefined, undefined],
      [undefined, 'PREVIOUS_ACTION'],
      ['BUSINESS_DAYS', undefined],
    ]);
    await activate(rule.id);
    await newClient('Timing');
    // Scanned once the rule and the client exist (a scan only sees what came before it).
    const start = new Date();
    expect(await engine.scanRule(firm, rule.id, start)).toMatchObject({ started: 1 });
    const r = await detail((await runsOf(rule.id)).items[0]!.id);
    const [first, second, third] = r.actions;
    expect(first).toMatchObject({ status: 'SUCCESS' });
    expect(second).toMatchObject({ status: 'PENDING' });
    expect(third).toMatchObject({ status: 'PENDING' });
    // An hour after the first finished (not after the trigger).
    const gap = Date.parse(second!.scheduledFor!) - Date.parse(first!.finishedAt!);
    expect(gap).toBeGreaterThanOrEqual(60 * 60_000);
    expect(gap).toBeLessThan(60 * 60_000 + 5_000);
    // One business day on, skipping the closed day.
    const expected = businessDaysLater(start, 1, { ...plain, closed: [block] }).getTime();
    expect(Math.abs(Date.parse(third!.scheduledFor!) - expected)).toBeLessThan(60_000);
    expect(zonedDate(NY, Date.parse(third!.scheduledFor!))).not.toBe(closedDay);

    // Not yet at 30 minutes; both have run a minute after the business day's moment.
    expect(await engine.runDue(firm, new Date(start.getTime() + 30 * 60_000))).toBe(0);
    await engine.runDue(firm, new Date(Date.parse(third!.scheduledFor!) + 60_000));
    expect((await detail(r.id)).status).toBe('SUCCESS');
  });
});

describe('Time Saved (Automations Review 3 R22)', () => {
  it('counts successful live actions at the minutes in force when each finished', async () => {
    const before = await timeSaved();
    const rule = await createRule([
      { id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Counted once' } },
    ]);
    await activate(rule.id);
    const per = (ok(await call('get', '/settings')) as { minutesSavedPerAction: number })
      .minutesSavedPerAction;
    await newClient('Saved one');
    expect(await engine.scanRule(firm, rule.id)).toMatchObject({ started: 1 });
    expect(await timeSaved()).toBe(before + per);
    // Scanned again: the same change never counts twice.
    expect(await engine.scanRule(firm, rule.id)).toMatchObject({ started: 0 });
    expect(await timeSaved()).toBe(before + per);

    // The setting changes: what was saved before keeps its own minutes.
    ok(await call('put', '/settings', { minutesSavedPerAction: per + 7 }));
    expect(await timeSaved()).toBe(before + per);
    await newClient('Saved two');
    expect(await engine.scanRule(firm, rule.id)).toMatchObject({ started: 1 });
    expect(await timeSaved()).toBe(before + per + (per + 7));
  });
});

describe('the business-day calendar (Automations Review 3 R20)', () => {
  it('is Monday to Friday with the firm’s hours and closed days; a weekend opening is no business day', async () => {
    const weekdays = (closesFriday: string) =>
      [1, 2, 3, 4, 5].map((weekday) => ({
        weekday,
        opensAt: '09:00',
        closesAt: weekday === 5 ? closesFriday : '17:00',
      }));
    // No office hours saved yet: Monday to Friday, 9:00 to 17:00.
    const before = AutomationSettingsView.parse(ok(await call('get', '/settings')));
    expect(before.timezone).toBe(NY);
    expect(before.businessDays.hours).toEqual(weekdays('17:00'));

    // The main office closes early on Fridays and also opens on Saturdays.
    const office = await inFirm((tx) =>
      tx.firmOffice.create({
        data: { businessId: firm, name: 'Main office (fake)', isMain: true },
        select: { id: true },
      }),
    );
    const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
    await inFirm((tx) =>
      tx.firmOfficeHours.createMany({
        data: [...weekdays('13:00'), { weekday: 6, opensAt: '10:00', closesAt: '14:00' }].map(
          (h) => ({
            businessId: firm,
            officeId: office.id,
            weekday: h.weekday,
            opensAt: time(h.opensAt),
            closesAt: time(h.closesAt),
          }),
        ),
      }),
    );
    // A Wednesday at least a week ahead is a firm holiday; the Thursday has a two-hour block only.
    let holiday = addDays(zonedDate(NY, Date.now()), 7);
    while (new Date(`${holiday}T00:00:00Z`).getUTCDay() !== 3) holiday = addDays(holiday, 1);
    const thursday = addDays(holiday, 1);
    const friday = addDays(holiday, 2);
    const saturday = addDays(holiday, 3);
    const monday = addDays(holiday, 5);
    await inFirm((tx) =>
      tx.blockedTime.createMany({
        data: [
          {
            businessId: firm,
            userId: null,
            startsAt: new Date(zonedInstant(NY, holiday, 0)),
            endsAt: new Date(zonedInstant(NY, thursday, 0)),
            reason: 'Fake firm holiday',
          },
          {
            businessId: firm,
            userId: null,
            startsAt: new Date(zonedInstant(NY, thursday, 10 * 60)),
            endsAt: new Date(zonedInstant(NY, thursday, 12 * 60)),
            reason: 'Fake staff meeting',
          },
        ],
      }),
    );

    const view = AutomationSettingsView.parse(ok(await call('get', '/settings')));
    // Saturday's opening is not listed: business days are Monday to Friday.
    expect(view.businessDays.hours).toEqual(weekdays('13:00'));
    expect(view.businessDays.closedDays).toContain(holiday);
    expect(view.businessDays.closedDays).not.toContain(thursday);
    expect(view.businessDays.closedDays).not.toContain(saturday);
    expect([...view.businessDays.closedDays].sort()).toEqual(view.businessDays.closedDays);

    // The engine counts on the same calendar.
    const read = app.get(AutomationsReadService, { strict: false });
    const calendar = await inFirm((tx) => read.businessCalendar(tx, firm, NY, new Date()));
    expect(isBusinessDay(calendar, holiday)).toBe(false);
    expect(isBusinessDay(calendar, thursday)).toBe(true);
    expect(isBusinessDay(calendar, saturday)).toBe(false);
    const moment = (date: string, minutes: number) => new Date(zonedInstant(NY, date, minutes));
    // Tuesday 15:00, one business day: the holiday is skipped, so Thursday 15:00.
    expect(businessDaysLater(moment(addDays(holiday, -1), 15 * 60), 1, calendar)).toEqual(
      moment(thursday, 15 * 60),
    );
    // Friday noon, while open: that day counts, so one business day is Monday noon (no Saturday).
    expect(businessDaysLater(moment(friday, 12 * 60), 1, calendar)).toEqual(
      moment(monday, 12 * 60),
    );
    // Friday 14:00, after the early closing: it rolls to Monday at opening.
    expect(businessDaysLater(moment(friday, 14 * 60), 0, calendar)).toEqual(moment(monday, 9 * 60));
  });
});
