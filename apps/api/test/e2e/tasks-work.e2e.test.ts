// End-to-end: R55, the Tasks module (contract in packages/types/src/tasks/work.ts): task types,
// the rich create and change (type, priority, stage, dates and time, visibility, notes,
// collaborators, checklist, reminders, prerequisite, attachments), the row actions and bulk
// actions, the overview with its KPIs and calendar. Staff reach only their assigned clients'
// tasks; firm B never reads, changes, attaches to or depends on firm A's. Every change is audited
// with ids and field names, never text.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { z } from 'zod';
import {
  BulkTaskResult,
  OkResponse,
  TaskAttachment,
  TaskCalendar,
  TaskDetail as DetailShape,
  TaskOverviewPage,
  TaskSummary,
  TaskTemplate,
  TaskType,
  TaskTypeList,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

// Strict, so a leaked field (businessId, an internal id) fails.
const TaskDetail = z.strictObject(DetailShape.shape);
type TaskDetail = z.infer<typeof TaskDetail>;

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55t-${key}-${run}@r55.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  staffA2: person('staff-a2'),
  staffA3: person('staff-a3'),
  staffTwin: person('staff-twin'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
  ownerC: person('owner-c'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b' | 'c', string>;
/** c1 is staffA's, c2 is staffA2's, c3 is nobody's; cB is firm B's; cC is firm C's. */
const clients = {} as Record<'c1' | 'c2' | 'c3' | 'cB' | 'cC', string>;
const engagements = {} as Record<'e1' | 'e2', string>;
/** Two firm-A services. Their names are unique per firm, so a same-name swap cannot exist. */
const services = {} as Record<'bookkeeping' | 'second', string>;
/** Documents of firm A: c1's file, c1's internal file, c2's file. */
const docs = {} as Record<'c1' | 'c1Internal' | 'c2', string>;
let docB = '';

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.53.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
const inFirm = <T>(firm: 'a' | 'b' | 'c', work: Parameters<typeof runInScope<T>>[2]) =>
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
  firm: 'a' | 'b' | 'c' = 'a',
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

const detail = (res: Response, status = 200): TaskDetail => TaskDetail.parse(ok(res, status));
const create = (body: object, who: Who = people.ownerA, firm: 'a' | 'b' | 'c' = 'a') =>
  call('post', '/tasks', who, body, firm).then((r) => detail(r, 201));
/**
 * Bookkeeping Review 3: a new task cannot be due before today, so a test that needs an overdue
 * task makes it, then moves its due day back in the database.
 */
const backdate = (id: string, day: string, firm: 'a' | 'b' | 'c' = 'a') =>
  inFirm(firm, (tx) => tx.task.updateMany({ where: { id }, data: { dueOn: new Date(day) } }));
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const get = (id: string, who: Who = people.ownerA) =>
  call('get', `/tasks/${id}`, who).then((r) => detail(r));
const patch = (id: string, body: object, who: Who = people.ownerA) =>
  call('patch', `/tasks/${id}`, who, body).then((r) => detail(r));
const act = (id: string, action: string, who: Who = people.ownerA, body?: object) =>
  call('post', `/tasks/${id}/${action}`, who, body);
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
          email: p.email,
          name: key === 'staffTwin' ? 'Fake R55t staffA' : `Fake R55t ${key}`,
        },
      });
    }
    for (const key of ['a', 'b', 'c'] as const) {
      const slug = `r55t-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  const members = [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.adminA.id, 'ADMIN'],
    ['a', people.staffA.id, 'STAFF'],
    ['a', people.staffA2.id, 'STAFF'],
    ['a', people.staffA3.id, 'STAFF'],
    ['a', people.staffTwin.id, 'STAFF'],
    ['b', people.ownerB.id, 'OWNER'],
    ['c', people.ownerC.id, 'OWNER'],
  ] as const;
  for (const [firm, userId, role] of members) {
    await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId, role, status: 'ACTIVE' },
      }),
    );
  }
  type Tx = Parameters<Parameters<typeof inFirm>[1]>[0];
  const service = async (tx: Tx, businessId: string) =>
    (
      await tx.service.create({
        data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
        select: { id: true },
      })
    ).id;
  const client = async (
    tx: Tx,
    firm: 'a' | 'b' | 'c',
    serviceId: string,
    name: string,
    assignedUserId: string | null = null,
  ) => {
    const businessId = firms[firm];
    const c = await tx.client.create({
      data: { businessId, displayName: `Task Client ${name} (fake)`, assignedUserId },
      select: { id: true },
    });
    const e = await tx.engagement.create({
      data: { businessId, clientId: c.id, serviceId, title: `${name} (fake)` },
      select: { id: true },
    });
    return { client: c.id, engagement: e.id };
  };
  const doc = async (
    tx: Tx,
    firm: 'a' | 'b' | 'c',
    owner: { client: string; engagement: string },
    direction: 'CLIENT_TO_FIRM' | 'INTERNAL',
  ) =>
    (
      await tx.document.create({
        data: {
          businessId: firms[firm],
          clientId: owner.client,
          engagementId: owner.engagement,
          direction,
          fileName: 'fake.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: 'a'.repeat(64),
          s3Key: `tenant/${firms[firm]}/r55/${randomUUID()}`,
        },
        select: { id: true },
      })
    ).id;

  await inFirm('a', async (tx) => {
    const svc = await service(tx, firms.a);
    services.bookkeeping = svc;
    services.second = (
      await tx.service.create({
        data: { businessId: firms.a, kind: 'OTHER', name: `Other service ${run}` },
        select: { id: true },
      })
    ).id;
    const c1 = await client(tx, 'a', svc, 'c1', people.staffA.id);
    const c2 = await client(tx, 'a', svc, 'c2', people.staffA2.id);
    const c3 = await client(tx, 'a', svc, 'c3');
    clients.c1 = c1.client;
    clients.c2 = c2.client;
    clients.c3 = c3.client;
    engagements.e1 = c1.engagement;
    engagements.e2 = c2.engagement;
    docs.c1 = await doc(tx, 'a', c1, 'CLIENT_TO_FIRM');
    docs.c1Internal = await doc(tx, 'a', c1, 'INTERNAL');
    docs.c2 = await doc(tx, 'a', c2, 'CLIENT_TO_FIRM');
  });
  await inFirm('b', async (tx) => {
    const cb = await client(tx, 'b', await service(tx, firms.b), 'cB');
    clients.cB = cb.client;
    docB = await doc(tx, 'b', cb, 'CLIENT_TO_FIRM');
  });
  await inFirm('c', async (tx) => {
    clients.cC = (await client(tx, 'c', await service(tx, firms.c), 'cC')).client;
  });
  await inFirm('a', (tx) =>
    tx.clientAccount.create({
      data: {
        businessId: firms.a,
        userId: people.clientA.id,
        email: people.clientA.email,
        clientId: clients.c1,
        status: 'ACTIVE',
      },
    }),
  );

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
  await app.close();
});

describe('task types', () => {
  it('everyone with the view reads; Owner and Admin change; names are unique ignoring case', async () => {
    const name = mark('Type');
    const made = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name }), 201),
    );
    expect(made).toMatchObject({ name, archivedAt: null });
    expectError(
      await call('post', '/task-types', people.adminA, { name: name.toUpperCase() }),
      409,
      'DUPLICATE_NAME',
    );
    expectError(await call('post', '/task-types', people.staffA, { name: 'X' }), 403, 'FORBIDDEN');
    expectError(await call('post', '/task-types', people.clientA, { name: 'X' }), 403, 'FORBIDDEN');
    expectError(
      await call('post', '/task-types', people.ownerA, { name: '' }),
      400,
      'VALIDATION_FAILED',
    );
    const listed = TaskTypeList.parse(ok(await call('get', '/task-types', people.staffA)));
    expect(listed.items.map((t) => t.id)).toContain(made.id);

    const renamed = TaskType.parse(
      ok(await call('put', `/task-types/${made.id}`, people.adminA, { name: mark('Renamed') })),
    );
    expect(renamed.id).toBe(made.id);
    const archived = TaskType.parse(
      ok(await call('post', `/task-types/${made.id}/archive`, people.ownerA)),
    );
    expect(archived.archivedAt).not.toBeNull();
    // An archived type cannot be chosen for a task.
    expectError(
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: 'Archived type',
        typeId: made.id,
      }),
      409,
      'TYPE_ARCHIVED',
    );
    const restored = TaskType.parse(
      ok(await call('post', `/task-types/${made.id}/restore`, people.ownerA)),
    );
    expect(restored.archivedAt).toBeNull();
    const t = await create({ clientId: clients.c1, title: 'With a type', typeId: made.id });
    expect(t.type).toEqual({ id: made.id, name: renamed.name });
    expectError(
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: 'x',
        typeId: randomUUID(),
      }),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('create and read a task', () => {
  it('starts with defaults, and keeps every field the form sends', async () => {
    const plain = await create({ clientId: clients.c1, title: 'Plain task' });
    expect(plain).toMatchObject({
      priority: 'MEDIUM',
      progress: 'PENDING',
      status: 'OPEN',
      allDay: true,
      dueTime: null,
      clientVisible: false,
      overdue: false,
      blocked: false,
      recurring: false,
      checklist: { done: 0, total: 0 },
      checklistItems: [],
      reminders: [],
      attachments: [],
      additionalAssignees: [],
    });

    const type = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('Full') }), 201),
    );
    const full = await create({
      clientId: clients.c1,
      engagementId: engagements.e1,
      title: 'Full task',
      details: 'Details',
      typeId: type.id,
      priority: 'HIGH',
      progress: 'IN_PROGRESS',
      startOn: '2030-01-02',
      dueOn: '2030-01-10',
      dueTime: '15:30',
      clientVisible: true,
      internalNotes: 'Staff only',
      assignedUserId: people.staffA.id,
      additionalAssigneeIds: [people.adminA.id, people.staffA.id],
      checklist: [{ label: 'First', required: true }, { label: 'Second' }],
      reminders: [{ daysBefore: 7 }, { daysBefore: 1, timeOfDay: '09:00', channels: ['EMAIL'] }],
      attachments: [{ documentId: docs.c1, clientVisible: true }],
    });
    expect(full).toMatchObject({
      title: 'Full task',
      priority: 'HIGH',
      progress: 'IN_PROGRESS',
      startOn: '2030-01-02',
      dueOn: '2030-01-10',
      dueTime: '15:30',
      allDay: false,
      clientVisible: true,
      internalNotes: 'Staff only',
      engagement: { id: engagements.e1 },
      assignedUserId: people.staffA.id,
      additionalAssigneeCount: 1,
      checklist: { done: 0, total: 2 },
    });
    // The primary assignee is not repeated among the collaborators.
    expect(full.additionalAssignees.map((m) => m.userId)).toEqual([people.adminA.id]);
    expect(full.checklistItems.map((i) => [i.label, i.required, i.position])).toEqual([
      ['First', true, 0],
      ['Second', false, 1],
    ]);
    expect(full.reminders.map((r) => [r.daysBefore, r.timeOfDay, r.channels])).toEqual([
      [7, null, []],
      [1, '09:00', ['EMAIL']],
    ]);
    expect(full.attachments).toEqual([
      expect.objectContaining({ documentId: docs.c1, clientVisible: true, fileName: 'fake.pdf' }),
    ]);
    expect(await get(full.id)).toEqual(full);
    expect(full.version).toBe(full.updatedAt);
  });

  it("names the engagement's own workspace, so Related To can open it (Review 2, N05)", async () => {
    const profile = await inFirm('a', (tx) =>
      tx.bookkeepingProfile.create({
        data: { businessId: firms.a, engagementId: engagements.e2 },
        select: { id: true },
      }),
    );
    const onBooks = await create({
      clientId: clients.c2,
      engagementId: engagements.e2,
      title: 'Workspace task',
    });
    expect(onBooks.engagement).toEqual({
      id: engagements.e2,
      title: 'c2 (fake)',
      workspace: { kind: 'BOOKKEEPING', id: profile.id },
    });
    const read = TaskDetail.parse(ok(await call('get', `/tasks/${onBooks.id}`, people.ownerA)));
    expect(read.engagement?.workspace).toEqual({ kind: 'BOOKKEEPING', id: profile.id });
    // An engagement with no service workspace has none.
    const plain = await create({
      clientId: clients.c1,
      engagementId: engagements.e1,
      title: 'Plain task',
    });
    expect(plain.engagement?.workspace).toBeNull();
    // Firm B cannot read firm A's task, workspace or not.
    expect((await call('get', `/tasks/${onBooks.id}`, people.ownerB)).status).toBe(404);
  });

  it('refuses what the database could not hold, or a task could not do', async () => {
    const bad = async (body: object, code = 'VALIDATION_FAILED', status = 400) =>
      expectError(
        await call('post', '/tasks', people.ownerA, { clientId: clients.c1, title: 'T', ...body }),
        status,
        code,
      );
    await bad({ details: 'x'.repeat(2_001) });
    await bad({ startOn: '2030-02-01', dueOn: '2030-01-01' });
    await bad({ dueTime: '10:00' });
    await bad({ dueOn: '2030-01-10', dueTime: '10:00', allDay: true });
    await bad({ progress: 'BLOCKED' });
    await bad({ reminders: [{ daysBefore: 1 }] }, 'INVALID_REMINDER');
    await bad(
      { dueOn: '2030-01-10', reminders: [{ daysBefore: 1 }, { daysBefore: 1 }] },
      'INVALID_REMINDER',
    );
    await bad(
      {
        dueOn: '2030-01-10',
        dueTime: '09:00',
        reminders: [{ daysBefore: 0, timeOfDay: '10:00' }],
      },
      'INVALID_REMINDER',
    );
    await bad({ reminders: [{ daysBefore: 400 }] });
    await bad({ checklist: Array.from({ length: 51 }, () => ({ label: 'x' })) });
    await bad({ title: 'Nul \u0000 title' });
    await bad({ dueOn: '0000-01-01' });
    await bad({ businessId: firms.b });
    await bad({ engagementId: engagements.e2 }, 'ENGAGEMENT_MISMATCH', 409);
    await bad({ assignedUserId: people.staffA2.id }, 'CLIENT_NOT_ASSIGNED', 409);
    await bad({ additionalAssigneeIds: [people.ownerB.id] }, 'NOT_A_MEMBER', 409);
    await bad({ serviceId: randomUUID() });
    await bad({ attachments: [{ documentId: docs.c2 }] }, 'ATTACHMENT_NOT_ALLOWED', 409);
    await bad(
      { attachments: [{ documentId: docs.c1Internal, clientVisible: true }] },
      'ATTACHMENT_NOT_ALLOWED',
      409,
    );
    // An internal file may be attached, but not shown to the client.
    const internal = await create({
      clientId: clients.c1,
      title: 'Internal file',
      attachments: [{ documentId: docs.c1Internal }],
    });
    expect(internal.attachments[0]?.clientVisible).toBe(false);
  });
});

// Octavia's Tasks review (Oct 21), C1 and C2: a task saves without a type or a template, and
// each save makes one task. The bodies are what Create Task sends.
describe('saving from Create Task', () => {
  const dueOn = day(30);
  const form = (title: string) => ({
    clientId: clients.c1,
    title,
    details: 'Synthetic task for the review retest.',
    dueOn,
    assignedUserId: people.staffA.id,
    typeId: null,
    priority: 'HIGH',
    progress: 'NOT_STARTED',
    serviceId: null,
    startOn: null,
    allDay: true,
    dueTime: null,
    clientVisible: false,
    internalNotes: '',
    blockedReason: '',
    additionalAssigneeIds: [],
    dependsOnTaskId: null,
    reminders: [],
    checklist: [],
  });
  const found = async (title: string) =>
    TaskOverviewPage.parse(
      ok(
        await call(
          'get',
          `/tasks/overview?view=all&pageSize=100&search=${encodeURIComponent(title)}`,
          people.ownerA,
        ),
      ),
    ).items.map((t) => t.id);

  it('saves without a type or a template, reads back the same, and makes one task', async () => {
    const title = mark('No type or template');
    const made = await create(form(title));
    expect(made).toMatchObject({
      title,
      type: null,
      priority: 'HIGH',
      progress: 'NOT_STARTED',
      dueOn,
      assignedTo: { userId: people.staffA.id },
    });
    expect(await get(made.id)).toEqual(made);
    expect(await found(title)).toEqual([made.id]);

    // Edit saves into the same task.
    const renamed = await patch(made.id, { version: made.version, title: `${title} v2` });
    expect(renamed.id).toBe(made.id);
    expect(await found(title)).toEqual([made.id]);
  });

  it('saves from a template once, with its defaults', async () => {
    const tpl = ok(
      await call('post', '/task-templates', people.ownerA, {
        name: mark('Review template'),
        priority: 'LOW',
        checklist: [{ label: 'Collect the statements', required: true }],
      }),
      201,
    ) as { id: string };
    const title = mark('From a template');
    const made = await create({
      ...form(title),
      templateId: tpl.id,
      priority: 'LOW',
      checklist: [{ label: 'Collect the statements', required: true }],
    });
    expect(made).toMatchObject({ title, type: null, priority: 'LOW' });
    expect(made.checklistItems.map((c) => [c.label, c.required])).toEqual([
      ['Collect the statements', true],
    ]);
    expect(await get(made.id)).toEqual(made);
    expect(await found(title)).toEqual([made.id]);
  });
});

describe('change a task', () => {
  it('changes only what is sent, clears with null, and guards a stale save', async () => {
    const t = await create({
      clientId: clients.c1,
      title: 'To change',
      details: 'D',
      dueOn: '2030-03-01',
      internalNotes: 'N',
      priority: 'LOW',
    });
    const changed = await patch(t.id, {
      priority: 'HIGH',
      internalNotes: null,
      version: t.version,
    });
    expect(changed).toMatchObject({
      title: 'To change',
      details: 'D',
      priority: 'HIGH',
      internalNotes: null,
      dueOn: '2030-03-01',
    });
    expect(changed.version).not.toBe(t.version);
    expectError(
      await call('patch', `/tasks/${t.id}`, people.adminA, { priority: 'LOW', version: t.version }),
      409,
      'SAVE_CONFLICT',
    );
    // Clearing the date takes the time with it.
    const timed = await patch(t.id, { dueOn: '2030-03-05', dueTime: '08:15' });
    expect(timed).toMatchObject({ dueTime: '08:15', allDay: false });
    const cleared = await patch(t.id, { dueOn: null });
    expect(cleared).toMatchObject({ dueOn: null, dueTime: null, allDay: true });
    expectError(await call('patch', `/tasks/${t.id}`, people.ownerA, {}), 400, 'VALIDATION_FAILED');
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { reminders: [{ daysBefore: 1 }] }),
      400,
      'INVALID_REMINDER',
    );
    expectError(
      await call('patch', `/tasks/${randomUUID()}`, people.ownerA, { title: 'x' }),
      404,
      'NOT_FOUND',
    );
  });

  it('replaces the lists it is sent and keeps a checklist step by its id', async () => {
    const t = await create({
      clientId: clients.c1,
      title: 'Lists',
      dueOn: '2030-04-01',
      checklist: [{ label: 'Keep' }, { label: 'Drop' }],
      reminders: [{ daysBefore: 3 }],
      additionalAssigneeIds: [people.adminA.id],
    });
    const [keep] = t.checklistItems;
    await act(t.id, `checklist/${keep!.id}/complete`);
    const saved = await patch(t.id, {
      checklist: [
        { label: 'Kept, renamed', id: keep!.id },
        { label: 'Added', required: true },
      ],
      reminders: [{ daysBefore: 2 }],
      additionalAssigneeIds: [],
    });
    expect(saved.checklistItems.map((i) => i.label)).toEqual(['Kept, renamed', 'Added']);
    expect(saved.checklistItems[0]).toMatchObject({ id: keep!.id });
    expect(saved.checklistItems[0]?.completedAt).not.toBeNull();
    expect(saved.reminders.map((r) => r.daysBefore)).toEqual([2]);
    expect(saved.additionalAssignees).toEqual([]);
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, {
        checklist: [{ id: randomUUID(), label: 'Ghost' }],
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('waits for a prerequisite, refuses a loop, and unblocks when it is done', async () => {
    const first = await create({ clientId: clients.c1, title: 'Prerequisite' });
    const second = await create({
      clientId: clients.c1,
      title: 'Depends',
      dependsOnTaskId: first.id,
    });
    expect(second).toMatchObject({ progress: 'BLOCKED', blocked: true });
    expect(second.dependsOn).toEqual({ id: first.id, title: 'Prerequisite', status: 'OPEN' });
    expectError(await act(second.id, 'complete'), 409, 'DEPENDENCY_OPEN');
    expectError(
      await act(second.id, 'progress', people.ownerA, { progress: 'IN_PROGRESS' }),
      409,
      'DEPENDENCY_OPEN',
    );

    const third = await create({
      clientId: clients.c1,
      title: 'Third',
      dependsOnTaskId: second.id,
    });
    for (const target of [first.id]) {
      expectError(
        await call('patch', `/tasks/${target}`, people.ownerA, { dependsOnTaskId: third.id }),
        400,
        'DEPENDENCY_CYCLE',
      );
    }
    expectError(
      await call('patch', `/tasks/${first.id}`, people.ownerA, { dependsOnTaskId: first.id }),
      400,
      'DEPENDENCY_CYCLE',
    );

    detail(await act(first.id, 'complete'));
    const freed = await get(second.id);
    expect(freed).toMatchObject({ progress: 'PENDING', blocked: false });
    detail(await act(second.id, 'complete'));
    // Clearing the prerequisite is allowed.
    const alone = await patch(third.id, { dependsOnTaskId: null });
    expect(alone.dependsOn).toBeNull();
  });
});

describe('actions', () => {
  it('completes, reopens, cancels and sets the stage; required steps come first', async () => {
    const t = await create({
      clientId: clients.c1,
      title: 'Actions',
      checklist: [{ label: 'Must', required: true }],
    });
    // T-C12: the task and its list row say how many required steps are open.
    expect(t.checklist).toEqual({ done: 0, total: 1, requiredOpen: 1 });
    const listed = TaskOverviewPage.parse(
      ok(
        await call(
          'get',
          `/tasks/overview?view=all&pageSize=100&search=${encodeURIComponent(t.title)}`,
          people.ownerA,
        ),
      ),
    ).items.find((r) => r.id === t.id);
    expect(listed?.checklist).toEqual({ done: 0, total: 1, requiredOpen: 1 });
    expectError(await act(t.id, 'complete'), 409, 'REQUIRED_ITEMS_OPEN');
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { status: 'DONE' }),
      409,
      'REQUIRED_ITEMS_OPEN',
    );
    const stepped = detail(await act(t.id, `checklist/${t.checklistItems[0]!.id}/complete`));
    expect(stepped.checklist).toEqual({ done: 1, total: 1, requiredOpen: 0 });
    expect(stepped.checklistItems[0]?.completedBy?.userId).toBe(people.ownerA.id);
    const done = detail(await act(t.id, 'complete', people.adminA));
    expect(done).toMatchObject({ status: 'DONE', completedBy: { userId: people.adminA.id } });
    expect(done.completedAt).not.toBeNull();
    // Completing twice changes nothing.
    expect(detail(await act(t.id, 'complete')).completedAt).toBe(done.completedAt);
    expectError(
      await act(t.id, 'progress', people.ownerA, { progress: 'IN_PROGRESS' }),
      409,
      'TASK_CLOSED',
    );
    const reopened = detail(await act(t.id, 'reopen'));
    expect(reopened).toMatchObject({ status: 'OPEN', completedAt: null, completedBy: null });
    const staged = detail(await act(t.id, 'progress', people.ownerA, { progress: 'WAITING' }));
    expect(staged.progress).toBe('WAITING');
    // TX-F13: Blocked asks why; the reason comes with the change and stays on the task.
    expectError(
      await act(t.id, 'progress', people.ownerA, { progress: 'BLOCKED' }),
      400,
      'VALIDATION_FAILED',
    );
    const blocked = detail(
      await act(t.id, 'progress', people.ownerA, {
        progress: 'BLOCKED',
        blockedReason: 'Waiting on the fake W-2',
      }),
    );
    expect(blocked).toMatchObject({
      progress: 'BLOCKED',
      blockedReason: 'Waiting on the fake W-2',
    });
    const cancelled = detail(await act(t.id, 'cancel'));
    expect(cancelled.status).toBe('CANCELLED');

    // The steps: reopen one, reorder them.
    const u = await create({
      clientId: clients.c1,
      title: 'Steps',
      checklist: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
    });
    const ids = u.checklistItems.map((i) => i.id);
    const reordered = detail(
      await call('put', `/tasks/${u.id}/checklist/order`, people.ownerA, {
        ids: [ids[2], ids[0], ids[1]],
      }),
    );
    expect(reordered.checklistItems.map((i) => i.label)).toEqual(['C', 'A', 'B']);
    expectError(
      await call('put', `/tasks/${u.id}/checklist/order`, people.ownerA, { ids: [ids[0]] }),
      400,
      'VALIDATION_FAILED',
    );
    detail(await act(u.id, `checklist/${ids[0]}/complete`));
    expect(detail(await act(u.id, `checklist/${ids[0]}/reopen`)).checklist.done).toBe(0);
    expectError(await act(u.id, `checklist/${randomUUID()}/complete`), 404, 'NOT_FOUND');
  });

  it('duplicates, archives and restores', async () => {
    const t = await create({
      clientId: clients.c1,
      title: 'Original',
      dueOn: '2030-05-05',
      assignedUserId: people.staffA.id,
      checklist: [{ label: 'Step', required: true }],
      reminders: [{ daysBefore: 1 }],
      attachments: [{ documentId: docs.c1 }],
    });
    await act(t.id, `checklist/${t.checklistItems[0]!.id}/complete`);
    const copy = detail(await act(t.id, 'duplicate'), 201);
    expect(copy).toMatchObject({
      title: 'Original (Copy)',
      status: 'OPEN',
      dueOn: '2030-05-05',
      assignedUserId: people.staffA.id,
      checklist: { done: 0, total: 1 },
      attachments: [],
      dependsOn: null,
    });
    // Tasks Review 3 R06: the copy's reminders are off unless asked for.
    expect(copy.reminders).toHaveLength(0);
    expect(copy.id).not.toBe(t.id);

    const archived = detail(await act(t.id, 'archive'));
    expect(archived.archivedAt).not.toBeNull();
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { title: 'Edit archived' }),
      409,
      'TASK_CLOSED',
    );
    expectError(await act(t.id, 'complete'), 409, 'TASK_CLOSED');
    expect(detail(await act(t.id, 'restore')).archivedAt).toBeNull();
  });
});

describe('attachments', () => {
  it('attaches the client’s own documents and approves them for the client one by one', async () => {
    const t = await create({ clientId: clients.c1, title: 'Files' });
    const added = TaskAttachment.parse(
      ok(
        await call('post', `/tasks/${t.id}/attachments`, people.ownerA, { documentId: docs.c1 }),
        201,
      ),
    );
    expect(added).toMatchObject({ documentId: docs.c1, clientVisible: false });
    expectError(
      await call('post', `/tasks/${t.id}/attachments`, people.ownerA, { documentId: docs.c1 }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', `/tasks/${t.id}/attachments`, people.ownerA, { documentId: docs.c2 }),
      409,
      'ATTACHMENT_NOT_ALLOWED',
    );
    const shown = TaskAttachment.parse(
      ok(
        await call('patch', `/tasks/${t.id}/attachments/${added.id}`, people.ownerA, {
          clientVisible: true,
        }),
      ),
    );
    expect(shown.clientVisible).toBe(true);
    const internal = TaskAttachment.parse(
      ok(
        await call('post', `/tasks/${t.id}/attachments`, people.ownerA, {
          documentId: docs.c1Internal,
        }),
        201,
      ),
    );
    // Tasks Review 3 R01: a staff-only file asks first (shareDocument), see below.
    expectError(
      await call('patch', `/tasks/${t.id}/attachments/${internal.id}`, people.ownerA, {
        clientVisible: true,
      }),
      409,
      'ATTACHMENT_INTERNAL',
    );
    OkResponse.parse(
      ok(await call('delete', `/tasks/${t.id}/attachments/${added.id}`, people.ownerA)),
    );
    expect((await get(t.id)).attachments.map((a) => a.id)).toEqual([internal.id]);
    expectError(
      await call('delete', `/tasks/${t.id}/attachments/${added.id}`, people.ownerA),
      404,
      'NOT_FOUND',
    );
  });
});

describe('who reaches which task', () => {
  it('Staff reach only their assigned clients’ tasks; clients and strangers none', async () => {
    const mine = await create({ clientId: clients.c1, title: mark('Staff mine') });
    const theirs = await create({ clientId: clients.c2, title: mark('Staff theirs') });
    expect((await get(mine.id, people.staffA)).id).toBe(mine.id);
    expectError(await call('get', `/tasks/${theirs.id}`, people.staffA), 404, 'NOT_FOUND');
    expectError(await act(theirs.id, 'complete', people.staffA), 404, 'NOT_FOUND');
    expectError(
      await call('post', '/tasks', people.staffA, { clientId: clients.c2, title: 'No' }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/tasks/${theirs.id}/attachments`, people.staffA, { documentId: docs.c2 }),
      404,
      'NOT_FOUND',
    );
    // A prerequisite Staff cannot reach is not a prerequisite.
    expectError(
      await call('post', '/tasks', people.staffA, {
        clientId: clients.c1,
        title: 'Waits',
        dependsOnTaskId: theirs.id,
      }),
      400,
      'VALIDATION_FAILED',
    );
    const seen = TaskOverviewPage.parse(
      ok(await call('get', '/tasks/overview?search=Staff&pageSize=100', people.staffA)),
    );
    expect(seen.items.map((t) => t.id)).toContain(mine.id);
    expect(seen.items.map((t) => t.id)).not.toContain(theirs.id);

    for (const res of [
      await call('get', '/tasks/summary', people.clientA),
      await call('get', '/tasks/overview', people.clientA),
      await call('get', `/tasks/${mine.id}`, people.clientA),
      await call('post', '/tasks/bulk', people.clientA, { action: 'COMPLETE', ids: [mine.id] }),
    ]) {
      expectError(res, 403, 'FORBIDDEN');
    }
    expect((await call('get', '/tasks/summary', undefined)).status).toBe(401);
  });

  it('N05 one-off: Staff read the members a task can go to (names only, their firm only)', async () => {
    // Bookkeeping Review 3: the team directory is Owner and Admin only, so the task form reads
    // this list instead; before it, Staff had no one to choose under Assigned To.
    const Assignees = z.strictObject({
      items: z.array(z.strictObject({ userId: z.uuid(), name: z.string() })),
    });
    const list = Assignees.parse(ok(await call('get', '/tasks/assignees', people.staffA)));
    const ids = list.items.map((m) => m.userId);
    for (const p of [people.ownerA, people.adminA, people.staffA, people.staffA2]) {
      expect(ids).toContain(p.id);
    }
    expect(ids).not.toContain(people.ownerB.id);
    expect(ids).not.toContain(people.ownerC.id);
    expect(Assignees.parse(ok(await call('get', '/tasks/assignees', people.ownerA))).items).toEqual(
      list.items,
    );
    expectError(await call('get', '/tasks/assignees', people.clientA), 403, 'FORBIDDEN');
    expect((await call('get', '/tasks/assignees', undefined)).status).toBe(401);
  });
});

