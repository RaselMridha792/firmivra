// End-to-end: R55, task templates and recurring tasks (contract in packages/types/src/tasks/work.ts).
// Templates: made by Owner and Admin, read by Staff, started from by `templateId` as a snapshot.
// Series: the preview, the occurrences scheduled ahead, the generation job (one task per due
// occurrence, never twice, however often or at once it runs), the edit scopes, pause, resume,
// stop, skip, a task turned into a series. Firm B never reads or changes firm A's.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  SeriesPreview,
  TaskDetail,
  TaskOccurrence,
  TaskOccurrencePage,
  TaskSeriesDetail,
  TaskSeriesPage,
  TaskTemplate,
  TaskTemplateList,
  TaskType,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { TaskSeriesJob } from '../../src/tasks/task-series.job.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55r-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  staffA2: person('staff-a2'),
  formerA: person('former-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;
/** c1 is staffA's, c2 is staffA2's, c3 nobody's; cB is firm B's. */
const clients = {} as Record<'c1' | 'c2' | 'c3' | 'cB', string>;
const engagements = {} as Record<'e1', string>;

let app: INestApplication;
let job: TaskSeriesJob;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.54.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;

const template = (res: Response, status = 200) => TaskTemplate.parse(ok(res, status));
const series = (res: Response, status = 200) => TaskSeriesDetail.parse(ok(res, status));
const mkTemplate = (body: object = {}, who: Who = people.ownerA) =>
  call('post', '/task-templates', who, { name: mark('Template'), ...body }).then((r) =>
    template(r, 201),
  );
/** Series a test made: stopped after it, so a later test's job run has only its own to look at. */
const toStop: string[] = [];
const mkSeries = (body: Record<string, unknown> = {}, who: Who = people.ownerA) =>
  call('post', '/task-series', who, {
    clientId: clients.c1,
    title: mark('Series'),
    ...body,
    // No weekend shift unless a test asks: dates then count straight.
    recurrence: {
      unit: 'DAY',
      startOn: '2030-01-01',
      holidayRule: 'NONE',
      ...(body.recurrence as object | undefined),
    },
  }).then((r) => {
    const created = series(r, 201);
    toStop.push(created.id);
    return created;
  });
const occurrences = (id: string, q = '') =>
  call('get', `/task-series/${id}/occurrences?pageSize=100${q}`, people.ownerA).then((r) =>
    TaskOccurrencePage.parse(ok(r)),
  );
/** A job run as of noon UTC that day: the same calendar date in any US time zone. */
const runJob = (date: string, businessIds = [firms.a]) =>
  job.run({ now: new Date(`${date}T16:00:00Z`), businessIds });
const runJobAt = (instant: string) => job.run({ now: new Date(instant), businessIds: [firms.a] });
const tasksOf = (seriesId: string) =>
  inFirm('a', async (tx) => {
    const occ = await tx.taskOccurrence.findMany({
      where: { seriesId, taskId: { not: null } },
      select: { taskId: true },
    });
    return tx.task.findMany({
      where: { id: { in: occ.map((o) => o.taskId!) } },
      orderBy: { dueOn: 'asc' },
      include: { taskChecklistItems: true, taskReminders: true, assignees: true },
    });
  });

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: `Fake R55r ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r55r-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role, status] of [
    ['a', people.ownerA.id, 'OWNER', 'ACTIVE'],
    ['a', people.adminA.id, 'ADMIN', 'ACTIVE'],
    ['a', people.staffA.id, 'STAFF', 'ACTIVE'],
    ['a', people.staffA2.id, 'STAFF', 'ACTIVE'],
    ['a', people.formerA.id, 'ADMIN', 'ACTIVE'],
    ['b', people.ownerB.id, 'OWNER', 'ACTIVE'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status } }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
      select: { id: true },
    });
    const client = async (name: string, assignedUserId: string | null = null) =>
      (
        await tx.client.create({
          data: { businessId, displayName: `Series Client ${name} (fake)`, assignedUserId },
          select: { id: true },
        })
      ).id;
    clients.c1 = await client('c1', people.staffA.id);
    clients.c2 = await client('c2', people.staffA2.id);
    clients.c3 = await client('c3');
    engagements.e1 = (
      await tx.engagement.create({
        data: { businessId, clientId: clients.c1, serviceId: service.id, title: 'c1 (fake)' },
        select: { id: true },
      })
    ).id;
    await tx.clientAccount.create({
      data: {
        businessId,
        userId: people.clientA.id,
        email: people.clientA.email,
        clientId: clients.c1,
        status: 'ACTIVE',
      },
    });
  });
  await inFirm('b', async (tx) => {
    clients.cB = (
      await tx.client.create({
        data: { businessId: firms.b, displayName: 'Other Firm Client (fake)' },
        select: { id: true },
      })
    ).id;
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: process.env.TEST_LOG ?? 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  job = nest.get(TaskSeriesJob);
});

afterEach(async () => {
  for (const id of toStop.splice(0)) await call('post', `/task-series/${id}/stop`, people.ownerA);
});

afterAll(async () => {
  await app.close();
});

describe('task templates', () => {
  it('Owner and Admin make and change them; everyone with the view reads; names are unique', async () => {
    const type = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('Tpl type') }), 201),
    );
    const t = await mkTemplate({
      description: 'Do the thing',
      typeId: type.id,
      priority: 'HIGH',
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.staffA.id,
      dueOffsetDays: 5,
      clientVisibleDefault: true,
      checklist: [{ label: 'One', required: true }, { label: 'Two' }],
      reminders: [{ daysBefore: 2 }],
      recurrence: { unit: 'MONTH', startOn: '2030-01-05' },
    });
    expect(t).toMatchObject({
      priority: 'HIGH',
      assignmentRule: 'SPECIFIC_USER',
      assignedTo: { userId: people.staffA.id },
      dueOffsetDays: 5,
      type: { id: type.id },
      clientVisibleDefault: true,
      archivedAt: null,
    });
    expect(t.checklist).toEqual([
      { label: 'One', required: true },
      { label: 'Two', required: false },
    ]);
    expect(t.reminders[0]).toMatchObject({ daysBefore: 2, inApp: true });
    expect(t.recurrence).toMatchObject({ unit: 'MONTH', startOn: '2030-01-05' });

    expectError(
      await call('post', '/task-templates', people.adminA, { name: t.name.toUpperCase() }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', '/task-templates', people.staffA, { name: 'X' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', '/task-templates', people.clientA, { name: 'X' }),
      403,
      'FORBIDDEN',
    );
    const staff = template(await call('get', `/task-templates/${t.id}`, people.staffA));
    expect(staff.id).toBe(t.id);
    const listed = TaskTemplateList.parse(
      ok(await call('get', `/task-templates?search=${encodeURIComponent(t.name)}`, people.staffA)),
    );
    expect(listed.items.map((i) => i.id)).toEqual([t.id]);
  });

  it('refuses what cannot work', async () => {
    const bad = async (body: object, status = 400, code = 'VALIDATION_FAILED') =>
      expectError(
        await call('post', '/task-templates', people.ownerA, { name: mark('Bad'), ...body }),
        status,
        code,
      );
    await bad({ assignmentRule: 'SPECIFIC_USER' });
    await bad({ assignedUserId: people.staffA.id });
    await bad({ assignmentRule: 'CLIENT_TEAM', assignedUserId: people.staffA.id });
    await bad(
      { assignmentRule: 'SPECIFIC_USER', assignedUserId: people.ownerB.id },
      409,
      'NOT_A_MEMBER',
    );
    await bad({ typeId: randomUUID() });
    await bad({ serviceId: randomUUID() });
    await bad({ dueOffsetDays: 731 });
    await bad({ reminders: [{ daysBefore: 1 }, { daysBefore: 1 }] }, 400, 'INVALID_REMINDER');
    await bad({ checklist: Array.from({ length: 51 }, () => ({ label: 'x' })) });
    await bad({ name: '' });
    const archived = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('Old type') }), 201),
    );
    await call('post', `/task-types/${archived.id}/archive`, people.ownerA);
    await bad({ typeId: archived.id }, 409, 'TYPE_ARCHIVED');
  });

  it('changes with a version, duplicates, archives and restores', async () => {
    const t = await mkTemplate({ checklist: [{ label: 'Step' }] });
    const changed = template(
      await call('patch', `/task-templates/${t.id}`, people.adminA, {
        version: t.version,
        priority: 'LOW',
        description: null,
        recurrence: null,
      }),
    );
    expect(changed).toMatchObject({ priority: 'LOW', description: null, recurrence: null });
    expect(changed.checklist).toEqual(t.checklist);
    expectError(
      await call('patch', `/task-templates/${t.id}`, people.ownerA, {
        version: t.version,
        priority: 'HIGH',
      }),
      409,
      'SAVE_CONFLICT',
    );
    expectError(
      await call('patch', `/task-templates/${t.id}`, people.staffA, {
        version: changed.version,
        priority: 'HIGH',
      }),
      403,
      'FORBIDDEN',
    );
    // Moving off "specific person" drops the person.
    const spec = await mkTemplate({
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.staffA.id,
    });
    const open = template(
      await call('patch', `/task-templates/${spec.id}`, people.ownerA, {
        version: spec.version,
        assignmentRule: 'UNASSIGNED',
      }),
    );
    expect(open).toMatchObject({ assignmentRule: 'UNASSIGNED', assignedTo: null });

    const copy = template(
      await call('post', `/task-templates/${t.id}/duplicate`, people.ownerA),
      201,
    );
    expect(copy.name).toBe(`${t.name} (Copy)`);
    expect(copy.id).not.toBe(t.id);
    const archived = template(await call('post', `/task-templates/${t.id}/archive`, people.ownerA));
    expect(archived.archivedAt).not.toBeNull();
    const active = TaskTemplateList.parse(
      ok(await call('get', `/task-templates?search=${encodeURIComponent(t.name)}`, people.ownerA)),
    );
    expect(active.items.map((i) => i.id)).toEqual([copy.id]);
    const gone = TaskTemplateList.parse(
      ok(
        await call(
          'get',
          `/task-templates?status=archived&search=${encodeURIComponent(t.name)}`,
          people.ownerA,
        ),
      ),
    );
    expect(gone.items.map((i) => i.id)).toEqual([t.id]);
    expect(
      template(await call('post', `/task-templates/${t.id}/restore`, people.ownerA)).archivedAt,
    ).toBeNull();
  });

  it('starts a task as a snapshot; the request wins; an archived template is refused', async () => {
    const t = await mkTemplate({
      description: 'From the template',
      priority: 'HIGH',
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.adminA.id,
      dueOffsetDays: 3,
      clientVisibleDefault: true,
      checklist: [{ label: 'A', required: true }, { label: 'B' }],
      reminders: [{ daysBefore: 1 }],
    });
    const made = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: 'Started from a template',
          templateId: t.id,
        }),
        201,
      ),
    );
    expect(made).toMatchObject({
      details: 'From the template',
      priority: 'HIGH',
      assignedUserId: people.adminA.id,
      clientVisible: true,
      templateId: t.id,
    });
    expect(made.dueOn).not.toBeNull();
    expect(made.checklistItems.map((i) => [i.label, i.required])).toEqual([
      ['A', true],
      ['B', false],
    ]);
    expect(made.reminders.map((r) => r.daysBefore)).toEqual([1]);

    // The request's own fields win over the template's.
    const own = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: 'Own fields',
          templateId: t.id,
          priority: 'LOW',
          dueOn: '2031-02-02',
          checklist: [{ label: 'Only mine' }],
          assignedUserId: people.staffA.id,
        }),
        201,
      ),
    );
    expect(own).toMatchObject({
      priority: 'LOW',
      dueOn: '2031-02-02',
      assignedUserId: people.staffA.id,
    });
    expect(own.checklistItems.map((i) => i.label)).toEqual(['Only mine']);

    // A later edit of the template never reaches the task.
    await call('patch', `/task-templates/${t.id}`, people.ownerA, {
      version: t.version,
      priority: 'LOW',
      checklist: [],
    });
    const after = TaskDetail.parse(ok(await call('get', `/tasks/${made.id}`, people.ownerA)));
    expect(after.priority).toBe('HIGH');
    expect(after.checklistItems).toHaveLength(2);

    await call('post', `/task-templates/${t.id}/archive`, people.ownerA);
    expectError(
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: 'x',
        templateId: t.id,
      }),
      400,
      'VALIDATION_FAILED',
    );
    // CLIENT_TEAM: the client's own assignee.
    const team = await mkTemplate({ assignmentRule: 'CLIENT_TEAM' });
    const teamTask = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: 'Client team',
          templateId: team.id,
        }),
        201,
      ),
    );
    expect(teamTask.assignedUserId).toBe(people.staffA.id);
  });

  it('saves a task as a template (Owner and Admin)', async () => {
    const t = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: 'Source task',
          details: 'Source details',
          priority: 'HIGH',
          dueOn: '2031-05-10',
          assignedUserId: people.staffA.id,
          checklist: [{ label: 'Step', required: true }],
          reminders: [{ daysBefore: 4 }],
          clientVisible: true,
        }),
        201,
      ),
    );
    const name = mark('Saved');
    const saved = template(
      await call('post', `/tasks/${t.id}/save-as-template`, people.adminA, { name }),
      201,
    );
    expect(saved).toMatchObject({
      name,
      description: 'Source details',
      priority: 'HIGH',
      assignmentRule: 'SPECIFIC_USER',
      assignedTo: { userId: people.staffA.id },
      clientVisibleDefault: true,
    });
    expect(saved.checklist).toEqual([{ label: 'Step', required: true }]);
    expect(saved.reminders[0]?.daysBefore).toBe(4);
    expectError(
      await call('post', `/tasks/${t.id}/save-as-template`, people.ownerA, { name }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(
      await call('post', `/tasks/${t.id}/save-as-template`, people.staffA, { name: mark('x') }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('recurring series: preview and create', () => {
  it('previews the next dates for unsaved settings', async () => {
    const preview = SeriesPreview.parse(
      ok(
        await call('post', '/task-series/preview', people.staffA, {
          recurrence: {
            unit: 'WEEK',
            startOn: '2099-11-02',
            pattern: { weekdays: [1, 3] },
            endMode: 'AFTER_COUNT',
            endAfterCount: 3,
          },
          count: 6,
        }),
      ),
    );
    expect(preview.dates.map((d) => d.scheduledOn)).toEqual([
      '2099-11-02',
      '2099-11-04',
      '2099-11-09',
    ]);
    expect(preview.endsAfter).toBe(3);
    const monthly = SeriesPreview.parse(
      ok(
        await call('post', '/task-series/preview', people.ownerA, {
          recurrence: { unit: 'MONTH', startOn: '2099-01-31', holidayRule: 'NONE' },
          count: 3,
        }),
      ),
    );
    expect(monthly.dates.map((d) => d.dueOn)).toEqual(['2099-01-31', '2099-02-28', '2099-03-31']);
    expect(monthly.endsAfter).toBeNull();
    const weekend = SeriesPreview.parse(
      ok(
        await call('post', '/task-series/preview', people.ownerA, {
          recurrence: { unit: 'DAY', startOn: '2099-11-06', holidayRule: 'NEXT_BUSINESS_DAY' },
          count: 2,
        }),
      ),
    );
    // 2099-11-07 is a Saturday: due the Monday, its key unchanged.
    expect(weekend.dates[1]).toEqual({ scheduledOn: '2099-11-07', dueOn: '2099-11-09' });

    for (const recurrence of [
      { unit: 'MONTH', startOn: '2099-01-01', pattern: { weekdays: [1] } },
      { unit: 'WEEK', startOn: '2099-01-01', pattern: { monthly: 'DAY_OF_MONTH' } },
      { unit: 'WEEK', startOn: '2099-01-01', pattern: { nth: 2 } },
    ]) {
      expectError(
        await call('post', '/task-series/preview', people.ownerA, { recurrence }),
        400,
        'INVALID_RECURRENCE',
      );
    }
    expectError(
      await call('post', '/task-series/preview', people.ownerA, {
        recurrence: { unit: 'DAY', startOn: '2099-01-01', endMode: 'AFTER_COUNT' },
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('makes a series, with the occurrences ahead, and tells who may', async () => {
    const type = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('Series type') }), 201),
    );
    const s = await mkSeries({
      title: mark('Monthly close'),
      engagementId: engagements.e1,
      typeId: type.id,
      priority: 'HIGH',
      details: 'Close the books',
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.staffA.id,
      extraAssigneeIds: [people.adminA.id],
      leadDays: 5,
      dueTime: '17:00',
      clientVisible: true,
      checklist: [{ label: 'Reconcile', required: true }],
      reminders: [{ daysBefore: 2 }],
      recurrence: { unit: 'MONTH', startOn: '2099-03-31', holidayRule: 'NEXT_BUSINESS_DAY' },
    });
    expect(s).toMatchObject({
      status: 'ACTIVE',
      summary: 'Every month on day 31',
      priority: 'HIGH',
      assignmentRule: 'SPECIFIC_USER',
      assignedTo: { userId: people.staffA.id },
      type: { id: type.id },
      engagementId: engagements.e1,
      leadDays: 5,
      dueTime: '17:00',
      clientVisible: true,
      generatedCount: 0,
      client: { id: clients.c1 },
    });
    expect(s.extraAssignees.map((m) => m.userId)).toEqual([people.adminA.id]);
    expect(s.recurrence).toMatchObject({ unit: 'MONTH', startOn: '2099-03-31', endMode: 'NEVER' });
    expect(s.upcoming.map((d) => [d.scheduledOn, d.dueOn])).toEqual([
      ['2099-03-31', '2099-03-31'],
      ['2099-04-30', '2099-04-30'],
      ['2099-05-31', '2099-06-01'],
      ['2099-06-30', '2099-06-30'],
      ['2099-07-31', '2099-07-31'],
      ['2099-08-31', '2099-08-31'],
    ]);
    // Far-future series: nothing is within the horizon yet, and nothing is made.
    expect((await occurrences(s.id)).total).toBe(0);

    // Close by: scheduled ahead, then listed with the next date.
    const near = await mkSeries({ recurrence: { unit: 'DAY', startOn: '2030-01-01' } });
    expect(near.status).toBe('ACTIVE');
    await runJob('2030-01-03');
    const rows = await occurrences(near.id);
    expect(rows.total).toBeGreaterThan(100);
    const detail = series(await call('get', `/task-series/${near.id}`, people.staffA));
    expect(detail.nextDueOn).toBe('2030-01-04');
    expect(detail.upcoming).toHaveLength(6);

    const list = TaskSeriesPage.parse(
      ok(await call('get', `/task-series?search=${encodeURIComponent(s.title)}`, people.staffA)),
    );
    expect(list.items.map((i) => i.id)).toEqual([s.id]);

    expectError(
      await call('post', '/task-series', people.staffA, {
        clientId: clients.c1,
        title: 'x',
        recurrence: { unit: 'DAY', startOn: '2030-01-01' },
      }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', '/task-series', people.clientA, {
        clientId: clients.c1,
        title: 'x',
        recurrence: { unit: 'DAY', startOn: '2030-01-01' },
      }),
      403,
      'FORBIDDEN',
    );
    expect((await call('get', '/task-series', undefined)).status).toBe(401);
  });

  it('refuses what cannot work', async () => {
    const bad = async (body: object, status = 400, code = 'VALIDATION_FAILED') =>
      expectError(
        await call('post', '/task-series', people.ownerA, {
          clientId: clients.c1,
          title: 'Bad',
          recurrence: { unit: 'DAY', startOn: '2030-01-01' },
          ...body,
        }),
        status,
        code,
      );
    await bad({ assignmentRule: 'SPECIFIC_USER' });
    await bad({ assignedUserId: people.staffA.id, assignmentRule: 'CLIENT_TEAM' });
    await bad(
      { assignmentRule: 'SPECIFIC_USER', assignedUserId: people.ownerB.id },
      409,
      'NOT_A_MEMBER',
    );
    await bad({ extraAssigneeIds: [people.ownerB.id] }, 409, 'NOT_A_MEMBER');
    await bad({ notifyClient: true });
    await bad({ engagementId: randomUUID() });
    await bad({ typeId: randomUUID() });
    await bad({ clientId: randomUUID() }, 404, 'NOT_FOUND');
    await bad({ templateId: randomUUID() });
    await bad(
      { recurrence: { unit: 'MONTH', startOn: '2030-01-01', pattern: { weekdays: [1] } } },
      400,
      'INVALID_RECURRENCE',
    );
    await bad({ reminders: [{ daysBefore: 1 }, { daysBefore: 1 }] }, 400, 'INVALID_REMINDER');
    await bad({ businessId: firms.b });
    await bad({ recurrence: { unit: 'DAY', startOn: '0000-01-01' } });
  });
});

describe('the generation job', () => {
  it('uses the firm date at 23:59 and 00:01 in America/New_York, exactly once', async () => {
    const s = await mkSeries({
      title: mark('Midnight boundary'),
      recurrence: { unit: 'DAY', startOn: '2030-01-15' },
    });

    // Jan 15 23:59 EST and Jan 16 00:01 EST. Repeated runs are idempotent.
    await runJobAt('2030-01-16T04:59:00.000Z');
    await runJobAt('2030-01-16T04:59:00.000Z');
    expect((await tasksOf(s.id)).map((task) => task.dueOn?.toISOString().slice(0, 10))).toEqual([
      '2030-01-15',
    ]);

    await runJobAt('2030-01-16T05:01:00.000Z');
    await runJobAt('2030-01-16T05:01:00.000Z');
    expect((await tasksOf(s.id)).map((task) => task.dueOn?.toISOString().slice(0, 10))).toEqual([
      '2030-01-15',
      '2030-01-16',
    ]);
  });

  it('makes one task per due occurrence, a snapshot, and never twice', async () => {
    const s = await mkSeries({
      title: mark('Daily'),
      details: 'Snapshot details',
      priority: 'HIGH',
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.staffA.id,
      extraAssigneeIds: [people.adminA.id, people.formerA.id],
      checklist: [{ label: 'Step', required: true }],
      reminders: [{ daysBefore: 0 }],
      clientVisible: true,
      recurrence: { unit: 'DAY', startOn: '2030-02-01' },
    });
    const first = await runJob('2030-02-03');
    expect(first).toMatchObject({ skipped: false });
    let tasks = await tasksOf(s.id);
    // Daily series are made on their day: Feb 1, 2 and 3 have come (the start is in the past).
    expect(tasks.map((t) => t.dueOn?.toISOString().slice(0, 10))).toEqual(['2030-02-03']);
    expect(tasks[0]).toMatchObject({
      title: s.title,
      details: 'Snapshot details',
      priority: 'HIGH',
      assignedUserId: people.staffA.id,
      clientVisible: true,
      clientId: clients.c1,
      status: 'OPEN',
      allDay: true,
    });
    expect(tasks[0]?.taskChecklistItems.map((i) => [i.label, i.required])).toEqual([
      ['Step', true],
    ]);
    expect(tasks[0]?.taskReminders.map((r) => r.daysBefore)).toEqual([0]);
    expect(tasks[0]?.assignees.map((a) => a.userId).sort()).toEqual(
      [people.adminA.id, people.formerA.id].sort(),
    );

    // The same run again, and a run at once from two places, make nothing new.
    await runJob('2030-02-03');
    await Promise.all([runJob('2030-02-03'), runJob('2030-02-03')]);
    expect(await tasksOf(s.id)).toHaveLength(1);

    // Two days on: the two newer occurrences, each once.
    await runJob('2030-02-05');
    tasks = await tasksOf(s.id);
    expect(tasks.map((t) => t.dueOn?.toISOString().slice(0, 10))).toEqual([
      '2030-02-03',
      '2030-02-04',
      '2030-02-05',
    ]);
    const generated = await occurrences(s.id, '&state=GENERATED');
    expect(generated.items.map((o) => o.taskId).sort()).toEqual(tasks.map((t) => t.id).sort());
    expect(series(await call('get', `/task-series/${s.id}`, people.ownerA)).generatedCount).toBe(3);

    // The task is a normal task: it shows as recurring, with its series.
    const detail = TaskDetail.parse(ok(await call('get', `/tasks/${tasks[0]!.id}`, people.ownerA)));
    expect(detail).toMatchObject({ recurring: true, series: { id: s.id, title: s.title } });
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { entityId: s.id, action: 'task_series.occurrence_generated' },
      }),
    );
    expect(audit).toHaveLength(3);
    expect(audit[0]?.actorUserId).toBeNull();
    expect(JSON.stringify(audit.map((a) => a.metadata))).not.toContain('Snapshot details');
  });

  it('Next Occurrences leaves out a date already made (Bookkeeping Review 2, N05)', async () => {
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const s = await mkSeries({
      title: mark('Daily upcoming'),
      recurrence: { unit: 'DAY', startOn: day(-2) },
    });
    // A run as of today makes today's task; the series' preview then starts after it.
    await runJob(day(0));
    const made = await occurrences(s.id, '&state=GENERATED');
    expect(made.items.length).toBeGreaterThan(0);
    const detail = series(await call('get', `/task-series/${s.id}`, people.ownerA));
    const madeDates = new Set(made.items.map((o) => o.scheduledOn));
    expect(detail.upcoming.length).toBeGreaterThan(0);
    expect(detail.upcoming.some((u) => madeDates.has(u.scheduledOn))).toBe(false);
    expect(detail.upcoming).toHaveLength(6);
  });

  it('is the same however the occurrence is reached: two at once make one task', async () => {
    const s = await mkSeries({ recurrence: { unit: 'DAY', startOn: '2030-03-01' } });
    await runJob('2030-03-01');
    const [one] = (await occurrences(s.id, '&state=GENERATED')).items;
    // An occurrence made already is left alone, however it is called.
    const again = await Promise.all([
      job.generate(firms.a, one!.id, '2030-03-01'),
      job.generate(firms.a, one!.id, '2030-03-01'),
    ]);
    expect(again).toEqual(['IGNORED', 'IGNORED']);
    // One still waiting is made by exactly one of two callers.
    const [next] = (await occurrences(s.id, '&state=SCHEDULED')).items.slice(-1);
    const race = await Promise.all([
      job.generate(firms.a, next!.id, '2030-03-01'),
      job.generate(firms.a, next!.id, '2030-03-01'),
    ]);
    expect(race.filter((r) => r === 'GENERATED')).toHaveLength(1);
    expect(await tasksOf(s.id)).toHaveLength(2);
  });

  it('follows the lead time and the start of the period', async () => {
    const lead = await mkSeries({
      leadDays: 3,
      recurrence: { unit: 'MONTH', startOn: '2030-06-20' },
    });
    await runJob('2030-06-16');
    expect(await tasksOf(lead.id)).toHaveLength(0);
    await runJob('2030-06-17');
    expect((await tasksOf(lead.id)).map((t) => t.dueOn?.toISOString().slice(0, 10))).toEqual([
      '2030-06-20',
    ]);

    const period = await mkSeries({
      createAtPeriodStart: true,
      recurrence: { unit: 'MONTH', startOn: '2030-09-20' },
    });
    await runJob('2030-08-31');
    expect(await tasksOf(period.id)).toHaveLength(0);
    await runJob('2030-09-01');
    expect((await tasksOf(period.id)).map((t) => t.dueOn?.toISOString().slice(0, 10))).toEqual([
      '2030-09-20',
    ]);
  });

  it('puts a task nobody can take unassigned, and skips an archived client', async () => {
    // The person left: the task is made, unassigned.
    await inFirm('a', (tx) =>
      tx.membership.updateMany({
        where: { businessId: firms.a, userId: people.formerA.id },
        data: { status: 'DEACTIVATED' },
      }),
    );
    const left = await mkSeries({
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.adminA.id,
      recurrence: { unit: 'DAY', startOn: '2030-04-01' },
    });
    await inFirm('a', (tx) =>
      tx.membership.updateMany({
        where: { businessId: firms.a, userId: people.adminA.id },
        data: { status: 'DEACTIVATED' },
      }),
    );
    await runJob('2030-04-01');
    const [t] = await tasksOf(left.id);
    expect(t?.assignedUserId).toBeNull();
    await inFirm('a', (tx) =>
      tx.membership.updateMany({
        where: { businessId: firms.a, userId: people.adminA.id },
        data: { status: 'ACTIVE' },
      }),
    );

    // A Staff person without the client cannot take its tasks either.
    const wrong = await mkSeries({
      clientId: clients.c3,
      assignmentRule: 'SPECIFIC_USER',
      assignedUserId: people.staffA.id,
      recurrence: { unit: 'DAY', startOn: '2030-04-02' },
    });
    await runJob('2030-04-02');
    expect((await tasksOf(wrong.id))[0]?.assignedUserId).toBeNull();
    // Nor can any other role but Owner and Admin.
    const role = (value: 'STAFF' | 'TAX_PREPARER') =>
      inFirm('a', (tx) =>
        tx.membership.updateMany({
          where: { businessId: firms.a, userId: people.staffA.id },
          data: { role: value },
        }),
      );
    await role('TAX_PREPARER');
    await runJob('2030-04-03');
    await role('STAFF');
    const made = await tasksOf(wrong.id);
    expect(made.length).toBeGreaterThan(1);
    expect(made.every((t) => t.assignedUserId === null)).toBe(true);
    // CLIENT_TEAM goes to the client's own assignee.
    const team = await mkSeries({
      assignmentRule: 'CLIENT_TEAM',
      recurrence: { unit: 'DAY', startOn: '2030-04-03' },
    });
    await runJob('2030-04-03');
    expect((await tasksOf(team.id))[0]?.assignedUserId).toBe(people.staffA.id);

    // An archived client is skipped, with the reason on the occurrence.
    const c = await inFirm('a', (tx) =>
      tx.client.create({
        data: { businessId: firms.a, displayName: 'Archived series client (fake)' },
        select: { id: true },
      }),
    );
    const archived = await mkSeries({
      clientId: c.id,
      recurrence: { unit: 'DAY', startOn: '2030-05-01' },
    });
    await inFirm('a', (tx) =>
      tx.client.update({ where: { id: c.id }, data: { archivedAt: new Date() } }),
    );
    await runJob('2030-05-01');
    expect(await tasksOf(archived.id)).toHaveLength(0);
    const skipped = await occurrences(archived.id, '&state=SKIPPED');
    expect(skipped.items[0]?.skipReason).toMatch(/archived/i);
  });

  it('ends a series whose rule has no dates left', async () => {
    const s = await mkSeries({
      recurrence: { unit: 'DAY', startOn: '2030-07-01', endMode: 'AFTER_COUNT', endAfterCount: 2 },
    });
    await runJob('2030-07-01');
    expect((await tasksOf(s.id)).length).toBe(1);
    expect(series(await call('get', `/task-series/${s.id}`, people.ownerA)).status).toBe('ACTIVE');
    await runJob('2030-07-03');
    expect((await tasksOf(s.id)).length).toBe(2);
    const done = series(await call('get', `/task-series/${s.id}`, people.ownerA));
    expect(done.status).toBe('ENDED');
    expect(done.endedAt).not.toBeNull();
    expect((await occurrences(s.id)).total).toBe(2);
  });

  it('Tasks Review 3 R04: Completed lists the made tasks staff finished, apart from Made', async () => {
    const s = await mkSeries({
      title: mark('Completed filter'),
      recurrence: { unit: 'DAY', startOn: '2030-04-01' },
    });
    // One run a day: each makes that day's task.
    for (const day of ['2030-04-01', '2030-04-02', '2030-04-03']) await runJob(day);
    const made = await occurrences(s.id, '&state=GENERATED');
    expect(made.total).toBe(3);
    const finished = made.items[0]!;
    ok(await call('post', `/tasks/${finished.taskId}/complete`, people.ownerA));

    const completed = await occurrences(s.id, '&completed=true');
    expect(completed.items.map((o) => [o.taskId, o.state, o.task?.status])).toEqual([
      [finished.taskId, 'GENERATED', 'DONE'],
    ]);
    // Made stays every made one; Completed's opposite is the made ones still open.
    expect((await occurrences(s.id, '&state=GENERATED')).total).toBe(3);
    const open = await occurrences(s.id, '&completed=false');
    expect(open.total).toBe(2);
    expect(open.items.every((o) => o.state === 'GENERATED' && o.task?.status === 'OPEN')).toBe(
      true,
    );
    // Upcoming, Skipped and Failed stay as they were; with Completed, Upcoming lists none.
    expect((await occurrences(s.id, '&state=SCHEDULED')).total).toBeGreaterThan(0);
    expect((await occurrences(s.id, '&state=SCHEDULED&completed=true')).total).toBe(0);
    expectError(
      await call('get', `/task-series/${s.id}/occurrences?completed=maybe`, people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('a failed occurrence (Tasks Review Two T-D15)', () => {
  it('tells every Owner and Admin once, after the fifth try fails, and opens the series', async () => {
    const s = await mkSeries();
    const occ = await inFirm('a', (tx) =>
      tx.taskOccurrence.create({
        data: {
          businessId: firms.a,
          seriesId: s.id,
          scheduledOn: new Date('2030-01-01T00:00:00Z'),
          dueOn: new Date('2030-01-01T00:00:00Z'),
        },
        select: { id: true },
      }),
    );
    const fail = (
      job as unknown as { fail: (b: string, o: string, e: unknown) => Promise<void> }
    ).fail.bind(job);
    const bells = () =>
      inFirm('a', (tx) =>
        tx.notification.findMany({
          // Stored as the bell keeps every event: a hyphen as an underscore (storedType).
          where: { businessId: firms.a, type: 'task.series_failed', entityId: s.id },
          select: { recipientUserId: true, entityType: true },
        }),
      );
    for (let i = 0; i < 4; i++) await fail(firms.a, occ!.id, new TypeError('boom'));
    expect(await bells()).toEqual([]);
    expect((await occurrences(s.id)).items.find((o) => o.id === occ!.id)).toMatchObject({
      state: 'SCHEDULED',
      attempts: 4,
      failureCode: 'TypeError',
    });
    await fail(firms.a, occ!.id, new TypeError('boom'));
    await fail(firms.a, occ!.id, new TypeError('boom')); // already FAILED: nothing more
    const told = await bells();
    expect(told.map((b) => b.recipientUserId).sort()).toEqual(
      [people.ownerA.id, people.adminA.id].sort(),
    );
    expect(told.every((b) => b.entityType === 'task_series')).toBe(true);
    expect((await occurrences(s.id, '&state=FAILED')).items[0]).toMatchObject({
      id: occ!.id,
      attempts: 5,
    });
  });
});

describe('editing and controlling a series', () => {
  it('FUTURE changes the definition, not the tasks made; ENTIRE also the open ones', async () => {
    const s = await mkSeries({
      title: mark('Edit me'),
      priority: 'LOW',
      recurrence: { unit: 'DAY', startOn: '2030-08-01' },
    });
    await runJob('2030-08-02');
    await runJob('2030-08-03');
    const made = await tasksOf(s.id);
    const done = made[0]!;
    const open = made[1]!;
    await call('post', `/tasks/${done.id}/complete`, people.ownerA);

    const renamed = mark('Renamed');
    const future = series(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: s.version,
        title: renamed,
        priority: 'HIGH',
      }),
    );
    expect(future).toMatchObject({ title: renamed, priority: 'HIGH' });
    const unchanged = await tasksOf(s.id);
    expect(unchanged.map((t) => t.title)).toEqual([s.title, s.title]);
    await runJob('2030-08-04');
    expect((await tasksOf(s.id)).map((t) => t.title)).toEqual([s.title, s.title, renamed]);

    expectError(
      await call('patch', `/task-series/${s.id}`, people.adminA, {
        scope: 'FUTURE',
        version: s.version,
        title: 'Stale',
      }),
      409,
      'SAVE_CONFLICT',
    );

    const again = mark('Everywhere');
    series(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'ENTIRE',
        version: future.version,
        title: again,
        priority: 'MEDIUM',
      }),
    );
    const byId = new Map((await tasksOf(s.id)).map((t) => [t.id, t]));
    // The completed one is history; the open ones follow.
    expect(byId.get(done.id)).toMatchObject({ title: s.title, priority: 'LOW', status: 'DONE' });
    expect(byId.get(open.id)).toMatchObject({ title: again, priority: 'MEDIUM', status: 'OPEN' });
    expectError(
      await call('patch', `/task-series/${s.id}`, people.staffA, {
        scope: 'FUTURE',
        version: 'x',
        title: 'No',
      }),
      403,
      'FORBIDDEN',
    );
  });

  it('editing This occurrence changes only that task, not its series or other tasks', async () => {
    const s = await mkSeries({
      title: mark('Occurrence only'),
      recurrence: { unit: 'DAY', startOn: '2030-12-01' },
    });
    for (const date of ['2030-12-01', '2030-12-02', '2030-12-03']) await runJob(date);
    const before = await tasksOf(s.id);
    expect(before).toHaveLength(3);

    const target = before[1]!;
    const detail = TaskDetail.parse(ok(await call('get', `/tasks/${target.id}`, people.ownerA)));
    const changedTitle = mark('This occurrence only');
    const changed = TaskDetail.parse(
      ok(
        await call('patch', `/tasks/${target.id}`, people.ownerA, {
          version: detail.version,
          title: changedTitle,
        }),
      ),
    );
    expect(changed.title).toBe(changedTitle);

    expect((await tasksOf(s.id)).map((task) => task.title)).toEqual([
      s.title,
      changedTitle,
      s.title,
    ]);
    const unchangedSeries = series(await call('get', `/task-series/${s.id}`, people.ownerA));
    expect(unchangedSeries).toMatchObject({ title: s.title, version: s.version });

    await runJob('2030-12-04');
    expect((await tasksOf(s.id)).map((task) => task.title)).toEqual([
      s.title,
      changedTitle,
      s.title,
      s.title,
    ]);
  });

  it('a new recurrence replaces the occurrences not made, and keeps the made ones', async () => {
    const s = await mkSeries({ recurrence: { unit: 'DAY', startOn: '2030-09-01' } });
    await runJob('2030-09-02');
    const before = await occurrences(s.id, '&state=GENERATED');
    expect(before.total).toBe(1);
    const weekly = series(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: s.version,
        recurrence: { unit: 'WEEK', interval: 2 },
      }),
    );
    expect(weekly.summary).toBe('Every 2 weeks');
    expect(weekly.recurrence).toMatchObject({ unit: 'WEEK', interval: 2, startOn: '2030-09-01' });
    await runJob('2030-09-02');
    const scheduled = await occurrences(s.id, '&state=SCHEDULED');
    // Every other week from the start, none before today, a week of dates apart.
    const dates = scheduled.items.map((o) => o.scheduledOn).sort();
    expect(dates.length).toBeGreaterThan(5);
    for (let i = 1; i < dates.length; i++) {
      expect((Date.parse(dates[i]!) - Date.parse(dates[i - 1]!)) / 86_400_000).toBe(14);
    }
    expect((await occurrences(s.id, '&state=GENERATED')).total).toBe(1);
    expectError(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: weekly.version,
        recurrence: { pattern: { monthly: 'DAY_OF_MONTH' } },
      }),
      400,
      'INVALID_RECURRENCE',
    );
    expectError(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: weekly.version,
        recurrence: { endMode: 'ON_DATE' },
      }),
      400,
      'INVALID_RECURRENCE',
    );
  });

  it('pauses, resumes without a flood, skips, and stops', async () => {
    const s = await mkSeries({ recurrence: { unit: 'DAY', startOn: '2030-10-01' } });
    await runJob('2030-10-01');
    expect(await tasksOf(s.id)).toHaveLength(1);

    const paused = series(await call('post', `/task-series/${s.id}/pause`, people.ownerA));
    expect(paused).toMatchObject({ status: 'PAUSED' });
    expect(paused.pausedAt).not.toBeNull();
    expect(paused.upcoming).toEqual([]);
    expectError(
      await call('post', `/task-series/${s.id}/pause`, people.ownerA),
      409,
      'SERIES_NOT_ACTIVE',
    );
    await runJob('2030-10-05');
    expect(await tasksOf(s.id)).toHaveLength(1);

    // Occurrences that came due while it was paused (rows dated before today).
    await inFirm('a', (tx) =>
      tx.taskOccurrence.createMany({
        data: ['2026-10-01', '2026-10-02', '2026-10-03'].map((d) => ({
          businessId: firms.a,
          seriesId: s.id,
          scheduledOn: new Date(`${d}T00:00:00Z`),
          dueOn: new Date(`${d}T00:00:00Z`),
        })),
      }),
    );
    const resumed = series(await call('post', `/task-series/${s.id}/resume`, people.ownerA));
    expect(resumed.status).toBe('ACTIVE');
    expectError(
      await call('post', `/task-series/${s.id}/resume`, people.ownerA),
      409,
      'SERIES_NOT_ACTIVE',
    );
    // What came due while paused is skipped, not made all at once.
    const missed = await inFirm('a', (tx) =>
      tx.taskOccurrence.findMany({
        where: { seriesId: s.id, state: 'SKIPPED', skipReason: 'Missed while paused' },
        orderBy: { scheduledOn: 'asc' },
      }),
    );
    expect(missed.map((o) => o.scheduledOn.toISOString().slice(0, 10))).toEqual([
      '2026-10-01',
      '2026-10-02',
      '2026-10-03',
    ]);
    await runJob('2030-10-05');
    // The occurrences already scheduled in the window are made as they come due; the three that
    // came due before today were skipped.
    const dates = (await tasksOf(s.id)).map((t) => t.dueOn?.toISOString().slice(0, 10));
    expect(dates).toContain('2030-10-05');
    expect(dates.every((d) => d! >= '2030-10-01')).toBe(true);

    // Skip one occurrence; it is not made, and cannot be skipped twice.
    const [next] = (await occurrences(s.id, '&state=SCHEDULED')).items.slice(-1);
    const skipped = TaskOccurrence.parse(
      ok(
        await call('post', `/task-series/${s.id}/occurrences/${next!.id}/skip`, people.ownerA, {
          reason: 'Client on holiday',
        }),
      ),
    );
    expect(skipped).toMatchObject({ state: 'SKIPPED', skipReason: 'Client on holiday' });
    expectError(
      await call('post', `/task-series/${s.id}/occurrences/${next!.id}/skip`, people.ownerA, {}),
      409,
      'OCCURRENCE_CLOSED',
    );
    const made = (await occurrences(s.id, '&state=GENERATED')).items[0]!;
    // T-C03: a made occurrence carries its task and where it is now; a failed one says why.
    expect(made.task).toMatchObject({ id: made.taskId, status: 'OPEN' });
    ok(await call('post', `/tasks/${made.taskId}/complete`, people.ownerA, {}));
    const done = (await occurrences(s.id, '&state=GENERATED')).items.find((o) => o.id === made.id);
    expect(done?.task?.status).toBe('DONE');
    const [late] = (await occurrences(s.id, '&state=SCHEDULED')).items.slice(-1);
    await inFirm('a', (tx) =>
      tx.taskOccurrence.update({
        where: { id: late!.id },
        data: { state: 'FAILED', failureCode: 'PrismaClientKnownRequestError', attempts: 5 },
      }),
    );
    expect((await occurrences(s.id, '&state=FAILED')).items).toEqual([
      expect.objectContaining({
        id: late!.id,
        task: null,
        failureCode: 'PrismaClientKnownRequestError',
        attempts: 5,
      }),
    ]);
    expectError(
      await call('post', `/task-series/${s.id}/occurrences/${made.id}/skip`, people.ownerA, {}),
      409,
      'OCCURRENCE_CLOSED',
    );

    // "Delete future occurrences" needs confirming, keeps what was made, and the series stays active.
    expectError(
      await call('post', `/task-series/${s.id}/skip-future`, people.ownerA, {}),
      400,
      'VALIDATION_FAILED',
    );
    series(
      await call('post', `/task-series/${s.id}/skip-future`, people.ownerA, { confirm: true }),
    );
    expect((await occurrences(s.id, '&state=SCHEDULED')).total).toBe(0);
    expect(await tasksOf(s.id)).toHaveLength(2);

    const stopped = series(await call('post', `/task-series/${s.id}/stop`, people.ownerA));
    expect(stopped.status).toBe('ENDED');
    expect(series(await call('post', `/task-series/${s.id}/stop`, people.ownerA)).status).toBe(
      'ENDED',
    );
    expect(
      (
        await call('patch', `/task-series/${s.id}`, people.ownerA, {
          scope: 'FUTURE',
          version: stopped.version,
          title: 'No',
        })
      ).status,
    ).toBe(409);
    await runJob('2030-10-20');
    expect(await tasksOf(s.id)).toHaveLength(2);
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({ where: { entityId: s.id }, orderBy: { createdAt: 'asc' } }),
    );
    for (const action of [
      'task_series.created',
      'task_series.paused',
      'task_series.resumed',
      'task_series.occurrence_skipped',
      'task_series.future_skipped',
      'task_series.stopped',
    ]) {
      expect(audit.map((a) => a.action)).toContain(action);
    }
  });

  it('turns a task into the first occurrence of a series', async () => {
    const t = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: 'One-off, now monthly',
          dueOn: '2031-01-15',
          priority: 'HIGH',
          checklist: [{ label: 'Step' }],
          reminders: [{ daysBefore: 1 }],
          assignedUserId: people.staffA.id,
        }),
        201,
      ),
    );
    const s = series(
      await call('post', `/tasks/${t.id}/convert-to-recurring`, people.ownerA, {
        recurrence: { unit: 'MONTH' },
      }),
      201,
    );
    expect(s).toMatchObject({
      title: 'One-off, now monthly',
      priority: 'HIGH',
      generatedCount: 1,
      assignmentRule: 'SPECIFIC_USER',
      assignedTo: { userId: people.staffA.id },
      summary: 'Every month on day 15',
    });
    expect(s.recurrence.startOn).toBe('2031-01-15');
    expect(s.checklist).toEqual([{ label: 'Step', required: false }]);
    const linked = TaskDetail.parse(ok(await call('get', `/tasks/${t.id}`, people.ownerA)));
    expect(linked).toMatchObject({ recurring: true, series: { id: s.id } });

    expectError(
      await call('post', `/tasks/${t.id}/convert-to-recurring`, people.ownerA, {
        recurrence: { unit: 'MONTH' },
      }),
      400,
      'VALIDATION_FAILED',
    );
    const undated = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, { clientId: clients.c1, title: 'No date' }),
        201,
      ),
    );
    expectError(
      await call('post', `/tasks/${undated.id}/convert-to-recurring`, people.ownerA, {
        recurrence: { unit: 'MONTH' },
      }),
      400,
      'INVALID_RECURRENCE',
    );
    expectError(
      await call('post', `/tasks/${undated.id}/convert-to-recurring`, people.staffA, {
        recurrence: { unit: 'MONTH' },
      }),
      403,
      'FORBIDDEN',
    );
  });
});

// Octavia's Tasks review A3 (R1, Oct 24): Custom reminders on templates and series. A series is
// checked against its due time as a task is (every task made gets its reminders); a template
// keeps them, and a task or series made from it leaves out the ones that do not fit.
describe('Custom reminders on templates and series', () => {
  const shape = (r: {
    daysBefore: number;
    timeOfDay: string | null;
    amount: number | null;
    unit: string | null;
  }) => [r.daysBefore, r.timeOfDay, r.amount, r.unit];
  const refused = (res: Response, message: string) => {
    expectError(res, 400, 'INVALID_REMINDER');
    expect((res.body as { error: { message: string } }).error.message).toBe(message);
  };
  const NEEDS_TIME = 'A reminder in minutes or hours needs a due time';
  const SAME_MOMENT = 'Two reminders fire at the same time';

  it('a series needs a due time for them, and keeps it while it has them', async () => {
    const post = (body: object) =>
      call('post', '/task-series', people.ownerA, {
        clientId: clients.c1,
        title: mark('Custom series'),
        recurrence: { unit: 'DAY', startOn: '2030-01-01' },
        ...body,
      });
    refused(await post({ reminders: [{ amount: 2, unit: 'HOURS' }] }), NEEDS_TIME);
    refused(
      await post({
        dueTime: '09:00',
        reminders: [
          { amount: 60, unit: 'MINUTES' },
          { amount: 1, unit: 'HOURS' },
        ],
      }),
      SAME_MOMENT,
    );
    refused(
      await post({
        dueTime: '09:00',
        reminders: [
          { daysBefore: 1, timeOfDay: '09:00' },
          { amount: 24, unit: 'HOURS' },
        ],
      }),
      SAME_MOMENT,
    );
    refused(
      await post({ dueTime: '09:00', reminders: [{ daysBefore: 0, timeOfDay: '10:00' }] }),
      'A reminder cannot be after the due time',
    );

    const s = await mkSeries({
      dueTime: '09:00',
      reminders: [{ amount: 2, unit: 'HOURS', channels: ['EMAIL'] }, { daysBefore: 1 }],
      recurrence: { unit: 'MONTH', startOn: '2099-01-05' },
    });
    expect(s.reminders.map(shape)).toEqual([
      [0, null, 2, 'HOURS'],
      [1, null, null, null],
    ]);
    expect(s.reminders[0]).toMatchObject({ id: null, inApp: true, channels: ['EMAIL'] });
    const read = series(await call('get', `/task-series/${s.id}`, people.staffA));
    expect(read.reminders).toEqual(s.reminders);
    // Clearing the due time while it keeps them is refused, unless the request replaces them.
    refused(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: s.version,
        dueTime: null,
      }),
      NEEDS_TIME,
    );
    // Moving the due time is checked against them too.
    const moved = series(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: s.version,
        dueTime: '11:00',
      }),
    );
    expect(moved.dueTime).toBe('11:00');
    const cleared = series(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: moved.version,
        dueTime: null,
        reminders: [{ daysBefore: 1 }],
      }),
    );
    expect(cleared.dueTime).toBeNull();
    expect(cleared.reminders.map(shape)).toEqual([[1, null, null, null]]);
  });

  it('the job gives every task the series’ Custom reminders', async () => {
    const s = await mkSeries({
      dueTime: '10:00',
      reminders: [{ amount: 90, unit: 'MINUTES', channels: ['EMAIL'] }, { daysBefore: 0 }],
      recurrence: { unit: 'DAY', startOn: '2030-05-01' },
    });
    await runJob('2030-05-02');
    const [made] = await tasksOf(s.id);
    expect(made).toMatchObject({ allDay: false });
    const task = TaskDetail.parse(ok(await call('get', `/tasks/${made!.id}`, people.ownerA)));
    expect(task.dueTime).toBe('10:00');
    expect(task.reminders.map(shape)).toEqual([
      [0, null, 90, 'MINUTES'],
      [0, null, null, null],
    ]);
    expect(task.reminders[0]?.channels).toEqual(['EMAIL']);
  });

  it('the job leaves them out of a series with no due time (as an older API could save it)', async () => {
    const s = await mkSeries({
      dueTime: '10:00',
      reminders: [{ amount: 30, unit: 'MINUTES' }, { daysBefore: 1 }],
      recurrence: { unit: 'DAY', startOn: '2030-06-01' },
    });
    await inFirm('a', (tx) =>
      tx.taskSeries.update({ where: { id: s.id }, data: { dueTime: null } }),
    );
    await runJob('2030-06-02');
    const [made] = await tasksOf(s.id);
    expect(made).toMatchObject({ allDay: true, dueTime: null });
    expect(made?.taskReminders.map((r) => [r.daysBefore, r.minutesBefore, r.unit])).toEqual([
      [1, null, null],
    ]);
  });

  it('the job leaves out the reminders a task would refuse, so the task can still be changed', async () => {
    const s = await mkSeries({
      dueTime: '09:00',
      reminders: [{ daysBefore: 1 }],
      recurrence: { unit: 'DAY', startOn: '2030-07-01' },
    });
    // As a series saved before its reminders were checked, or changed by an older API, can keep
    // them: one after the due time, and two that fire at one moment (a day before at 09:00 and
    // 1 DAYS, on a task due at 09:00).
    await inFirm('a', (tx) =>
      tx.taskSeries.update({
        where: { id: s.id },
        data: {
          reminders: [
            { daysBefore: 0, timeOfDay: '17:00', inApp: true, channels: [] },
            { daysBefore: 1, timeOfDay: '09:00', inApp: true, channels: ['EMAIL'] },
            { daysBefore: 1, minutesBefore: 1_440, unit: 'DAYS', inApp: true, channels: [] },
            { daysBefore: 0, minutesBefore: 120, unit: 'HOURS', inApp: true, channels: [] },
          ],
        },
      }),
    );
    await runJob('2030-07-02');
    const [made] = await tasksOf(s.id);
    const task = TaskDetail.parse(ok(await call('get', `/tasks/${made!.id}`, people.ownerA)));
    expect(task.reminders.map(shape)).toEqual([
      [1, '09:00', null, null],
      [0, null, 2, 'HOURS'],
    ]);
    expect(task.reminders[0]?.channels).toEqual(['EMAIL']);
    // A change that does not resend the reminders, on its own or in bulk.
    const renamed = TaskDetail.parse(
      ok(
        await call('patch', `/tasks/${task.id}`, people.ownerA, {
          version: task.version,
          title: mark('Renamed occurrence'),
        }),
      ),
    );
    expect(renamed.reminders).toEqual(task.reminders);
    expect(
      ok(
        await call('post', '/tasks/bulk', people.ownerA, {
          action: 'SET_PRIORITY',
          ids: [task.id],
          priority: 'HIGH',
        }),
      ),
    ).toEqual({ updated: 1, skipped: [] });
  });

  it('turning a task into a series keeps its Custom reminders', async () => {
    const t = TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: mark('Timed one-off'),
          dueOn: '2031-03-10',
          dueTime: '11:15',
          reminders: [
            { amount: 3, unit: 'HOURS' },
            { daysBefore: 2, timeOfDay: '08:00' },
          ],
        }),
        201,
      ),
    );
    const s = series(
      await call('post', `/tasks/${t.id}/convert-to-recurring`, people.ownerA, {
        recurrence: { unit: 'MONTH' },
      }),
      201,
    );
    toStop.push(s.id);
    expect(s.dueTime).toBe('11:15');
    expect(s.reminders.map(shape)).toEqual([
      [2, '08:00', null, null],
      [0, null, 3, 'HOURS'],
    ]);
  });

  it('carries the tax plan and the custom note into the series and each task it makes (Tasks Review 3 R03)', async () => {
    const plan = await inFirm('a', (tx) =>
      tx.taxPlan.create({
        data: {
          businessId: firms.a,
          clientId: clients.c1,
          name: mark('Series plan'),
          planYear: 2031,
          status: 'IN_PROGRESS',
        },
        select: { id: true, name: true },
      }),
    );
    const task = async (body: object) =>
      TaskDetail.parse(
        ok(
          await call('post', '/tasks', people.ownerA, {
            clientId: clients.c1,
            title: mark('Related one-off'),
            dueOn: '2031-04-10',
            ...body,
          }),
          201,
        ),
      );
    const convert = async (id: string) =>
      series(
        await call('post', `/tasks/${id}/convert-to-recurring`, people.ownerA, {
          recurrence: { unit: 'MONTH' },
        }),
        201,
      );
    const withPlan = await convert((await task({ taxPlanId: plan.id })).id);
    const withNote = await convert((await task({ relatedText: 'Quarterly estimate letter' })).id);
    toStop.push(withPlan.id, withNote.id);
    expect(withPlan).toMatchObject({ taxPlan: plan, relatedText: null });
    expect(withNote).toMatchObject({ taxPlan: null, relatedText: 'Quarterly estimate letter' });

    // The next month's task starts with them.
    await runJob('2031-05-10');
    expect((await tasksOf(withPlan.id)).map((t) => [t.taxPlanId, t.relatedText])).toEqual([
      [plan.id, null],
      [plan.id, null],
    ]);
    expect((await tasksOf(withNote.id)).map((t) => [t.taxPlanId, t.relatedText])).toEqual([
      [null, 'Quarterly estimate letter'],
      [null, 'Quarterly estimate letter'],
    ]);

    // A closed plan is never given to a new task, as a task refuses one; the task is still made.
    await inFirm('a', (tx) =>
      tx.taxPlan.update({ where: { id: plan.id }, data: { status: 'CLOSED' } }),
    );
    await runJob('2031-06-10');
    const made = await tasksOf(withPlan.id);
    expect(made).toHaveLength(3);
    expect(made[2]).toMatchObject({ taxPlanId: null, title: withPlan.title });

    // A service chosen for the series replaces the note: an engagement or a note, never both.
    const edited = series(
      await call('patch', `/task-series/${withNote.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: withNote.version,
        engagementId: engagements.e1,
      }),
    );
    expect(edited).toMatchObject({ engagementId: engagements.e1, relatedText: null });
  });

  it('a template keeps them; a series from it leaves out the ones that do not fit', async () => {
    const tpl = await mkTemplate({
      reminders: [{ amount: 2, unit: 'HOURS' }, { daysBefore: 1 }, { amount: 1, unit: 'DAYS' }],
    });
    expect(tpl.reminders.map(shape)).toEqual([
      [0, null, 2, 'HOURS'],
      [1, null, null, null],
      [1, null, 1, 'DAYS'],
    ]);
    const copy = template(
      await call('post', `/task-templates/${tpl.id}/duplicate`, people.ownerA),
      201,
    );
    expect(copy.reminders).toEqual(tpl.reminders);
    // A template has no due time: only the same rule twice is refused.
    expectError(
      await call('post', '/task-templates', people.ownerA, {
        name: mark('Twice'),
        reminders: [
          { amount: 60, unit: 'MINUTES' },
          { amount: 1, unit: 'HOURS' },
        ],
      }),
      400,
      'INVALID_REMINDER',
    );
    const noTime = await mkSeries({ templateId: tpl.id });
    expect(noTime.reminders.map(shape)).toEqual([[1, null, null, null]]);
    const withTime = await mkSeries({ templateId: tpl.id, dueTime: '09:00' });
    expect(withTime.reminders.map(shape)).toEqual([
      [0, null, 2, 'HOURS'],
      [1, null, null, null],
      [1, null, 1, 'DAYS'],
    ]);
  });

  it('firm B never reads or changes firm A’s series reminders', async () => {
    const s = await mkSeries({
      dueTime: '09:00',
      reminders: [{ amount: 45, unit: 'MINUTES' }],
      recurrence: { unit: 'MONTH', startOn: '2099-02-01' },
    });
    expectError(
      await call('get', `/task-series/${s.id}`, people.ownerB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call(
        'patch',
        `/task-series/${s.id}`,
        people.ownerB,
        { scope: 'FUTURE', version: s.version, dueTime: null, reminders: [] },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    const kept = series(await call('get', `/task-series/${s.id}`, people.ownerA));
    expect(kept.reminders.map(shape)).toEqual([[0, null, 45, 'MINUTES']]);
    expect(kept.version).toBe(s.version);
  });
});

// R1 (Oct 24): Set Up Recurring Task and Convert to Recurring are retry-safe by the screen's
// idempotency key (contract: work.ts IdempotencyKey): a retry returns the first series, whose
// occurrences are made once; any other use of the key is 409. Two conversions of one task at once
// answer 400 for the second, never 500.
describe('idempotency keys', () => {
  /** Firm A's series with this key (read as the owner role, so by firm). */
  const keyed = (key: string) =>
    inFirm('a', (tx) =>
      tx.taskSeries.findMany({
        where: { businessId: firms.a, idempotencyKey: key },
        select: { id: true, idempotencyScope: true },
      }),
    );
  const audits = (id: string) =>
    inFirm('a', (tx) =>
      tx.auditLog.count({ where: { entityId: id, action: 'task_series.created' } }),
    );
  const dated = async () =>
    TaskDetail.parse(
      ok(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: mark('To convert'),
          dueOn: '2031-02-10',
        }),
        201,
      ),
    );
  const convert = (taskId: string, body: object, who: Who = people.ownerA) =>
    call('post', `/tasks/${taskId}/convert-to-recurring`, who, {
      recurrence: { unit: 'MONTH' },
      ...body,
    });
  const seriesTitled = (title: string) =>
    inFirm('a', (tx) => tx.taskSeries.count({ where: { businessId: firms.a, title } }));

  it('Set Up Recurring twice with one key, one after the other or at once, makes one series', async () => {
    const key = randomUUID();
    const first = await mkSeries({ title: mark('Keyed series'), idempotencyKey: key });
    // A changed body gets the first series as it is.
    const again = await mkSeries({ title: mark('Changed'), priority: 'HIGH', idempotencyKey: key });
    expect(again).toEqual(first);
    expect(await keyed(key)).toEqual([{ id: first.id, idempotencyScope: 'series' }]);
    expect(await audits(first.id)).toBe(1);

    // Weekly from soon, so the occurrences ahead are made at once.
    const body = {
      clientId: clients.c1,
      title: mark('At once'),
      recurrence: { unit: 'WEEK', startOn: '2026-11-02', holidayRule: 'NONE' },
      idempotencyKey: randomUUID(),
    };
    const answers = await Promise.all(
      [1, 2, 3].map(() => call('post', '/task-series', people.ownerA, body)),
    );
    const ids = answers.map((r) => series(r, 201).id);
    const [id] = ids as [string];
    toStop.push(id);
    expect(new Set(ids).size).toBe(1);
    expect((await keyed(body.idempotencyKey)).map((s) => s.id)).toEqual([id]);
    expect(await audits(id)).toBe(1);
    // One series, so one set of occurrences.
    expect(await seriesTitled(body.title)).toBe(1);
    const dates = (await occurrences(id)).items.map((o) => o.scheduledOn);
    expect(dates.length).toBeGreaterThan(0);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it('another member or another route is 409; a series change takes no key (400)', async () => {
    const key = randomUUID();
    const s = await mkSeries({ idempotencyKey: key });
    for (const res of [
      await call('post', '/task-series', people.adminA, {
        clientId: clients.c1,
        title: mark('Theirs'),
        recurrence: { unit: 'MONTH', startOn: '2030-01-01' },
        idempotencyKey: key,
      }),
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: mark('A task'),
        idempotencyKey: key,
      }),
      await convert((await dated()).id, { idempotencyKey: key }),
    ]) {
      expectError(res, 409, 'IDEMPOTENCY_KEY_REUSED');
      expect(JSON.stringify(res.body)).not.toContain(s.id);
    }
    expect(await keyed(key)).toHaveLength(1);
    expectError(
      await call('patch', `/task-series/${s.id}`, people.ownerA, {
        scope: 'FUTURE',
        version: s.version,
        title: 'Renamed',
        idempotencyKey: randomUUID(),
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('one key on Create Task and Set Up Recurring at once: one record, and 409 for the other', async () => {
    // The two tables' unique indexes never meet: the lock on the firm's key makes the second
    // wait for the first and then find its record.
    for (let i = 0; i < 3; i += 1) {
      const key = randomUUID();
      const title = mark('One key, two routes');
      const answers = await Promise.all([
        call('post', '/tasks', people.ownerA, { clientId: clients.c1, title, idempotencyKey: key }),
        call('post', '/task-series', people.ownerA, {
          clientId: clients.c1,
          title,
          recurrence: { unit: 'MONTH', startOn: '2030-01-01' },
          idempotencyKey: key,
        }),
      ]);
      const [task, plan] = answers;
      expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
      expectError(task.status === 409 ? task : plan, 409, 'IDEMPOTENCY_KEY_REUSED');
      if (plan.status === 201) toStop.push(series(plan, 201).id);
      const tasks = await inFirm('a', (tx) =>
        tx.task.count({ where: { businessId: firms.a, idempotencyKey: key } }),
      );
      expect(tasks + (await keyed(key)).length).toBe(1);
    }
  });

  it('T-C11: Convert carries the task checklist to every occurrence, unless told not to', async () => {
    const withSteps = async () =>
      TaskDetail.parse(
        ok(
          await call('post', '/tasks', people.ownerA, {
            clientId: clients.c1,
            title: mark('Steps to convert'),
            dueOn: '2031-03-10',
            checklist: [{ label: 'Collect receipts', required: true }, { label: 'Reconcile' }],
          }),
          201,
        ),
      );
    const kept = series(await convert((await withSteps()).id, {}), 201);
    toStop.push(kept.id);
    expect(kept.checklist).toEqual([
      { label: 'Collect receipts', required: true },
      { label: 'Reconcile', required: false },
    ]);
    const bare = series(await convert((await withSteps()).id, { applyChecklist: false }), 201);
    toStop.push(bare.id);
    expect(bare.checklist).toEqual([]);
  });

  it('Convert twice with one key returns the same series; the key on another task is 409', async () => {
    const t = await dated();
    const key = randomUUID();
    const s = series(await convert(t.id, { idempotencyKey: key }), 201);
    toStop.push(s.id);
    // The retry's body changed and the URL's id is in upper case: still the first series.
    const again = series(
      await convert(t.id.toUpperCase(), { recurrence: { unit: 'WEEK' }, idempotencyKey: key }),
      201,
    );
    expect(again).toEqual(s);
    expect(await keyed(key)).toEqual([{ id: s.id, idempotencyScope: `convert:${t.id}` }]);
    expect(await audits(s.id)).toBe(1);
    // Without the key, the task is already recurring: 400, as before.
    expectError(await convert(t.id, {}), 400, 'VALIDATION_FAILED');
    // The key on another task, or by another member: 409, and nothing changes.
    const other = await dated();
    expectError(await convert(other.id, { idempotencyKey: key }), 409, 'IDEMPOTENCY_KEY_REUSED');
    expectError(
      await convert(t.id, { idempotencyKey: key }, people.adminA),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    const untouched = TaskDetail.parse(ok(await call('get', `/tasks/${other.id}`, people.ownerA)));
    expect(untouched.series).toBeNull();
  });

  it('two conversions of one task at once: one series with one key; without, 201 and 400, never 500', async () => {
    const t = await dated();
    const key = randomUUID();
    const both = await Promise.all([1, 2].map(() => convert(t.id, { idempotencyKey: key })));
    const [one, two] = both.map((r) => series(r, 201).id) as [string, string];
    toStop.push(one);
    expect(two).toBe(one);
    expect(await seriesTitled(t.title)).toBe(1);

    const u = await dated();
    const race = await Promise.all([1, 2].map(() => convert(u.id, {})));
    expect(race.map((r) => r.status).sort()).toEqual([201, 400]);
    expectError(
      race.find((r) => r.status === 400)!,
      400,
      'VALIDATION_FAILED',
    );
    toStop.push(
      series(
        race.find((r) => r.status === 201)!,
        201,
      ).id,
    );
    expect(await seriesTitled(u.title)).toBe(1);
  });

  it('firm B with firm A’s key makes its own series', async () => {
    const key = randomUUID();
    const a = await mkSeries({ idempotencyKey: key });
    const body = {
      clientId: clients.cB,
      title: mark('Firm B series'),
      recurrence: { unit: 'MONTH', startOn: '2030-01-01' },
      idempotencyKey: key,
    };
    const b = series(await call('post', '/task-series', people.ownerB, body, 'b'), 201);
    expect(b.id).not.toBe(a.id);
    expect(b.client.id).toBe(clients.cB);
    expect(series(await call('post', '/task-series', people.ownerB, body, 'b'), 201).id).toBe(b.id);
    expect((await keyed(key)).map((s) => s.id)).toEqual([a.id]);
    series(await call('post', `/task-series/${b.id}/stop`, people.ownerB, undefined, 'b'));
  });
});

describe('who reaches which series', () => {
  it('Staff read only their assigned clients’ series', async () => {
    const mine = await mkSeries({ clientId: clients.c1, title: mark('Staff mine') });
    const theirs = await mkSeries({ clientId: clients.c2, title: mark('Staff theirs') });
    expect(series(await call('get', `/task-series/${mine.id}`, people.staffA)).id).toBe(mine.id);
    expectError(await call('get', `/task-series/${theirs.id}`, people.staffA), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/task-series/${theirs.id}/occurrences`, people.staffA),
      404,
      'NOT_FOUND',
    );
    const seen = TaskSeriesPage.parse(
      ok(await call('get', '/task-series?search=Staff&pageSize=100', people.staffA)),
    );
    expect(seen.items.map((i) => i.id)).toContain(mine.id);
    expect(seen.items.map((i) => i.id)).not.toContain(theirs.id);
    expectError(await call('get', '/task-series', people.clientA), 403, 'FORBIDDEN');
  });
});

describe('firm B against firm A', () => {
  it('never reads or changes firm A’s templates and series', async () => {
    const t = await mkTemplate();
    const s = await mkSeries();
    const [occ] = (await occurrences(s.id)).items;
    const asB = (method: Method, path: string, body?: object) =>
      call(method, path, people.ownerB, body, 'b');
    for (const [method, path, body] of [
      ['get', `/task-templates/${t.id}`],
      ['patch', `/task-templates/${t.id}`, { version: t.version, priority: 'LOW' }],
      ['post', `/task-templates/${t.id}/duplicate`],
      ['post', `/task-templates/${t.id}/archive`],
      ['post', `/task-templates/${t.id}/restore`],
      ['get', `/task-series/${s.id}`],
      ['get', `/task-series/${s.id}/occurrences`],
      ['patch', `/task-series/${s.id}`, { scope: 'FUTURE', version: s.version, title: 'Taken' }],
      ['post', `/task-series/${s.id}/pause`],
      ['post', `/task-series/${s.id}/resume`],
      ['post', `/task-series/${s.id}/stop`],
      ['post', `/task-series/${s.id}/skip-future`, { confirm: true }],
      ['post', `/task-series/${s.id}/occurrences/${occ?.id ?? randomUUID()}/skip`, {}],
    ] as const) {
      const res = await asB(method, path, body);
      expect([res.status, codeOf(res), method, path].join(' ')).toBe(
        [404, 'NOT_FOUND', method, path].join(' '),
      );
    }
    // Firm A's client, template and ids in firm B's bodies are refused.
    expectError(
      await asB('post', '/task-series', {
        clientId: clients.c1,
        title: 'Into A',
        recurrence: { unit: 'DAY', startOn: '2030-01-01' },
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await asB('post', '/task-series', {
        clientId: clients.cB,
        title: 'x',
        templateId: t.id,
        recurrence: { unit: 'DAY', startOn: '2030-01-01' },
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await asB('post', '/tasks', { clientId: clients.cB, title: 'x', templateId: t.id }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await asB('post', `/tasks/${randomUUID()}/convert-to-recurring`, {
        recurrence: { unit: 'DAY' },
      }),
      404,
      'NOT_FOUND',
    );
    const lists = [
      TaskTemplateList.parse(ok(await asB('get', '/task-templates?status=all'))).items.map(
        (i) => i.id,
      ),
      TaskSeriesPage.parse(ok(await asB('get', '/task-series?pageSize=100'))).items.map(
        (i) => i.id,
      ),
    ];
    expect(lists[0]).not.toContain(t.id);
    expect(lists[1]).not.toContain(s.id);

    // The job runs per firm: asked for firm B it makes nothing of firm A's.
    const before = (await occurrences(s.id)).total;
    await job.run({ now: new Date('2030-12-01T16:00:00Z'), businessIds: [firms.b] });
    expect((await occurrences(s.id)).total).toBe(before);
    expect(await tasksOf(s.id)).toHaveLength(0);
  });
});
