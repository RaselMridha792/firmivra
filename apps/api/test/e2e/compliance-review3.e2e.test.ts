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
import {
  ClientFiscalYear,
  ComplianceApplicabilityRule,
  ComplianceCalendar,
  ComplianceDeadline,
  ComplianceSuggestionExplanation,
  ComplianceSuggestionPage,
  GenerateSuggestionsResult,
  LinkedTaskDatesResult,
} from '@firmivra/types';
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
  /** Client 1's other portal logins. */
  spouseA: person('spouse-a'),
  authorizedA: person('authorized-a'),
  /** Tax Preparer: Compliance view only by default (D02's edit right is given per member). */
  preparerA: person('preparer-a'),
  ownerB: person('owner-b'),
};
const CLIENT_LOGINS = ['clientA', 'spouseA', 'authorizedA'];
type Who = { email: string };
const ids = { firmA: '', firmB: '' };
const slugs = { firmA: '', firmB: '' };
const memberIds = { preparerA: '' };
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
// The firm's own day (New York unless it set another zone): what the API judges dates by.
const today = () =>
  new Date(
    `${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())}T00:00:00.000Z`,
  );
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
          pool: CLIENT_LOGINS.includes(key) ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake review3 ${key}`,
        },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `cr3-${key.toLowerCase()}-${run}`;
      slugs[key] = slug;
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
  memberIds.preparerA = (
    await runInScope(owner, { kind: 'business', businessId: ids.firmA }, (tx) =>
      tx.membership.create({
        data: {
          businessId: ids.firmA,
          userId: people.preparerA.id,
          role: 'TAX_PREPARER',
          status: 'ACTIVE',
        },
        select: { id: true },
      }),
    )
  ).id;
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    const mk = (displayName: string, assignedUserId?: string) =>
      tx.client.create({
        data: { businessId: ids.firmA, displayName, accountType: 'BUSINESS', assignedUserId },
      });
    s.c1 = (await mk(`Fake Client One ${run}`, people.staffA.id)).id;
    s.c2 = (await mk(`Fake Client Two ${run}`)).id;
    for (const [login, portalRole] of [
      [people.clientA, 'PRIMARY'],
      [people.spouseA, 'SPOUSE'],
      [people.authorizedA, 'AUTHORIZED'],
    ] as const) {
      await tx.clientAccount.create({
        data: {
          businessId: ids.firmA,
          clientId: s.c1,
          userId: login.id,
          email: login.email,
          status: 'ACTIVE',
          portalRole,
        },
      });
    }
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

describe('R07: linked task date update results', () => {
  it('moves one task, keeps the one that cannot move with its reason, and retries only that one', async () => {
    const d = await mkDeadline({ dueOn: plus(60) });
    const [okTask, stuckTask, sameTask, otherTask] = await asOwner(ids.firmA, async (tx) => {
      const mk = (title: string, extra: object = {}) =>
        tx.task.create({
          data: { businessId: ids.firmA, clientId: s.c1, title, deadlineId: d.id, ...extra },
          select: { id: true },
        });
      return [
        (await mk('Fake gather figures', { dueOn: new Date(`${plus(55)}T00:00:00.000Z`) })).id,
        (
          await mk('Fake client approval', {
            startOn: new Date(`${plus(30)}T00:00:00.000Z`),
            dueOn: new Date(`${plus(58)}T00:00:00.000Z`),
          })
        ).id,
        (await mk('Fake already due', { dueOn: new Date(`${plus(20)}T00:00:00.000Z`) })).id,
        // Linked, but not chosen: its date is never touched.
        (await mk('Fake not chosen', { dueOn: new Date(`${plus(50)}T00:00:00.000Z`) })).id,
      ];
    });
    const path = `/compliance/deadlines/${d.id}/tasks/due-dates`;
    const first = exact(
      LinkedTaskDatesResult,
      await call('post', path, people.ownerA, {
        dueOn: plus(20),
        taskIds: [okTask, stuckTask, sameTask],
      }),
    );
    expect(first).toMatchObject({ updated: 1, unchanged: 1, failed: 1 });
    const byId = new Map(first.results.map((r) => [r.taskId, r]));
    expect(byId.get(okTask!)).toMatchObject({
      outcome: 'UPDATED',
      previousDueOn: plus(55),
      dueOn: plus(20),
      reason: null,
    });
    expect(byId.get(stuckTask!)).toMatchObject({
      outcome: 'FAILED',
      previousDueOn: plus(58),
      dueOn: plus(58),
    });
    expect(byId.get(stuckTask!)?.reason).toMatch(/start date .* is after the new due date/);
    expect(byId.get(sameTask!)).toMatchObject({ outcome: 'UNCHANGED', dueOn: plus(20) });
    const dueOf = (taskId: string) =>
      asOwner(ids.firmA, async (tx) =>
        (await tx.task.findUniqueOrThrow({ where: { id: taskId } })).dueOn
          ?.toISOString()
          .slice(0, 10),
      );
    expect(await dueOf(stuckTask!)).toBe(plus(58));
    expect(await dueOf(otherTask!)).toBe(plus(50));
    // Staff fix the start date, then retry only the failed task: it moves; nothing is made again.
    await asOwner(ids.firmA, (tx) =>
      tx.task.update({
        where: { id: stuckTask! },
        data: { startOn: new Date(`${plus(10)}T00:00:00.000Z`) },
      }),
    );
    const retry = exact(
      LinkedTaskDatesResult,
      await call('post', path, people.ownerA, { dueOn: plus(20), taskIds: [stuckTask] }),
    );
    expect(retry).toMatchObject({ updated: 1, unchanged: 0, failed: 0 });
    expect(await dueOf(stuckTask!)).toBe(plus(20));
    const linked = await asOwner(ids.firmA, (tx) => tx.task.count({ where: { deadlineId: d.id } }));
    expect(linked).toBe(4);
    const rows = await auditMetadata(d.id, 'compliance.deadline.task-dates-updated');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      updated: [okTask],
      unchanged: [sameTask],
      failed: [{ taskId: stuckTask }],
    });
    const taskAudit = await auditMetadata(okTask!, 'task.updated');
    expect(taskAudit[0]).toMatchObject({ changes: { dueOn: { from: plus(55), to: plus(20) } } });
  });

  it('answers for a task no longer linked, moves the others, and firm B never reaches it', async () => {
    const d = await mkDeadline();
    const stranger = await asOwner(
      ids.firmA,
      async (tx) =>
        (
          await tx.task.create({
            data: { businessId: ids.firmA, clientId: s.c1, title: 'Fake unlinked' },
            select: { id: true },
          })
        ).id,
    );
    const linked = await asOwner(
      ids.firmA,
      async (tx) =>
        (
          await tx.task.create({
            data: { businessId: ids.firmA, clientId: s.c1, title: 'Fake linked', deadlineId: d.id },
            select: { id: true },
          })
        ).id,
    );
    const path = `/compliance/deadlines/${d.id}/tasks/due-dates`;
    const res = exact(
      LinkedTaskDatesResult,
      await call('post', path, people.ownerA, { dueOn: plus(5), taskIds: [stranger, linked] }),
    );
    expect(res).toMatchObject({ updated: 1, failed: 1 });
    const of = (taskId: string) => res.results.find((r) => r.taskId === taskId);
    expect(of(linked)).toMatchObject({ outcome: 'UPDATED', dueOn: plus(5) });
    // Nothing about the other task is given away but that it is not linked here.
    expect(of(stranger)).toEqual({
      taskId: stranger,
      title: null,
      outcome: 'FAILED',
      previousDueOn: null,
      dueOn: null,
      reason: 'This task is not linked to this deadline.',
    });
    expect(
      await asOwner(
        ids.firmA,
        async (tx) => (await tx.task.findUniqueOrThrow({ where: { id: stranger } })).dueOn,
      ),
    ).toBeNull();
    expectError(
      await call('post', path, people.ownerB, { dueOn: plus(5), taskIds: [stranger] }),
      404,
      'NOT_FOUND',
    );
  });

  it("refuses the whole request for another firm's task or an unknown id, before any change or audit entry", async () => {
    const d = await mkDeadline({ dueOn: plus(60) });
    const mkTask = (businessId: string, clientId: string, extra: object = {}) =>
      asOwner(
        businessId,
        async (tx) =>
          (
            await tx.task.create({
              data: { businessId, clientId, title: 'Fake task', ...extra },
              select: { id: true },
            })
          ).id,
      );
    const linked = await mkTask(ids.firmA, s.c1, { deadlineId: d.id });
    const foreign = await mkTask(ids.firmB, s.b1);
    const path = `/compliance/deadlines/${d.id}/tasks/due-dates`;
    const answers: { code: string; message: string }[] = [];
    for (const refused of [foreign, randomUUID()]) {
      const res = await call('post', path, people.ownerA, {
        dueOn: plus(5),
        taskIds: [linked, refused],
      });
      expectError(res, 404, 'NOT_FOUND');
      expect(JSON.stringify(res.body)).not.toContain(refused);
      const { code, message } = (res.body as { error: { code: string; message: string } }).error;
      answers.push({ code, message });
    }
    expect(answers[0]).toEqual(answers[1]);
    const dueOf = (businessId: string, id: string) =>
      asOwner(businessId, async (tx) => (await tx.task.findUniqueOrThrow({ where: { id } })).dueOn);
    expect(await dueOf(ids.firmA, linked)).toBeNull();
    expect(await dueOf(ids.firmB, foreign)).toBeNull();
    expect(await auditMetadata(d.id, 'compliance.deadline.task-dates-updated')).toEqual([]);
    expect(await auditMetadata(linked, 'task.updated')).toEqual([]);
  });
});

describe('R08 and R09: fiscal-year due dates and the liability year a rule needs', () => {
  /** A fresh firm-A client of each kind, with its compliance facts. */
  const mkClient = async (
    accountType: 'BUSINESS' | 'INDIVIDUAL',
    facts: Record<string, unknown> | null,
  ) =>
    asOwner(ids.firmA, async (tx) => {
      const c = await tx.client.create({
        data: { businessId: ids.firmA, displayName: name('fiscal client'), accountType },
        select: { id: true },
      });
      if (facts) {
        await tx.clientComplianceFacts.create({
          data: { businessId: ids.firmA, clientId: c.id, ...facts },
        });
      }
      return c.id;
    });
  const publish = async (id: string) => {
    for (const action of ['verify', 'publish']) {
      exact(
        ComplianceCalendar,
        await call('post', `/compliance/calendars/${id}/${action}`, people.ownerA),
      );
    }
  };
  /** A calendar version, published unless said: rules count from the published one only. */
  const mkCalendar = async (
    entries: object[],
    authority = `Fake IRS ${name('authority')}`,
    published = true,
  ) => {
    const made = exact(
      ComplianceCalendar,
      await call('post', '/compliance/calendars', people.ownerA, {
        family: 'IRS_GENERAL',
        authority,
        jurisdiction: 'FEDERAL',
        effectiveYear: 2031,
        name: name('calendar'),
        sourceUrl: 'https://www.irs.gov/publications/p509',
        entries,
      }),
      201,
    );
    if (published) await publish(made.id);
    return made;
  };
  const mkRule = async (entryId: string, body: object = {}) =>
    exact(
      ComplianceApplicabilityRule,
      await call('post', '/compliance/applicability-rules', people.ownerA, {
        name: name('rule'),
        target: { kind: 'CALENDAR_ENTRY', id: entryId },
        ...body,
      }),
      201,
    );
  const generate = (ruleId: string, body: object = {}) =>
    call('post', '/compliance/suggestions', people.ownerA, { ruleId, ...body });

  it('a rule takes its date from the published version of its calendar, never a draft or a replaced one', async () => {
    const client = await mkClient('BUSINESS', null);
    const authority = `Fake IRS ${name('authority')}`;
    const filing = (dueOn: string) => [
      { ruleKind: 'FIXED_DATE', name: 'Fake corrected return', type: 'TAX_FILING', dueOn },
    ];
    const v1 = await mkCalendar(filing('2031-04-15'), authority, false);
    const rule = await mkRule(v1.entries[0]!.id);
    expectError(await generate(rule.id), 409, 'CALENDAR_NOT_PUBLISHED');
    await publish(v1.id);
    expect(exact(GenerateSuggestionsResult, await generate(rule.id)).dueOn).toBe('2031-04-15');
    const open = async () =>
      exact(
        ComplianceSuggestionPage,
        await call(
          'get',
          `/compliance/suggestions?ruleId=${rule.id}&clientId=${client}&decision=OPEN`,
          people.ownerA,
        ),
      ).items;
    const [old] = await open();
    expect(old).toMatchObject({ dueOn: '2031-04-15' });

    // The next version corrects the date: the rule still names the first version's entry.
    const v2 = await mkCalendar(filing('2031-04-16'), authority);
    const confirm = (id: string) =>
      call('post', `/compliance/suggestions/${id}/confirm`, people.ownerA, {});
    expectError(await confirm(old!.id), 409, 'CALENDAR_NOT_PUBLISHED');
    expect(exact(GenerateSuggestionsResult, await generate(rule.id)).dueOn).toBe('2031-04-16');
    const now = await open();
    expect(now.map((i) => i.dueOn)).toEqual(['2031-04-16']);
    const made = exact(ComplianceDeadline, await confirm(now[0]!.id));
    expect(made).toMatchObject({ dueOn: '2031-04-16', statutoryDueOn: '2031-04-16' });
    expect(
      await asOwner(ids.firmA, (tx) =>
        tx.complianceDeadline.findUniqueOrThrow({
          where: { id: made.id },
          select: { calendarEntryId: true },
        }),
      ),
    ).toEqual({ calendarEntryId: v2.entries[0]!.id });
    // Once: running the rule again makes no second suggestion for the client.
    await generate(rule.id);
    expect(await open()).toEqual([]);
  });

  it("R08: each client's date comes from their saved fiscal year-end, a fallback is labelled, history stays", async () => {
    const june = await mkClient('BUSINESS', { fiscalYearEndMonth: 6, fiscalYearEndDay: 30 });
    const person = await mkClient('INDIVIDUAL', null);
    const unknown = await mkClient('BUSINESS', null);
    const calendar = await mkCalendar([
      {
        ruleKind: 'FORMULA',
        name: 'Fake fiscal return',
        type: 'TAX_FILING',
        rule: { monthsAfterYearEnd: 3, day: 15 },
      },
    ]);
    const rule = await mkRule(calendar.entries[0]!.id);
    const res = exact(GenerateSuggestionsResult, await generate(rule.id));
    expect(res.dueOn).toBeNull();
    const of = (clientId: string) => res.items.find((i) => i.client.id === clientId);
    expect(of(june)).toEqual(
      expect.objectContaining({
        dueOn: '2031-09-15',
        fiscalYearEnd: '2031-06-30',
        basis: 'FISCAL_YEAR',
        decision: 'SUGGESTED',
      }),
    );
    expect(of(person)).toEqual(
      expect.objectContaining({
        dueOn: '2031-03-15',
        fiscalYearEnd: '2030-12-31',
        basis: 'CALENDAR_FALLBACK',
        decision: 'SUGGESTED',
      }),
    );
    expect(of(unknown)).toEqual(
      expect.objectContaining({ dueOn: '2031-03-15', basis: 'UNKNOWN', decision: 'NEEDS_REVIEW' }),
    );
    const page = exact(
      ComplianceSuggestionPage,
      await call('get', `/compliance/suggestions?ruleId=${rule.id}&pageSize=100`, people.ownerA),
    );
    const reason = (clientId: string) => page.items.find((i) => i.client.id === clientId)?.reason;
    expect(reason(june)).toContain(
      'fiscal year-end Jun 30, 2031 (saved on the client), due Sep 15, 2031',
    );
    expect(reason(person)).toContain('calendar-year fallback');
    expect(reason(unknown)).toContain('fiscal year-end unknown');
    // The client's year-end changes later: running the rule again keeps the date it made.
    await asOwner(ids.firmA, (tx) =>
      tx.clientComplianceFacts.update({
        where: { businessId_clientId: { businessId: ids.firmA, clientId: june } },
        data: { fiscalYearEndMonth: 9, fiscalYearEndDay: 30 },
      }),
    );
    const again = exact(GenerateSuggestionsResult, await generate(rule.id));
    expect(again.items.find((i) => i.client.id === june)).toBeUndefined();
    const kept = exact(
      ComplianceSuggestionPage,
      await call('get', `/compliance/suggestions?ruleId=${rule.id}&pageSize=100`, people.ownerA),
    );
    expect(kept.items.filter((i) => i.client.id === june).map((i) => i.dueOn)).toEqual([
      '2031-09-15',
    ]);
    // A date given still wins for every client.
    const other = await mkRule(calendar.entries[0]!.id);
    const given = exact(
      GenerateSuggestionsResult,
      await generate(other.id, { dueOn: '2031-04-15' }),
    );
    expect(given.dueOn).toBe('2031-04-15');
    expect(given.items.every((i) => i.dueOn === '2031-04-15' && i.basis === null)).toBe(true);
  });

  /** The client's records for the rule, open and decided (the list shows only open ones by default). */
  const listOf = async (ruleId: string, clientId: string) => {
    const pages = [];
    for (const decision of ['OPEN', 'CONFIRMED', 'DISMISSED']) {
      const query = `ruleId=${ruleId}&clientId=${clientId}&decision=${decision}`;
      pages.push(
        exact(
          ComplianceSuggestionPage,
          await call('get', `/compliance/suggestions?${query}`, people.ownerA),
        ),
      );
    }
    return pages.flatMap((page) => page.items);
  };
  const confirm = (id: string) =>
    call('post', `/compliance/suggestions/${id}/confirm`, people.ownerA, {});
  const saveYearEnd = async (clientId: string, month: number, day: number) =>
    exact(
      ClientFiscalYear,
      await call('put', `/clients/${clientId}/compliance/fiscal-year`, people.ownerA, {
        fiscalYearEndMonth: month,
        fiscalYearEndDay: day,
        priorYearTaxYear: null,
      }),
    );
  const mkFormulaRule = async (body: object = {}) => {
    const calendar = await mkCalendar([
      {
        ruleKind: 'FORMULA',
        name: 'Fake fiscal return',
        type: 'TAX_FILING',
        rule: { monthsAfterYearEnd: 3, day: 15 },
      },
    ]);
    return mkRule(calendar.entries[0]!.id, body);
  };

  it('R08: a review is decided again once the year-end is saved, and its old date is never confirmed', async () => {
    const moved = await mkClient('BUSINESS', null);
    const same = await mkClient('BUSINESS', null);
    const dismissed = await mkClient('BUSINESS', null);
    const rule = await mkFormulaRule();
    exact(GenerateSuggestionsResult, await generate(rule.id));
    const [old] = await listOf(rule.id, moved);
    const [kept] = await listOf(rule.id, same);
    const [no] = await listOf(rule.id, dismissed);
    expect([old, kept, no].map((x) => [x?.dueOn, x?.decision])).toEqual(
      Array.from({ length: 3 }, () => ['2031-03-15', 'NEEDS_REVIEW']),
    );
    expect(
      (
        await call('post', `/compliance/suggestions/${no!.id}/dismiss`, people.ownerA, {
          reason: 'Fake: files elsewhere',
        })
      ).status,
    ).toBe(200);
    // Nothing saved yet: running it again leaves the review as it is.
    exact(GenerateSuggestionsResult, await generate(rule.id));
    expect(await listOf(rule.id, moved)).toEqual([old]);

    await saveYearEnd(moved, 6, 30);
    await saveYearEnd(same, 12, 31);
    await saveYearEnd(dismissed, 6, 30);
    // The calendar-year date is no longer the client's: Confirm makes no deadline on it.
    expectError(await confirm(old!.id), 409, 'SUGGESTION_OUTDATED');

    const res = exact(GenerateSuggestionsResult, await generate(rule.id));
    const of = (clientId: string) => res.items.find((i) => i.client.id === clientId);
    expect(of(moved)).toMatchObject({
      dueOn: '2031-09-15',
      basis: 'FISCAL_YEAR',
      decision: 'SUGGESTED',
    });
    expect(of(same)).toMatchObject({ dueOn: '2031-03-15', decision: 'SUGGESTED' });
    expect(of(dismissed)).toBeUndefined();
    const after = await listOf(rule.id, moved);
    expect(after).toHaveLength(2);
    expect(after.find((x) => x.id === old!.id)).toMatchObject({
      dueOn: '2031-03-15',
      decision: 'DISMISSED',
      decidedBy: null,
      reason: 'Replaced: the due date is now Sep 15, 2031',
    });
    // The date did not move: the same record is decided in place.
    expect(await listOf(rule.id, same)).toEqual([
      expect.objectContaining({ id: kept!.id, dueOn: '2031-03-15', decision: 'SUGGESTED' }),
    ]);
    expect((await listOf(rule.id, dismissed)).map((x) => x.decision)).toEqual(['DISMISSED']);

    const now = after.find((x) => x.decision === 'SUGGESTED')!;
    const made = exact(ComplianceDeadline, await confirm(now.id));
    expect(made).toMatchObject({ dueOn: '2031-09-15', statutoryDueOn: '2031-09-15' });
    // Confirmed stays confirmed, and another run adds nothing.
    const again = exact(GenerateSuggestionsResult, await generate(rule.id));
    expect(again.items.filter((i) => [moved, same, dismissed].includes(i.client.id))).toEqual([]);
    expect(await listOf(rule.id, moved)).toHaveLength(2);
  });

  it('R09: a review for another liability year is decided again once the right year is saved', async () => {
    const client = await mkClient('BUSINESS', {
      priorYearTaxLiabilityCents: 900_000,
      priorYearTaxYear: 2029,
      fiscalYearEndMonth: 6,
      fiscalYearEndDay: 30,
    });
    const rule = await mkFormulaRule({
      priorYearLiabilityOverCents: 100_000,
      criteria: { liabilityTaxYear: 2030 },
    });
    exact(GenerateSuggestionsResult, await generate(rule.id));
    const [review] = await listOf(rule.id, client);
    expect(review).toMatchObject({ decision: 'NEEDS_REVIEW', dueOn: '2031-09-15' });
    exact(
      ClientFiscalYear,
      await call('put', `/clients/${client}/compliance/fiscal-year`, people.ownerA, {
        fiscalYearEndMonth: 6,
        fiscalYearEndDay: 30,
        priorYearTaxYear: 2030,
      }),
    );
    exact(GenerateSuggestionsResult, await generate(rule.id));
    const [now, ...more] = await listOf(rule.id, client);
    expect(more).toEqual([]);
    expect(now).toMatchObject({ id: review!.id, decision: 'SUGGESTED', dueOn: '2031-09-15' });
    expect(now?.reason).toContain('(2030 liability)');
  });

  it('N3 with R08: Why? names the fiscal year-end the date counts from, and where it is missing', async () => {
    const unknown = await mkClient('BUSINESS', null);
    const june = await mkClient('BUSINESS', { fiscalYearEndMonth: 6, fiscalYearEndDay: 30 });
    const rule = await mkFormulaRule();
    exact(GenerateSuggestionsResult, await generate(rule.id));
    const explain = async (clientId: string) =>
      exact(
        ComplianceSuggestionExplanation,
        await call(
          'get',
          `/compliance/suggestions/${(await listOf(rule.id, clientId))[0]!.id}/explanation`,
          people.ownerA,
        ),
      );
    const missing = await explain(unknown);
    expect(missing.dateSource).toMatchObject({ fixed: false, basis: 'UNKNOWN' });
    expect(missing.inputs).toEqual([
      expect.objectContaining({
        field: 'FISCAL_YEAR_END',
        clientValue: null,
        updateAt: {
          label: 'Edit Client > Fiscal year end',
          href: `/clients/${unknown}?edit=1`,
        },
      }),
    ]);
    const saved = await explain(june);
    expect(saved.dateSource.basis).toBe('FISCAL_YEAR');
    expect(saved.inputs[0]?.clientValue).toBe('June 30');
  });

  it('R09: a liability for another year needs review; a past date keeps its day and the deadline shows overdue', async () => {
    const lastYear = await mkClient('BUSINESS', {
      priorYearTaxLiabilityCents: 900_000,
      priorYearTaxYear: 2029,
    });
    const right = await mkClient('BUSINESS', {
      priorYearTaxLiabilityCents: 900_000,
      priorYearTaxYear: 2030,
    });
    const past = plus(-30);
    const calendar = await mkCalendar([
      {
        ruleKind: 'FORMULA',
        name: 'Fake estimate',
        type: 'ESTIMATED_TAX',
        rule: { monthsAfterYearEnd: 4, day: 15 },
      },
    ]);
    expectError(
      await call('post', '/compliance/applicability-rules', people.ownerA, {
        name: name('rule'),
        target: { kind: 'CALENDAR_ENTRY', id: calendar.entries[0]!.id },
        priorYearLiabilityOverCents: 100_000,
        criteria: { liabilityTaxYear: 30 },
      }),
      400,
      'VALIDATION_FAILED',
    );
    const rule = await mkRule(calendar.entries[0]!.id, {
      priorYearLiabilityOverCents: 100_000,
      criteria: { liabilityTaxYear: 2030 },
    });
    const res = exact(GenerateSuggestionsResult, await generate(rule.id, { dueOn: past }));
    expect(res.items.find((i) => i.client.id === lastYear)).toMatchObject({
      decision: 'NEEDS_REVIEW',
      dueOn: past,
    });
    expect(res.items.find((i) => i.client.id === right)).toMatchObject({
      decision: 'SUGGESTED',
      dueOn: past,
    });
    const page = exact(
      ComplianceSuggestionPage,
      await call('get', `/compliance/suggestions?ruleId=${rule.id}&pageSize=100`, people.ownerA),
    );
    const review = page.items.find((i) => i.client.id === lastYear)!;
    expect(review.reason).toContain(
      "the client's prior-year liability is for 2029; this rule needs the 2030 liability",
    );
    const suggested = page.items.find((i) => i.client.id === right)!;
    expect(suggested.reason).toContain('(2030 liability)');
    // Confirmed, the obligation keeps its original date and, still open, is overdue.
    const made = exact(
      ComplianceDeadline,
      await call('post', `/compliance/suggestions/${suggested.id}/confirm`, people.ownerA, {}),
    );
    expect(made).toMatchObject({ dueOn: past, statutoryDueOn: past, displayStatus: 'OVERDUE' });
  });
});

describe('D02: the client fiscal year-end and liability tax year, by staff and by the client', () => {
  const path = (clientId: string) => `/clients/${clientId}/compliance/fiscal-year`;
  /** The signed-in client's own route: `/api/v1/portal/{slug}/me/compliance/fiscal-year`. */
  const portal = async (method: 'get' | 'put', body?: object, who: Who = people.clientA) => {
    const req = request(app.getHttpServer())
      [method](`/api/v1/portal/${slugs.firmA}/me/compliance/fiscal-year`)
      .set('authorization', `Bearer ${await tokenFor(who.email)}`)
      .set('x-forwarded-for', viewer());
    return body === undefined ? req : req.send(body);
  };
  const changes = (clientId: string) =>
    asOwner(ids.firmA, async (tx) =>
      (
        await tx.auditLog.findMany({
          where: { entityId: clientId, action: 'client.compliance-facts.updated' },
          orderBy: { createdAt: 'asc' },
          select: { actorUserId: true, metadata: true },
        })
      ).map((r) => ({ actor: r.actorUserId, ...(r.metadata as Record<string, unknown>) })),
    );
  const liability = (clientId: string) =>
    asOwner(ids.firmA, (tx) =>
      tx.clientComplianceFacts.create({
        data: {
          businessId: ids.firmA,
          clientId,
          priorYearTaxLiabilityCents: 500_000,
          priorYearTaxYear: 2030,
        },
      }),
    );

  it('staff and the client change the same saved values, each audited with its actor and fields', async () => {
    await liability(s.c1);
    const set = exact(
      ClientFiscalYear,
      await call('put', path(s.c1), people.staffA, {
        fiscalYearEndMonth: 6,
        fiscalYearEndDay: null,
        priorYearTaxYear: 2030,
      }),
    );
    expect(set).toMatchObject({
      clientId: s.c1,
      fiscalYearEndMonth: 6,
      fiscalYearEndDay: 30,
      priorYearTaxYear: 2030,
      hasPriorYearLiability: true,
    });
    expect(exact(ClientFiscalYear, await portal('get'))).toEqual(set);
    const mine = exact(
      ClientFiscalYear,
      await portal('put', { fiscalYearEndMonth: 9, fiscalYearEndDay: 30, priorYearTaxYear: 2031 }),
    );
    expect(exact(ClientFiscalYear, await call('get', path(s.c1), people.ownerA))).toEqual(mine);
    // The same form again changes nothing and writes no entry.
    expect(
      exact(
        ClientFiscalYear,
        await portal('put', {
          fiscalYearEndMonth: 9,
          fiscalYearEndDay: 30,
          priorYearTaxYear: 2031,
        }),
      ),
    ).toEqual(mine);
    expect(await changes(s.c1)).toEqual([
      {
        actor: people.staffA.id,
        clientId: s.c1,
        via: 'STAFF',
        fields: ['fiscalYearEndMonth', 'fiscalYearEndDay'],
        changes: {
          fiscalYearEndMonth: { from: null, to: 6 },
          fiscalYearEndDay: { from: null, to: 30 },
        },
      },
      {
        actor: people.clientA.id,
        clientId: s.c1,
        via: 'PORTAL',
        fields: ['fiscalYearEndMonth', 'priorYearTaxYear'],
        changes: {
          fiscalYearEndMonth: { from: 6, to: 9 },
          priorYearTaxYear: { from: 2030, to: 2031 },
        },
      },
    ]);
  });

  it('refuses a year with no liability on file, a liability without its year, a short month, anyone out of reach', async () => {
    const none = { fiscalYearEndMonth: 12, fiscalYearEndDay: 31, priorYearTaxYear: 2030 };
    expectError(await call('put', path(s.c2), people.ownerA, none), 400, 'VALIDATION_FAILED');
    expectError(
      await call('put', path(s.c2), people.ownerA, {
        ...none,
        fiscalYearEndMonth: 2,
        fiscalYearEndDay: 30,
        priorYearTaxYear: null,
      }),
      400,
      'VALIDATION_FAILED',
    );
    // Client 1 has a liability on file (the test above): its tax year stays.
    expectError(
      await call('put', path(s.c1), people.ownerA, {
        fiscalYearEndMonth: 9,
        fiscalYearEndDay: 30,
        priorYearTaxYear: null,
      }),
      400,
      'VALIDATION_FAILED',
    );
    // Staff reach only their assigned clients; firm B never reaches firm A's client.
    expectError(await call('get', path(s.c2), people.staffA), 404, 'NOT_FOUND');
    expectError(
      await call('get', path(s.c1), people.ownerB, undefined, ids.firmB),
      404,
      'NOT_FOUND',
    );
    expect(await changes(s.c2)).toEqual([]);
  });

  it('a spouse login reads the values and never changes them; an authorized login does neither', async () => {
    const mine = exact(ClientFiscalYear, await portal('get'));
    const views = () =>
      auditMetadata(s.c1, 'client.compliance-facts.viewed').then((rows) => rows.length);
    const before = await views();
    expect(exact(ClientFiscalYear, await portal('get', undefined, people.spouseA))).toEqual(mine);
    expect(await views()).toBe(before + 1);
    const body = { fiscalYearEndMonth: 3, fiscalYearEndDay: 31, priorYearTaxYear: 2031 };
    expectError(await portal('put', body, people.spouseA), 403, 'FORBIDDEN');
    expectError(await portal('get', undefined, people.authorizedA), 403, 'FORBIDDEN');
    expectError(await portal('put', body, people.authorizedA), 403, 'FORBIDDEN');
    // Nothing changed, and only the read that was allowed is in the audit log.
    expect(await views()).toBe(before + 1);
    expect(exact(ClientFiscalYear, await portal('get'))).toEqual(mine);
  });

  it("Owners and Admins choose who may change them: a view-only role can't until given the right", async () => {
    const mine = await asOwner(ids.firmA, (tx) =>
      tx.client.create({
        data: {
          businessId: ids.firmA,
          displayName: name('preparer client'),
          accountType: 'BUSINESS',
          assignedUserId: people.preparerA.id,
        },
        select: { id: true },
      }),
    );
    const body = { fiscalYearEndMonth: 3, fiscalYearEndDay: 31, priorYearTaxYear: null };
    exact(ClientFiscalYear, await call('get', path(mine.id), people.preparerA));
    expectError(await call('put', path(mine.id), people.preparerA, body), 403, 'FORBIDDEN');
    expect(
      (
        await call('patch', `/staff/${memberIds.preparerA}/permissions`, people.ownerA, {
          overrides: [{ module: 'COMPLIANCE', capability: 'EDIT', mode: 'ALLOW' }],
          acknowledgeEscalation: true,
        })
      ).status,
    ).toBe(200);
    expect(
      exact(ClientFiscalYear, await call('put', path(mine.id), people.preparerA, body)),
    ).toMatchObject({ fiscalYearEndMonth: 3, fiscalYearEndDay: 31 });
  });
});
