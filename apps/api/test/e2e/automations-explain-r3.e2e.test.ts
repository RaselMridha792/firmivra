// End-to-end: Automations Review 3 R23 and R28. The overview keeps the system's own health (the
// firm's pause, actions the scheduler is late on) apart from single failed runs, each of which
// opens its log; and "why didn't it run?" answers for one client as the engine decides it, for
// this firm only. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AutomationExplanation, AutomationOverview, AutomationRuleDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { AUTOMATION_FILES, type AutomationFiles } from '../../src/automations/automation-files.js';
import { AutomationEngine } from '../../src/automations/engine.service.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

class MemoryFiles implements AutomationFiles {
  put() {
    return Promise.resolve();
  }
  presignDownload(input: { key: string }) {
    return Promise.resolve(`memory:${input.key}`);
  }
}

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3x-${key}-${run}@r3x.test` });
const people = { ownerA: person('owner-a'), ownerB: person('owner-b') };
type Who = (typeof people)[keyof typeof people];
const { ownerA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
let clientB = '';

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

async function call(
  method: 'get' | 'post',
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
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;
const createRule = async (definition: object) =>
  AutomationRuleDetail.parse(
    ok(
      await call('post', '/rules', ownerA, {
        name: mark('Rule'),
        category: 'CLIENTS',
        definition,
      }),
      201,
    ),
  );
const explain = async (ruleId: string, query: string, who: Who = ownerA, firm: 'a' | 'b' = 'a') =>
  call('get', `/rules/${ruleId}/explain${query}`, who, undefined, firm);
const answer = async (ruleId: string, query: string) =>
  AutomationExplanation.parse(ok(await explain(ruleId, query)));
const overview = async () => AutomationOverview.parse(ok(await call('get', '/overview', ownerA)));
const newClient = (name: string, accountType: 'INDIVIDUAL' | 'BUSINESS') =>
  inFirm(
    'a',
    async (tx) =>
      (
        await tx.client.create({
          data: { businessId: firms.a, displayName: `${name} ${run} (fake)`, accountType },
          select: { id: true },
        })
      ).id,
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
          name: `Fake R3x ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r3x-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId] of [
    ['a', ownerA.id],
    ['b', ownerB.id],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId, role: 'OWNER', status: 'ACTIVE' },
      }),
    );
  }
  clientB = await inFirm(
    'b',
    async (tx) =>
      (
        await tx.client.create({
          data: { businessId: firms.b, displayName: 'Firm B Client (fake)' },
          select: { id: true },
        })
      ).id,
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
    .useValue(new MemoryFiles())
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({ send: (_m: NotifyMessage) => Promise.resolve() })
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

describe('Why didn’t it run? (Automations Review 3 R28)', () => {
  it('answers for one client as the engine decides: not active, waiting, conditions, due, ran', async () => {
    // Added before the rule is saved: never an event for it.
    const before = await newClient('Before', 'BUSINESS');
    const rule = await createRule({
      trigger: { module: 'CLIENTS', event: 'client.created' },
      conditions: [{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }],
      actions: [{ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Welcome (fake)' } }],
    });
    // A draft never acts.
    expect(await answer(rule.id, `?clientId=${before}`)).toMatchObject({
      outcome: 'RULE_NOT_ACTIVE',
      runId: null,
    });
    ok(await call('post', `/rules/${rule.id}/activate`, ownerA, {}));
    // With no client: the rule's own state.
    expect((await answer(rule.id, '')).outcome).toBe('WAITING_FOR_EVENT');

    const person = await newClient('Person', 'INDIVIDUAL');
    const company = await newClient('Company', 'BUSINESS');
    // The client added before the live version is not an event for it.
    const waiting = await answer(rule.id, `?clientId=${before}`);
    expect(waiting.outcome).toBe('WAITING_FOR_EVENT');
    expect(waiting.since).not.toBeNull();
    // The event happened, the condition didn't hold: it is named.
    const conditions = await answer(rule.id, `?clientId=${person}`);
    expect(conditions.outcome).toBe('CONDITIONS_NOT_MET');
    expect(conditions.failedConditions).toEqual([expect.stringMatching(/Client type/)]);
    // A match the engine hasn't acted on yet.
    expect((await answer(rule.id, `?clientId=${company}`)).outcome).toBe('DUE_NEXT_CHECK');

    expect(await engine.scanRule(firms.a, rule.id)).toMatchObject({ started: 1 });
    const ran = await answer(rule.id, `?clientId=${company}`);
    expect(ran.outcome).toBe('RAN');
    expect(ran.runId).not.toBeNull();
    ok(await call('get', `/runs/${ran.runId}`, ownerA));
    // Still no run for the one that didn't match.
    expect((await answer(rule.id, `?clientId=${person}`)).outcome).toBe('CONDITIONS_NOT_MET');

    // Paused: a client it never ran for says so; one it ran for still shows its run.
    ok(await call('post', `/rules/${rule.id}/pause`, ownerA, {}));
    expect((await answer(rule.id, `?clientId=${person}`)).outcome).toBe('RULE_NOT_ACTIVE');
    expect((await answer(rule.id, `?clientId=${company}`)).outcome).toBe('RAN');
  });

  it('says an action failed, with the run to open', async () => {
    const rule = await createRule({
      trigger: { module: 'CLIENTS', event: 'client.created' },
      conditions: [{ field: 'clientType', operator: 'IS', value: 'BUSINESS' }],
      actions: [{ id: 'msg', type: 'SEND_CLIENT_MESSAGE', config: { body: 'Hello (fake)' } }],
    });
    ok(await call('post', `/rules/${rule.id}/activate`, ownerA, {}));
    // A business client with no email address: the message can't go.
    const noEmail = await newClient('No email', 'BUSINESS');
    await engine.scanRule(firms.a, rule.id);
    const failed = await answer(rule.id, `?clientId=${noEmail}`);
    expect(failed.outcome).toBe('ACTION_FAILED');
    expect(failed.runId).not.toBeNull();

    // R23: the overview lists the failed run apart from the system's health, with its next step.
    const o = await overview();
    expect(o.health.failures.map((f) => f.runId)).toContain(failed.runId);
    const row = o.health.failures.find((f) => f.runId === failed.runId)!;
    expect(row).toMatchObject({ status: 'FAILED', ruleName: rule.name });
    expect(row.nextStep).toMatch(/fix/);
    expect(o.health.system.status).toBe('OK');
    ok(await call('post', `/rules/${rule.id}/pause`, ownerA, {}));
  });

  it('refuses another firm’s rule or client, and both a client and a record at once', async () => {
    const rule = await createRule({
      trigger: { module: 'CLIENTS', event: 'client.created' },
      actions: [{ id: 'note', type: 'ADD_CLIENT_NOTE', config: { body: 'Hi (fake)' } }],
    });
    // Firm B's owner, in firm B: firm A's rule is not found.
    expect((await explain(rule.id, '', ownerB, 'b')).status).toBe(404);
    // Firm A's rule with firm B's client: not found either.
    expect((await explain(rule.id, `?clientId=${clientB}`)).status).toBe(404);
    expect((await explain(rule.id, `?clientId=${clientB}&recordId=${clientB}`)).status).toBe(400);
  });
});

describe('System health apart from failed runs (Automations Review 3 R23)', () => {
  it('is urgent when actions are late, and says the firm is paused', async () => {
    const rule = await createRule({
      trigger: { module: 'CLIENTS', event: 'client.created' },
      actions: [
        {
          id: 'later',
          type: 'ADD_CLIENT_NOTE',
          config: { body: 'Later (fake)' },
          delayMinutes: 30,
        },
      ],
    });
    ok(await call('post', `/rules/${rule.id}/activate`, ownerA, {}));
    await newClient('Late', 'INDIVIDUAL');
    await engine.scanRule(firms.a, rule.id);
    expect((await overview()).health.system.status).toBe('OK');
    // The job missed its passes: the waiting action is now an hour late.
    await inFirm('a', (tx) =>
      tx.automationActionExecution.updateMany({
        where: { businessId: firms.a, status: 'PENDING', run: { ruleId: rule.id } },
        data: { scheduledFor: new Date(Date.now() - 3_600_000) },
      }),
    );
    const late = (await overview()).health;
    expect(late.system).toMatchObject({ status: 'BEHIND' });
    expect(late.system.affected).toMatch(/1 scheduled action/);
    expect(late.system.nextStep).toMatch(/support/);
    expect(late.status).toBe('FAILING');

    // The firm's emergency pause is its own state, with how to resume.
    ok(await call('post', '/settings/pause', ownerA));
    const paused = (await overview()).health.system;
    expect(paused).toMatchObject({ status: 'PAUSED' });
    expect(paused.nextStep).toMatch(/resumes/);
    ok(await call('post', '/settings/resume', ownerA, { backlog: 'SKIP_DUE' }));
    // A paused rule's waiting action is not the scheduler being late.
    ok(await call('post', `/rules/${rule.id}/pause`, ownerA, {}));
    expect((await overview()).health.system.status).toBe('OK');
  });

  it('is not behind while actions wait for an earlier delayed one, only when one is stuck', async () => {
    const rule = await createRule({
      trigger: { module: 'CLIENTS', event: 'client.created' },
      actions: [
        {
          id: 'first',
          type: 'ADD_CLIENT_NOTE',
          config: { body: 'First (fake)' },
          delayMinutes: 2 * 1_440,
        },
        // Counted from the first action: no time of its own until the first finishes.
        {
          id: 'next',
          type: 'ADD_CLIENT_NOTE',
          config: { body: 'Next (fake)' },
          delayFrom: 'PREVIOUS_ACTION',
        },
        // Waits for the first to succeed.
        {
          id: 'after',
          type: 'ADD_CLIENT_NOTE',
          config: { body: 'After (fake)' },
          dependsOn: 'first',
        },
      ],
    });
    ok(await call('post', `/rules/${rule.id}/activate`, ownerA, {}));
    const actions = { businessId: firms.a, run: { ruleId: rule.id } };
    try {
      await newClient('Waiting', 'INDIVIDUAL');
      await engine.scanRule(firms.a, rule.id);
      // The run started 20 minutes ago: past the 15 minutes, but the two later actions wait on time.
      const started = new Date(Date.now() - 20 * 60_000);
      await inFirm('a', (tx) =>
        tx.automationActionExecution.updateMany({ where: actions, data: { createdAt: started } }),
      );
      const waiting = await inFirm('a', (tx) =>
        tx.automationActionExecution.findMany({
          where: actions,
          orderBy: { position: 'asc' },
          select: { actionKey: true, status: true, scheduledFor: true },
        }),
      );
      expect(waiting.map((e) => [e.actionKey, e.status, e.scheduledFor === null])).toEqual([
        ['first', 'PENDING', false],
        ['next', 'PENDING', true],
        ['after', 'PENDING', true],
      ]);
      expect((await overview()).health.system).toMatchObject({ status: 'OK', since: null });

      // The first finished, but the job never came back for the next one: that is behind.
      await inFirm('a', (tx) =>
        tx.automationActionExecution.updateMany({
          where: { ...actions, actionKey: 'first' },
          data: { status: 'SUCCESS', startedAt: started, finishedAt: started },
        }),
      );
      const late = (await overview()).health.system;
      expect(late).toMatchObject({ status: 'BEHIND', since: started.toISOString() });
      expect(late.affected).toMatch(/scheduled action/);
    } finally {
      ok(await call('post', `/rules/${rule.id}/pause`, ownerA, {}));
    }
    expect((await overview()).health.system.status).toBe('OK');
  });
});
