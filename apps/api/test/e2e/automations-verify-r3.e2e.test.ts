// End-to-end: Automations Review 3, the verify rows (R11, R12, R13, R32 to R35), with controlled
// records in a firm of their own. Each check proves what the engine, the rules, the settings and
// the logs do today; what the review asks for and the code does not do yet is an `it.todo` with
// the reason, never a passing test that hides it. Synthetic data only.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AutomationCatalog,
  AutomationConfirmationList,
  AutomationEventConfirmation,
  AutomationLogExport,
  AutomationMatches,
  AutomationOverview,
  AutomationRuleDetail,
  AutomationRulePage,
  AutomationRunDetail,
  AutomationRunPage,
  AutomationRunsSummary,
  AutomationSettingsView,
  AutomationTemplateDetail,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { AUTOMATION_FILES, type AutomationFiles } from '../../src/automations/automation-files.js';
import { AutomationEngine, quietUntil } from '../../src/automations/engine.service.js';
import { attachProviderEvidence } from '../../src/automations/confirmations.service.js';
import { type Timing, dueMoment, timingHolds } from '../../src/automations/matching.js';
import { addDays, zonedDate, zonedInstant } from '../../src/appointments/calendar.js';
import { NOTIFY_SERVICE } from '../../src/notify/notify.types.js';