describe('overview, summary and calendar', () => {
  it('T-D03: searches Related To (its engagement or typed text) and takes % and _ as letters', async () => {
    const word = `Rel${randomUUID().slice(0, 6)}`;
    const found = async (term: string) =>
      TaskOverviewPage.parse(
        ok(
          await call(
            'get',
            `/tasks/overview?pageSize=100&search=${encodeURIComponent(term)}`,
            people.ownerA,
          ),
        ),
      ).items.map((t) => t.id);
    const project = await inFirm('a', async (tx) => {
      const e1 = await tx.engagement.findUniqueOrThrow({
        where: { id: engagements.e1 },
        select: { serviceId: true },
      });
      return tx.engagement.create({
        data: {
          businessId: firms.a,
          clientId: clients.c1,
          serviceId: e1.serviceId,
          title: `Project ${word}`,
        },
        select: { id: true },
      });
    });
    const linked = await create({
      clientId: clients.c1,
      engagementId: project.id,
      title: mark('linked'),
    });
    const typed = await create({ clientId: clients.c1, title: mark('typed') });
    await inFirm('a', (tx) =>
      tx.task.update({ where: { id: typed.id }, data: { relatedText: `Typed ${word}x` } }),
    );
    expect(await found(`Project ${word}`)).toEqual([linked.id]);
    expect(await found(`Typed ${word}x`)).toEqual([typed.id]);
    const percent = await create({ clientId: clients.c1, title: `${word} 100% done` });
    await create({ clientId: clients.c1, title: `${word} 1000 done` });
    const under = await create({ clientId: clients.c1, title: `${word} a_b` });
    await create({ clientId: clients.c1, title: `${word} axb` });
    expect(await found(`${word} 100%`)).toEqual([percent.id]);
    expect(await found(`${word} a_b`)).toEqual([under.id]);
  });

  it('Bookkeeping Review 3: a new task is due today or later, in the firm’s days', async () => {
    const res = await call('post', '/tasks', people.ownerA, {
      clientId: clients.c1,
      title: 'Fake: due two days ago',
      dueOn: day(-2),
    });
    expect([
      res.status,
      (res.body as { error?: { code: string; details?: { path: string }[] } }).error?.details?.[0]
        ?.path,
    ]).toEqual([400, 'dueOn']);
    const later = await create({ clientId: clients.c1, title: 'Fake: due later', dueOn: day(2) });
    expect(later.dueOn).toBe(day(2));
    // An edit may still move a task's day back (only a new task is checked).
    expect((await patch(later.id, { dueOn: day(-5), version: later.version })).dueOn).toBe(day(-5));
  });

  it('filters, sorts, searches and pages the table', async () => {
    const word = `Over${randomUUID().slice(0, 6)}`;
    const mk = (title: string, body: object = {}, who: Who = people.ownerA) =>
      create({ clientId: clients.c1, title: `${word} ${title}`, ...body }, who);
    await backdate((await mk('late', { priority: 'HIGH' })).id, '2020-01-01');
    await mk('soon', { dueOn: '2099-01-01', priority: 'LOW' });
    await mk('undated', { priority: 'MEDIUM', assignedUserId: people.staffA.id });
    const finished = await mk('finished');
    await backdate(finished.id, '2020-02-02');
    await act(finished.id, 'complete');
    const dropped = await mk('dropped');
    await act(dropped.id, 'cancel');
    const filed = await mk('filed');
    await act(filed.id, 'archive');

    const page = (q: string, who: Who = people.ownerA) =>
      call('get', `/tasks/overview?search=${word}&${q}`, who).then((r) =>
        TaskOverviewPage.parse(ok(r)),
      );
    const titles = async (q: string, who?: Who) =>
      (await page(q, who)).items.map((t) => t.title.slice(word.length + 1));

    // All: not cancelled, not archived; open first, by date, no date last.
    expect(await titles('')).toEqual(['late', 'soon', 'undated', 'finished']);
    expect(await titles('view=completed')).toEqual(['finished']);
    // T-D02: completed on these days (the Completed (This Month) card sends its month).
    expect(await titles('view=completed&completedFrom=2000-01-01&completedTo=2099-12-31')).toEqual([
      'finished',
    ]);
    expect(await titles('view=completed&completedFrom=2099-01-01')).toEqual([]);
    expect(await titles('view=completed&completedTo=2000-01-01')).toEqual([]);
    // A day Postgres cannot hold is a bad request, as for the due dates.
    for (const q of ['completedFrom=0000-01-01', 'completedTo=0000-12-31'])
      expectError(
        await call('get', `/tasks/overview?view=completed&${q}`, people.ownerA),
        400,
        'VALIDATION_FAILED',
      );
    // Total Tasks lists what it counts: open and done, never cancelled or archived.
    expect(await titles('view=all')).toEqual(['late', 'soon', 'undated', 'finished']);
    expect(await titles('view=archived')).toEqual(['filed']);
    expect(await titles('status=CANCELLED')).toEqual([]);
    expect(await titles('priority=HIGH')).toEqual(['late']);
    expect(await titles('overdue=true')).toEqual(['late']);
    expect(await titles('view=mine', people.staffA)).toEqual(['undated']);
    expect(await titles(`assignedUserId=${people.staffA.id}`)).toEqual(['undated']);
    expect(await titles('dueFrom=2090-01-01')).toEqual(['soon']);
    expect(await titles('dueTo=2020-12-31')).toEqual(['late', 'finished']);
    // The dashboard's Tasks Due View All (Octavia's T2): open, with a due date, soonest first.
    expect(await titles('status=OPEN&dueSet=true')).toEqual(['late', 'soon']);
    expect(await titles('sort=priority&direction=asc&status=OPEN')).toEqual([
      'late',
      'undated',
      'soon',
    ]);
    expect(await titles('sort=title&direction=desc&status=OPEN')).toEqual([
      'undated',
      'soon',
      'late',
    ]);
    const first = await page('status=OPEN&pageSize=2');
    expect([first.items.length, first.total, first.page, first.pageSize]).toEqual([2, 3, 1, 2]);
    expect((await page('status=OPEN&pageSize=2&page=2')).items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({
      overdue: true,
      client: { id: clients.c1 },
      checklist: { done: 0, total: 0 },
    });
    expectError(
      await call('get', '/tasks/overview?view=everything', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('get', '/tasks/overview?pageSize=101', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('counts the KPIs over what the caller reaches', async () => {
    // Firm C is this test's alone.
    const make = (title: string, body: object = {}) =>
      create({ clientId: clients.cC, title, ...body }, people.ownerC, 'c');
    const base = TaskSummary.parse(
      ok(await call('get', '/tasks/summary', people.ownerC, undefined, 'c')),
    );
    expect(base).toEqual({
      total: 0,
      pending: 0,
      inProgress: 0,
      overdue: 0,
      completedThisMonth: 0,
      mine: 0,
    });
    await make('Pending');
    await make('Working', { progress: 'IN_PROGRESS' });
    await backdate(
      (await make('Late', { assignedUserId: people.ownerC.id })).id,
      '2020-01-01',
      'c',
    );
    const done = await make('Done');
    await call('post', `/tasks/${done.id}/complete`, people.ownerC, undefined, 'c');
    const gone = await make('Cancelled');
    await call('post', `/tasks/${gone.id}/cancel`, people.ownerC, undefined, 'c');
    const summary = TaskSummary.parse(
      ok(await call('get', '/tasks/summary', people.ownerC, undefined, 'c')),
    );
    expect(summary).toEqual({
      total: 4,
      pending: 2,
      inProgress: 1,
      overdue: 1,
      completedThisMonth: 1,
      mine: 1,
    });
  });

  it('lists the due tasks of a range, in order, and refuses a long one', async () => {
    const t1 = await create({
      clientId: clients.c1,
      title: 'Cal two',
      dueOn: '2031-06-12',
      dueTime: '14:00',
    });
    const t2 = await create({ clientId: clients.c1, title: 'Cal one', dueOn: '2031-06-10' });
    await create({ clientId: clients.c1, title: 'Cal out', dueOn: '2031-08-01' });
    const calendar = TaskCalendar.parse(
      ok(
        await call(
          'get',
          `/tasks/calendar?from=2031-06-01&to=2031-06-30&clientId=${clients.c1}`,
          people.ownerA,
        ),
      ),
    );
    expect(calendar.items.map((i) => i.id)).toEqual([t2.id, t1.id]);
    expect(calendar.items[1]).toMatchObject({
      dueOn: '2031-06-12',
      dueTime: '14:00',
      allDay: false,
    });
    expectError(
      await call('get', '/tasks/calendar?from=2031-01-01&to=2031-12-31', people.ownerA),
      400,
      'VALIDATION_FAILED',
    );
  });
});

describe('bulk actions', () => {
  it('changes what fits and says why the rest was left', async () => {
    const mk = (title: string, clientId = clients.c1, body: object = {}) =>
      create({ clientId, title: mark(title), ...body });
    const a = await mk('bulk a', clients.c1, { dueOn: '2030-07-01' });
    const b = await mk('bulk b', clients.c1, { checklist: [{ label: 'Must', required: true }] });
    const c = await mk('bulk c', clients.c1);
    const other = await mk('bulk other', clients.c3);
    const bulk = (body: object, who: Who = people.ownerA) =>
      call('post', '/tasks/bulk', who, body).then((r) => BulkTaskResult.parse(ok(r)));

    const done = await bulk({ action: 'COMPLETE', ids: [a.id, b.id, randomUUID()] });
    expect(done.updated).toBe(1);
    expect(done.skipped.map((s) => s.reason).sort()).toEqual(['NOT_FOUND', 'REQUIRED_ITEMS_OPEN']);
    expect((await get(a.id)).status).toBe('DONE');
    expect((await get(b.id)).status).toBe('OPEN');

    // Staff cannot reach another client's task, and it looks like any 404.
    const staff = await bulk(
      { action: 'SET_PRIORITY', ids: [c.id, other.id], priority: 'HIGH' },
      people.staffA,
    );
    expect(staff).toEqual({ updated: 1, skipped: [{ id: other.id, reason: 'NOT_FOUND' }] });
    expect((await get(other.id)).priority).toBe('MEDIUM');

    // Reassign to Staff only where they hold the client.
    const re = await bulk({
      action: 'REASSIGN',
      ids: [c.id, other.id],
      assignedUserId: people.staffA.id,
    });
    expect(re.updated).toBe(1);
    expect(re.skipped).toEqual([{ id: other.id, reason: 'CLIENT_NOT_ASSIGNED' }]);
    expect((await get(c.id)).assignedUserId).toBe(people.staffA.id);

    // Someone outside the firm is refused for the whole request.
    expectError(
      await call('post', '/tasks/bulk', people.ownerA, {
        action: 'REASSIGN',
        ids: [c.id],
        assignedUserId: people.ownerB.id,
      }),
      409,
      'NOT_A_MEMBER',
    );

    // Due dates: set one, or shift each; a task with no date has none to shift.
    const dated = await mk('bulk dated', clients.c1, { dueOn: '2030-08-01' });
    const set = await bulk({ action: 'SET_DUE_DATE', ids: [dated.id, c.id], dueOn: '2030-09-09' });
    expect(set.updated).toBe(2);
    const shift = await bulk({ action: 'SET_DUE_DATE', ids: [dated.id], shiftDays: -9 });
    expect(shift.updated).toBe(1);
    expect((await get(dated.id)).dueOn).toBe('2030-08-31');
    const undated = await mk('bulk undated', clients.c1);
    const none = await bulk({ action: 'SET_DUE_DATE', ids: [undated.id], shiftDays: 3 });
    expect(none).toEqual({ updated: 0, skipped: [{ id: undated.id, reason: 'NO_DUE_DATE' }] });

    const staged = await bulk({
      action: 'SET_PROGRESS',
      ids: [dated.id, c.id],
      progress: 'WAITING',
    });
    expect(staged.updated).toBe(2);

    // Cancelling and archiving ask to be confirmed.
    expectError(
      await call('post', '/tasks/bulk', people.ownerA, { action: 'CANCEL', ids: [c.id] }),
      400,
      'VALIDATION_FAILED',
    );
    expect((await bulk({ action: 'CANCEL', ids: [c.id], confirm: true })).updated).toBe(1);
    expect((await bulk({ action: 'ARCHIVE', ids: [dated.id], confirm: true })).updated).toBe(1);

    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'tasks.bulk' },
        orderBy: { createdAt: 'desc' },
        take: 1,
      }),
    );
    expect(audit[0]?.metadata).toMatchObject({
      action: 'ARCHIVE',
      requested: 1,
      updated: 1,
      ids: [dated.id],
    });
  });
});

describe('audit', () => {
  it('records changes with ids and field names, never text', async () => {
    const secret = `Secret-${run}`;
    const t = await create({
      clientId: clients.c1,
      title: `${secret} title`,
      details: `${secret} details`,
      internalNotes: `${secret} notes`,
      dueOn: '2030-10-01',
      checklist: [{ label: `${secret} step` }],
      reminders: [{ daysBefore: 1 }],
    });
    await patch(t.id, { priority: 'HIGH', internalNotes: `${secret} again` });
    await act(t.id, 'progress', people.ownerA, { progress: 'WAITING' });
    await act(t.id, `checklist/${t.checklistItems[0]!.id}/complete`);
    await call('post', `/tasks/${t.id}/attachments`, people.ownerA, { documentId: docs.c1 });
    await act(t.id, 'complete');
    await get(t.id);
    const rows = await inFirm('a', (tx) => tx.auditLog.findMany({ where: { entityId: t.id } }));
    const actions = rows.map((r) => r.action);
    for (const action of [
      'task.created',
      'task.updated',
      'task.progress_changed',
      'task.checklist_item_completed',
      'task.attachment_added',
      'task.completed',
      'task.viewed',
    ]) {
      expect(actions).toContain(action);
    }
    expect(JSON.stringify(rows.map((r) => r.metadata))).not.toContain(secret);
    expect(rows.find((r) => r.action === 'task.updated')?.metadata).toEqual({
      clientId: clients.c1,
      fields: ['internalNotes', 'priority'],
      // Tasks Review 3 R05: each changed value before and after; free text only as changed.
      changes: { internalNotes: 'changed', priority: { from: 'MEDIUM', to: 'HIGH' } },
    });
    expect(rows.find((r) => r.action === 'task.created')?.metadata).toMatchObject({
      clientId: clients.c1,
      fields: ['checklist', 'details', 'dueOn', 'internalNotes', 'reminders'],
    });
  });
});

// Octavia's Tasks review A3 (R1, Oct 24): Custom reminders, a number of minutes, hours or days
// before the due date and time, beside the days rules. They need a due time, two never fire at one
// moment, and they read back as sent, in the order they fire.
describe('Custom reminders', () => {
  type Rule = TaskDetail['reminders'][number];
  /** A rule as read, without its row id. */
  const shape = (r: Omit<Rule, 'id'>) => [
    r.daysBefore,
    r.timeOfDay,
    r.amount,
    r.unit,
    r.inApp,
    r.channels,
  ];
  const timed = (body: object = {}) =>
    create({
      clientId: clients.c1,
      title: mark('Custom'),
      dueOn: '2030-06-10',
      dueTime: '14:30',
      ...body,
    });
  const refused = (res: Response, message: string) => {
    expectError(res, 400, 'INVALID_REMINDER');
    expect((res.body as { error: { message: string } }).error.message).toBe(message);
  };
  const NEEDS_TIME = 'A reminder in minutes or hours needs a due time';
  const SAME_MOMENT = 'Two reminders fire at the same time';

  it('keeps each unit as sent, beside the days rules, in the order they fire', async () => {
    const t = await timed({
      reminders: [
        { amount: 30, unit: 'MINUTES' },
        { amount: 2, unit: 'HOURS', channels: ['EMAIL'] },
        { daysBefore: 1, timeOfDay: '09:00' },
        { amount: 3, unit: 'DAYS', inApp: false, channels: ['SMS'] },
        { amount: 36, unit: 'HOURS' },
        { daysBefore: 0 },
      ],
    });
    // Due Jun 10 at 14:30: 3 days, 36 hours, Jun 9 at 09:00, 2 hours, 30 minutes before; the day
    // rule with the firm's default time sits as if at the due time.
    expect(t.reminders.map(shape)).toEqual([
      [3, null, 3, 'DAYS', false, ['SMS']],
      [1, null, 36, 'HOURS', true, []],
      [1, '09:00', null, null, true, []],
      [0, null, 2, 'HOURS', true, ['EMAIL']],
      [0, null, 30, 'MINUTES', true, []],
      [0, null, null, null, true, []],
    ]);
    expect(await get(t.id)).toEqual(t);
    // Kept as minutes and the unit typed, with their whole days.
    const rows = await inFirm('a', (tx) =>
      tx.taskReminder.findMany({
        where: { taskId: t.id },
        orderBy: [{ daysBefore: 'desc' }, { minutesBefore: { sort: 'desc', nulls: 'last' } }],
      }),
    );
    expect(rows.map((r) => [r.daysBefore, r.minutesBefore, r.unit])).toEqual([
      [3, 4_320, 'DAYS'],
      [1, 2_160, 'HOURS'],
      [1, null, null],
      [0, 120, 'HOURS'],
      [0, 30, 'MINUTES'],
      [0, null, null],
    ]);
    // Read back and sent back without their ids, they stay as they were.
    const again = await patch(t.id, { reminders: t.reminders.map(({ id: _id, ...rule }) => rule) });
    expect(again.reminders.map(shape)).toEqual(t.reminders.map(shape));
  });

  it('need a due time: refused on an all-day task, and they keep the task from going all-day', async () => {
    const base = { clientId: clients.c1, title: mark('No time') };
    refused(
      await call('post', '/tasks', people.ownerA, {
        ...base,
        dueOn: '2030-06-10',
        reminders: [{ amount: 1, unit: 'HOURS' }],
      }),
      NEEDS_TIME,
    );
    refused(
      await call('post', '/tasks', people.ownerA, {
        ...base,
        dueOn: '2030-06-10',
        allDay: true,
        reminders: [{ amount: 2, unit: 'DAYS' }],
      }),
      NEEDS_TIME,
    );
    refused(
      await call('post', '/tasks', people.ownerA, {
        ...base,
        reminders: [{ amount: 2, unit: 'DAYS' }],
      }),
      'Set a due date before adding reminders',
    );

    const t = await timed({ reminders: [{ amount: 45, unit: 'MINUTES' }, { daysBefore: 2 }] });
    refused(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { allDay: true, dueTime: null }),
      NEEDS_TIME,
    );
    refused(await call('patch', `/tasks/${t.id}`, people.ownerA, { dueTime: null }), NEEDS_TIME);
    refused(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { dueOn: null }),
      'Set a due date before adding reminders',
    );
    expect(await get(t.id)).toEqual(t);
    // A change that keeps the due time keeps them.
    expect((await patch(t.id, { title: `${t.title} v2` })).reminders.map(shape)).toEqual(
      t.reminders.map(shape),
    );
    // With its reminders replaced in the same request, it goes all-day.
    const allDay = await patch(t.id, {
      allDay: true,
      dueTime: null,
      reminders: [{ daysBefore: 2 }],
    });
    expect(allDay).toMatchObject({ allDay: true, dueTime: null });
    expect(allDay.reminders.map(shape)).toEqual([[2, null, null, null, true, []]]);
  });

  it('never fire twice at one moment, also after the due time moves', async () => {
    const at = (dueTime: string, reminders: object[]) =>
      call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: mark('Moments'),
        dueOn: '2030-06-10',
        dueTime,
        reminders,
      });
    // 60 minutes and 1 hour are one reminder, as are 1 day and 24 hours.
    refused(
      await at('14:30', [
        { amount: 60, unit: 'MINUTES' },
        { amount: 1, unit: 'HOURS' },
      ]),
      SAME_MOMENT,
    );
    refused(
      await at('14:30', [
        { amount: 1, unit: 'DAYS' },
        { amount: 24, unit: 'HOURS' },
      ]),
      SAME_MOMENT,
    );
    refused(
      await at('14:30', [
        { amount: 15, unit: 'MINUTES' },
        { amount: 15, unit: 'MINUTES', channels: ['EMAIL'] },
      ]),
      'Each reminder can be added once',
    );
    // "1 day before at 14:30" and "1 day before" a task due at 14:30 are the same moment...
    refused(
      await at('14:30', [
        { daysBefore: 1, timeOfDay: '14:30' },
        { amount: 1, unit: 'DAYS' },
      ]),
      SAME_MOMENT,
    );
    // ...but not when it is due at 16:00.
    const t = detail(
      await at('16:00', [
        { amount: 1, unit: 'DAYS' },
        { daysBefore: 1, timeOfDay: '14:30' },
        { daysBefore: 0 },
        { amount: 2, unit: 'HOURS' },
      ]),
      201,
    );
    expect(t.reminders.map(shape)).toEqual([
      [1, '14:30', null, null, true, []],
      [1, null, 1, 'DAYS', true, []],
      [0, null, 2, 'HOURS', true, []],
      [0, null, null, null, true, []],
    ]);
    // Moving the due time onto the collision is refused: the kept reminders are checked.
    refused(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { dueTime: '14:30' }),
      SAME_MOMENT,
    );
    expect((await get(t.id)).dueTime).toBe('16:00');
  });

  it('are kept by Duplicate and Save as Template', async () => {
    const t = await timed({
      reminders: [{ amount: 90, unit: 'MINUTES', channels: ['EMAIL'] }, { daysBefore: 1 }],
    });
    const copy = detail(await act(t.id, 'duplicate', people.ownerA, { keepReminders: true }), 201);
    expect(copy).toMatchObject({ dueOn: '2030-06-10', dueTime: '14:30' });
    expect(copy.reminders.map(shape)).toEqual([
      [1, null, null, null, true, []],
      [0, null, 90, 'MINUTES', true, ['EMAIL']],
    ]);
    expect(copy.reminders.map(shape)).toEqual(t.reminders.map(shape));
    const tpl = TaskTemplate.parse(
      ok(
        await call('post', `/tasks/${t.id}/save-as-template`, people.ownerA, {
          name: mark('Custom template'),
        }),
        201,
      ),
    );
    expect(tpl.reminders.map(shape)).toEqual(t.reminders.map(shape));
  });

  it('a template’s that do not fit a new task are left out, never refused', async () => {
    const tpl = TaskTemplate.parse(
      ok(
        await call('post', '/task-templates', people.ownerA, {
          name: mark('Fitting'),
          reminders: [
            { amount: 2, unit: 'HOURS' },
            { daysBefore: 1, timeOfDay: '14:30' },
            { amount: 1, unit: 'DAYS' },
            { daysBefore: 0, timeOfDay: '18:00' },
          ],
        }),
        201,
      ),
    );
    expect(tpl.reminders.map(shape)).toEqual([
      [0, null, 2, 'HOURS', true, []],
      [1, '14:30', null, null, true, []],
      [1, null, 1, 'DAYS', true, []],
      [0, '18:00', null, null, true, []],
    ]);
    const from = (body: object) =>
      create({ clientId: clients.c1, title: mark('From template'), templateId: tpl.id, ...body });
    // No due date (the template sets none): none of them.
    expect((await from({})).reminders).toEqual([]);
    // All day: the days rules only.
    expect((await from({ dueOn: '2030-07-01' })).reminders.map(shape)).toEqual([
      [1, '14:30', null, null, true, []],
      [0, '18:00', null, null, true, []],
    ]);
    // Due at 14:30: "1 day" fires with "1 day at 14:30", and 18:00 is after the due time.
    expect((await from({ dueOn: '2030-07-01', dueTime: '14:30' })).reminders.map(shape)).toEqual([
      [1, '14:30', null, null, true, []],
      [0, null, 2, 'HOURS', true, []],
    ]);
    // The same rules sent with the request are checked as sent.
    refused(
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: mark('Sent'),
        templateId: tpl.id,
        dueOn: '2030-07-01',
        reminders: [{ amount: 2, unit: 'HOURS' }],
      }),
      NEEDS_TIME,
    );
  });

  it('firm B never reads or changes firm A’s Custom reminders', async () => {
    const a = await timed({ reminders: [{ amount: 15, unit: 'MINUTES' }] });
    const asB = (method: Method, path: string, body?: object) =>
      call(method, path, people.ownerB, body, 'b');
    for (const [method, path, body] of [
      ['get', `/tasks/${a.id}`],
      ['patch', `/tasks/${a.id}`, { reminders: [{ amount: 30, unit: 'MINUTES' }] }],
      ['patch', `/tasks/${a.id}`, { allDay: true, dueTime: null }],
      ['post', `/tasks/${a.id}/duplicate`],
      ['post', `/tasks/${a.id}/save-as-template`, { name: mark('Taken') }],
    ] as const) {
      const res = await asB(method, path, body);
      expect([res.status, codeOf(res), method, path].join(' ')).toBe(
        [404, 'NOT_FOUND', method, path].join(' '),
      );
    }
    expect(await get(a.id)).toEqual(a);
    expect(a.reminders.map(shape)).toEqual([[0, null, 15, 'MINUTES', true, []]]);
  });
});