class MemoryFiles implements AutomationFiles {
  readonly objects = new Map<string, Buffer>();
  put(key: string, bytes: Uint8Array) {
    this.objects.set(key, Buffer.from(bytes));
    return Promise.resolve();
  }
  presignDownload(input: { key: string; fileName: string }) {
    return Promise.resolve(`memory:${input.key}?name=${encodeURIComponent(input.fileName)}`);
  }
}
const files = new MemoryFiles();

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3v-${key}-${run}@r3v.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  // R33: roles whose Automations row in the permission grid is View only, and one with no row.
  managerA: person('manager-a'),
  preparerA: person('preparer-a'),
  readOnlyA: person('read-only-a'),
  // R33: rights given by a custom role, and by the member's own change.
  customA: person('custom-a'),
  grantedA: person('granted-a'),
  // R34: members given Manage on Tax Returns, by their own change and by a custom role.
  confirmerA: person('confirmer-a'),
  customConfirmerA: person('custom-confirmer-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
const {
  ownerA,
  adminA,
  staffA,
  managerA,
  preparerA,
  readOnlyA,
  customA,
  grantedA,
  confirmerA,
  customConfirmerA,
  ownerB,
} = people;

let app: INestApplication;
let engine: AutomationEngine;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.61.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
  asOwner({ kind: 'business', businessId: firms[firm] }, work);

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

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
async function call(
  method: Method,
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/automations${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
/** Clients' own routes, as firm A's Owner, so each change is the module's own audit row. */
const clientsApi = async (method: 'put' | 'patch', path: string, body: object) =>
  request(app.getHttpServer())
    [method](`/api/v1/business/clients/${path}`)
    .set('x-business-id', firms.a)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(ownerA.email)}`)
    .send(body);
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const DAY = 86_400_000;

// ---------- Definitions and helpers ----------

const note = (over: object = {}) => ({
  id: 'note',
  type: 'ADD_CLIENT_NOTE',
  config: { body: 'Hello {{client.name}}' },
  ...over,
});
const clientCreated = (actions: object[] = [note()], over: object = {}) => ({
  trigger: { module: 'CLIENTS', event: 'client.created' },
  actions,
  ...over,
});
const setStatus = (status: string) => ({
  id: 'status',
  type: 'UPDATE_CLIENT_STATUS',
  config: { status },
});
const rule = async (id: string, who: Who = ownerA) =>
  AutomationRuleDetail.parse(ok(await call('get', `/rules/${id}`, who)));
const createRule = async (definition: object, over: object = {}, who: Who = ownerA) =>
  AutomationRuleDetail.parse(
    ok(
      await call('post', '/rules', who, {
        name: mark('Rule'),
        category: 'CLIENTS',
        definition,
        ...over,
      }),
      201,
    ),
  );
const activate = (id: string, who: Who = ownerA) => call('post', `/rules/${id}/activate`, who, {});
const pause = (id: string) => call('post', `/rules/${id}/pause`, ownerA, {});
const runs = async (query = '', who: Who = ownerA) =>
  AutomationRunPage.parse(ok(await call('get', `/runs${query}`, who)));
const runDetail = async (id: string, who: Who = ownerA) =>
  AutomationRunDetail.parse(ok(await call('get', `/runs/${id}`, who)));
/** A client added straight in the database, after the rule: a new client for client.created. */
const freshClient = (name: string, data: object = {}) =>
  inFirm(
    'a',
    async (tx) =>
      (
        await tx.client.create({
          data: { businessId: firms.a, displayName: `${name} ${run} (fake)`, ...data },
          select: { id: true },
        })
      ).id,
  );
const notesOf = (clientId: string) =>
  inFirm('a', (tx) => tx.note.count({ where: { businessId: firms.a, clientId } }));
const actionsOf = (ruleId: string, recordId: string) =>
  inFirm('a', (tx) =>
    tx.automationActionExecution.findMany({
      where: { businessId: firms.a, run: { ruleId, recordId } },
      select: { id: true, status: true, detail: true, scheduledFor: true },
    }),
  );
/** A waiting action whose time has come (instead of waiting an hour). */
const makeDue = (ruleId: string) =>
  inFirm('a', (tx) =>
    tx.automationActionExecution.updateMany({
      where: { businessId: firms.a, run: { ruleId }, status: 'PENDING' },
      data: { scheduledFor: new Date(Date.now() - 60_000) },
    }),
  );
/** Never leave the firm paused for the next check, even when one fails half-way. */
const resumeIfPaused = async () => {
  const s = AutomationSettingsView.parse(ok(await call('get', '/settings', ownerA)));
  if (s.pausedAt) ok(await call('post', '/settings/resume', ownerA, { backlog: 'SKIP_DUE' }));
};
const auditActions = (entityId: string) =>
  inFirm('a', async (tx) =>
    (
      await tx.auditLog.findMany({
        where: { businessId: firms.a, entityId },
        select: { action: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map((r) => r.action),
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake R3v ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r3v-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', adminA.id, 'ADMIN'],
    ['a', staffA.id, 'STAFF'],
    ['a', managerA.id, 'MANAGER'],
    ['a', preparerA.id, 'TAX_PREPARER'],
    ['a', customA.id, 'STAFF'],
    ['a', grantedA.id, 'MANAGER'],
    ['a', confirmerA.id, 'MANAGER'],
    ['a', customConfirmerA.id, 'STAFF'],
    ['a', readOnlyA.id, 'READ_ONLY'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }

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
});

afterAll(async () => {
  await app.close();
});

// ---------- R11: missed-run recovery ----------

describe('R11 missed-run recovery', () => {
  it('R11 a scan after an outage acts once on each change it missed, and a later scan never repeats them', async () => {
    const live = await createRule(clientCreated(), { name: mark('R11 outage') });
    ok(await activate(live.id));
    try {
      // The scheduler is down while two clients are added: nothing scans them.
      const one = await freshClient('R11 One');
      const two = await freshClient('R11 Two');
      // Back up: one run each, every missed change caught up.
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 2 });
      // Scanned again (a second worker, or the next tick): nothing new, nothing done twice.
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0, duplicates: 2 });
      expect(await notesOf(one)).toBe(1);
      expect(await notesOf(two)).toBe(1);
      const page = await runs(`?ruleId=${live.id}&pageSize=10`);
      expect(page.total).toBe(2);
      expect(page.items.map((r) => r.client?.id).sort()).toEqual([one, two].sort());
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R11 an occurrence skipped inside the duplicate window stays skipped on every later scan', async () => {
    const id = await freshClient('R11 Skipped');
    const live = await createRule(
      {
        trigger: { module: 'CLIENTS', event: 'client.profile_changed' },
        actions: [note({ config: { body: 'Profile changed' } })],
        settings: { preventDuplicatesDays: 30 },
      },
      { name: mark('R11 skip') },
    );
    ok(await activate(live.id));
    try {
      ok(await clientsApi('patch', id, { displayName: `R11 Renamed ${run} one (fake)` }));
      ok(await clientsApi('patch', id, { displayName: `R11 Renamed ${run} two (fake)` }));
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1, duplicates: 1 });
      for (let i = 0; i < 2; i += 1)
        expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
      const page = await runs(`?ruleId=${live.id}&pageSize=10`);
      expect(page.total).toBe(2);
      expect(page.items.map((r) => r.status).sort()).toEqual(['SKIPPED', 'SUCCESS']);
      const skipped = await runDetail(page.items.find((r) => r.status === 'SKIPPED')!.id);
      expect(skipped.error?.code).toBe('DUPLICATE_WINDOW');
      // Only the run that acted made a note.
      expect(await notesOf(id)).toBe(1);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R11 the firm default and a rule override are saved and shown', async () => {
    const saved = AutomationSettingsView.parse(
      ok(
        await call('put', '/settings', ownerA, {
          missedRunPolicy: 'REPLAY_WINDOW',
          missedRunWindowDays: 3,
        }),
      ),
    );
    expect(saved).toMatchObject({ missedRunPolicy: 'REPLAY_WINDOW', missedRunWindowDays: 3 });
    const own = await createRule(
      clientCreated([note()], { settings: { missedRunPolicy: 'SKIP' } }),
      { name: mark('R11 override') },
    );
    expect((await rule(own.id)).definition?.settings).toMatchObject({ missedRunPolicy: 'SKIP' });
    ok(
      await call('put', '/settings', ownerA, {
        missedRunPolicy: 'RUN_ONCE',
        missedRunWindowDays: 7,
      }),
    );
  });

  it('R11 Skip: a change that came due while the scheduler was down is a Skipped run, never acted on', async () => {
    const live = await createRule(
      clientCreated([note()], { settings: { missedRunPolicy: 'SKIP' } }),
      {
        name: mark('R11 skip missed'),
      },
    );
    ok(await activate(live.id));
    try {
      const id = await freshClient('R11 Missed');
      // The next scan is 20 minutes later (an outage): the change is missed, and skipped.
      const later = new Date(Date.now() + 20 * 60_000);
      expect(await engine.scanRule(firms.a, live.id, later)).toMatchObject({
        started: 0,
        skipped: 1,
      });
      expect(await engine.scanRule(firms.a, live.id, later)).toMatchObject({ started: 0 });
      const page = await runs(`?ruleId=${live.id}&pageSize=10`);
      expect(page.items.map((r) => r.status)).toEqual(['SKIPPED']);
      const skipped = await runDetail(page.items[0]!.id);
      expect(skipped.error?.code).toBe('MISSED_RUN');
      expect(await notesOf(id)).toBe(0);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R11 Replay window: a missed change inside the window runs once; one older than the window is skipped', async () => {
    const live = await createRule(
      clientCreated([note()], {
        settings: { missedRunPolicy: 'REPLAY_WINDOW', missedRunWindowDays: 1 },
      }),
      { name: mark('R11 replay') },
    );
    ok(await activate(live.id));
    try {
      const inside = await freshClient('R11 Inside');
      // 20 minutes late, inside the 1-day window: replayed, once.
      const late = new Date(Date.now() + 20 * 60_000);
      expect(await engine.scanRule(firms.a, live.id, late)).toMatchObject({ started: 1 });
      expect(await engine.scanRule(firms.a, live.id, late)).toMatchObject({ started: 0 });
      expect(await notesOf(inside)).toBe(1);
      const outside = await freshClient('R11 Outside');
      // Two days late, past the window: a Skipped run that says so.
      const days = new Date(Date.now() + 2 * DAY);
      expect(await engine.scanRule(firms.a, live.id, days)).toMatchObject({
        started: 0,
        skipped: 1,
      });
      const page = await runs(`?ruleId=${live.id}&pageSize=10`);
      const skip = page.items.find((r) => r.status === 'SKIPPED' && r.client?.id === outside);
      expect(skip).toBeDefined();
      expect((await runDetail(skip!.id)).error?.code).toBe('MISSED_RUN');
      expect(await notesOf(outside)).toBe(0);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R11 Run once (the default): a change found late still runs, once', async () => {
    const live = await createRule(clientCreated(), { name: mark('R11 run once') });
    ok(await activate(live.id));
    try {
      const id = await freshClient('R11 Late');
      const later = new Date(Date.now() + 2 * DAY);
      expect(await engine.scanRule(firms.a, live.id, later)).toMatchObject({ started: 1 });
      expect(await engine.scanRule(firms.a, live.id, later)).toMatchObject({ started: 0 });
      expect(await notesOf(id)).toBe(1);
    } finally {
      ok(await pause(live.id));
    }
  });

  // A dated event comes due at the start of its first day in the firm's zone (New York, the
  // default), never at UTC midnight hours before it, so Skip never drops one found on time.
  const NY = 'America/New_York';
  /** The rule as if saved at `at`: only what came due after that can be missed. */
  const savedAt = (ruleId: string, at: number) =>
    inFirm('a', (tx) =>
      tx.automationRuleVersion.updateMany({
        where: { businessId: firms.a, ruleId },
        data: { createdAt: new Date(at) },
      }),
    );
  /** A client with a tag of its own (so the run is this check's alone), last changed at `at`. */
  const taggedClient = (name: string, at: number) =>
    inFirm('a', async (tx) => {
      const c = await tx.client.create({
        data: { businessId: firms.a, displayName: `${name} ${run} (fake)` },
        select: { id: true },
      });
      const t = await tx.tag.create({
        data: { businessId: firms.a, name: mark(name) },
        select: { id: true },
      });
      await tx.clientTag.create({ data: { businessId: firms.a, clientId: c.id, tagId: t.id } });
      await tx.client.update({ where: { id: c.id }, data: { updatedAt: new Date(at) } });
      return { clientId: c.id, tagId: t.id };
    });
  /** An open invoice due on `dueOn` (the firm's day), issued and last changed at `at`. */
  const openInvoice = (clientId: string, dueOn: string, at: number) =>
    inFirm('a', async (tx) => {
      const inv = await tx.invoice.create({
        data: {
          businessId: firms.a,
          clientId,
          number: `INV-R11-${run}-${randomUUID().slice(0, 6)}`,
          dueOn: new Date(`${dueOn}T00:00:00.000Z`),
        },
        select: { id: true },
      });
      await tx.invoiceLine.create({
        data: {
          businessId: firms.a,
          invoiceId: inv.id,
          description: 'Fake',
          unitAmountCents: 5_000,
        },
      });
      await tx.invoice.update({
        where: { id: inv.id },
        data: { status: 'OPEN', issuedAt: new Date(at), updatedAt: new Date(at) },
      });
      return inv.id;
    });
  const overdueRule = (tagId: string, settings: object) =>
    createRule(
      {
        trigger: { module: 'INVOICES_PAYMENTS', event: 'invoice.overdue' },
        conditions: [{ field: 'clientTags', operator: 'INCLUDES', value: [tagId] }],
        actions: [note()],
        settings,
      },
      { name: mark('R11 overdue'), category: 'INVOICES_PAYMENTS' },
    );

  it('R11 Skip: "On a date you choose" runs when found at the start of its day in the firm’s zone', async () => {
    const today = zonedDate(NY, Date.now());
    const start = zonedInstant(NY, today, 0);
    const { clientId, tagId } = await taggedClient('R11 Day', start - 2 * DAY);
    const live = await createRule(
      {
        trigger: { module: 'CLIENTS', event: 'client.on_date', onDate: today },
        conditions: [{ field: 'tags', operator: 'INCLUDES', value: [tagId] }],
        actions: [note()],
        settings: { missedRunPolicy: 'SKIP' },
      },
      { name: mark('R11 day') },
    );
    ok(await activate(live.id));
    try {
      // Saved the day before (before UTC midnight too), found 5 minutes into the firm's day.
      await savedAt(live.id, start - DAY / 2);
      expect(await engine.scanRule(firms.a, live.id, new Date(start + 5 * 60_000))).toMatchObject({
        started: 1,
        skipped: 0,
      });
      expect((await runs(`?ruleId=${live.id}&pageSize=10`)).items.map((r) => r.status)).toEqual([
        'SUCCESS',
      ]);
      expect(await notesOf(clientId)).toBe(1);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R03 "On a date you choose" never acts on a client added after that day', async () => {
    const yesterday = addDays(zonedDate(NY, Date.now()), -1);
    const start = zonedInstant(NY, yesterday, 0);
    const end = zonedInstant(NY, yesterday, 1_440);
    const { clientId, tagId } = await taggedClient('R03 On the day', end - 60_000);
    await inFirm('a', (tx) =>
      tx.client.update({
        where: { id: clientId },
        data: { createdAt: new Date(end - 60_000), updatedAt: new Date(end - 60_000) },
      }),
    );
    await inFirm('a', (tx) =>
      tx.clientTag.updateMany({
        where: { clientId, tagId },
        data: { createdAt: new Date(end - 60_000) },
      }),
    );
    const live = await createRule(
      {
        trigger: { module: 'CLIENTS', event: 'client.on_date', onDate: yesterday },
        conditions: [{ field: 'tags', operator: 'INCLUDES', value: [tagId] }],
        actions: [note()],
      },
      { name: mark('R03 late client') },
    );
    ok(await activate(live.id));
    try {
      await savedAt(live.id, start - DAY / 2);
      const late = await freshClient('R03 The day after', { createdAt: new Date(end) });
      await inFirm('a', (tx) =>
        tx.clientTag.create({ data: { businessId: firms.a, clientId: late, tagId } }),
      );
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      expect(await notesOf(clientId)).toBe(1);
      expect(await notesOf(late)).toBe(0);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('#81 "On a date you choose" acts on who matches that day: one late scan catches up, a later match never starts it', async () => {
    const yesterday = addDays(zonedDate(NY, Date.now()), -1);
    const start = zonedInstant(NY, yesterday, 0);
    const end = zonedInstant(NY, yesterday, 1_440);
    /** A client who has the tag since `at`, and whose record last changed then. */
    const tagged = async (name: string, tagId: string, at: number) => {
      const id = await freshClient(name, { createdAt: new Date(start - DAY) });
      await inFirm('a', async (tx) => {
        await tx.clientTag.create({
          data: { businessId: firms.a, clientId: id, tagId, createdAt: new Date(at) },
        });
        await tx.client.update({ where: { id }, data: { updatedAt: new Date(start - DAY) } });
      });
      return id;
    };
    const { tagId } = await taggedClient('D81 tag', start);
    const onTheDay = await tagged('D81 On the day', tagId, end - 60_000);
    const changedLater = await tagged('D81 Changed later', tagId, end + 60_000);
    const live = await createRule(
      {
        trigger: { module: 'CLIENTS', event: 'client.on_date', onDate: yesterday },
        conditions: [{ field: 'tags', operator: 'INCLUDES', value: [tagId] }],
        actions: [note()],
      },
      { name: mark('D81 day') },
    );
    ok(await activate(live.id));
    try {
      await savedAt(live.id, start - DAY / 2);
      await engine.scanRule(firms.a, live.id);
      expect(await notesOf(onTheDay)).toBe(1);
      expect(await notesOf(changedLater)).toBe(0);
      const page = await runs(`?ruleId=${live.id}&pageSize=20`);
      expect(page.items.find((r) => r.client?.id === changedLater)?.status).toBe('SKIPPED');
      // The day was looked at: someone who matches from now on is not acted on.
      const after = await tagged('D81 After', tagId, end - 120_000);
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
      expect(await notesOf(after)).toBe(0);
      expect(await auditActions(live.id)).toContain('automation_rule.date_checked');
      const why = ok(await call('get', `/rules/${live.id}/explain?clientId=${after}`, ownerA));
      expect(why).toMatchObject({ outcome: 'CONDITIONS_NOT_MET' });
    } finally {
      ok(await pause(live.id));
    }
  });

  it('#81 a resumed rule acts on what happens from then on, never on the pause', async () => {
    const live = await createRule(clientCreated(), { name: mark('D81 resume') });
    ok(await activate(live.id));
    try {
      const before = await freshClient('D81 Before');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      ok(await pause(live.id));
      const during = await freshClient('D81 During');
      ok(await activate(live.id));
      const after = await freshClient('D81 After');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
      expect([await notesOf(before), await notesOf(during), await notesOf(after)]).toEqual([
        1, 0, 1,
      ]);
      const page = await runs(`?ruleId=${live.id}&pageSize=10`);
      const missed = page.items.find((r) => r.client?.id === during)!;
      expect(missed.status).toBe('SKIPPED');
      expect((await runDetail(missed.id)).error?.message).toContain('before the rule was resumed');
      const why = ok(await call('get', `/rules/${live.id}/explain?clientId=${during}`, ownerA));
      expect(why).toMatchObject({ outcome: 'SKIPPED' });
      expect((why as { message: string }).message).toMatch(/did not act on it\.$/);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('#81 a resumed rule leaves out a dated record of the pause and what only matches later', async () => {
    const { clientId, tagId } = await taggedClient('D81 dated', Date.now() - 9 * DAY);
    const yesterday = addDays(zonedDate(NY, Date.now()), -1);
    const overdue = await overdueRule(tagId, {});
    const tag = await inFirm('a', (tx) =>
      tx.tag.create({ data: { businessId: firms.a, name: mark('D81 later') } }),
    );
    const matchLater = await createRule(
      clientCreated([note()], {
        conditions: [{ field: 'tags', operator: 'INCLUDES', value: [tag.id] }],
      }),
      { name: mark('D81 match later') },
    );
    const all = [overdue, matchLater];
    for (const r of all) ok(await activate(r.id));
    try {
      for (const r of all) ok(await pause(r.id));
      await openInvoice(clientId, yesterday, Date.now() - 2 * DAY);
      const during = await freshClient('D81 During the pause');
      for (const r of all) ok(await activate(r.id));
      // It matches only now, after the resume.
      await inFirm('a', (tx) =>
        tx.clientTag.create({ data: { businessId: firms.a, clientId: during, tagId: tag.id } }),
      );
      await engine.scanRule(firms.a, overdue.id);
      await engine.scanRule(firms.a, matchLater.id);
      expect(await notesOf(clientId)).toBe(0);
      expect(await notesOf(during)).toBe(0);
      // An invoice that comes due after the resume is acted on.
      await openInvoice(clientId, yesterday, Date.now());
      expect(await engine.scanRule(firms.a, overdue.id)).toMatchObject({ started: 1 });
    } finally {
      for (const r of all) ok(await pause(r.id));
    }
  });

  it('R11 Skip: Invoice overdue (Immediate) runs when found at the start of its first overdue day', async () => {
    const today = zonedDate(NY, Date.now());
    const start = zonedInstant(NY, today, 0);
    const { clientId, tagId } = await taggedClient('R11 Overdue', start - 3 * DAY);
    // Due yesterday: overdue from the start of today in New York.
    await openInvoice(clientId, addDays(today, -1), start - 3 * DAY);
    const live = await overdueRule(tagId, { missedRunPolicy: 'SKIP' });
    ok(await activate(live.id));
    try {
      await savedAt(live.id, start - 2 * DAY);
      expect(await engine.scanRule(firms.a, live.id, new Date(start + 5 * 60_000))).toMatchObject({
        started: 1,
        skipped: 0,
      });
      expect(await notesOf(clientId)).toBe(1);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R11 Replay window: an invoice overdue for days while nothing ran is still a missed run', async () => {
    const today = zonedDate(NY, Date.now());
    const start = zonedInstant(NY, today, 0);
    const { clientId, tagId } = await taggedClient('R11 Long overdue', start - 6 * DAY);
    // Overdue since the start of three days ago, and the rule was on all that time.
    await openInvoice(clientId, addDays(today, -4), start - 6 * DAY);
    const live = await overdueRule(tagId, {
      missedRunPolicy: 'REPLAY_WINDOW',
      missedRunWindowDays: 1,
    });
    ok(await activate(live.id));
    try {
      await savedAt(live.id, start - 5 * DAY);
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0, skipped: 1 });
      const page = await runs(`?ruleId=${live.id}&pageSize=10`);
      expect(page.items.map((r) => r.status)).toEqual(['SKIPPED']);
      expect((await runDetail(page.items[0]!.id)).error?.code).toBe('MISSED_RUN');
      expect(await notesOf(clientId)).toBe(0);
    } finally {
      ok(await pause(live.id));
    }
  });

  const firmMissed = (missedRunPolicy: string, missedRunWindowDays = 7) =>
    call('put', '/settings', ownerA, { missedRunPolicy, missedRunWindowDays });
  const explain = async (ruleId: string, clientId: string) =>
    ok(await call('get', `/rules/${ruleId}/explain?clientId=${clientId}`, ownerA)) as {
      outcome: string;
      message: string;
      runId: string | null;
    };

  it('R11 the firm default decides for a rule with no choice of its own, and a rule’s own choice wins over it', async () => {
    // The firm skips missed runs. One rule follows the firm; the other chose Run once.
    ok(await firmMissed('SKIP'));
    const follows = await createRule(clientCreated(), { name: mark('R11 follows firm') });
    const own = await createRule(
      clientCreated([note()], { settings: { missedRunPolicy: 'RUN_ONCE' } }),
      { name: mark('R11 own choice') },
    );
    expect((await rule(follows.id)).definition?.settings.missedRunPolicy).toBeNull();
    for (const r of [follows, own]) ok(await activate(r.id));
    try {
      const id = await freshClient('R11 Firm default');
      // The outage: the next scan is 20 minutes after the change.
      const later = new Date(Date.now() + 20 * 60_000);
      expect(await engine.scanRule(firms.a, follows.id, later)).toMatchObject({
        started: 0,
        skipped: 1,
      });
      expect(await engine.scanRule(firms.a, own.id, later)).toMatchObject({
        started: 1,
        skipped: 0,
      });
      // Only the rule with its own Run once acted.
      expect(await notesOf(id)).toBe(1);
      const skipped = (await runs(`?ruleId=${follows.id}&pageSize=10`)).items[0]!;
      const detail = await runDetail(skipped.id);
      expect(detail.status).toBe('SKIPPED');
      expect(detail.error?.code).toBe('MISSED_RUN');
      expect(detail.error?.message).toContain('Missed runs is set to Skip');
      // "Why didn't it run?" gives the same reason, with the run to open.
      const why = await explain(follows.id, id);
      expect(why).toMatchObject({ outcome: 'SKIPPED', runId: skipped.id });
      expect(why.message).toContain('Missed runs is set to Skip');

      // The firm changes to Run once: the next missed change runs for the rule that follows it.
      ok(await firmMissed('RUN_ONCE'));
      const next = await freshClient('R11 Firm run once');
      expect(await engine.scanRule(firms.a, follows.id, later)).toMatchObject({ started: 1 });
      expect(await notesOf(next)).toBe(1);
      // A change already skipped is never brought back by the new setting.
      expect(await notesOf(id)).toBe(1);
      expect((await runDetail(skipped.id)).status).toBe('SKIPPED');
    } finally {
      for (const r of [follows, own]) ok(await pause(r.id));
      ok(await firmMissed('RUN_ONCE'));
    }
  });

  it('R11 the firm’s replay window is the bound: a change found inside it runs once, one found after it is skipped', async () => {
    ok(await firmMissed('REPLAY_WINDOW', 2));
    const live = await createRule(clientCreated(), { name: mark('R11 firm window') });
    ok(await activate(live.id));
    try {
      const inside = await freshClient('R11 Window inside');
      // Found 47 hours late, inside the firm's 2 days: replayed once.
      const late = new Date(Date.now() + 47 * 3_600_000);
      expect(await engine.scanRule(firms.a, live.id, late)).toMatchObject({
        started: 1,
        skipped: 0,
      });
      expect(await engine.scanRule(firms.a, live.id, late)).toMatchObject({ started: 0 });
      expect(await notesOf(inside)).toBe(1);
      const outside = await freshClient('R11 Window outside');
      // Found 49 hours late, past the 2 days: skipped, and the run says which window.
      const tooLate = new Date(Date.now() + 49 * 3_600_000);
      expect(await engine.scanRule(firms.a, live.id, tooLate)).toMatchObject({
        started: 0,
        skipped: 1,
      });
      const skip = (await runs(`?ruleId=${live.id}&clientId=${outside}`)).items[0]!;
      const detail = await runDetail(skip.id);
      expect(detail.error?.code).toBe('MISSED_RUN');
      expect(detail.error?.message).toContain('more than 2 days');
      expect(detail.error?.message).toContain('replay window');
      expect(await notesOf(outside)).toBe(0);
      // Later scans, even back inside the window's reach, never run what was skipped.
      expect(await engine.scanRule(firms.a, live.id, tooLate)).toMatchObject({ started: 0 });
      expect(await notesOf(outside)).toBe(0);
    } finally {
      ok(await pause(live.id));
      ok(await firmMissed('RUN_ONCE'));
    }
  });

  it('R11 the replay window takes 1 to 90 days on the firm and on a rule; the change is audited and Staff can’t make it', async () => {
    for (const days of [0, 91, 1.5]) {
      expectError(await firmMissed('REPLAY_WINDOW', days), 400, 'VALIDATION_FAILED');
      expectError(
        await call('post', '/rules', ownerA, {
          name: mark('R11 bad window'),
          category: 'CLIENTS',
          definition: clientCreated([note()], {
            settings: { missedRunPolicy: 'REPLAY_WINDOW', missedRunWindowDays: days },
          }),
        }),
        400,
        'VALIDATION_FAILED',
      );
    }
    expectError(await firmMissed('REPLAY_EVERYTHING'), 400, 'VALIDATION_FAILED');
    expectError(
      await call('put', '/settings', staffA, { missedRunPolicy: 'SKIP' }),
      403,
      'FORBIDDEN',
    );
    try {
      for (const days of [1, 90]) {
        expect(
          AutomationSettingsView.parse(ok(await firmMissed('REPLAY_WINDOW', days))),
        ).toMatchObject({ missedRunPolicy: 'REPLAY_WINDOW', missedRunWindowDays: days });
      }
      const audit = await inFirm('a', (tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { businessId: firms.a, action: 'automation_settings.updated' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { metadata: true, actorUserId: true },
        }),
      );
      expect(audit.actorUserId).toBe(ownerA.id);
      expect((audit.metadata as { fields: string[] }).fields).toEqual(
        expect.arrayContaining(['missedRunPolicy', 'missedRunWindowDays']),
      );
      // What the settings screen reads back is what was saved.
      expect(
        AutomationSettingsView.parse(ok(await call('get', '/settings', ownerA))),
      ).toMatchObject({ missedRunPolicy: 'REPLAY_WINDOW', missedRunWindowDays: 90 });
    } finally {
      ok(await firmMissed('RUN_ONCE'));
    }
  });

  it('R11 an action that was waiting when the scheduler stopped runs once when it is back', async () => {
    const live = await createRule(clientCreated([{ ...note(), delayMinutes: 60 }]), {
      name: mark('R11 queued'),
    });
    ok(await activate(live.id));
    try {
      const id = await freshClient('R11 Queued');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      expect((await actionsOf(live.id, id))[0]).toMatchObject({ status: 'PENDING' });
      // Its time passed while nothing ran.
      await makeDue(live.id);
      expect(await notesOf(id)).toBe(0);
      // Back up: the due action runs, and a second pass (or a second worker) repeats nothing.
      await engine.runDue(firms.a);
      await engine.runDue(firms.a);
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
      expect((await actionsOf(live.id, id)).map((a) => a.status)).toEqual(['SUCCESS']);
      expect(await notesOf(id)).toBe(1);
      const r = (await runs(`?ruleId=${live.id}&clientId=${id}`)).items[0]!;
      expect(r).toMatchObject({ status: 'SUCCESS', actionCount: 1, actionsSucceeded: 1 });
    } finally {
      ok(await pause(live.id));
    }
  });
});

// ---------- R12: conflicting rules ----------

describe('R12 conflicting rules', () => {
  it('R12 Priority then oldest (the default): of two rules that set the same client a different status, only the higher priority acts, whatever the scan order', async () => {
    const hold = await createRule(clientCreated([setStatus('ON_HOLD')]), {
      name: mark('R12 on hold'),
      priority: 'LOW',
    });
    const progress = await createRule(clientCreated([setStatus('IN_PROGRESS')]), {
      name: mark('R12 in progress'),
      priority: 'HIGH',
    });
    for (const r of [progress, hold]) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Both');
      // The lower one is scanned first: it still gives way.
      expect(await engine.scanRule(firms.a, hold.id)).toMatchObject({ started: 0, skipped: 1 });
      expect(await engine.scanRule(firms.a, progress.id)).toMatchObject({ started: 1 });
      // Neither repeats.
      expect(await engine.scanRule(firms.a, progress.id)).toMatchObject({ started: 0 });
      expect(await engine.scanRule(firms.a, hold.id)).toMatchObject({ started: 0 });
      const status = await inFirm('a', (tx) =>
        tx.client.findUniqueOrThrow({ where: { id }, select: { status: true } }),
      );
      expect(status.status).toBe('IN_PROGRESS');
      const page = await runs(`?ruleId=${hold.id}&pageSize=10`);
      expect(page.items.map((r) => r.status)).toEqual(['SKIPPED']);
      const skipped = await runDetail(page.items[0]!.id);
      expect(skipped.error?.code).toBe('RULE_CONFLICT');
    } finally {
      for (const r of [progress, hold]) ok(await pause(r.id));
    }
  });

  it('R12 does not let a higher-priority action block a rival when its own condition skips it', async () => {
    const conditionalWinner = await createRule(
      clientCreated([
        {
          ...setStatus('ON_HOLD'),
          onlyIf: [{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }],
        },
      ]),
      { name: mark('R12 conditional winner'), priority: 'HIGH' },
    );
    const fallback = await createRule(clientCreated([setStatus('IN_PROGRESS')]), {
      name: mark('R12 fallback'),
      priority: 'LOW',
    });
    for (const r of [conditionalWinner, fallback]) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 condition does not match');
      // The higher rule's action is skipped for an Individual client; its rival can still act.
      expect(await engine.scanRule(firms.a, conditionalWinner.id)).toMatchObject({ started: 1 });
      expect(await engine.scanRule(firms.a, fallback.id)).toMatchObject({ started: 1, skipped: 0 });
      const status = await inFirm('a', (tx) =>
        tx.client.findUniqueOrThrow({ where: { id }, select: { status: true } }),
      );
      expect(status.status).toBe('IN_PROGRESS');
    } finally {
      for (const r of [conditionalWinner, fallback]) await pause(r.id);
    }
  });

  it('R12 Skip both: neither of two conflicting rules acts, and each says why; the same status from both is no conflict', async () => {
    ok(await call('put', '/settings', ownerA, { conflictPolicy: 'SKIP_BOTH' }));
    const progress = await createRule(clientCreated([setStatus('IN_PROGRESS')]), {
      name: mark('R12 skip a'),
    });
    const hold = await createRule(clientCreated([setStatus('ON_HOLD')]), {
      name: mark('R12 skip b'),
    });
    for (const r of [progress, hold]) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Neither');
      expect(await engine.scanRule(firms.a, progress.id)).toMatchObject({ started: 0, skipped: 1 });
      expect(await engine.scanRule(firms.a, hold.id)).toMatchObject({ started: 0, skipped: 1 });
      for (const r of [progress, hold]) {
        const page = await runs(`?ruleId=${r.id}&pageSize=10`);
        expect(page.items.map((x) => x.client?.id)).toEqual([id]);
        expect((await runDetail(page.items[0]!.id)).error?.code).toBe('RULE_CONFLICT');
      }
      ok(await pause(hold.id));
      // A second rule that sets the same status agrees with the first: both act.
      const same = await createRule(clientCreated([setStatus('IN_PROGRESS')]), {
        name: mark('R12 same'),
      });
      ok(await activate(same.id));
      try {
        await freshClient('R12 Agree');
        expect(await engine.scanRule(firms.a, progress.id)).toMatchObject({ started: 1 });
        expect(await engine.scanRule(firms.a, same.id)).toMatchObject({ started: 1 });
      } finally {
        ok(await pause(same.id));
      }
    } finally {
      for (const r of [progress, hold]) await pause(r.id);
      ok(await call('put', '/settings', ownerA, { conflictPolicy: 'PRIORITY_THEN_OLDEST' }));
    }
  });

  const clientRow = (id: string) =>
    inFirm('a', (tx) =>
      tx.client.findUniqueOrThrow({
        where: { id },
        select: { status: true, priority: true, assignedUserId: true },
      }),
    );
  const skipReason = async (ruleId: string, clientId: string) => {
    const page = await runs(`?ruleId=${ruleId}&clientId=${clientId}&pageSize=10`);
    expect(page.items.map((r) => r.status)).toEqual(['SKIPPED']);
    const detail = await runDetail(page.items[0]!.id);
    expect(detail.error?.code).toBe('RULE_CONFLICT');
    // A skip did nothing: no action row, nothing to retry.
    expect(detail.actions).toEqual([]);
    expect(detail.canRerun).toBe(false);
    return detail.error!.message;
  };
  const newTag = (name: string) =>
    inFirm(
      'a',
      async (tx) => (await tx.tag.create({ data: { businessId: firms.a, name: mark(name) } })).id,
    );
  const tagNamesOf = (clientId: string) =>
    inFirm('a', async (tx) =>
      (await tx.clientTag.findMany({ where: { clientId }, select: { tagId: true } })).map(
        (t) => t.tagId,
      ),
    );

  it('R12 at the same priority the older rule acts and the newer one gives way, whatever the scan order', async () => {
    const older = await createRule(clientCreated([setStatus('IN_PROGRESS')]), {
      name: mark('R12 older'),
      priority: 'MEDIUM',
    });
    // A later moment, so "older" is not a tie.
    await new Promise((r) => setTimeout(r, 15));
    const newer = await createRule(clientCreated([setStatus('ON_HOLD')]), {
      name: mark('R12 newer'),
      priority: 'MEDIUM',
    });
    // Turned on in the other order: the rule's age decides, not when it was activated.
    for (const r of [newer, older]) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Same priority');
      expect(await engine.scanRule(firms.a, newer.id)).toMatchObject({ started: 0, skipped: 1 });
      expect(await engine.scanRule(firms.a, older.id)).toMatchObject({ started: 1, skipped: 0 });
      expect((await clientRow(id)).status).toBe('IN_PROGRESS');
      const why = await skipReason(newer.id, id);
      expect(why).toContain(older.name);
      expect(why).toContain('status');
      expect(why).toContain('goes first');
    } finally {
      for (const r of [older, newer]) ok(await pause(r.id));
    }
  });

  it('R12 assigned staff and priority conflict the same way: one value is set, by the rule that goes first', async () => {
    const assign = (assigneeUserId: string) => ({
      id: 'assign',
      type: 'ASSIGN_CLIENT',
      config: { assigneeUserId },
    });
    const setPriority = (priority: string) => ({
      id: 'priority',
      type: 'UPDATE_CLIENT_PRIORITY',
      config: { priority },
    });
    const wins = await createRule(clientCreated([assign(adminA.id), setPriority('HIGH')]), {
      name: mark('R12 fields win'),
      priority: 'HIGH',
    });
    const staffRival = await createRule(clientCreated([assign(ownerA.id)]), {
      name: mark('R12 assign rival'),
      priority: 'LOW',
    });
    const priorityRival = await createRule(clientCreated([setPriority('LOW')]), {
      name: mark('R12 priority rival'),
      priority: 'LOW',
    });
    const all = [wins, staffRival, priorityRival];
    for (const r of all) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Fields');
      expect(await engine.scanRule(firms.a, staffRival.id)).toMatchObject({
        started: 0,
        skipped: 1,
      });
      expect(await engine.scanRule(firms.a, priorityRival.id)).toMatchObject({
        started: 0,
        skipped: 1,
      });
      expect(await engine.scanRule(firms.a, wins.id)).toMatchObject({ started: 1, skipped: 0 });
      expect(await clientRow(id)).toMatchObject({ assignedUserId: adminA.id, priority: 'HIGH' });
      expect(await skipReason(staffRival.id, id)).toContain('assigned staff');
      expect(await skipReason(priorityRival.id, id)).toContain('priority');
      // The losers never run later, and the winner never runs twice.
      for (const r of all)
        expect(await engine.scanRule(firms.a, r.id)).toMatchObject({ started: 0 });
      expect(await clientRow(id)).toMatchObject({ assignedUserId: adminA.id, priority: 'HIGH' });
    } finally {
      for (const r of all) ok(await pause(r.id));
    }
  });

  it('R12 one rule adding a tag another removes is a conflict; rules on different tags both act', async () => {
    const vip = await newTag('R12 VIP');
    const other = await newTag('R12 Other');
    const tagAction = (type: string, tagIds: string[]) => ({
      id: 'tags',
      type,
      config: { tagIds },
    });
    const adds = await createRule(clientCreated([tagAction('ADD_CLIENT_TAGS', [vip])]), {
      name: mark('R12 adds tag'),
      priority: 'HIGH',
    });
    const removes = await createRule(clientCreated([tagAction('REMOVE_CLIENT_TAGS', [vip])]), {
      name: mark('R12 removes tag'),
      priority: 'LOW',
    });
    const unrelated = await createRule(clientCreated([tagAction('REMOVE_CLIENT_TAGS', [other])]), {
      name: mark('R12 other tag'),
      priority: 'LOW',
    });
    const all = [adds, removes, unrelated];
    for (const r of all) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Tags');
      await inFirm('a', (tx) =>
        tx.clientTag.create({ data: { businessId: firms.a, clientId: id, tagId: other } }),
      );
      expect(await engine.scanRule(firms.a, removes.id)).toMatchObject({ started: 0, skipped: 1 });
      expect(await engine.scanRule(firms.a, adds.id)).toMatchObject({ started: 1, skipped: 0 });
      // A different tag is no conflict: that rule acts too.
      expect(await engine.scanRule(firms.a, unrelated.id)).toMatchObject({
        started: 1,
        skipped: 0,
      });
      expect(await tagNamesOf(id)).toEqual([vip]);
      const why = await skipReason(removes.id, id);
      expect(why).toContain(adds.name);
      expect(why).toContain('tags');
    } finally {
      for (const r of all) ok(await pause(r.id));
    }
  });

  it('R12 a tag added now and removed later is a sequence, not a conflict: both rules act', async () => {
    const vip = await newTag('R12 Later tag');
    const tagRule = (type: string, more: object, name: string) =>
      createRule(clientCreated([{ id: 'tags', type, config: { tagIds: [vip] }, ...more }]), {
        name: mark(name),
      });
    const adds = await tagRule('ADD_CLIENT_TAGS', {}, 'R12 adds now');
    const removes = await tagRule('REMOVE_CLIENT_TAGS', { delayMinutes: 60 }, 'R12 removes later');
    for (const r of [adds, removes]) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Later');
      const start = new Date();
      expect(await engine.scanRule(firms.a, removes.id, start)).toMatchObject({ started: 1 });
      expect(await engine.scanRule(firms.a, adds.id, start)).toMatchObject({ started: 1 });
      expect(await tagNamesOf(id)).toEqual([vip]);
      await engine.runDue(firms.a, new Date(start.getTime() + 61 * 60_000));
      expect(await tagNamesOf(id)).toEqual([]);
    } finally {
      for (const r of [adds, removes]) ok(await pause(r.id));
    }
  });

  it('R12 Skip both with a tag conflict: the tag is neither added nor removed, and both runs name the other rule', async () => {
    const vip = await newTag('R12 Skip tag');
    ok(await call('put', '/settings', ownerA, { conflictPolicy: 'SKIP_BOTH' }));
    const adds = await createRule(
      clientCreated([{ id: 'tags', type: 'ADD_CLIENT_TAGS', config: { tagIds: [vip] } }]),
      { name: mark('R12 skip adds') },
    );
    const removes = await createRule(
      clientCreated([{ id: 'tags', type: 'REMOVE_CLIENT_TAGS', config: { tagIds: [vip] } }]),
      { name: mark('R12 skip removes') },
    );
    for (const r of [adds, removes]) ok(await activate(r.id));
    try {
      const id = await freshClient('R12 Skip tags');
      expect(await engine.scanRule(firms.a, adds.id)).toMatchObject({ started: 0, skipped: 1 });
      expect(await engine.scanRule(firms.a, removes.id)).toMatchObject({ started: 0, skipped: 1 });
      expect(await tagNamesOf(id)).toEqual([]);
      const first = await skipReason(adds.id, id);
      expect(first).toContain(removes.name);
      expect(first).toContain('neither acted');
      expect(await skipReason(removes.id, id)).toContain(adds.name);
    } finally {
      for (const r of [adds, removes]) await pause(r.id);
      ok(await call('put', '/settings', ownerA, { conflictPolicy: 'PRIORITY_THEN_OLDEST' }));
    }
  });

  it('R12 no conflict, so both rules act: another field, conditions that never meet, a rival that is paused or a draft', async () => {
    const setPriority = {
      id: 'priority',
      type: 'UPDATE_CLIENT_PRIORITY',
      config: { priority: 'HIGH' },
    };
    const status = await createRule(clientCreated([setStatus('IN_PROGRESS')]), {
      name: mark('R12 status only'),
      priority: 'LOW',
    });
    // Another field of the same client.
    const priority = await createRule(clientCreated([setPriority]), {
      name: mark('R12 priority only'),
      priority: 'HIGH',
    });
    // The opposite status, but only for business clients: it never meets an individual.
    const business = await createRule(
      clientCreated([setStatus('ON_HOLD')], {
        conditions: [{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }],
      }),
      { name: mark('R12 business only'), priority: 'HIGH' },
    );
    // The opposite status from a rule that is paused, and from one never turned on.
    const paused = await createRule(clientCreated([setStatus('ON_HOLD')]), {
      name: mark('R12 paused rival'),
      priority: 'HIGH',
    });
    await createRule(clientCreated([setStatus('ON_HOLD')]), {
      name: mark('R12 draft rival'),
      priority: 'HIGH',
    });
    for (const r of [status, priority, business, paused]) ok(await activate(r.id));
    ok(await pause(paused.id));
    try {
      const id = await freshClient('R12 No conflict', { accountType: 'INDIVIDUAL' });
      expect(await engine.scanRule(firms.a, status.id)).toMatchObject({ started: 1, skipped: 0 });
      expect(await engine.scanRule(firms.a, priority.id)).toMatchObject({ started: 1, skipped: 0 });
      expect(await engine.scanRule(firms.a, business.id)).toMatchObject({ started: 0, skipped: 0 });
      expect(await clientRow(id)).toMatchObject({ status: 'IN_PROGRESS', priority: 'HIGH' });
    } finally {
      for (const r of [status, priority, business]) ok(await pause(r.id));
    }
  });

  it('R12 the firm chooses between the two policies; the choice is audited, an unknown one refused, and Staff can’t change it', async () => {
    expectError(
      await call('put', '/settings', ownerA, { conflictPolicy: 'NEWEST_WINS' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('put', '/settings', staffA, { conflictPolicy: 'SKIP_BOTH' }),
      403,
      'FORBIDDEN',
    );
    try {
      for (const conflictPolicy of ['SKIP_BOTH', 'PRIORITY_THEN_OLDEST'] as const) {
        expect(
          AutomationSettingsView.parse(
            ok(await call('put', '/settings', adminA, { conflictPolicy })),
          ).conflictPolicy,
        ).toBe(conflictPolicy);
        expect(
          AutomationSettingsView.parse(ok(await call('get', '/settings', ownerA))).conflictPolicy,
        ).toBe(conflictPolicy);
      }
      const audit = await inFirm('a', (tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { businessId: firms.a, action: 'automation_settings.updated' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { metadata: true, actorUserId: true },
        }),
      );
      expect(audit.actorUserId).toBe(adminA.id);
      expect((audit.metadata as { fields: string[] }).fields).toEqual(['conflictPolicy']);
    } finally {
      ok(await call('put', '/settings', ownerA, { conflictPolicy: 'PRIORITY_THEN_OLDEST' }));
    }
  });
});

// ---------- R13: emergency pause and resume ----------

describe('R13 emergency pause and resume', () => {
  it('R13 the firm-wide pause holds queued work and new runs; Resume with Run now runs them once', async () => {
    const live = await createRule(clientCreated([{ ...note(), delayMinutes: 60 }]), {
      name: mark('R13 run now'),
    });
    ok(await activate(live.id));
    try {
      const queued = await freshClient('R13 Queued');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      expect((await actionsOf(live.id, queued))[0]).toMatchObject({ status: 'PENDING' });

      expectError(await call('post', '/settings/pause', staffA), 403, 'FORBIDDEN');
      const paused = AutomationSettingsView.parse(
        ok(await call('post', '/settings/pause', ownerA)),
      );
      expect(paused.pausedAt).not.toBeNull();
      // Its time comes during the pause: nothing runs.
      await makeDue(live.id);
      expect(await engine.runDue(firms.a)).toBe(0);
      expect((await actionsOf(live.id, queued))[0]).toMatchObject({ status: 'PENDING' });
      expect(await notesOf(queued)).toBe(0);
      // A change during the pause starts nothing yet.
      const during = await freshClient('R13 During');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
      expect((await engine.scanFirm(firms.a)).started).toBe(0);

      const resumed = AutomationSettingsView.parse(
        ok(await call('post', '/settings/resume', ownerA, { backlog: 'RUN_NOW' })),
      );
      expect(resumed.pausedAt).toBeNull();
      // The held action ran, once; the change made during the pause got its run (still waiting).
      expect((await actionsOf(live.id, queued))[0]).toMatchObject({ status: 'SUCCESS' });
      expect(await notesOf(queued)).toBe(1);
      expect((await actionsOf(live.id, during))[0]).toMatchObject({ status: 'PENDING' });
      await engine.runDue(firms.a);
      expect(await notesOf(queued)).toBe(1);
      const audit = await inFirm('a', (tx) =>
        tx.auditLog.findMany({
          where: {
            businessId: firms.a,
            action: { in: ['automation_settings.paused', 'automation_settings.resumed'] },
          },
          select: { action: true },
        }),
      );
      expect(audit.map((a) => a.action)).toEqual(
        expect.arrayContaining(['automation_settings.paused', 'automation_settings.resumed']),
      );
    } finally {
      await resumeIfPaused();
      ok(await pause(live.id));
    }
  });

  it('#81 a run is not run again by hand while the firm is paused', async () => {
    const live = await createRule(clientCreated([note({ config: { body: 'x' } })]), {
      name: mark('D81 rerun'),
    });
    ok(await activate(live.id));
    try {
      await freshClient('D81 Rerun');
      await engine.scanRule(firms.a, live.id);
      const [made] = (await runs(`?ruleId=${live.id}&pageSize=10`)).items;
      ok(await call('post', '/settings/pause', ownerA, {}));
      const body = { reason: 'Fake reason' };
      expectError(
        await call('post', `/runs/${made!.id}/rerun`, ownerA, body),
        409,
        'AUTOMATIONS_PAUSED',
      );
      await resumeIfPaused();
      // Not paused: the usual answer for a run with nothing to retry.
      expectError(
        await call('post', `/runs/${made!.id}/rerun`, ownerA, body),
        409,
        'RERUN_NOT_ALLOWED',
      );
    } finally {
      await resumeIfPaused();
      ok(await pause(live.id));
    }
  });

  it('R13 Resume with Skip due skips what came due during the pause, says why, and runs nothing for it', async () => {
    const live = await createRule(clientCreated([{ ...note(), delayMinutes: 60 }]), {
      name: mark('R13 skip due'),
    });
    ok(await activate(live.id));
    try {
      const id = await freshClient('R13 Skip');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      ok(await call('post', '/settings/pause', ownerA));
      await makeDue(live.id);
      ok(await call('post', '/settings/resume', ownerA, { backlog: 'SKIP_DUE' }));
      expect((await actionsOf(live.id, id))[0]).toMatchObject({
        status: 'SKIPPED',
        detail: 'Skipped because it was due during the firm-wide pause',
      });
      const r = (await runs(`?ruleId=${live.id}&clientId=${id}`)).items[0]!;
      expect(r.status).toBe('SKIPPED');
      await engine.runDue(firms.a);
      expect(await notesOf(id)).toBe(0);
    } finally {
      await resumeIfPaused();
      ok(await pause(live.id));
    }
  });
});

// ---------- R32: rule and action behaviour ----------

describe('R32 rule and action behaviour', () => {
  const t = (
    timing: Timing['timing'],
    offsetValue: number | null,
    offsetUnit: Timing['offsetUnit'],
  ) => ({ timing, offsetValue, offsetUnit }) satisfies Timing;

  it('R32 timing bounds: an offset holds from its moment on, never a minute early; Before closes a day after the date', () => {
    const at = new Date('2026-07-10T14:00:00Z');
    const before = t('BEFORE', 2, 'DAY');
    expect(timingHolds(before, at, new Date(at.getTime() - 2 * DAY - 60_000))).toBe(false);
    expect(timingHolds(before, at, new Date(at.getTime() - 2 * DAY))).toBe(true);
    expect(timingHolds(before, at, at)).toBe(true);
    expect(timingHolds(before, at, new Date(at.getTime() + DAY))).toBe(true);
    expect(timingHolds(before, at, new Date(at.getTime() + DAY + 60_000))).toBe(false);
    const after = t('AFTER', 3, 'HOUR');
    expect(timingHolds(after, at, new Date(at.getTime() + 3 * 3_600_000 - 60_000))).toBe(false);
    expect(timingHolds(after, at, new Date(at.getTime() + 3 * 3_600_000))).toBe(true);
    expect(timingHolds(t('AFTER', 30, 'MINUTE'), at, new Date(at.getTime() + 29 * 60_000))).toBe(
      false,
    );
    expect(timingHolds(t('IMMEDIATE', null, null), null, at)).toBe(true);
    // No date, or a scheduled rule: never from a record's date.
    expect(timingHolds(before, null, at)).toBe(false);
    expect(timingHolds(t('SCHEDULED', null, null), at, at)).toBe(false);
  });

  it('R32 daylight saving: quiet hours end at 07:00 local on both clock-change days', () => {
    const ny = 'America/New_York';
    const q = { start: '21:00', end: '07:00' };
    const end = (iso: string) => quietUntil(new Date(iso), ny, q)?.toISOString() ?? null;
    // Spring forward, Sunday March 8, 2026: 22:00 EST the evening before, and 03:00 EDT.
    expect(end('2026-03-08T03:00:00Z')).toBe('2026-03-08T11:00:00.000Z');
    expect(end('2026-03-08T07:00:00Z')).toBe('2026-03-08T11:00:00.000Z');
    // Fall back, Sunday November 1, 2026: 22:00 EDT the evening before, and 04:00 EST.
    expect(end('2026-11-01T02:00:00Z')).toBe('2026-11-01T12:00:00.000Z');
    expect(end('2026-11-01T09:00:00Z')).toBe('2026-11-01T12:00:00.000Z');
    // Outside quiet hours on either day: nothing to wait for.
    expect(end('2026-03-08T16:00:00Z')).toBeNull();
    expect(end('2026-11-01T17:00:00Z')).toBeNull();
  });

  it('R32 daylight saving, the hour after the clock change: quiet hours read the wall clock', () => {
    const ny = 'America/New_York';
    const q = { start: '21:00', end: '07:00' };
    const end = (iso: string) => quietUntil(new Date(iso), ny, q)?.toISOString() ?? null;
    // Nov 1, 2026, 06:30 EST: still quiet, until 07:00 EST (never half an hour early).
    expect(end('2026-11-01T11:30:00Z')).toBe('2026-11-01T12:00:00.000Z');
    // Mar 8, 2026, 06:30 EDT: quiet until 07:00 EDT; at 07:30 EDT quiet hours are over.
    expect(end('2026-03-08T10:30:00Z')).toBe('2026-03-08T11:00:00.000Z');
    expect(end('2026-03-08T11:30:00Z')).toBeNull();
  });

  it('R32 a day offset is calendar days in the firm’s zone: 1 day before a 09:00 appointment is 09:00 the day before', () => {
    const ny = 'America/New_York';
    const before = t('BEFORE', 1, 'DAY');
    // 09:00 EDT on Mar 8, 2026 (the spring change): 09:00 EST on Mar 7, never 08:00.
    const spring = new Date('2026-03-08T13:00:00Z');
    expect(timingHolds(before, spring, new Date('2026-03-07T13:30:00Z'), ny)).toBe(false);
    expect(timingHolds(before, spring, new Date('2026-03-07T14:00:00Z'), ny)).toBe(true);
    // 09:00 EST on Nov 1, 2026 (the fall change): 09:00 EDT on Oct 31, never 10:00.
    const fall = new Date('2026-11-01T14:00:00Z');
    expect(timingHolds(before, fall, new Date('2026-10-31T12:59:00Z'), ny)).toBe(false);
    expect(timingHolds(before, fall, new Date('2026-10-31T13:00:00Z'), ny)).toBe(true);
    // After: 1 day after 09:00 EST on Mar 7 is 09:00 EDT on Mar 8.
    const after = t('AFTER', 1, 'DAY');
    const sat = new Date('2026-03-07T14:00:00Z');
    expect(timingHolds(after, sat, new Date('2026-03-08T12:59:00Z'), ny)).toBe(false);
    expect(timingHolds(after, sat, new Date('2026-03-08T13:00:00Z'), ny)).toBe(true);
    expect(dueMoment(after, sat, ny)).toBe(Date.parse('2026-03-08T13:00:00Z'));
  });

  it('R32 hours before or after a due date count from the firm’s midnight, not UTC’s', async () => {
    const ny = 'America/New_York';
    const due = new Date('2027-07-15T00:00:00Z');
    const midnight = zonedInstant(ny, '2027-07-15', 0);
    expect(dueMoment(t('BEFORE', 2, 'HOUR'), due, ny, undefined, true)).toBe(
      midnight - 2 * 3_600_000,
    );
    expect(dueMoment(t('AFTER', 30, 'MINUTE'), due, ny, undefined, true)).toBe(
      midnight + 30 * 60_000,
    );
    // Before still holds through the due date's last hour in the firm's zone, and not after it.
    const before = t('BEFORE', 2, 'HOUR');
    const end = zonedInstant(ny, '2027-07-15', 1_440);
    expect(timingHolds(before, due, new Date(end - 60_000), ny, undefined, true)).toBe(true);
    expect(timingHolds(before, due, new Date(end + 60_000), ny, undefined, true)).toBe(false);

    const client = await freshClient('R32 Hours');
    await inFirm('a', (tx) =>
      tx.complianceDeadline.create({
        data: {
          businessId: firms.a,
          clientId: client,
          name: mark('R32 deadline'),
          type: 'OTHER',
          dueOn: due,
        },
      }),
    );
    const live = await createRule(
      {
        trigger: {
          module: 'COMPLIANCE_DEADLINES',
          event: 'deadline.approaching',
          timing: 'BEFORE',
          offsetValue: 2,
          offsetUnit: 'HOUR',
        },
        actions: [note()],
      },
      { name: mark('R32 hours'), category: 'COMPLIANCE_DEADLINES' },
    );
    ok(await activate(live.id));
    try {
      const at = midnight - 2 * 3_600_000;
      expect(await engine.scanRule(firms.a, live.id, new Date(at - 60_000))).toMatchObject({
        started: 0,
      });
      expect(await engine.scanRule(firms.a, live.id, new Date(at))).toMatchObject({ started: 1 });
    } finally {
      ok(await pause(live.id));
    }
  });

  /** A run whose first action failed for a passing reason; any others still wait. */
  const failedRun = (ruleId: string, sourceEventKey: string, actionKeys: string[] = ['note']) =>
    inFirm('a', async (tx) => {
      const version = await tx.automationRuleVersion.findFirstOrThrow({ where: { ruleId } });
      const now = new Date();
      const clientId = sourceEventKey.split(':')[1]!;
      const r = await tx.automationRun.create({
        data: {
          businessId: firms.a,
          ruleId,
          ruleVersionId: version.id,
          status: 'FAILED',
          sourceModule: 'CLIENTS',
          sourceEventKey,
          clientId,
          recordKind: 'client',
          recordId: clientId,
          correlationId: randomUUID(),
          startedAt: now,
          finishedAt: now,
          errorCode: 'ACTION_ERROR',
          message: 'An action failed',
        },
      });
      for (const [position, actionKey] of actionKeys.entries())
        await tx.automationActionExecution.create({
          data: {
            businessId: firms.a,
            runId: r.id,
            actionKey,
            position,
            actionType: 'ADD_CLIENT_NOTE',
            idempotencyKey: randomUUID(),
            ...(position === 0
              ? {
                  status: 'FAILED' as const,
                  finishedAt: now,
                  attempts: 1,
                  errorCode: 'ACTION_ERROR',
                  retryable: true,
                }
              : {}),
          },
        });
      return r.id;
    });

  it('R32 a retry checks the run’s own event, not the record’s latest one', async () => {
    const vip = await tagOf('R32 VIP');
    const other = await tagOf('R32 Other');
    const live = await createRule(
      {
        trigger: { module: 'CLIENTS', event: 'client.tags_changed' },
        conditions: [{ field: 'tagsAdded', operator: 'INCLUDES', value: [vip] }],
        actions: [note()],
      },
      { name: mark('R32 own event') },
    );
    ok(await activate(live.id));
    try {
      const id = await freshClient('R32 Own event');
      const tagged = (tagId: string) =>
        inFirm('a', (tx) =>
          tx.auditLog.create({
            data: {
              businessId: firms.a,
              actorUserId: ownerA.id,
              action: 'client.tags_set',
              entityType: 'client',
              entityId: id,
              metadata: { added: 1, removed: 0, addedTagIds: [tagId], removedTagIds: [] },
            },
          }),
        );
      const made = await failedRun(live.id, `client.tags_changed:${id}:${(await tagged(vip)).id}`);
      // Another tag since: a later event, which this rule is not about.
      await tagged(other);
      const done = AutomationRunDetail.parse(
        ok(await call('post', `/runs/${made}/rerun`, ownerA, { reason: 'Try again' })),
      );
      expect(done.actions.map((a) => [a.actionKey, a.status])).toEqual([['note', 'SUCCESS']]);
      expect(done.status).toBe('SUCCESS');
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 a retry finds an event recorded on another record: a portal approval, with a later one', async () => {
    const live = await createRule(
      {
        trigger: { module: 'CLIENTS', event: 'client.portal_approved' },
        actions: [note()],
      },
      { name: mark('R32 portal') },
    );
    ok(await activate(live.id));
    try {
      const approved = (clientId: string) =>
        inFirm('a', (tx) =>
          tx.auditLog.create({
            data: {
              businessId: firms.a,
              actorUserId: ownerA.id,
              action: 'client_account.approved',
              entityType: 'client_account',
              entityId: randomUUID(),
              metadata: { clientId },
            },
          }),
        );
      const id = await freshClient('R32 Portal');
      const made = await failedRun(
        live.id,
        `client.portal_approved:${id}:${(await approved(id)).id}`,
      );
      await approved(await freshClient('R32 Portal later'));
      const done = AutomationRunDetail.parse(
        ok(await call('post', `/runs/${made}/rerun`, ownerA, { reason: 'Try again' })),
      );
      expect(done.actions.map((a) => [a.actionKey, a.status])).toEqual([['note', 'SUCCESS']]);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 a retry that succeeds also runs the actions that were skipped waiting for it', async () => {
    const live = await createRule(
      clientCreated([
        note({ id: 'first', config: { body: 'First' } }),
        note({ id: 'then', config: { body: 'Then' }, dependsOn: 'first' }),
        note({ id: 'last', config: { body: 'Last' }, dependsOn: 'then' }),
      ]),
      { name: mark('R32 chain') },
    );
    ok(await activate(live.id));
    try {
      const id = await freshClient('R32 Chain');
      const made = await failedRun(live.id, `client.created:${id}:created`, [
        'first',
        'then',
        'last',
      ]);
      // The engine itself skips the two that wait for the failed one.
      await engine.advance(firms.a, made);
      expect((await runDetail(made)).actions.map((a) => a.status)).toEqual([
        'FAILED',
        'SKIPPED',
        'SKIPPED',
      ]);
      const done = AutomationRunDetail.parse(
        ok(await call('post', `/runs/${made}/rerun`, ownerA, { reason: 'Fixed (fake)' })),
      );
      expect(done.actions.map((a) => [a.actionKey, a.status])).toEqual([
        ['first', 'SUCCESS'],
        ['then', 'SUCCESS'],
        ['last', 'SUCCESS'],
      ]);
      expect(done.status).toBe('SUCCESS');
      expect(await notesOf(id)).toBe(3);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 retries and dedupe: a run already made for an occurrence blocks a second one; a retry runs only the failed action, once', async () => {
    const live = await createRule(clientCreated([note({ id: 'a' })]), { name: mark('R32 retry') });
    ok(await activate(live.id));
    try {
      const id = await freshClient('R32 Retry');
      const version = await inFirm('a', (tx) =>
        tx.automationRuleVersion.findFirstOrThrow({ where: { ruleId: live.id } }),
      );
      // A run for this occurrence that failed for a reason a retry may fix.
      const now = new Date();
      const seeded = await inFirm('a', async (tx) => {
        const r = await tx.automationRun.create({
          data: {
            businessId: firms.a,
            ruleId: live.id,
            ruleVersionId: version.id,
            status: 'FAILED',
            sourceModule: 'CLIENTS',
            sourceEventKey: `client.created:${id}:created`,
            clientId: id,
            recordKind: 'client',
            recordId: id,
            correlationId: randomUUID(),
            startedAt: now,
            finishedAt: now,
            errorCode: 'ACTION_ERROR',
            message: 'An action failed',
          },
        });
        await tx.automationActionExecution.create({
          data: {
            businessId: firms.a,
            runId: r.id,
            actionKey: 'a',
            position: 0,
            actionType: 'ADD_CLIENT_NOTE',
            status: 'FAILED',
            idempotencyKey: randomUUID(),
            finishedAt: now,
            attempts: 1,
            errorCode: 'ACTION_ERROR',
            retryable: true,
          },
        });
        return r.id;
      });
      // The scan finds the same occurrence: no second run (its key is taken).
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0, duplicates: 1 });
      expect(await notesOf(id)).toBe(0);
      // Staff never retry (refused, or the run is not theirs to see).
      expect([403, 404]).toContain(
        (await call('post', `/runs/${seeded}/rerun`, staffA, { reason: 'Try again' })).status,
      );
      const done = AutomationRunDetail.parse(
        ok(await call('post', `/runs/${seeded}/rerun`, ownerA, { reason: 'Fixed (fake)' })),
      );
      expect(done.status).toBe('SUCCESS');
      expect(done.actions.map((a) => [a.actionKey, a.status, a.attempts])).toEqual([
        ['a', 'SUCCESS', 2],
      ]);
      expect(await notesOf(id)).toBe(1);
      // Nothing left to retry, and a scan still starts nothing.
      expectError(
        await call('post', `/runs/${seeded}/rerun`, ownerA, { reason: 'Again' }),
        409,
        'RERUN_NOT_ALLOWED',
      );
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
      expect(await notesOf(id)).toBe(1);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 order and dependencies: actions run in order; one that depends on a failed action is skipped', async () => {
    const live = await createRule(
      clientCreated([
        note({ id: 'first', config: { body: 'First' } }),
        // No email on the client: this fails, and what depends on it is skipped.
        { id: 'mail', type: 'SEND_CLIENT_MESSAGE', config: { body: 'Hi' } },
        note({ id: 'after', config: { body: 'After' }, dependsOn: 'mail' }),
      ]),
      { name: mark('R32 order') },
    );
    ok(await activate(live.id));
    try {
      const id = await freshClient('R32 Order');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      const r = (await runs(`?ruleId=${live.id}`)).items[0]!;
      const detail = await runDetail(r.id);
      expect(detail.actions.map((a) => [a.actionKey, a.status])).toEqual([
        ['first', 'SUCCESS'],
        ['mail', 'FAILED'],
        ['after', 'SKIPPED'],
      ]);
      expect(detail.status).toBe('PARTIAL_SUCCESS');
      expect(r).toMatchObject({ actionCount: 3, actionsSucceeded: 1, actionsFailed: 1 });
      expect(await notesOf(id)).toBe(1);
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 a rule past its end date is paused by the scan, audited, and starts nothing', async () => {
    const old = await createRule(clientCreated(), { name: mark('R32 expired') });
    ok(await activate(old.id));
    await inFirm('a', (tx) =>
      tx.automationRule.update({
        where: { id: old.id },
        data: { expiresOn: new Date(Date.now() - 3 * DAY) },
      }),
    );
    await freshClient('R32 Too late');
    expect((await engine.scanFirm(firms.a)).expired).toBeGreaterThanOrEqual(1);
    expect((await rule(old.id)).status).toBe('PAUSED');
    expect((await runs(`?ruleId=${old.id}`)).total).toBe(0);
    expect(await auditActions(old.id)).toContain('automation_rule.expired');
  });

  const NY = 'America/New_York';
  const matching = async (body: object) =>
    AutomationMatches.parse(ok(await call('post', '/rules/matches', ownerA, body)));
  const tagOf = (name: string) =>
    inFirm(
      'a',
      async (tx) => (await tx.tag.create({ data: { businessId: firms.a, name: mark(name) } })).id,
    );
  const tagClient = (clientId: string, tagId: string) =>
    inFirm('a', (tx) => tx.clientTag.create({ data: { businessId: firms.a, clientId, tagId } }));

  it('R32 the end date: a rule runs through its last day, one already past its date can’t be turned on, and clearing the date keeps a rule on', async () => {
    const today = zonedDate(NY, Date.now());
    const live = await createRule(clientCreated(), {
      name: mark('R32 last day'),
      expiresOn: today,
    });
    expect((await rule(live.id)).expiresOn).toBe(today);
    ok(await activate(live.id));
    try {
      // On its last day the rule still acts.
      const id = await freshClient('R32 Last day');
      const scanned = await engine.scanFirm(firms.a);
      expect(scanned.started).toBeGreaterThanOrEqual(1);
      expect((await rule(live.id)).status).toBe('ACTIVE');
      expect(await notesOf(id)).toBe(1);
      // A rule whose end date has passed can't be turned on, and says why.
      const past = await createRule(clientCreated(), {
        name: mark('R32 already ended'),
        expiresOn: addDays(today, -1),
      });
      expect(past.activationBlockers.join(' ')).toMatch(/end date has passed/);
      expectError(await activate(past.id), 409, 'NOT_READY');
      expect((await rule(past.id)).status).toBe('DRAFT');
      const current = await rule(live.id);
      // No end date: the rule stays on.
      const cleared = AutomationRuleDetail.parse(
        ok(
          await call('patch', `/rules/${live.id}`, ownerA, { expiresOn: null, etag: current.etag }),
        ),
      );
      expect(cleared.expiresOn).toBeNull();
      await engine.scanFirm(firms.a);
      expect((await rule(live.id)).status).toBe('ACTIVE');
      expect(await auditActions(live.id)).not.toContain('automation_rule.expired');
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 rescheduling: a reminder for an appointment that moved stops, and its new time gets its own reminder, once', async () => {
    const client = await freshClient('R32 Moved');
    const appointmentAt = (startsAt: Date) =>
      inFirm(
        'a',
        async (tx) =>
          (
            await tx.appointment.create({
              data: {
                businessId: firms.a,
                clientId: client,
                staffUserId: ownerA.id,
                startsAt,
                endsAt: new Date(startsAt.getTime() + 30 * 60_000),
                locationKind: 'VIDEO',
              },
              select: { id: true },
            })
          ).id,
      );
    const moveTo = (id: string, startsAt: Date) =>
      inFirm('a', (tx) =>
        tx.appointment.update({
          where: { id },
          data: { startsAt, endsAt: new Date(startsAt.getTime() + 30 * 60_000) },
        }),
      );
    const first = new Date(Date.now() + DAY + 37 * 60_000);
    const soon = await appointmentAt(first);
    // Five days out: outside a 2-day reminder's reach for now.
    const far = await appointmentAt(new Date(Date.now() + 5 * DAY));
    const live = await createRule(
      {
        trigger: {
          module: 'APPOINTMENTS',
          event: 'appointment.upcoming',
          timing: 'BEFORE',
          offsetValue: 2,
          offsetUnit: 'DAY',
        },
        actions: [
          {
            id: 'msg',
            type: 'SEND_CLIENT_MESSAGE',
            config: { body: 'See you soon' },
            delayMinutes: 60,
          },
        ],
      },
      { name: mark('R32 reminder'), category: 'APPOINTMENTS' },
    );
    ok(await activate(live.id));
    const of = async (recordId: string) =>
      (await runs(`?ruleId=${live.id}&pageSize=100`)).items.filter((r) => r.recordId === recordId);
    try {
      const start = new Date();
      await engine.scanRule(firms.a, live.id, start);
      // Timing bound: only the appointment inside the 2 days has a run.
      expect(await of(soon)).toHaveLength(1);
      expect(await of(far)).toHaveLength(0);
      const original = (await of(soon))[0]!;
      expect((await runDetail(original.id)).actions[0]).toMatchObject({ status: 'PENDING' });

      // Moved three hours later before the reminder went out.
      const moved = new Date(first.getTime() + 3 * 3_600_000);
      await moveTo(soon, moved);
      await engine.runDue(firms.a, new Date(start.getTime() + 61 * 60_000));
      expect((await runDetail(original.id)).actions[0]).toMatchObject({
        status: 'SKIPPED',
        detail: 'The appointment was canceled or moved, so this reminder stopped',
      });
      // The new time is its own occurrence: one new run, and never a third.
      await engine.scanRule(firms.a, live.id, start);
      await engine.scanRule(firms.a, live.id, start);
      const after = await of(soon);
      expect(after).toHaveLength(2);
      const fresh = await runDetail(after.find((r) => r.id !== original.id)!.id);
      expect(fresh.sourceEventKey).toBe(`appointment.upcoming:${soon}:${moved.toISOString()}`);
      expect(fresh.actions[0]).toMatchObject({ status: 'PENDING' });

      // An appointment moved into the 2 days is picked up then, for its new time.
      const closer = new Date(Date.now() + DAY + 5 * 3_600_000);
      await moveTo(far, closer);
      await engine.scanRule(firms.a, live.id, start);
      const farRuns = await of(far);
      expect(farRuns).toHaveLength(1);
      expect((await runDetail(farRuns[0]!.id)).sourceEventKey).toBe(
        `appointment.upcoming:${far}:${closer.toISOString()}`,
      );
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R32 condition operators: every operator the catalog offers decides as it reads, on controlled clients and invoices', async () => {
    const guard = await tagOf('R32 guard');
    const extra = await tagOf('R32 extra');
    const second = await tagOf('R32 second');
    const a = await freshClient('R32 Op A', {
      accountType: 'BUSINESS',
      source: 'Referral (fake)',
      assignedUserId: staffA.id,
    });
    const b = await freshClient('R32 Op B', {
      accountType: 'INDIVIDUAL',
      status: 'ON_HOLD',
      source: 'Website',
      assignedUserId: adminA.id,
    });
    const c = await freshClient('R32 Op C', { accountType: 'INDIVIDUAL' });
    for (const id of [a, b, c]) await tagClient(id, guard);
    await tagClient(a, extra);
    await tagClient(b, second);
    await inFirm('a', (tx) =>
      tx.clientProfile.create({ data: { businessId: firms.a, clientId: a, state: 'GA' } }),
    );
    const today = zonedDate(NY, Date.now());
    const invoiceFor = (clientId: string, number: string, daysAgo: number, cents: number) =>
      inFirm('a', async (tx) => {
        const inv = await tx.invoice.create({
          data: {
            businessId: firms.a,
            clientId,
            number,
            dueOn: new Date(`${addDays(today, -daysAgo)}T00:00:00.000Z`),
          },
          select: { id: true },
        });
        await tx.invoiceLine.create({
          data: {
            businessId: firms.a,
            invoiceId: inv.id,
            description: 'Fake',
            unitAmountCents: cents,
          },
        });
        await tx.invoice.update({
          where: { id: inv.id },
          data: { status: 'OPEN', issuedAt: new Date() },
        });
      });
    const one = `INV-R32-${run}-1`;
    const two = `INV-R32-${run}-2`;
    await invoiceFor(a, one, 2, 9_000);
    await invoiceFor(b, two, 10, 5_000);

    const used = new Set<string>();
    type Condition = { field: string; operator: string; value?: unknown };
    const names = { [a]: 'A', [b]: 'B', [c]: 'C' };
    /** The controlled clients a condition matches (the guard tag keeps every other record out). */
    const clientsFor = async (conditions: Condition[], matchMode: 'ALL' | 'ANY' = 'ALL') => {
      for (const x of conditions) used.add(x.operator);
      const found = await matching({
        trigger: { module: 'CLIENTS', event: 'client.created' },
        matchMode,
        conditions:
          matchMode === 'ALL'
            ? [{ field: 'tags', operator: 'INCLUDES', value: [guard] }, ...conditions]
            : conditions,
        sample: 10,
      });
      if (matchMode === 'ALL') expect(found.matchCount).toBe(found.sample.length);
      return found.sample.map((r) => names[r.recordId] ?? r.label).sort();
    };
    const invoicesFor = async (conditions: Condition[]) => {
      for (const x of conditions) used.add(x.operator);
      const found = await matching({
        trigger: { module: 'INVOICES_PAYMENTS', event: 'invoice.overdue' },
        conditions: [{ field: 'clientTags', operator: 'INCLUDES', value: [guard] }, ...conditions],
        sample: 10,
      });
      return found.sample.map((r) => r.label).sort();
    };
    used.add('INCLUDES');

    expect(await clientsFor([])).toEqual(['A', 'B', 'C']);
    // Status-like fields.
    expect(await clientsFor([{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }])).toEqual([
      'A',
    ]);
    expect(
      await clientsFor([{ field: 'clientType', operator: 'IS_NOT', value: 'BUSINESS' }]),
    ).toEqual(['B', 'C']);
    expect(
      await clientsFor([{ field: 'status', operator: 'INCLUDES', value: ['NEW', 'IN_PROGRESS'] }]),
    ).toEqual(['A', 'C']);
    expect(await clientsFor([{ field: 'status', operator: 'EXCLUDES', value: ['NEW'] }])).toEqual([
      'B',
    ]);
    expect(
      await clientsFor([{ field: 'assignedUserId', operator: 'IS', value: staffA.id }]),
    ).toEqual(['A']);
    expect(await clientsFor([{ field: 'clientState', operator: 'IS', value: 'GA' }])).toEqual([
      'A',
    ]);
    // Text.
    expect(await clientsFor([{ field: 'source', operator: 'CONTAINS', value: 'ferr' }])).toEqual([
      'A',
    ]);
    expect(
      await clientsFor([{ field: 'source', operator: 'NOT_CONTAINS', value: 'ferr' }]),
    ).toEqual(['B', 'C']);
    expect(await clientsFor([{ field: 'source', operator: 'IS', value: 'Website' }])).toEqual([
      'B',
    ]);
    expect(await clientsFor([{ field: 'source', operator: 'EXISTS' }])).toEqual(['A', 'B']);
    expect(await clientsFor([{ field: 'source', operator: 'NOT_EXISTS' }])).toEqual(['C']);
    // Lists.
    expect(await clientsFor([{ field: 'tags', operator: 'INCLUDES', value: [extra] }])).toEqual([
      'A',
    ]);
    expect(await clientsFor([{ field: 'tags', operator: 'EXCLUDES', value: [extra] }])).toEqual([
      'B',
      'C',
    ]);
    // All of, and any of.
    expect(
      await clientsFor([
        { field: 'clientType', operator: 'IS', value: 'INDIVIDUAL' },
        { field: 'status', operator: 'IS', value: 'NEW' },
      ]),
    ).toEqual(['C']);
    expect(
      await clientsFor(
        [
          { field: 'tags', operator: 'INCLUDES', value: [extra] },
          { field: 'tags', operator: 'INCLUDES', value: [second] },
        ],
        'ANY',
      ),
    ).toEqual(['A', 'B']);
    // Dates, from the firm's today.
    expect(
      await clientsFor([{ field: 'clientCreatedOn', operator: 'WITHIN_LAST', value: 2 }]),
    ).toEqual(['A', 'B', 'C']);
    expect(
      await clientsFor([
        { field: 'clientCreatedOn', operator: 'BEFORE', value: addDays(today, -3) },
      ]),
    ).toEqual([]);

    // Money, numbers and a record's own date: 9,000 due 2 days ago; 5,000 due 10 days ago.
    expect(await invoicesFor([])).toEqual([one, two]);
    expect(
      await invoicesFor([{ field: 'balanceCents', operator: 'GREATER_THAN', value: 7_000 }]),
    ).toEqual([one]);
    expect(
      await invoicesFor([{ field: 'balanceCents', operator: 'LESS_THAN', value: 7_000 }]),
    ).toEqual([two]);
    expect(await invoicesFor([{ field: 'balanceCents', operator: 'IS', value: 5_000 }])).toEqual([
      two,
    ]);
    expect(await invoicesFor([{ field: 'balanceCents', operator: 'EXISTS' }])).toEqual([one, two]);
    expect(
      await invoicesFor([{ field: 'daysOverdue', operator: 'GREATER_THAN', value: 5 }]),
    ).toEqual([two]);
    const fiveAgo = addDays(today, -5);
    expect(await invoicesFor([{ field: 'dueOn', operator: 'BEFORE', value: fiveAgo }])).toEqual([
      two,
    ]);
    expect(await invoicesFor([{ field: 'dueOn', operator: 'AFTER', value: fiveAgo }])).toEqual([
      one,
    ]);
    expect(
      await invoicesFor([{ field: 'dueOn', operator: 'ON', value: addDays(today, -2) }]),
    ).toEqual([one]);
    expect(await invoicesFor([{ field: 'dueOn', operator: 'WITHIN_LAST', value: 5 }])).toEqual([
      one,
    ]);
    expect(await invoicesFor([{ field: 'dueOn', operator: 'WITHIN_NEXT', value: 5 }])).toEqual([]);
    expect(await invoicesFor([{ field: 'dueOn', operator: 'NOT_EXISTS' }])).toEqual([]);
    expect(
      await invoicesFor([{ field: 'clientStatus', operator: 'IS_NOT', value: 'NEW' }]),
    ).toEqual([two]);
    expect(
      await invoicesFor([{ field: 'clientTags', operator: 'EXCLUDES', value: [extra] }]),
    ).toEqual([two]);

    // Every operator any trigger's conditions offer was decided above.
    const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog', ownerA)));
    const offered = new Set(
      catalog.events.flatMap((e) => e.conditionFields.flatMap((f) => f.operators)),
    );
    expect([...offered].filter((o) => !used.has(o))).toEqual([]);
    // An operator a field does not take is refused, never ignored.
    expectError(
      await call('post', '/rules/matches', ownerA, {
        trigger: { module: 'CLIENTS', event: 'client.created' },
        conditions: [{ field: 'source', operator: 'GREATER_THAN', value: 3 }],
      }),
      400,
      'INVALID_DEFINITION',
    );
  });

  it('R32 the approved catalog: every trigger listed reads this firm’s records, and every action is one the engine runs', async () => {
    const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog', ownerA)));
    expect(catalog.events.length).toBeGreaterThan(40);
    const today = zonedDate(NY, Date.now());
    const failures: string[] = [];
    for (const e of catalog.events) {
      // Each timing the trigger offers, as a rule would save it.
      for (const timing of e.timings) {
        const offset = timing === 'BEFORE' || timing === 'AFTER';
        const res = await call('post', '/rules/matches', ownerA, {
          trigger: {
            module: e.module,
            event: e.code,
            timing,
            ...(offset ? { offsetValue: 1, offsetUnit: 'DAY' } : {}),
            ...(e.code === 'client.on_date' ? { onDate: today } : {}),
          },
          sample: 1,
        });
        if (res.status !== 200) failures.push(`${e.code} ${timing}: ${res.status} ${codeOf(res)}`);
      }
    }
    expect(failures).toEqual([]);
    // An event outside the catalog is refused for a rule and for a count.
    expectError(
      await call('post', '/rules', ownerA, {
        name: mark('R32 unknown'),
        category: 'CLIENTS',
        definition: { trigger: { module: 'CLIENTS', event: 'client.deleted' }, actions: [note()] },
      }),
      400,
      'INVALID_DEFINITION',
    );
    // So is an action outside it.
    expectError(
      await call('post', '/rules', ownerA, {
        name: mark('R32 unknown action'),
        category: 'CLIENTS',
        definition: clientCreated([{ id: 'x', type: 'DELETE_CLIENT', config: {} }]),
      }),
      400,
      'INVALID_DEFINITION',
    );
    // Every action the catalog lists has its own step in the engine (none falls to "unknown").
    const source = await readFile(
      new URL('../../src/automations/engine.service.ts', import.meta.url),
      'utf8',
    );
    expect(
      catalog.actions.map((x) => x.type).filter((t) => !source.includes(`case '${t}'`)),
    ).toEqual([]);
  });
});

// ---------- R33: permissions and history ----------

describe('R33 permissions and history', () => {
  it('R33 restricted Staff: activation, settings, templates, retries and exports are refused; runs show only their own clients', async () => {
    const live = await createRule(clientCreated(), { name: mark('R33 staff') });
    ok(await activate(live.id));
    try {
      const mine = await freshClient('R33 Mine', { assignedUserId: staffA.id });
      const theirs = await freshClient('R33 Theirs', { assignedUserId: adminA.id });
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 2 });

      const draft = await createRule(clientCreated(), { name: mark('R33 draft') });
      expect([403, 404]).toContain((await activate(draft.id, staffA)).status);
      expect([403, 404]).toContain(
        (await call('post', `/rules/${live.id}/pause`, staffA, {})).status,
      );
      expectError(await call('put', '/settings', staffA, { maxDepth: 4 }), 403, 'FORBIDDEN');
      expectError(await call('post', '/settings/pause', staffA), 403, 'FORBIDDEN');
      expectError(
        await call('post', '/templates', staffA, {
          name: mark('R33 template'),
          category: 'CLIENTS',
          definition: clientCreated(),
        }),
        403,
        'FORBIDDEN',
      );
      expectError(await call('post', '/runs/export', staffA, { filter: {} }), 403, 'FORBIDDEN');

      const page = await runs(`?ruleId=${live.id}&pageSize=10`, staffA);
      expect(page.items.map((r) => r.client?.id)).toEqual([mine]);
      const theirRun = (await runs(`?ruleId=${live.id}&clientId=${theirs}`)).items[0]!;
      expectError(await call('get', `/runs/${theirRun.id}`, staffA), 404, 'NOT_FOUND');
      expect([403, 404]).toContain(
        (await call('post', `/runs/${theirRun.id}/rerun`, staffA, { reason: 'x' })).status,
      );
      // Another firm's Owner sees neither the rule nor its runs.
      expectError(await call('get', `/rules/${live.id}`, ownerB, undefined, 'b'), 404, 'NOT_FOUND');
      expectError(
        await call('get', `/runs/${theirRun.id}`, ownerB, undefined, 'b'),
        404,
        'NOT_FOUND',
      );
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R33 a custom role or the member’s own change gives the right, as the role guard reads it', async () => {
    await inFirm('a', async (tx) => {
      const role = await tx.customRole.create({
        data: { businessId: firms.a, name: `R33 Builder ${run}`, basedOn: 'STAFF' },
      });
      await tx.customRolePermission.createMany({
        data: (['VIEW', 'CREATE', 'EDIT'] as const).map((capability) => ({
          businessId: firms.a,
          customRoleId: role.id,
          module: 'AUTOMATIONS' as const,
          capability,
          granted: true,
        })),
      });
      await tx.membership.updateMany({
        where: { businessId: firms.a, userId: customA.id },
        data: { customRoleId: role.id },
      });
      const granted = await tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: grantedA.id },
      });
      await tx.memberPermission.createMany({
        data: (['CREATE', 'EDIT'] as const).map((capability) => ({
          businessId: firms.a,
          membershipId: granted.id,
          module: 'AUTOMATIONS' as const,
          capability,
          granted: true,
        })),
      });
    });
    for (const [who, name] of [
      [customA, 'R33 custom role'],
      [grantedA, 'R33 own grant'],
    ] as const) {
      const made = AutomationRuleDetail.parse(
        ok(
          await call('post', '/rules', who, {
            name: mark(name),
            category: 'CLIENTS',
            definition: clientCreated(),
          }),
          201,
        ),
      );
      // Creating is not activating, exporting or managing: those stay refused.
      expectError(await activate(made.id, who), 403, 'FORBIDDEN');
      expectError(await call('post', '/runs/export', who, { filter: {} }), 403, 'FORBIDDEN');
      expectError(await call('put', '/settings', who, { maxDepth: 4 }), 403, 'FORBIDDEN');
    }
  });

  it('R33 a rule that already ran keeps its runs and history through archive and restore', async () => {
    const live = await createRule(clientCreated(), { name: mark('R33 history') });
    ok(await activate(live.id));
    const id = await freshClient('R33 History');
    expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
    const ran = (await runs(`?ruleId=${live.id}`)).items[0]!;
    ok(await pause(live.id));
    const archived = AutomationRuleDetail.parse(
      ok(await call('post', `/rules/${live.id}/archive`, ownerA)),
    );
    expect(archived).toMatchObject({ status: 'ARCHIVED', archived: true });
    // Archived, its runs are still in the logs, as they were.
    expect((await runs(`?ruleId=${live.id}`)).total).toBe(1);
    expect(await runDetail(ran.id)).toMatchObject({ status: 'SUCCESS', client: { id } });
    // An archived rule never scans.
    await freshClient('R33 After archive');
    expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
    const restored = AutomationRuleDetail.parse(
      ok(await call('post', `/rules/${live.id}/restore`, ownerA)),
    );
    expect(restored.status).toBe('DRAFT');
    expect((await runs(`?ruleId=${live.id}`)).total).toBe(1);
    expect((await rule(live.id)).stats).toMatchObject({ runs: 1, succeeded: 1 });
    expect(await auditActions(live.id)).toEqual(
      expect.arrayContaining([
        'automation_rule.created',
        'automation_rule.activated',
        'automation_rule.paused',
        'automation_rule.archived',
        'automation_rule.restored',
      ]),
    );
  });

  it('R33 a condition on a tag reads as the tag’s current name after the tag is renamed', async () => {
    const tagId = await inFirm(
      'a',
      async (tx) =>
        (await tx.tag.create({ data: { businessId: firms.a, name: `R33 Before ${run}` } })).id,
    );
    const name = mark('R33 tag label');
    await createRule(
      clientCreated([note()], {
        conditions: [{ field: 'tags', operator: 'INCLUDES', value: [tagId] }],
      }),
      { name },
    );
    const appliesTo = async () =>
      AutomationRulePage.parse(
        ok(await call('get', `/rules?search=${encodeURIComponent(name)}`, ownerA)),
      ).items[0]?.appliesTo;
    expect(await appliesTo()).toContain(`R33 Before ${run}`);
    // No rename screen exists for tags yet; the rename here is the database's own.
    await inFirm('a', (tx) =>
      tx.tag.update({ where: { id: tagId }, data: { name: `R33 After ${run}` } }),
    );
    const now = await appliesTo();
    expect(now).toContain(`R33 After ${run}`);
    expect(now).not.toContain(tagId);
  });

  it('R33 view-only roles (Manager, Tax Preparer) read rules, versions, runs and templates, and every change is refused; a role with no Automations right reads nothing', async () => {
    const live = await createRule(clientCreated(), { name: mark('R33 view only') });
    ok(await activate(live.id));
    const id = await freshClient('R33 Viewed');
    expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
    const ran = (await runs(`?ruleId=${live.id}`)).items[0]!;
    const draft = await createRule(clientCreated(), { name: mark('R33 view draft') });
    const gone = await createRule(clientCreated(), { name: mark('R33 view archived') });
    ok(await call('post', `/rules/${gone.id}/archive`, ownerA));
    const template = AutomationTemplateDetail.parse(
      ok(
        await call('post', '/templates', ownerA, {
          name: mark('R33 view template'),
          category: 'CLIENTS',
          definition: clientCreated(),
        }),
        201,
      ),
    );
    // A failed run an Owner could retry.
    const failing = await createRule(
      clientCreated([{ id: 'mail', type: 'SEND_CLIENT_MESSAGE', config: { body: 'Hi' } }]),
      { name: mark('R33 view failing') },
    );
    ok(await activate(failing.id));
    await freshClient('R33 No contact');
    await engine.scanRule(firms.a, failing.id);
    const failed = (await runs(`?ruleId=${failing.id}`)).items[0]!;
    expect(failed.status).toBe('FAILED');
    const settingsBefore = AutomationSettingsView.parse(ok(await call('get', '/settings', ownerA)));
    const exported = ok(await call('get', `/templates/${template.id}/export`, ownerA)) as object;
    try {
      for (const who of [managerA, preparerA]) {
        // Reading: the rule, the version it ran, its runs and one run, the templates.
        expect(
          AutomationRulePage.parse(ok(await call('get', '/rules', who))).total,
        ).toBeGreaterThan(0);
        const seen = await rule(live.id, who);
        expect(seen).toMatchObject({ id: live.id, canEdit: false, canActivate: false });
        ok(await call('get', `/rules/${live.id}/versions/1`, who));
        expect((await runs(`?ruleId=${live.id}`, who)).items.map((r) => r.id)).toEqual([ran.id]);
        expect(await runDetail(ran.id, who)).toMatchObject({
          status: 'SUCCESS',
          client: { id },
          canRerun: false,
        });
        ok(await call('get', '/runs/summary', who));
        ok(await call('get', '/templates', who));
        ok(await call('get', `/templates/${template.id}`, who));
        ok(await call('get', '/overview', who));

        // Every change, by its own route.
        const etag = seen.etag;
        const refused: [string, Response][] = [
          [
            'create',
            await call('post', '/rules', who, {
              name: mark('R33 not allowed'),
              category: 'CLIENTS',
              definition: clientCreated(),
            }),
          ],
          ['rename', await call('patch', `/rules/${live.id}`, who, { name: mark('x'), etag })],
          [
            'edit',
            await call('put', `/rules/${live.id}/definition`, who, {
              definition: clientCreated(),
              etag,
            }),
          ],
          ['activate', await activate(draft.id, who)],
          ['pause', await call('post', `/rules/${live.id}/pause`, who, {})],
          ['duplicate', await call('post', `/rules/${live.id}/duplicate`, who, {})],
          ['archive', await call('post', `/rules/${draft.id}/archive`, who)],
          ['restore', await call('post', `/rules/${gone.id}/restore`, who)],
          ['test', await call('post', `/rules/${live.id}/test`, who, {})],
          [
            'save as template',
            await call('post', `/rules/${live.id}/save-as-template`, who, { name: mark('x') }),
          ],
          [
            'count matches',
            await call('post', '/rules/matches', who, {
              trigger: { module: 'CLIENTS', event: 'client.created' },
            }),
          ],
          [
            'new template',
            await call('post', '/templates', who, {
              name: mark('x'),
              category: 'CLIENTS',
              definition: clientCreated(),
            }),
          ],
          ['import template', await call('post', '/templates/import', who, exported)],
          ['use template', await call('post', `/templates/${template.id}/use`, who, {})],
          ['archive template', await call('post', `/templates/${template.id}/archive`, who)],
          ['export template', await call('get', `/templates/${template.id}/export`, who)],
          ['retry', await call('post', `/runs/${failed.id}/rerun`, who, { reason: 'Again' })],
          ['export CSV', await call('post', '/runs/export', who, { filter: {} })],
          ['export PDF', await call('post', '/runs/export', who, { filter: {}, format: 'PDF' })],
          ['settings', await call('put', '/settings', who, { maxDepth: 4 })],
          ['missed runs', await call('put', '/settings', who, { missedRunPolicy: 'SKIP' })],
          ['conflicts', await call('put', '/settings', who, { conflictPolicy: 'SKIP_BOTH' })],
          ['pause all', await call('post', '/settings/pause', who)],
          ['resume all', await call('post', '/settings/resume', who, { backlog: 'RUN_NOW' })],
          [
            'confirm',
            await call('post', '/confirmations', who, {
              event: 'client.custom_event',
              recordId: id,
              occurrence: 'r33',
              reference: 'Fake event',
            }),
          ],
        ];
        expect(
          refused.filter(([, res]) => res.status !== 403).map(([what, res]) => [what, res.status]),
        ).toEqual([]);
      }
      // Nothing changed.
      expect((await rule(live.id)).status).toBe('ACTIVE');
      expect((await rule(draft.id)).status).toBe('DRAFT');
      expect((await rule(gone.id)).status).toBe('ARCHIVED');
      expect((await runDetail(failed.id)).rerun.count).toBe(0);
      expect(
        AutomationSettingsView.parse(ok(await call('get', '/settings', ownerA))),
      ).toMatchObject({
        maxDepth: settingsBefore.maxDepth,
        missedRunPolicy: settingsBefore.missedRunPolicy,
        conflictPolicy: settingsBefore.conflictPolicy,
        pausedAt: null,
      });
      // No Automations right at all: not even the list or a run.
      for (const path of ['/rules', `/rules/${live.id}`, '/runs', `/runs/${ran.id}`, '/templates'])
        expect([path, (await call('get', path, readOnlyA)).status]).toEqual([path, 403]);
    } finally {
      await resumeIfPaused();
      for (const r of [live, failing]) ok(await pause(r.id));
    }
  });

  it('R33 history: an edit makes a new version, the run keeps the version it used, and each change names who made it', async () => {
    const live = await createRule(clientCreated([note({ config: { body: 'First wording' } })]), {
      name: mark('R33 versions'),
    });
    ok(await activate(live.id, adminA));
    const id = await freshClient('R33 Versioned');
    expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
    const ran = (await runs(`?ruleId=${live.id}`)).items[0]!;
    // Edited after it ran.
    const edited = AutomationRuleDetail.parse(
      ok(
        await call('put', `/rules/${live.id}/definition`, adminA, {
          definition: clientCreated([note({ config: { body: 'Second wording' } })]),
          etag: (await rule(live.id)).etag,
        }),
      ),
    );
    expect(edited.currentVersion).toBe(2);
    expect(
      edited.versions
        .map((v) => [v.version, v.runCount, v.createdBy?.userId])
        .sort((x, y) => Number(x[0]) - Number(y[0])),
    ).toEqual([
      [1, 1, ownerA.id],
      [2, 0, adminA.id],
    ]);
    // The run still shows the rule as it was when it ran, and says it changed since.
    const detail = await runDetail(ran.id);
    expect(detail).toMatchObject({ ruleVersion: 1, ruleChanged: true });
    expect(detail.ruleSnapshot.actions[0]?.config).toMatchObject({ body: 'First wording' });
    const v1 = ok(await call('get', `/rules/${live.id}/versions/1`, ownerA)) as {
      definition: { actions: { config: { body: string } }[] };
    };
    expect(v1.definition.actions[0]?.config.body).toBe('First wording');
    expect(await notesOf(id)).toBe(1);

    // Archived and restored: versions, run counts and the run are as they were.
    ok(await pause(live.id));
    ok(await call('post', `/rules/${live.id}/archive`, ownerA));
    // An archived rule can't be turned on or edited until it is restored.
    expect((await activate(live.id)).status).toBeGreaterThanOrEqual(400);
    const restored = AutomationRuleDetail.parse(
      ok(await call('post', `/rules/${live.id}/restore`, ownerA)),
    );
    expect(restored).toMatchObject({ status: 'DRAFT', archived: false, currentVersion: 2 });
    expect(restored.versions.map((v) => v.runCount).sort()).toEqual([0, 1]);
    expect(restored.stats).toMatchObject({ runs: 1, succeeded: 1 });
    expect(await runDetail(ran.id)).toMatchObject({ status: 'SUCCESS', ruleVersion: 1 });
    // Restored as a draft, it does nothing until it is turned on; then it acts on what is new and
    // never again on the client it already handled.
    const whileDraft = await freshClient('R33 While draft');
    expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
    expect(await notesOf(whileDraft)).toBe(0);
    ok(await activate(live.id));
    try {
      const later = await freshClient('R33 After restore');
      await engine.scanRule(firms.a, live.id);
      expect(await notesOf(later)).toBe(1);
      expect(await notesOf(id)).toBe(1);
      expect(await runDetail(ran.id)).toMatchObject({ status: 'SUCCESS', ruleVersion: 1 });
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 0 });
    } finally {
      ok(await pause(live.id));
    }

    // The audit trail: each change in order, with the member who made it.
    const trail = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a, entityId: live.id },
        select: { action: true, actorUserId: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
    const by = (action: string) =>
      trail.filter((t) => t.action === action).map((t) => t.actorUserId);
    expect(by('automation_rule.created')).toEqual([ownerA.id]);
    expect(by('automation_rule.activated')).toEqual([adminA.id, ownerA.id]);
    expect(by('automation_rule.archived')).toEqual([ownerA.id]);
    expect(by('automation_rule.restored')).toEqual([ownerA.id]);
    expect(trail.map((t) => t.action)).toEqual(
      expect.arrayContaining(['automation_rule.paused', 'automation_rule.version_saved']),
    );
    expect(trail.every((t) => t.actorUserId !== null)).toBe(true);
  });

  it('R33 a renamed tag reads by its new name everywhere a rule shows it, and an archived one never as an id', async () => {
    const [condTag, actionTag] = await inFirm('a', async (tx) => [
      (await tx.tag.create({ data: { businessId: firms.a, name: `R33 Cond old ${run}` } })).id,
      (await tx.tag.create({ data: { businessId: firms.a, name: `R33 Act old ${run}` } })).id,
    ]);
    const live = await createRule(
      clientCreated([{ id: 'tags', type: 'ADD_CLIENT_TAGS', config: { tagIds: [actionTag] } }], {
        conditions: [{ field: 'tags', operator: 'INCLUDES', value: [condTag] }],
      }),
      { name: mark('R33 tag names') },
    );
    ok(await activate(live.id));
    try {
      const id = await freshClient('R33 Tagged');
      await inFirm('a', (tx) =>
        tx.clientTag.create({ data: { businessId: firms.a, clientId: id, tagId: condTag } }),
      );
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 1 });
      await inFirm('a', async (tx) => {
        await tx.tag.update({ where: { id: condTag }, data: { name: `R33 Cond new ${run}` } });
        await tx.tag.update({ where: { id: actionTag }, data: { name: `R33 Act new ${run}` } });
      });
      const ids = [condTag, actionTag];
      const noIds = (text: string) => ids.every((x) => !text.includes(x));
      // The rule, in the list and opened.
      const detail = await rule(live.id);
      expect(detail.appliesTo).toContain(`R33 Cond new ${run}`);
      expect(detail.appliesTo).not.toContain('R33 Cond old');
      expect(noIds(`${detail.appliesTo} ${detail.actionsSummary} ${detail.triggerSummary}`)).toBe(
        true,
      );
      // The builder's choices for the condition and for the action.
      const catalog = AutomationCatalog.parse(ok(await call('get', '/catalog', ownerA)));
      const choice = catalog.events
        .find((e) => e.code === 'client.created')
        ?.conditionFields.find((f) => f.field === 'tags')
        ?.options.find((o) => o.value === condTag);
      expect(choice?.label).toBe(`R33 Cond new ${run}`);
      // The preview before activation.
      const preview = ok(await call('post', `/rules/${live.id}/test`, ownerA, {})) as Record<
        string,
        unknown
      >;
      const previewText = JSON.stringify(preview);
      expect(previewText).not.toContain('R33 Cond old');
      // The logs: the run's own lines and the exported file read in words too.
      const ran = (await runs(`?ruleId=${live.id}`)).items[0]!;
      expect(noIds(`${ran.trigger} ${ran.rule.name}`)).toBe(true);
      const file = AutomationLogExport.parse(
        ok(await call('post', '/runs/export', ownerA, { filter: { ruleId: live.id } })),
      );
      const csv = (
        files.objects.get(decodeURIComponent(file.url.slice('memory:'.length).split('?')[0]!)) ??
        Buffer.alloc(0)
      ).toString('utf8');
      expect(csv).toContain(live.name);
      expect(noIds(csv)).toBe(true);
      // Archived later: still a name, marked as removed, never the id.
      await inFirm('a', (tx) =>
        tx.tag.update({ where: { id: condTag }, data: { archivedAt: new Date() } }),
      );
      const after = (await rule(live.id)).appliesTo;
      expect(after).toContain(`R33 Cond new ${run}`);
      expect(after).not.toContain(condTag);
    } finally {
      ok(await pause(live.id));
    }
  });
});

// ---------- R34: manual confirmation and import ----------

describe('R34 manual confirmation and import', () => {
  const taxReturn = (clientId: string) =>
    inFirm('a', async (tx) => {
      const r = await tx.taxReturn.create({
        data: { businessId: firms.a, clientId, taxYear: 2025, filingType: 'INDIVIDUAL' },
      });
      return r.id;
    });
  const confirm = (body: object, who: Who = ownerA) => call('post', '/confirmations', who, body);

  it('R34 one occurrence is confirmed once, audited, and a rule on Either source runs once even when the provider confirms it later', async () => {
    ok(await call('put', '/settings', ownerA, { manualConfirmationEnabled: true }));
    const either = await createRule(
      {
        trigger: { module: 'TAX_RETURNS', event: 'tax_return.accepted', source: 'EITHER' },
        actions: [note()],
      },
      { name: mark('R34 either'), category: 'TAX_RETURNS' },
    );
    ok(await activate(either.id));
    try {
      const client = await freshClient('R34 Confirm');
      const id = await taxReturn(client);
      const body = { event: 'tax_return.accepted', recordId: id, occurrence: '2025' };
      expect((await confirm(body, staffA)).status).toBe(403);
      const made = AutomationEventConfirmation.parse(ok(await confirm(body), 201));
      expectError(await confirm(body), 409, 'ALREADY_CONFIRMED');
      const audit = await inFirm('a', (tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { businessId: firms.a, action: 'automation_event.confirmed', entityId: made.id },
          select: { metadata: true },
        }),
      );
      expect(audit.metadata).toMatchObject({ recordId: id, occurrence: '2025' });

      expect(await engine.scanRule(firms.a, either.id)).toMatchObject({ started: 1 });
      // The provider confirms the same event: evidence beside it, never a second run.
      expect(
        await inFirm('a', (tx) =>
          attachProviderEvidence(tx, firms.a, `tax_return.accepted:${id}:2025`, {
            provider: 'fake_efile',
            reference: 'PRV-R34',
            verifiedAt: new Date(),
          }),
        ),
      ).toBe(true);
      expect(await engine.scanRule(firms.a, either.id)).toMatchObject({ started: 0 });
      expect((await runs(`?ruleId=${either.id}`)).total).toBe(1);
      expect(await notesOf(client)).toBe(1);
      const list = AutomationConfirmationList.parse(
        ok(await call('get', `/confirmations?recordId=${id}`, ownerA)),
      );
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        confirmedBy: { userId: ownerA.id },
        providerEvidence: { provider: 'fake_efile', reference: 'PRV-R34' },
      });
    } finally {
      ok(await pause(either.id));
      ok(await call('put', '/settings', ownerA, { manualConfirmationEnabled: false }));
    }
  });

  it('R34 import: a valid file adds a template and never a rule; an unknown version, another format, a record id, a missing connection and a Staff import are refused or flagged', async () => {
    const source = AutomationTemplateDetail.parse(
      ok(
        await call('post', '/templates', ownerA, {
          name: mark('R34 source'),
          category: 'CLIENTS',
          definition: clientCreated([note({ config: { body: 'Welcome {{client.name}}' } })]),
        }),
        201,
      ),
    );
    const exported = ok(await call('get', `/templates/${source.id}/export`, ownerA)) as {
      format: string;
      schemaVersion: number;
      template: {
        name: string;
        requiredIntegrations: string[];
        definition: { actions: { config: Record<string, unknown> }[] };
      };
    };
    const rulesNow = async () =>
      inFirm('a', (tx) => tx.automationRule.count({ where: { businessId: firms.a } }));
    const before = await rulesNow();
    const copy = (over: (e: typeof exported) => void) => {
      const e = structuredClone(exported);
      e.template.name = mark('R34 imported');
      over(e);
      return e;
    };

    const imported = AutomationTemplateDetail.parse(
      ok(
        await call(
          'post',
          '/templates/import',
          ownerA,
          copy(() => undefined),
        ),
        201,
      ),
    );
    expect(imported.definition.actions).toEqual(source.definition.actions);
    expect(await rulesNow()).toBe(before);

    expectError(
      await call(
        'post',
        '/templates/import',
        ownerA,
        copy((e) => {
          e.schemaVersion = 2;
        }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call(
        'post',
        '/templates/import',
        ownerA,
        copy((e) => {
          e.format = 'other';
        }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    // A record id typed into an action's text: a template names no record.
    expectError(
      await call(
        'post',
        '/templates/import',
        ownerA,
        copy((e) => {
          e.template.definition.actions[0]!.config['body'] = `For ${randomUUID()}`;
        }),
      ),
      400,
      'INVALID_DEFINITION',
    );
    expectError(
      await call(
        'post',
        '/templates/import',
        staffA,
        copy(() => undefined),
      ),
      403,
      'FORBIDDEN',
    );
    // A connection the firm lacks: imported, flagged, and not usable until it is connected.
    const needs = AutomationTemplateDetail.parse(
      ok(
        await call(
          'post',
          '/templates/import',
          ownerA,
          copy((e) => {
            e.template.requiredIntegrations = ['quickbooks'];
          }),
        ),
        201,
      ),
    );
    // Named as Integrations names it, never by its code (#81, Dec 26).
    expect(needs.integrationsMissing).toEqual([
      { provider: 'quickbooks', name: 'QuickBooks Online' },
    ]);
    const refused = await call('post', `/templates/${needs.id}/use`, ownerA, {});
    expectError(refused, 409, 'TEMPLATE_UNAVAILABLE');
    expect((refused.body as { error: { message: string } }).error.message).toBe(
      'Connect QuickBooks Online first',
    );
    expect(await rulesNow()).toBe(before);
  });

  const switchTo = async (on: boolean) =>
    ok(await call('put', '/settings', ownerA, { manualConfirmationEnabled: on }));
  const documentFor = (clientId: string) =>
    inFirm('a', async (tx) => {
      const service = await tx.service.create({
        data: { businessId: firms.a, kind: 'ANNUAL_TAX', name: mark('R34 service') },
        select: { id: true },
      });
      const engagement = await tx.engagement.create({
        data: { businessId: firms.a, clientId, serviceId: service.id, title: 'Tax (fake)' },
        select: { id: true },
      });
      const tag = randomUUID();
      const doc = await tx.document.create({
        data: {
          businessId: firms.a,
          clientId,
          engagementId: engagement.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'Fake acknowledgment.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: tag.replace(/-/g, '').padEnd(64, '0'),
          s3Key: `tenant/${firms.a}/e2e/${tag}.pdf`,
        },
        select: { id: true },
      });
      return doc.id;
    });

  it('R34 one occurrence at a time: no list is taken, each occurrence is its own confirmation, and another firm’s record is never found', async () => {
    await switchTo(true);
    try {
      const client = await freshClient('R34 One at a time');
      const other = await freshClient('R34 Second return');
      const [first, second] = [await taxReturn(client), await taxReturn(other)];
      const body = { event: 'tax_return.accepted', recordId: first, occurrence: '2025' };
      // One record and one occurrence per request: a list in any shape is refused.
      for (const many of [
        [body, { ...body, recordId: second }],
        { ...body, recordId: [first, second] },
        { ...body, recordIds: [first, second] },
        { ...body, occurrence: ['2024', '2025'] },
        { confirmations: [body] },
      ]) {
        expect((await confirm(many)).status).toBe(400);
      }
      expect(
        AutomationConfirmationList.parse(
          ok(await call('get', `/confirmations?recordId=${first}`, ownerA)),
        ).items,
      ).toEqual([]);

      const manual = await createRule(
        {
          trigger: { module: 'TAX_RETURNS', event: 'tax_return.accepted' },
          actions: [note()],
          // No duplicate window, so a second year of the same return is not held back by it.
          settings: { preventDuplicatesDays: 0 },
        },
        { name: mark('R34 each occurrence'), category: 'TAX_RETURNS' },
      );
      ok(await activate(manual.id));
      try {
        // One by one: the first return's 2025, then the second return's, then another year.
        ok(await confirm(body), 201);
        ok(await confirm({ ...body, recordId: second }), 201);
        ok(await confirm({ ...body, occurrence: '2024' }), 201);
        expectError(await confirm(body), 409, 'ALREADY_CONFIRMED');
        expect(await engine.scanRule(firms.a, manual.id)).toMatchObject({ started: 3 });
        expect(await engine.scanRule(firms.a, manual.id)).toMatchObject({ started: 0 });
        // One run per confirmed occurrence: two for the first client, one for the second.
        expect(await notesOf(client)).toBe(2);
        expect(await notesOf(other)).toBe(1);
        const keys = (await runs(`?ruleId=${manual.id}&pageSize=10`)).items.map((r) => r.id);
        expect(keys).toHaveLength(3);
      } finally {
        ok(await pause(manual.id));
      }

      // Firm B can neither confirm firm A's return nor see its confirmations.
      ok(await call('put', '/settings', ownerB, { manualConfirmationEnabled: true }, 'b'));
      expect((await call('post', '/confirmations', ownerB, body, 'b')).status).toBe(404);
      expect(
        AutomationConfirmationList.parse(
          ok(await call('get', `/confirmations?recordId=${first}`, ownerB, undefined, 'b')),
        ).items,
      ).toEqual([]);
      ok(await call('put', '/settings', ownerB, { manualConfirmationEnabled: false }, 'b'));
    } finally {
      await switchTo(false);
    }
  });

  it('R34 who may confirm, and what is kept: the switch, the roles, the client’s own evidence, and an audit row without the typed text', async () => {
    const client = await freshClient('R34 Evidence');
    const stranger = await freshClient('R34 Someone else');
    const id = await taxReturn(client);
    const mine = await documentFor(client);
    const theirs = await documentFor(stranger);
    const body = {
      event: 'tax_return.accepted',
      recordId: id,
      occurrence: '2025',
      reference: `ACK-${run}`,
      note: `Called the fake agency ${run}`,
    };
    // Off (the default): nobody confirms, not even the Owner.
    expectError(await confirm(body), 409, 'MANUAL_CONFIRMATION_OFF');
    await switchTo(true);
    try {
      // Staff and the view-only roles are refused; nothing is recorded for them.
      for (const who of [staffA, managerA, preparerA, readOnlyA])
        expect([who.email, (await confirm(body, who)).status]).toEqual([who.email, 403]);
      // Evidence must be a document of the same client, in this firm.
      expect((await confirm({ ...body, evidenceDocumentId: theirs })).status).toBe(404);
      expect((await confirm({ ...body, evidenceDocumentId: randomUUID() })).status).toBe(404);
      expect(
        AutomationConfirmationList.parse(
          ok(await call('get', `/confirmations?recordId=${id}`, ownerA)),
        ).items,
      ).toEqual([]);

      // An Admin confirms, with the client's own document as evidence.
      const made = AutomationEventConfirmation.parse(
        ok(await confirm({ ...body, evidenceDocumentId: mine }, adminA), 201),
      );
      expect(made).toMatchObject({
        recordKind: 'tax_return',
        recordId: id,
        occurrence: '2025',
        client: { id: client },
        confirmedBy: { userId: adminA.id },
        reference: body.reference,
        note: body.note,
        evidenceDocumentId: mine,
        providerEvidence: null,
      });
      expect(Date.parse(made.confirmedAt)).toBeGreaterThan(Date.now() - 60_000);
      // The audit row: who, what record and occurrence, and that there was a reference and
      // evidence. Never the reference or the note themselves.
      const audit = await inFirm('a', (tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { businessId: firms.a, action: 'automation_event.confirmed', entityId: made.id },
          select: { metadata: true, actorUserId: true },
        }),
      );
      expect(audit.actorUserId).toBe(adminA.id);
      expect(audit.metadata).toMatchObject({
        event: 'tax_return.accepted',
        recordId: id,
        clientId: client,
        occurrence: '2025',
        hasReference: true,
        hasEvidence: true,
      });
      const text = JSON.stringify(audit.metadata);
      expect(text).not.toContain(body.reference);
      expect(text).not.toContain('fake agency');
      // A member who can't see every client can't list confirmations they could not make.
      const listed = await call('get', `/confirmations?recordId=${id}`, readOnlyA);
      expect(listed.status).toBe(403);
    } finally {
      await switchTo(false);
    }
  });

  it('R34 the same outcome confirmed twice at the same moment is kept once; the other says so', async () => {
    const id = await taxReturn(await freshClient('R34 Double click'));
    await switchTo(true);
    try {
      const body = { event: 'tax_return.accepted', recordId: id, occurrence: '2025' };
      const all = await Promise.all([1, 2, 3, 4].map(() => confirm(body)));
      expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
      for (const r of all.filter((x) => x.status !== 201)) expectError(r, 409, 'ALREADY_CONFIRMED');
    } finally {
      await switchTo(false);
    }
  });

  it('R34 two different custom events of one client on the same day are both kept', async () => {
    const client = await freshClient('R34 Two events');
    await switchTo(true);
    try {
      const body = { event: 'client.custom_event', recordId: client, occurrence: '2026-12-29' };
      ok(await confirm({ ...body, reference: 'Signed in person' }), 201);
      const second = AutomationEventConfirmation.parse(
        ok(await confirm({ ...body, reference: 'Paid a deposit' }), 201),
      );
      expect(second).toMatchObject({ occurrence: '2026-12-29', reference: 'Paid a deposit' });
      // The same event again, however it is typed, is the same occurrence.
      for (const reference of ['Signed in person', 'signed in PERSON', 'Paid a deposit'])
        expectError(await confirm({ ...body, reference }), 409, 'ALREADY_CONFIRMED');
      const list = AutomationConfirmationList.parse(
        ok(await call('get', `/confirmations?recordId=${client}`, ownerA)),
      );
      expect(list.items.map((c) => c.occurrence)).toEqual(['2026-12-29', '2026-12-29']);
    } finally {
      await switchTo(false);
    }
  });

  it('R34 a member given Manage on the module may confirm; one with a Staff custom role only for their own clients', async () => {
    await inFirm('a', async (tx) => {
      const member = await tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: confirmerA.id },
      });
      const cells = [
        { module: 'AUTOMATIONS' as const, capability: 'VIEW' as const },
        { module: 'AUTOMATIONS' as const, capability: 'CREATE' as const },
        { module: 'TAX_RETURNS' as const, capability: 'MANAGE' as const },
      ].map((c) => ({ ...c, businessId: firms.a, granted: true }));
      await tx.memberPermission.createMany({
        data: cells.map((c) => ({ ...c, membershipId: member.id })),
      });
      const role = await tx.customRole.create({
        data: { businessId: firms.a, name: `R34 Filer ${run}`, basedOn: 'STAFF' },
      });
      await tx.customRolePermission.createMany({
        data: cells.map((c) => ({ ...c, customRoleId: role.id })),
      });
      await tx.membership.updateMany({
        where: { businessId: firms.a, userId: customConfirmerA.id },
        data: { customRoleId: role.id },
      });
    });
    const mine = await taxReturn(
      await freshClient('R34 Mine', { assignedUserId: customConfirmerA.id }),
    );
    const theirs = await taxReturn(await freshClient('R34 Not mine'));
    await switchTo(true);
    try {
      const body = (recordId: string) => ({
        event: 'tax_return.accepted',
        recordId,
        occurrence: '2025',
      });
      ok(await confirm(body(theirs), confirmerA), 201);
      ok(await confirm(body(mine), customConfirmerA), 201);
      const other = await taxReturn(await freshClient('R34 Not mine either'));
      expect((await confirm(body(other), customConfirmerA)).status).toBe(404);
      // The right is for Tax Returns alone.
      const client = await freshClient('R34 Custom');
      expectError(
        await confirm(
          {
            event: 'client.custom_event',
            recordId: client,
            occurrence: '2025',
            reference: 'Signed in person',
          },
          confirmerA,
        ),
        403,
        'FORBIDDEN',
      );
    } finally {
      await switchTo(false);
    }
  });

  it('R34 past confirmations: the list says who confirmed what, when and with what reference, names the provider as Integrations does, and Staff see only their own clients’ (#81, Dec 26)', async () => {
    const theirs = await freshClient('R34 Staff own', { assignedUserId: staffA.id });
    const other = await freshClient('R34 Not staff');
    await switchTo(true);
    try {
      const made: AutomationEventConfirmation[] = [];
      for (const clientId of [theirs, other])
        made.push(
          AutomationEventConfirmation.parse(
            ok(
              await confirm({
                event: 'client.custom_event',
                recordId: clientId,
                occurrence: '2026-12-26',
                reference: `Signed in person ${run}`,
              }),
              201,
            ),
          ),
        );
      const listOf = async (who: Who) =>
        AutomationConfirmationList.parse(ok(await call('get', '/confirmations', who))).items.filter(
          (c) => made.some((m) => m.id === c.id),
        );
      // The Owner reads both, newest first, each saying who, when and the reference.
      expect((await listOf(ownerA)).map((c) => [c.client?.id, c.confirmedBy.userId])).toEqual([
        [other, ownerA.id],
        [theirs, ownerA.id],
      ]);
      expect((await listOf(ownerA))[0]).toMatchObject({
        eventLabel: 'Custom event confirmed',
        occurrence: '2026-12-26',
        reference: `Signed in person ${run}`,
      });
      // Staff read only the client assigned to them, as in the runs.
      expect((await listOf(staffA)).map((c) => c.client?.id)).toEqual([theirs]);
      // Provider evidence added later names the provider by its name, never its code.
      await inFirm('a', (tx) =>
        attachProviderEvidence(tx, firms.a, `client.custom_event:${other}:2026-12-26`, {
          provider: 'quickbooks',
          reference: `QB-${run}`,
          verifiedAt: new Date(),
        }),
      );
      expect((await listOf(ownerA))[0]?.providerEvidence).toMatchObject({
        provider: 'quickbooks',
        providerName: 'QuickBooks Online',
        reference: `QB-${run}`,
      });
    } finally {
      await switchTo(false);
    }
  });

  it('R34 the same event from both sides: a member confirms, the provider confirms later, and each rule (Manual, Integration verified, Either) runs once', async () => {
    await switchTo(true);
    const onAccepted = (source: string | undefined, name: string) =>
      createRule(
        {
          trigger: {
            module: 'TAX_RETURNS',
            event: 'tax_return.accepted',
            ...(source ? { source } : {}),
          },
          actions: [note({ config: { body: name } })],
        },
        { name: mark(name), category: 'TAX_RETURNS' },
      );
    const manual = await onAccepted(undefined, 'R34 manual');
    const verified = await onAccepted('INTEGRATION_VERIFIED', 'R34 verified');
    const either = await onAccepted('EITHER', 'R34 either source');
    const all = [manual, verified, either];
    for (const r of all) ok(await activate(r.id));
    const scanAll = async () => {
      let started = 0;
      for (const r of all) started += (await engine.scanRule(firms.a, r.id)).started;
      return started;
    };
    try {
      const client = await freshClient('R34 Both sides');
      const id = await taxReturn(client);
      // Nothing confirmed: nothing runs.
      expect(await scanAll()).toBe(0);
      ok(await confirm({ event: 'tax_return.accepted', recordId: id, occurrence: '2025' }), 201);
      // Manual and Either run now; Integration verified waits.
      expect(await scanAll()).toBe(2);
      expect(await scanAll()).toBe(0);
      expect((await runs(`?ruleId=${verified.id}`)).total).toBe(0);
      // The provider confirms the same event, and (as providers do) sends it twice.
      const evidence = () =>
        inFirm('a', (tx) =>
          attachProviderEvidence(tx, firms.a, `tax_return.accepted:${id}:2025`, {
            provider: 'fake_efile',
            reference: 'PRV-R34-BOTH',
            verifiedAt: new Date(),
          }),
        );
      expect(await evidence()).toBe(true);
      expect(await evidence()).toBe(false);
      // Only the rule that was waiting runs; the two that already ran never run again.
      expect(await scanAll()).toBe(1);
      expect(await scanAll()).toBe(0);
      for (const r of all)
        expect([r.name, (await runs(`?ruleId=${r.id}`)).total]).toEqual([r.name, 1]);
      expect(await notesOf(client)).toBe(3);
      // Still one confirmation for the occurrence, with the evidence beside it.
      const list = AutomationConfirmationList.parse(
        ok(await call('get', `/confirmations?recordId=${id}`, ownerA)),
      );
      expect(list.items).toHaveLength(1);
      expect(list.items[0]?.providerEvidence).toMatchObject({ reference: 'PRV-R34-BOTH' });
      // Evidence for an occurrence nobody confirmed attaches to nothing and starts nothing.
      expect(
        await inFirm('a', (tx) =>
          attachProviderEvidence(tx, firms.a, `tax_return.accepted:${id}:2031`, {
            provider: 'fake_efile',
            reference: 'PRV-NONE',
            verifiedAt: new Date(),
          }),
        ),
      ).toBe(false);
      expect(await scanAll()).toBe(0);
    } finally {
      for (const r of all) ok(await pause(r.id));
      await switchTo(false);
    }
  });

  it('R34 import, the other cases: pasted text as it was exported, a rule or a broken file refused, another firm’s choices left out, and what is missing blocks activation', async () => {
    const tagId = await inFirm(
      'a',
      async (tx) =>
        (await tx.tag.create({ data: { businessId: firms.a, name: mark('R34 tag') } })).id,
    );
    const source = AutomationTemplateDetail.parse(
      ok(
        await call('post', '/templates', ownerA, {
          name: mark('R34 source two'),
          category: 'CLIENTS',
          definition: clientCreated([
            note({ config: { body: 'Welcome {{client.name}}' } }),
            { id: 'tags', type: 'ADD_CLIENT_TAGS', config: { tagIds: [tagId] } },
          ]),
        }),
        201,
      ),
    );
    type Exported = {
      format: string;
      schemaVersion: number;
      template: {
        name: string;
        category: string;
        definition: {
          conditions?: object[];
          actions: { id: string; type: string; config: Record<string, unknown> }[];
          settings?: Record<string, unknown>;
        };
      };
    };
    const exported = ok(await call('get', `/templates/${source.id}/export`, ownerA)) as Exported;
    // The file names none of the firm's records: the tag it added is not in it.
    expect(JSON.stringify(exported)).not.toContain(tagId);
    const imp = (body: unknown) => call('post', '/templates/import', ownerA, body as object);
    const named = (over: (e: Exported) => void = () => undefined) => {
      const e = structuredClone(exported);
      e.template.name = mark('R34 pasted');
      over(e);
      return e;
    };
    const rulesNow = () =>
      inFirm('a', (tx) => tx.automationRule.count({ where: { businessId: firms.a } }));
    const before = await rulesNow();

    // Pasted text is the file's own text: read back from its JSON, it imports the same.
    const pasted = AutomationTemplateDetail.parse(
      ok(await imp(JSON.parse(JSON.stringify(named(), null, 2))), 201),
    );
    expect(pasted.definition.actions.map((x) => x.type)).toEqual([
      'ADD_CLIENT_NOTE',
      'ADD_CLIENT_TAGS',
    ]);
    expect(pasted.createdBy?.userId).toBe(ownerA.id);

    // Not a template file: a rule's own JSON, an empty object, a list, a newer or older
    // version, a version as text, an unknown extra part.
    const asRule = { name: mark('R34 a rule'), category: 'CLIENTS', definition: clientCreated() };
    for (const [what, body] of [
      ['a rule', asRule],
      ['an empty object', {}],
      ['a list', [named()]],
      [
        'version 0',
        named((e) => {
          e.schemaVersion = 0;
        }),
      ],
      [
        'version 3',
        named((e) => {
          e.schemaVersion = 3;
        }),
      ],
      ['version as text', { ...named(), schemaVersion: '1' }],
      ['an extra part', { ...named(), activate: true }],
      ['a status inside', { ...named(), template: { ...named().template, status: 'ACTIVE' } }],
      [
        'no actions',
        named((e) => {
          e.template.definition.actions = [];
        }),
      ],
      [
        'an unknown action',
        named((e) => {
          e.template.definition.actions[0]!.type = 'RUN_SCRIPT';
        }),
      ],
    ] as const) {
      const res = await imp(body);
      expect([what, res.status]).toEqual([what, 400]);
    }

    // Another firm's choices typed into the file (a tag, a member, a message template) are
    // left out; a value that looks like a key is left out too.
    const foreign = AutomationTemplateDetail.parse(
      ok(
        await imp(
          named((e) => {
            e.template.definition.actions = [
              { id: 'tags', type: 'ADD_CLIENT_TAGS', config: { tagIds: [randomUUID()] } },
              {
                id: 'assign',
                type: 'ASSIGN_CLIENT',
                config: { assigneeUserId: ownerB.id },
              },
              {
                id: 'msg',
                type: 'SEND_CLIENT_MESSAGE',
                config: { templateId: randomUUID(), body: 'Hello {{client.name}}' },
              },
            ];
            e.template.definition.conditions = [
              { field: 'tags', operator: 'INCLUDES', value: [randomUUID()] },
              { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
            ];
          }),
        ),
        201,
      ),
    );
    expect(foreign.definition.actions.map((x) => [x.type, x.config])).toEqual([
      ['ADD_CLIENT_TAGS', {}],
      ['ASSIGN_CLIENT', {}],
      ['SEND_CLIENT_MESSAGE', { body: 'Hello {{client.name}}' }],
    ]);
    expect(foreign.definition.conditions).toEqual([
      { field: 'clientType', operator: 'IS', value: 'BUSINESS' },
    ]);
    expect(JSON.stringify(foreign)).not.toContain(ownerB.id);

    // Importing made templates only. Using one makes a draft that says what is still to choose
    // and can't be turned on until it is chosen.
    expect(await rulesNow()).toBe(before);
    const draft = AutomationRuleDetail.parse(
      ok(await call('post', `/templates/${foreign.id}/use`, ownerA, {}), 201),
    );
    expect(draft.status).toBe('DRAFT');
    expect(draft.activationBlockers.length).toBeGreaterThanOrEqual(2);
    expectError(await activate(draft.id), 409, 'NOT_READY');
    expect((await rule(draft.id)).status).toBe('DRAFT');
    expect(await rulesNow()).toBe(before + 1);
    // Firm B never sees firm A's imported templates.
    expectError(
      await call('get', `/templates/${foreign.id}`, ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
  });
});

// ---------- R35: dashboard and export accuracy ----------

describe('R35 dashboard and export accuracy', () => {
  it('R35 the overview counts match the runs and actions behind them', async () => {
    const live = await createRule(
      clientCreated([
        note({ id: 'n', config: { body: 'Counted' } }),
        {
          id: 'task',
          type: 'CREATE_TASK',
          config: { title: `R35 task ${run}`, dueInDays: 3 },
        },
      ]),
      { name: mark('R35 counts') },
    );
    ok(await activate(live.id));
    try {
      await freshClient('R35 One');
      await freshClient('R35 Two');
      expect(await engine.scanRule(firms.a, live.id)).toMatchObject({ started: 2 });

      const o = AutomationOverview.parse(ok(await call('get', '/overview', ownerA)));
      const settings = AutomationSettingsView.parse(ok(await call('get', '/settings', ownerA)));
      const since = new Date(Date.now() - 30 * DAY);
      const succeeded = (type?: string) =>
        inFirm('a', (tx) =>
          tx.automationActionExecution.count({
            where: {
              businessId: firms.a,
              status: 'SUCCESS',
              finishedAt: { gte: since },
              run: { dryRun: false },
              ...(type ? { actionType: type } : {}),
            },
          }),
        );
      // Time saved is every successful live action in 30 days times the firm's minutes.
      expect(o.timeSavedMinutes.value).toBe((await succeeded()) * settings.minutesSavedPerAction);
      expect(o.tasksCreated.value).toBe(await succeeded('CREATE_TASK'));
      expect(o.tasksCreated.value).toBeGreaterThanOrEqual(2);
      expect(o.clientNotifications.value).toBe(await succeeded('SEND_CLIENT_MESSAGE'));
      // Pending is what the Pending tab lists; failed is failed and partial runs of the last day.
      expect(o.health.pendingRuns).toBe((await runs('?tab=pending')).total);
      const failed24 = await inFirm('a', (tx) =>
        tx.automationRun.count({
          where: {
            businessId: firms.a,
            dryRun: false,
            status: { in: ['FAILED', 'PARTIAL_SUCCESS'] },
            createdAt: { gte: new Date(Date.now() - DAY) },
          },
        }),
      );
      expect(o.health.failedRuns24h).toBe(failed24);
      expect(o.activeRules.value).toBe(
        await inFirm('a', (tx) =>
          tx.automationRule.count({
            where: { businessId: firms.a, status: 'ACTIVE', archivedAt: null },
          }),
        ),
      );
      // A finished run's duration is set; one still waiting has none.
      const finished = (await runs(`?ruleId=${live.id}&tab=success`)).items;
      expect(finished).toHaveLength(2);
      for (const r of finished) expect(r.durationMs).toBeGreaterThanOrEqual(0);
      for (const r of (await runs('?tab=pending&pageSize=100')).items)
        expect(r.durationMs).toBeNull();
    } finally {
      ok(await pause(live.id));
    }
  });

  it('R35 the summary, the tabs, the CSV and the PDF agree on the same runs', async () => {
    const summary = AutomationRunsSummary.parse(ok(await call('get', '/runs/summary', ownerA)));
    expect(summary.total).toBe(
      summary.success + summary.failed + summary.skipped + summary.pending,
    );
    for (const [tab, count] of [
      ['success', summary.success],
      ['failed', summary.failed],
      ['skipped', summary.skipped],
      ['pending', summary.pending],
    ] as const)
      expect((await runs(`?tab=${tab}`)).total, tab).toBe(count);
    expect((await runs('?tab=all')).total).toBe(summary.total);

    const csvOf = (url: string) =>
      (
        files.objects.get(decodeURIComponent(url.slice('memory:'.length).split('?')[0]!)) ??
        Buffer.alloc(0)
      ).toString('utf8');
    for (const [tab, words] of [
      ['all', /"(Success|Partial|Failed|Skipped|Pending|Running)"/],
      ['failed', /"(Failed|Partial)"/],
      ['skipped', /"Skipped"/],
    ] as const) {
      const link = AutomationLogExport.parse(
        ok(await call('post', '/runs/export', ownerA, { filter: { tab } })),
      );
      expect(link.rowCount, tab).toBe((await runs(`?tab=${tab}`)).total);
      const lines = csvOf(link.url).trim().split('\r\n');
      expect(lines, tab).toHaveLength(link.rowCount + 1);
      expect(
        lines.slice(1).every((l) => words.test(l)),
        tab,
      ).toBe(true);
      const pdf = AutomationLogExport.parse(
        ok(await call('post', '/runs/export', ownerA, { filter: { tab }, format: 'PDF' })),
      );
      expect(pdf.rowCount, tab).toBe(link.rowCount);
    }
    // Admin may export; Staff may not; another firm's export holds none of firm A's runs.
    ok(await call('post', '/runs/export', adminA, { filter: {} }));
    expectError(await call('post', '/runs/export', staffA, { filter: {} }), 403, 'FORBIDDEN');
    const b = AutomationLogExport.parse(
      ok(await call('post', '/runs/export', ownerB, { filter: {} }, 'b')),
    );
    expect(b.rowCount).toBe(0);
  });
});