// R1 (Oct 24): Create Task and Duplicate are retry-safe by the screen's idempotency key (contract:
// work.ts IdempotencyKey). A retry of the same save returns the first task as it is now; any other
// use of the key in the firm is 409 and shows nothing; another firm's key is its own.
describe('idempotency keys', () => {
  const form = (title: string, key: string) => ({
    clientId: clients.c1,
    title,
    dueOn: '2031-04-01',
    checklist: [{ label: 'Step' }],
    reminders: [{ daysBefore: 1 }],
    idempotencyKey: key,
  });
  /** The tasks firm A keeps with this key (read as the owner role, so by firm). */
  const keyed = (key: string) =>
    inFirm('a', (tx) =>
      tx.task.findMany({
        where: { businessId: firms.a, idempotencyKey: key },
        select: { id: true, idempotencyScope: true, createdByUserId: true },
      }),
    );
  const audits = (id: string, action: string) =>
    inFirm('a', (tx) => tx.auditLog.count({ where: { entityId: id, action } }));

  it('the same key twice, one after the other or at once, makes one task, audited once', async () => {
    const key = randomUUID();
    const title = mark('Keyed');
    const first = await create(form(title, key));
    expect(await create(form(title, key))).toEqual(first);
    // The key in upper case is the same key.
    expect((await create(form(title, key.toUpperCase()))).id).toBe(first.id);
    expect(await keyed(key)).toEqual([
      { id: first.id, idempotencyScope: 'create', createdByUserId: people.ownerA.id },
    ]);
    expect(await audits(first.id, 'task.created')).toBe(1);

    const atOnce = randomUUID();
    const body = form(mark('At once'), atOnce);
    const answers = await Promise.all(
      [1, 2, 3].map(() => call('post', '/tasks', people.ownerA, body)),
    );
    const ids = answers.map((r) => detail(r, 201).id);
    expect(new Set(ids).size).toBe(1);
    const [id] = ids as [string];
    expect((await keyed(atOnce)).map((t) => t.id)).toEqual([id]);
    expect(await audits(id, 'task.created')).toBe(1);
    // Its checklist and reminders once, too.
    const made = await get(id);
    expect([made.checklistItems.length, made.reminders.length]).toEqual([1, 1]);
  });

  it('a changed body gets the first task as it is now, and changes nothing', async () => {
    const key = randomUUID();
    const first = await create(form(mark('First'), key));
    const renamed = await patch(first.id, { title: mark('Renamed'), priority: 'HIGH' });
    const retry = await create({
      ...form(mark('Changed'), key),
      priority: 'LOW',
      dueOn: '2032-01-01',
    });
    expect(retry).toEqual(renamed);
    expect(await keyed(key)).toHaveLength(1);
    expect(await audits(first.id, 'task.created')).toBe(1);
  });

  it('another member, another route or another task is 409 and shows nothing of the task', async () => {
    const key = randomUUID();
    const first = await create(form(mark('Mine'), key));
    const series = {
      clientId: clients.c1,
      title: mark('Series'),
      recurrence: { unit: 'MONTH', startOn: '2031-05-01' },
      idempotencyKey: key,
    };
    for (const res of [
      await call('post', '/tasks', people.adminA, form(mark('Mine'), key)),
      await call('post', '/tasks', people.staffA, form(mark('Mine'), key)),
      await call('post', '/tasks/drafts', people.ownerA, {
        title: mark('Draft'),
        idempotencyKey: key,
      }),
      await act(first.id, 'duplicate', people.ownerA, { idempotencyKey: key }),
      await call('post', '/task-series', people.ownerA, series),
      await act(first.id, 'convert-to-recurring', people.ownerA, {
        recurrence: { unit: 'MONTH' },
        idempotencyKey: key,
      }),
    ]) {
      expectError(res, 409, 'IDEMPOTENCY_KEY_REUSED');
      expect(JSON.stringify(res.body)).not.toContain(first.id);
    }
    expect(await keyed(key)).toHaveLength(1);
    expect(
      await inFirm('a', (tx) =>
        tx.taskSeries.count({ where: { businessId: firms.a, idempotencyKey: key } }),
      ),
    ).toBe(0);
    expect((await get(first.id)).series).toBeNull();
    // The Owner's own retry still gets it.
    expect((await create(form(mark('Mine'), key))).id).toBe(first.id);
  });

  it('Duplicate twice with one key makes one copy, also at once; the key on another task is 409', async () => {
    const source = await create({
      clientId: clients.c1,
      title: mark('Source'),
      dueOn: '2031-06-01',
      checklist: [{ label: 'Step' }],
    });
    const copies = () =>
      inFirm('a', (tx) =>
        tx.task.findMany({
          where: { businessId: firms.a, title: `${source.title} (Copy)` },
          select: { id: true, idempotencyScope: true },
          orderBy: { createdAt: 'asc' },
        }),
      );
    const key = randomUUID();
    const copy = detail(
      await act(source.id, 'duplicate', people.ownerA, { idempotencyKey: key }),
      201,
    );
    // The URL's id in upper case is the same task.
    const again = detail(
      await act(source.id.toUpperCase(), 'duplicate', people.ownerA, { idempotencyKey: key }),
      201,
    );
    expect(again).toEqual(copy);

    const atOnce = randomUUID();
    const both = await Promise.all(
      [1, 2].map(() => act(source.id, 'duplicate', people.ownerA, { idempotencyKey: atOnce })),
    );
    const [one, two] = both.map((r) => detail(r, 201).id) as [string, string];
    expect(one).toBe(two);
    expect(one).not.toBe(copy.id);
    expect(await copies()).toEqual([
      { id: copy.id, idempotencyScope: `duplicate:${source.id}` },
      { id: one, idempotencyScope: `duplicate:${source.id}` },
    ]);
    for (const id of [copy.id, one]) expect(await audits(id, 'task.duplicated')).toBe(1);

    // Without a key, with no body or an empty one, each Duplicate makes a copy, as before.
    detail(await act(source.id, 'duplicate'), 201);
    detail(await act(source.id, 'duplicate', people.ownerA, {}), 201);
    expect(await copies()).toHaveLength(4);

    const other = await create({ clientId: clients.c1, title: mark('Other') });
    expectError(
      await act(other.id, 'duplicate', people.ownerA, { idempotencyKey: key }),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    expectError(
      await act(source.id, 'duplicate', people.ownerA, { idempotencyKey: 'copy-1' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await act(source.id, 'duplicate', people.ownerA, { title: 'Not a field' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(await copies()).toHaveLength(4);
  });

  it('a retry reads the task as it is now: archived, or 404 once out of the member’s reach', async () => {
    // A client of this test's own, so moving it touches no other test.
    const own = await inFirm('a', (tx) =>
      tx.client.create({
        data: {
          businessId: firms.a,
          displayName: 'Keyed Client (fake)',
          assignedUserId: people.staffA.id,
        },
        select: { id: true },
      }),
    );
    const key = randomUUID();
    const body = { clientId: own.id, title: mark('Staff keyed'), idempotencyKey: key };
    const t = await create(body, people.staffA);
    detail(await act(t.id, 'archive'));
    expect(await create(body, people.staffA)).toMatchObject({
      id: t.id,
      archivedAt: expect.any(String) as unknown,
    });
    await inFirm('a', (tx) =>
      tx.client.update({ where: { id: own.id }, data: { assignedUserId: people.staffA2.id } }),
    );
    expectError(await call('post', '/tasks', people.staffA, body), 404, 'NOT_FOUND');
    expect(await keyed(key)).toHaveLength(1);
  });

  it('is refused on a change (400)', async () => {
    const t = await create({ clientId: clients.c1, title: mark('No key on a change') });
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, {
        title: 'Renamed',
        idempotencyKey: randomUUID(),
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect((await get(t.id)).title).toBe(t.title);
  });

  it('firm B with firm A’s key makes its own task and never reaches firm A’s', async () => {
    const key = randomUUID();
    const a = await create(form(mark('Firm A keyed'), key));
    const asB = { clientId: clients.cB, title: mark('Firm B keyed'), idempotencyKey: key };
    const b = await create(asB, people.ownerB, 'b');
    expect(b.id).not.toBe(a.id);
    expect(b.client.id).toBe(clients.cB);
    // Each firm's retry gets its own task.
    expect((await create(asB, people.ownerB, 'b')).id).toBe(b.id);
    expect((await create(form(mark('Firm A again'), key))).id).toBe(a.id);
    // Firm A's task is not firm B's to duplicate, with a new key or with A's key, which in firm
    // B already made B's own task.
    expectError(
      await call(
        'post',
        `/tasks/${a.id}/duplicate`,
        people.ownerB,
        { idempotencyKey: randomUUID() },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', `/tasks/${a.id}/duplicate`, people.ownerB, { idempotencyKey: key }, 'b'),
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
    expect(await keyed(key)).toEqual([
      { id: a.id, idempotencyScope: 'create', createdByUserId: people.ownerA.id },
    ]);
  });
});

describe('firm B against firm A', () => {
  it('never reads, changes or uses firm A’s tasks, documents or types', async () => {
    const a = await create({
      clientId: clients.c1,
      title: 'Firm A only',
      checklist: [{ label: 'Step' }],
      attachments: [{ documentId: docs.c1 }],
    });
    const type = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('A type') }), 201),
    );
    const asB = (method: Method, path: string, body?: object) =>
      call(method, path, people.ownerB, body, 'b');
    const item = a.checklistItems[0]!.id;
    const attachment = a.attachments[0]!.id;

    for (const [method, path, body] of [
      ['get', `/tasks/${a.id}`],
      ['patch', `/tasks/${a.id}`, { title: 'Taken' }],
      ['post', `/tasks/${a.id}/complete`],
      ['post', `/tasks/${a.id}/reopen`],
      ['post', `/tasks/${a.id}/cancel`],
      ['post', `/tasks/${a.id}/progress`, { progress: 'WAITING' }],
      ['post', `/tasks/${a.id}/duplicate`],
      ['post', `/tasks/${a.id}/archive`],
      ['post', `/tasks/${a.id}/restore`],
      ['post', `/tasks/${a.id}/checklist/${item}/complete`],
      ['post', `/tasks/${a.id}/checklist/${item}/reopen`],
      ['put', `/tasks/${a.id}/checklist/order`, { ids: [item] }],
      ['post', `/tasks/${a.id}/attachments`, { documentId: docs.c1 }],
      ['patch', `/tasks/${a.id}/attachments/${attachment}`, { clientVisible: true }],
      ['delete', `/tasks/${a.id}/attachments/${attachment}`],
      ['put', `/task-types/${type.id}`, { name: 'Taken' }],
      ['post', `/task-types/${type.id}/archive`],
      ['post', `/task-types/${type.id}/restore`],
    ] as const) {
      const res = await asB(method, path, body);
      expect([res.status, codeOf(res), method, path].join(' ')).toBe(
        [404, 'NOT_FOUND', method, path].join(' '),
      );
    }

    // Firm A's records in firm B's bodies are refused as if they did not exist.
    const own = await create({ clientId: clients.cB, title: 'Firm B task' }, people.ownerB, 'b');
    for (const body of [
      { clientId: clients.c1, title: 'Into A' },
      { clientId: clients.cB, title: 'x', typeId: type.id },
      { clientId: clients.cB, title: 'x', dependsOnTaskId: a.id },
      { clientId: clients.cB, title: 'x', attachments: [{ documentId: docs.c1 }] },
      { clientId: clients.cB, title: 'x', additionalAssigneeIds: [people.ownerA.id] },
      { clientId: clients.cB, title: 'x', assignedUserId: people.ownerA.id },
    ]) {
      const res = await asB('post', '/tasks', body);
      expect(res.status, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    expect((await asB('patch', `/tasks/${own.id}`, { dependsOnTaskId: a.id })).status).toBe(400);
    // Its own document attaches; firm A's does not.
    expect((await asB('post', `/tasks/${own.id}/attachments`, { documentId: docB })).status).toBe(
      201,
    );
    expectError(
      await asB('post', `/tasks/${own.id}/attachments`, { documentId: docs.c1 }),
      409,
      'ATTACHMENT_NOT_ALLOWED',
    );

    // Only firm A's tasks: nothing found, like any one task of another firm.
    expectError(
      await asB('post', '/tasks/bulk', { action: 'COMPLETE', ids: [a.id, randomUUID()] }),
      404,
      'NOT_FOUND',
    );
    // Mixed with its own, bulk skips it as NOT_FOUND and changes nothing.
    const bulk = BulkTaskResult.parse(
      ok(await asB('post', '/tasks/bulk', { action: 'COMPLETE', ids: [a.id, own.id] })),
    );
    expect(bulk).toEqual({ updated: 1, skipped: [{ id: a.id, reason: 'NOT_FOUND' }] });

    // Lists show nothing of firm A's.
    const overview = TaskOverviewPage.parse(ok(await asB('get', '/tasks/overview?pageSize=100')));
    expect(overview.items.map((t) => t.id)).toEqual(expect.not.arrayContaining([a.id]));
    expect(TaskTypeList.parse(ok(await asB('get', '/task-types'))).items).toEqual([]);
    expectError(
      await call('get', `/tasks/${a.id}`, people.ownerB, undefined, 'a'),
      404,
      'NOT_FOUND',
    );

    expect(await get(a.id)).toEqual(a);
  });
});

describe("a planning plan's implementation task (Tax Planning Review 2 C15)", () => {
  it("links the task to one of the client's open plans, never another's", async () => {
    const plans = await inFirm('a', async (tx) => {
      const make = (clientId: string, status: 'IN_PROGRESS' | 'CLOSED') =>
        tx.taxPlan.create({
          data: {
            businessId: firms.a,
            clientId,
            name: mark('Implementation plan'),
            planYear: 2027,
            status,
          },
          select: { id: true },
        });
      return {
        open: (await make(clients.c1, 'IN_PROGRESS')).id,
        other: (await make(clients.c2, 'IN_PROGRESS')).id,
        closed: (await make(clients.c1, 'CLOSED')).id,
      };
    });
    const task = await create({
      clientId: clients.c1,
      taxPlanId: plans.open,
      title: mark('Open the 401(k) account'),
    });
    expect(
      await inFirm('a', (tx) =>
        tx.task.findUniqueOrThrow({ where: { id: task.id }, select: { taxPlanId: true } }),
      ),
    ).toEqual({ taxPlanId: plans.open });
    for (const taxPlanId of [plans.other, plans.closed, randomUUID()]) {
      expectError(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          taxPlanId,
          title: mark('Refused'),
        }),
        404,
        'NOT_FOUND',
      );
    }
  });
});

describe('Related To by record type and a custom note (Tasks Review Two T-C10)', () => {
  const records = async () =>
    inFirm('a', async (tx) => {
      const plan = (clientId: string) =>
        tx.taxPlan
          .create({
            data: {
              businessId: firms.a,
              clientId,
              name: mark('Related plan'),
              planYear: 2027,
              status: 'IN_PROGRESS',
            },
            select: { id: true },
          })
          .then((r) => r.id);
      const deadline = (clientId: string, archived = false) =>
        tx.complianceDeadline.create({
          data: {
            businessId: firms.a,
            clientId,
            name: mark('Related deadline'),
            type: 'TAX_FILING',
            dueOn: new Date('2027-04-15T00:00:00.000Z'),
            ...(archived ? { archivedAt: new Date() } : {}),
          },
          select: { id: true, name: true },
        });
      return {
        plan1: await plan(clients.c1),
        plan2: await plan(clients.c2),
        deadline1: await deadline(clients.c1),
        deadline2: await deadline(clients.c2),
        archived1: await deadline(clients.c1, true),
      };
    });
  const search = async (term: string) =>
    (
      ok(
        await call(
          'get',
          `/tasks/overview?view=all&pageSize=100&search=${encodeURIComponent(term)}`,
          people.ownerA,
        ),
      ) as { items: { id: string }[] }
    ).items.map((t) => t.id);

  it("a task relates to the client's engagement, plan or deadline, or a custom note, and Edit changes it", async () => {
    const r = await records();
    const onDeadline = await create({
      clientId: clients.c1,
      deadlineId: r.deadline1.id,
      title: mark('Prepare the extension'),
    });
    expect(onDeadline.deadline).toEqual({ id: r.deadline1.id, name: r.deadline1.name });
    expect([onDeadline.engagement, onDeadline.taxPlan, onDeadline.relatedText]).toEqual([
      null,
      null,
      null,
    ]);
    const note = mark('Year-end catch-up');
    const custom = await create({
      clientId: clients.c1,
      relatedText: `  ${note} `,
      title: mark('Catch up'),
    });
    expect([custom.relatedText, custom.engagement]).toEqual([note, null]);
    // Related To is searched: the custom note and the deadline's name.
    expect(await search(note)).toEqual([custom.id]);
    expect(await search(r.deadline1.name)).toEqual([onDeadline.id]);
    // A record or a note, never an engagement and a note together.
    const both = await call('post', '/tasks', people.ownerA, {
      clientId: clients.c1,
      engagementId: engagements.e1,
      relatedText: 'Fake note',
      title: mark('Refused'),
    });
    expectError(both, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(both.body)).toContain('relatedText');
    // Edit changes it: to a plan with a note, then to an engagement once the note is cleared.
    const edited = await patch(onDeadline.id, {
      deadlineId: null,
      taxPlanId: r.plan1,
      relatedText: 'Fake planning note',
    });
    expect([edited.deadline, edited.taxPlan?.id, edited.relatedText]).toEqual([
      null,
      r.plan1,
      'Fake planning note',
    ]);
    expectError(
      await call('patch', `/tasks/${onDeadline.id}`, people.ownerA, {
        engagementId: engagements.e1,
      }),
      400,
      'VALIDATION_FAILED',
    );
    const toEngagement = await patch(onDeadline.id, {
      engagementId: engagements.e1,
      relatedText: null,
    });
    expect([toEngagement.engagement?.id, toEngagement.relatedText]).toEqual([engagements.e1, null]);
    // Another client's records, an archived deadline and an unknown id are refused.
    for (const [body, status, code] of [
      [{ deadlineId: r.deadline2.id }, 404, 'NOT_FOUND'],
      [{ deadlineId: r.archived1.id }, 404, 'NOT_FOUND'],
      [{ deadlineId: randomUUID() }, 404, 'NOT_FOUND'],
      [{ taxPlanId: r.plan2 }, 404, 'NOT_FOUND'],
      [{ engagementId: engagements.e2 }, 409, 'ENGAGEMENT_MISMATCH'],
    ] as const) {
      expectError(
        await call('patch', `/tasks/${onDeadline.id}`, people.ownerA, body),
        status,
        code,
      );
      expectError(
        await call('post', '/tasks', people.ownerA, {
          clientId: clients.c1,
          title: mark('Refused'),
          ...body,
        }),
        status,
        code,
      );
    }
    expect((await get(onDeadline.id)).engagement?.id).toBe(engagements.e1);
  });

  it('a draft keeps its Related To through save, edit and publish; a new client drops the old records', async () => {
    const r = await records();
    const saved = ok(
      await call('post', '/tasks/drafts', people.ownerA, {
        clientId: clients.c1,
        deadlineId: r.deadline1.id,
        relatedText: 'Fake draft note',
        title: mark('Draft with Related To'),
      }),
      201,
    ) as { id: string; deadline: { id: string } | null; relatedText: string | null };
    expect([saved.deadline?.id, saved.relatedText]).toEqual([r.deadline1.id, 'Fake draft note']);
    // Another client: the first client's deadline goes, the note stays; its records are refused.
    const moved = ok(
      await call('patch', `/tasks/drafts/${saved.id}`, people.ownerA, { clientId: clients.c2 }),
    ) as { deadline: unknown; relatedText: string | null };
    expect([moved.deadline, moved.relatedText]).toEqual([null, 'Fake draft note']);
    expectError(
      await call('patch', `/tasks/drafts/${saved.id}`, people.ownerA, {
        deadlineId: r.deadline1.id,
      }),
      404,
      'NOT_FOUND',
    );
    const published = detail(
      await call('post', `/tasks/drafts/${saved.id}/publish`, people.ownerA, {
        taxPlanId: r.plan2,
      }),
    );
    expect([published.client.id, published.taxPlan?.id, published.relatedText]).toEqual([
      clients.c2,
      r.plan2,
      'Fake draft note',
    ]);
  });
});

describe('a task names its exact tax return (Tax Returns Review Two F03)', () => {
  /** A return of the client with no service, as Create New Return makes it. */
  const taxReturn = (firm: 'a' | 'b', clientId: string, taxYear: number) =>
    inFirm(
      firm,
      async (tx) =>
        (
          await tx.taxReturn.create({
            data: {
              businessId: firms[firm],
              clientId,
              taxYear,
              filingType: 'INDIVIDUAL',
              formType: '1040',
            },
            select: { id: true },
          })
        ).id,
    );

  it('links a return without a service, shows it, refuses another client’s or firm’s, and clears', async () => {
    const r2024 = await taxReturn('a', clients.c1, 2024);
    const r2025 = await taxReturn('a', clients.c1, 2025);
    const t = await create({
      clientId: clients.c1,
      title: mark('Fix the 2025 return'),
      taxReturnId: r2025,
    });
    expect(t.taxReturn).toEqual({ id: r2025, name: 'Tax return 2025 (1040)' });
    expect(t.engagement).toBeNull();
    expect((await get(t.id)).taxReturn?.id).toBe(r2025);
    // Another return of the same client: the task names that one instead.
    expect((await patch(t.id, { taxReturnId: r2024 })).taxReturn?.name).toBe(
      'Tax return 2024 (1040)',
    );
    // Another client's return, or another firm's: not found.
    const theirs = await taxReturn('a', clients.c2, 2025);
    expectError(
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: mark('Wrong return'),
        taxReturnId: theirs,
      }),
      404,
      'NOT_FOUND',
    );
    const firmB = await taxReturn('b', clients.cB, 2025);
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { taxReturnId: firmB }),
      404,
      'NOT_FOUND',
    );
    expect((await patch(t.id, { taxReturnId: null })).taxReturn).toBeNull();
  });

  it('a draft keeps the return through publish; another client drops it', async () => {
    const r = await taxReturn('a', clients.c1, 2023);
    const saved = ok(
      await call('post', '/tasks/drafts', people.ownerA, {
        clientId: clients.c1,
        taxReturnId: r,
        title: mark('Draft for the 2023 return'),
      }),
      201,
    ) as { id: string; taxReturn: { id: string } | null };
    expect(saved.taxReturn?.id).toBe(r);
    const published = detail(
      await call('post', `/tasks/drafts/${saved.id}/publish`, people.ownerA, {}),
    );
    expect(published.taxReturn?.id).toBe(r);
    const other = ok(
      await call('post', '/tasks/drafts', people.ownerA, {
        clientId: clients.c1,
        taxReturnId: r,
        title: mark('Draft moved'),
      }),
      201,
    ) as { id: string };
    const moved = ok(
      await call('patch', `/tasks/drafts/${other.id}`, people.ownerA, { clientId: clients.c2 }),
    ) as { taxReturn: unknown };
    expect(moved.taxReturn).toBeNull();
  });
});

describe('a task keeps a link to the invoice it is about (Invoices Review 3 R11)', () => {
  /** An invoice of the client, as Create Invoice makes it (a draft is enough for a link). */
  const invoice = (firm: 'a' | 'b', clientId: string) =>
    inFirm(firm, async (tx) => {
      const row = await tx.invoice.create({
        data: {
          businessId: firms[firm],
          clientId,
          number: `INV-R11-${randomUUID().slice(0, 8)}`,
        },
        select: { id: true, number: true },
      });
      return row;
    });

  it('saves the link, reopens with it, refuses another client’s or firm’s, and clears', async () => {
    const mine = await invoice('a', clients.c1);
    const t = await create({
      clientId: clients.c1,
      title: `Follow up on ${mine.number}`,
      details: `About invoice ${mine.number}.`,
      invoiceId: mine.id,
    });
    expect(t.invoice).toEqual({ id: mine.id, name: mine.number });
    // Reopened (Edit, the task page), the link is still there.
    expect((await get(t.id)).invoice).toEqual({ id: mine.id, name: mine.number });
    // Staff reaching the client read it too.
    expect((await get(t.id, people.staffA)).invoice?.id).toBe(mine.id);
    // Another invoice of the same client replaces it.
    const second = await invoice('a', clients.c1);
    expect((await patch(t.id, { invoiceId: second.id })).invoice?.name).toBe(second.number);
    // Another client's invoice, or another firm's: not found, and nothing changes.
    const theirs = await invoice('a', clients.c2);
    expectError(
      await call('post', '/tasks', people.ownerA, {
        clientId: clients.c1,
        title: mark('Wrong invoice'),
        invoiceId: theirs.id,
      }),
      404,
      'NOT_FOUND',
    );
    const firmB = await invoice('b', clients.cB);
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerA, { invoiceId: firmB.id }),
      404,
      'NOT_FOUND',
    );
    expect((await get(t.id)).invoice?.id).toBe(second.id);
    expect((await patch(t.id, { invoiceId: null })).invoice).toBeNull();
    // The change is audited by the invoice's number, never its id alone.
    const audits = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { entityId: t.id, action: 'task.updated' },
        select: { metadata: true },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(JSON.stringify(audits.map((a) => a.metadata))).toContain(second.number);
  });

  it('a draft keeps the invoice through publish; another client drops it', async () => {
    const mine = await invoice('a', clients.c1);
    const saved = ok(
      await call('post', '/tasks/drafts', people.ownerA, {
        clientId: clients.c1,
        invoiceId: mine.id,
        title: mark('Draft on an invoice'),
      }),
      201,
    ) as { id: string; invoice: { id: string; name: string } | null };
    expect(saved.invoice).toEqual({ id: mine.id, name: mine.number });
    const reopened = ok(await call('get', `/tasks/drafts/${saved.id}`, people.ownerA)) as {
      invoice: { id: string } | null;
    };
    expect(reopened.invoice?.id).toBe(mine.id);
    const published = detail(
      await call('post', `/tasks/drafts/${saved.id}/publish`, people.ownerA, {}),
    );
    expect(published.invoice?.id).toBe(mine.id);
    const other = ok(
      await call('post', '/tasks/drafts', people.ownerA, {
        clientId: clients.c1,
        invoiceId: mine.id,
        title: mark('Draft moved to another client'),
      }),
      201,
    ) as { id: string };
    const moved = ok(
      await call('patch', `/tasks/drafts/${other.id}`, people.ownerA, { clientId: clients.c2 }),
    ) as { invoice: unknown };
    expect(moved.invoice).toBeNull();
    // A draft with no client takes no invoice.
    expectError(
      await call('post', '/tasks/drafts', people.ownerA, {
        invoiceId: mine.id,
        title: mark('No client yet'),
      }),
      400,
      'VALIDATION_FAILED',
    );
  });
});

// Octavia's Tasks Review 3 (Tumit): Show to Client shares a staff-only file when asked (R01), a
// change keeps its before and after and a refused one is logged apart (R05), Duplicate starts
// with reminders and client visibility off (R06).
describe('Tasks Review 3', () => {
  type Tx = Parameters<Parameters<typeof inFirm>[1]>[0];
  const fileOf = (tx: Tx, clientId: string, extra: object = {}) =>
    tx.document
      .create({
        data: {
          businessId: firms.a,
          clientId,
          engagementId: engagements.e1,
          direction: 'INTERNAL',
          fileName: 'fake.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: 'a'.repeat(64),
          s3Key: `tenant/${firms.a}/r55/${randomUUID()}`,
          ...extra,
        },
        select: { id: true },
      })
      .then((d) => d.id);
  const directionOf = (id: string) =>
    inFirm('a', (tx) =>
      tx.document.findUniqueOrThrow({ where: { id }, select: { direction: true } }),
    ).then((d) => d.direction);
  const show = (taskId: string, attachmentId: string, body: object, who: Who = people.ownerA) =>
    call('patch', `/tasks/${taskId}/attachments/${attachmentId}`, who, body);

  it('R01: Show to Client asks first, then shares a staff-only file; a firm folder or Trash says why', async () => {
    const [plain, inFolder, trashed] = await inFirm('a', async (tx) => {
      const folder = await tx.documentFolder.create({
        data: { businessId: firms.a, name: mark('Firm folder'), scope: 'FIRM' },
        select: { id: true },
      });
      return [
        await fileOf(tx, clients.c1),
        await fileOf(tx, clients.c1, { folderId: folder.id }),
        await fileOf(tx, clients.c1),
      ];
    });
    const t = await create({
      clientId: clients.c1,
      title: mark('R01 files'),
      clientVisible: true,
      attachments: [{ documentId: plain }, { documentId: inFolder }, { documentId: trashed }],
    });
    await inFirm('a', (tx) =>
      tx.document.update({ where: { id: trashed }, data: { trashedAt: new Date() } }),
    );
    const row = (doc: string) => t.attachments.find((a) => a.documentId === doc)!.id;

    // Asked first: nothing changes until the member says share.
    expectError(await show(t.id, row(plain), { clientVisible: true }), 409, 'ATTACHMENT_INTERNAL');
    expect(await directionOf(plain)).toBe('INTERNAL');
    const shown = TaskAttachment.parse(
      ok(await show(t.id, row(plain), { clientVisible: true, shareDocument: true })),
    );
    expect(shown.clientVisible).toBe(true);
    expect(await directionOf(plain)).toBe('FIRM_TO_CLIENT');
    // Shared once: the switch then works both ways without asking again.
    expect(
      TaskAttachment.parse(ok(await show(t.id, row(plain), { clientVisible: false })))
        .clientVisible,
    ).toBe(false);
    expect(
      TaskAttachment.parse(ok(await show(t.id, row(plain), { clientVisible: true }))).clientVisible,
    ).toBe(true);

    // Firm Documents' rules: a firm folder's file and a file in Trash are never shared.
    // Lead follow-up: each reason has its own code, so the firm sees exactly why.
    for (const [doc, why] of [
      [inFolder, 'ATTACHMENT_FIRM_ONLY'],
      [trashed, 'ATTACHMENT_IN_TRASH'],
    ] as const) {
      expectError(
        await show(t.id, row(doc), { clientVisible: true, shareDocument: true }),
        409,
        why,
      );
      expect(await directionOf(doc)).toBe('INTERNAL');
    }

    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { entityId: { in: [t.id, plain] } },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audit.find((r) => r.action === 'document.visibility_changed')?.metadata).toEqual({
      clientId: clients.c1,
      from: 'INTERNAL',
      to: 'FIRM_TO_CLIENT',
      taskId: t.id,
    });
    expect(
      audit.find(
        (r) =>
          r.action === 'task.attachment_updated' &&
          (r.metadata as { sharedDocument?: boolean }).sharedDocument,
      ),
    ).toBeTruthy();
    // Each refusal is its own entry on the task.
    const refused = audit.filter((r) => r.action === 'task.update_failed');
    expect(refused).toHaveLength(2);
    expect(refused[0]?.metadata).toMatchObject({
      clientId: clients.c1,
      attempted: 'attachment',
      reason: 'ATTACHMENT_FIRM_ONLY',
    });
    expect(refused[1]?.metadata).toMatchObject({ reason: 'ATTACHMENT_IN_TRASH' });
  });

  it('R01: sharing from a task needs what Firm Documents needs (DOCUMENTS EDIT)', async () => {
    const { clientId, file } = await inFirm('a', async (tx) => {
      const c = await tx.client.create({
        data: {
          businessId: firms.a,
          displayName: 'Task Client c4 (fake)',
          assignedUserId: people.staffA3.id,
        },
        select: { id: true },
      });
      const member = await tx.membership.findFirstOrThrow({
        where: { businessId: firms.a, userId: people.staffA3.id },
        select: { id: true },
      });
      await tx.memberPermission.create({
        data: {
          businessId: firms.a,
          membershipId: member.id,
          module: 'DOCUMENTS',
          capability: 'EDIT',
          granted: false,
        },
      });
      const { serviceId } = await tx.engagement.findUniqueOrThrow({
        where: { id: engagements.e1 },
        select: { serviceId: true },
      });
      const e = await tx.engagement.create({
        data: { businessId: firms.a, clientId: c.id, serviceId, title: 'c4 (fake)' },
        select: { id: true },
      });
      return { clientId: c.id, file: await fileOf(tx, c.id, { engagementId: e.id }) };
    });
    const t = await create(
      { clientId, title: mark('R01 grant'), attachments: [{ documentId: file }] },
      people.staffA3,
    );
    expectError(
      await show(
        t.id,
        t.attachments[0]!.id,
        { clientVisible: true, shareDocument: true },
        people.staffA3,
      ),
      403,
      'FORBIDDEN',
    );
    expect(await directionOf(file)).toBe('INTERNAL');
  });

  it('R05: a change records before and after; a refused one is logged apart, with why', async () => {
    const first = await create({ clientId: clients.c1, title: mark('R05 first') });
    const t = await create({
      clientId: clients.c1,
      title: mark('R05 second'),
      dueOn: '2030-08-01',
      dependsOnTaskId: first.id,
    });
    await patch(t.id, { priority: 'HIGH', dueOn: '2030-08-15', title: mark('R05 renamed') });
    // A loop: the first may not wait for the second.
    expectError(
      await call('patch', `/tasks/${first.id}`, people.ownerA, { dependsOnTaskId: t.id }),
      400,
      'DEPENDENCY_CYCLE',
    );
    // Completing while the prerequisite is open.
    expectError(await act(t.id, 'complete'), 409, 'DEPENDENCY_OPEN');
    const rows = (id: string) =>
      inFirm('a', (tx) =>
        tx.auditLog.findMany({ where: { entityId: id }, orderBy: { createdAt: 'asc' } }),
      );
    const updated = (await rows(t.id)).find((r) => r.action === 'task.updated');
    expect(updated?.metadata).toMatchObject({
      fields: ['dueOn', 'priority', 'title'],
      changes: {
        priority: { from: 'MEDIUM', to: 'HIGH' },
        dueOn: { from: '2030-08-01', to: '2030-08-15' },
        title: 'changed',
      },
    });
    expect(JSON.stringify(updated?.metadata)).not.toContain('R05 renamed');
    // The edit form sends every field: a list sent as it was is no change; a new one is.
    await patch(t.id, {
      checklist: [],
      additionalAssigneeIds: [],
      priority: 'HIGH',
      reminders: [{ daysBefore: 2 }],
    });
    const second = (await rows(t.id)).filter((r) => r.action === 'task.updated')[1];
    expect((second?.metadata as { changes: unknown }).changes).toEqual({ reminders: 'changed' });
    // Lead follow-up: a related record is recorded by its name, never its id.
    const third = await create({ clientId: clients.c1, title: mark('R05 third') });
    await patch(t.id, { dependsOnTaskId: third.id });
    const moved = (await rows(t.id)).filter((r) => r.action === 'task.updated')[2];
    expect((moved?.metadata as { changes: unknown }).changes).toEqual({
      dependsOnTaskId: { from: first.title, to: third.title },
    });
    expect(JSON.stringify(moved?.metadata)).not.toContain(third.id);
    const cycle = (await rows(first.id)).filter((r) => r.action === 'task.update_failed');
    expect(cycle.map((r) => r.metadata)).toEqual([
      {
        clientId: clients.c1,
        attempted: 'update',
        fields: ['dependsOnTaskId'],
        reason: 'DEPENDENCY_CYCLE',
        message: 'That would make the tasks wait for each other',
      },
    ]);
    // The refused change left the first task as it was.
    expect((await get(first.id)).dependsOn).toBeNull();
    const open = (await rows(t.id)).filter((r) => r.action === 'task.update_failed');
    expect(open.map((r) => r.metadata)).toEqual([
      expect.objectContaining({ attempted: 'completed', reason: 'DEPENDENCY_OPEN' }),
    ]);
    // A task another firm cannot reach writes nothing there.
    expectError(
      await call('patch', `/tasks/${t.id}`, people.ownerB, { priority: 'LOW' }, 'b'),
      404,
      'NOT_FOUND',
    );
    expect((await rows(t.id)).filter((r) => r.action === 'task.update_failed')).toHaveLength(1);
  });

  it('R05 (lead fix): a move to another record of the same name is still recorded', async () => {
    // Related records can share names; audit compares their ids while showing their names.
    const title = mark('R05 same title');
    const [one, two] = [
      await create({ clientId: clients.c1, title }),
      await create({ clientId: clients.c1, title }),
    ];
    const name = mark('R05 same related record');
    const records = await inFirm('a', async (tx) => {
      const serviceId = (
        await tx.engagement.findUniqueOrThrow({
          where: { id: engagements.e1 },
          select: { serviceId: true },
        })
      ).serviceId;
      const engagement = () =>
        tx.engagement.create({
          data: { businessId: firms.a, clientId: clients.c1, serviceId, title: name },
          select: { id: true },
        });
      const plan = () =>
        tx.taxPlan.create({
          data: {
            businessId: firms.a,
            clientId: clients.c1,
            name,
            planYear: 2028,
            status: 'IN_PROGRESS',
          },
          select: { id: true },
        });
      const deadline = (dueOn: string) =>
        tx.complianceDeadline
          .create({
            data: {
              businessId: firms.a,
              clientId: clients.c1,
              name,
              type: 'TAX_FILING',
              dueOn: new Date(`${dueOn}T00:00:00.000Z`),
            },
            select: { id: true },
          })
          .then((d) => d.id);
      const taxReturn = () =>
        tx.taxReturn.create({
          data: {
            businessId: firms.a,
            clientId: clients.c1,
            taxYear: 2028,
            filingType: 'INDIVIDUAL',
            formType: '1040',
          },
          select: { id: true },
        });
      return {
        engagements: [await engagement(), await engagement()].map((item) => item.id),
        plans: [await plan(), await plan()].map((item) => item.id),
        deadlines: [await deadline('2027-04-15'), await deadline('2028-04-15')],
        returns: [(await taxReturn()).id, (await taxReturn()).id],
      };
    });

    const engagementTask = await create({
      clientId: clients.c1,
      title: mark('R05 same-name engagement'),
      engagementId: records.engagements[0],
    });
    await patch(engagementTask.id, { engagementId: records.engagements[1] });
    const planTask = await create({
      clientId: clients.c1,
      title: mark('R05 same-name plan'),
      taxPlanId: records.plans[0],
    });
    await patch(planTask.id, { taxPlanId: records.plans[1] });
    const periodTask = await create({
      clientId: clients.c1,
      title: mark('R05 same-name period records'),
      deadlineId: records.deadlines[0],
      taxReturnId: records.returns[0],
    });
    const movedPeriod = await patch(periodTask.id, {
      deadlineId: records.deadlines[1],
      taxReturnId: records.returns[1],
    });
    expect([movedPeriod.deadline?.id, movedPeriod.taxReturn?.id]).toEqual([
      records.deadlines[1],
      records.returns[1],
    ]);

    const dependencyTask = await create({
      clientId: clients.c1,
      title: mark('R05 same-name move'),
      dependsOnTaskId: one.id,
    });
    const movedDependency = await patch(dependencyTask.id, { dependsOnTaskId: two.id });
    expect(movedDependency.dependsOn?.id).toBe(two.id);

    const audit = (id: string) =>
      inFirm('a', (tx) =>
        tx.auditLog.findFirst({
          where: { entityId: id, action: 'task.updated' },
          select: { metadata: true },
        }),
      );
    expect((await audit(engagementTask.id))?.metadata).toMatchObject({
      fields: ['engagementId'],
      changes: { engagementId: { from: name, to: name } },
    });
    expect((await audit(planTask.id))?.metadata).toMatchObject({
      fields: ['taxPlanId'],
      changes: { taxPlanId: { from: name, to: name } },
    });
    expect((await audit(periodTask.id))?.metadata).toMatchObject({
      fields: ['deadlineId', 'taxReturnId'],
      changes: {
        deadlineId: { from: name, to: name },
        taxReturnId: { from: 'Tax return 2028 (1040)', to: 'Tax return 2028 (1040)' },
      },
    });
    expect((await audit(dependencyTask.id))?.metadata).toMatchObject({
      fields: ['dependsOnTaskId'],
      changes: { dependsOnTaskId: { from: title, to: title } },
    });
  });

  it('R05: same-name assignee swaps and task type/service ID changes are audited', async () => {
    const assigned = await create({
      clientId: clients.c1,
      title: mark('R05 same-name assignee'),
      assignedUserId: people.staffA.id,
    });
    await inFirm('a', (tx) =>
      tx.client.update({
        where: { id: clients.c1 },
        data: { assignedUserId: people.staffTwin.id },
      }),
    );
    await patch(assigned.id, { assignedUserId: people.staffTwin.id });
    await inFirm('a', (tx) =>
      tx.client.update({
        where: { id: clients.c1 },
        data: { assignedUserId: people.staffA.id },
      }),
    );

    const collaborators = await create({
      clientId: clients.c3,
      title: mark('R05 same-name collaborators'),
      additionalAssigneeIds: [people.staffA.id],
    });
    await patch(collaborators.id, { additionalAssigneeIds: [people.staffTwin.id] });

    // Task type and service names are unique inside a firm, so same-name swaps cannot exist
    // there; these cover the audited type and service ID changes.
    const firstType = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('R05 type one') }), 201),
    );
    const secondType = TaskType.parse(
      ok(await call('post', '/task-types', people.ownerA, { name: mark('R05 type two') }), 201),
    );
    const typed = await create({
      clientId: clients.c1,
      title: mark('R05 type id'),
      typeId: firstType.id,
    });
    await patch(typed.id, { typeId: secondType.id });

    const serviceTask = await create({
      clientId: clients.c1,
      title: mark('R05 service id'),
      serviceId: services.bookkeeping,
    });
    await patch(serviceTask.id, { serviceId: services.second });

    const audit = (id: string) =>
      inFirm('a', (tx) =>
        tx.auditLog.findFirst({
          where: { entityId: id, action: 'task.updated' },
          select: { metadata: true },
        }),
      );
    expect((await audit(assigned.id))?.metadata).toMatchObject({
      fields: ['assignedUserId'],
      changes: { assignedUserId: { from: 'Fake R55t staffA', to: 'Fake R55t staffA' } },
    });
    expect((await audit(collaborators.id))?.metadata).toMatchObject({
      fields: ['additionalAssigneeIds'],
      changes: { additionalAssigneeIds: { from: 'Fake R55t staffA', to: 'Fake R55t staffA' } },
    });
    expect((await audit(typed.id))?.metadata).toMatchObject({
      fields: ['typeId'],
      changes: { typeId: { from: firstType.name, to: secondType.name } },
    });
    expect((await audit(serviceTask.id))?.metadata).toMatchObject({
      fields: ['serviceId'],
      changes: { serviceId: { from: 'Bookkeeping', to: `Other service ${run}` } },
    });
  });

  it('R06: Duplicate starts with reminders and client visibility off unless asked; the source stays', async () => {
    const t = await create({
      clientId: clients.c1,
      title: mark('R06 source'),
      dueOn: '2030-09-01',
      clientVisible: true,
      reminders: [{ daysBefore: 1 }, { daysBefore: 3 }],
    });
    const plain = detail(await act(t.id, 'duplicate'), 201);
    expect(plain).toMatchObject({ clientVisible: false, reminders: [] });
    const kept = detail(
      await act(t.id, 'duplicate', people.ownerA, {
        keepReminders: true,
        keepClientVisible: true,
      }),
      201,
    );
    expect(kept.clientVisible).toBe(true);
    expect(kept.reminders).toHaveLength(2);
    const onlyReminders = detail(
      await act(t.id, 'duplicate', people.ownerA, { keepReminders: true }),
      201,
    );
    expect(onlyReminders).toMatchObject({ clientVisible: false });
    expect(onlyReminders.reminders).toHaveLength(2);
    // The source is not changed.
    const source = await get(t.id);
    expect(source.clientVisible).toBe(true);
    expect(source.reminders).toHaveLength(2);
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findFirst({ where: { entityId: plain.id, action: 'task.duplicated' } }),
    );
    expect(audit?.metadata).toEqual({
      clientId: clients.c1,
      from: t.id,
      reminders: 0,
      clientVisible: false,
    });
    expectError(
      await act(t.id, 'duplicate', people.ownerA, { keepReminders: 'yes' }),
      400,
      'VALIDATION_FAILED',
    );
  });
});
