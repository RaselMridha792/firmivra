// End-to-end: Audit Log Review 3 (firmivra-team #82), on synthetic data only. Signer attribution
// (AL-R01), record names and links (AL-R02), the affected-client filter (AL-R04), the total and
// outcome (AL-R05), and the verification rows: permissions (AL-R06), coverage (AL-R07), the full
// filtered export (AL-R08), time boundaries (AL-R09), before-and-after values (AL-R10), redaction
// (AL-R11), retention (AL-R12) and integrity (AL-R13).
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, type Prisma, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { type AuditEntry, AuditLogPage } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { AuditService } from '../../src/audit/audit.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r3al-${key}-${run}@r3al.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  managerA: person('manager-a'),
  bookkeeperA: person('bookkeeper-a'),
  taxPreparerA: person('tax-preparer-a'),
  clientSupportA: person('client-support-a'),
  businessConsultantA: person('business-consultant-a'),
  readOnlyA: person('read-only-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
const ids = {
  clientX: randomUUID(),
  clientY: randomUUID(),
  clientB: randomUUID(),
  account: randomUUID(),
  task: randomUUID(),
  goneTask: randomUUID(),
  request: randomUUID(),
  recipient: randomUUID(),
};
const SIGNER_EMAIL = `signer-${run}@r3al.test`;
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const now = Date.now();
const at = (msAgo: number) => new Date(now - msAgo);

let app: INestApplication;
const tokens = new Map<string, string>();
let viewerSeq = 0;
const newViewer = () => `198.19.${(viewerSeq >> 8) & 255}.${viewerSeq++ & 255}`;

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`)
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

async function call(
  path: string,
  who: { email: string } | null,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    .get(`/api/v1/business/audit-log${path}`)
    .set('x-business-id', firms[firm].id)
    .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`);
  return who ? req.set('authorization', `Bearer ${await tokenFor(who.email)}`) : req;
}

const read = async (
  query: string,
  who: { email: string } = people.ownerA,
  firm: 'a' | 'b' = 'a',
) => {
  const res = await call(query, who, firm);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return AuditLogPage.parse(res.body);
};

/** Every page of a read, following nextCursor. */
async function all(query: string, limit = 50): Promise<{ items: AuditEntry[]; total: number }> {
  const items: AuditEntry[] = [];
  let cursor: string | null = null;
  let total = -1;
  const sep = query ? '&' : '?';
  do {
    const c: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    const page = await read(`${query}${sep}limit=${limit}${c}`);
    if (page.total === undefined) throw new Error('Expected current API to return a total');
    if (total === -1) total = page.total;
    // Every page counts the whole read.
    expect(page.total).toBe(total);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return { items, total };
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const owner = () => createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

/** Rows written straight into a firm's log (as other modules write them). */
async function seed(businessId: string, rows: Prisma.AuditLogCreateManyInput[]): Promise<void> {
  const db = owner();
  await runInScope(db, { kind: 'business', businessId }, (tx) =>
    tx.auditLog.createMany({ data: rows.map((r) => ({ ...r, businessId })) }),
  );
  await db.$disconnect();
}

async function rowsWhere(businessId: string, where: Prisma.AuditLogWhereInput) {
  const db = owner();
  const rows = await runInScope(db, { kind: 'business', businessId }, (tx) =>
    tx.auditLog.findMany({
      where: { AND: [{ businessId }, where] },
      orderBy: { createdAt: 'asc' },
    }),
  );
  await db.$disconnect();
  return rows;
}

const exportCsv = async (query: string, who: { email: string } | null = people.ownerA) => {
  const req = request(app.getHttpServer())
    .get(`/api/v1/business/audit-log/export${query}`)
    .set('x-business-id', firms.a.id)
    .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`);
  return who ? req.set('authorization', `Bearer ${await tokenFor(who.email)}`) : req;
};

/** A CSV's records (quoted cells with commas, quotes and line breaks read back). */
function csvRecords(text: string): string[][] {
  const body = text.replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), '');
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && body[i + 1] === '\n') {
      row.push(cell);
      records.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  return records;
}

beforeAll(async () => {
  const db = owner();
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      const pool = key === 'clientA' ? 'CLIENT' : 'STAFF';
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool, email: p.email, name: `Fake R3 ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r3al-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
    await tx.businessSettings.create({
      data: { businessId: firms.a.id, timezone: 'America/Chicago' },
    });
  });
  const members = [
    [firms.a.id, people.ownerA.id, 'OWNER'],
    [firms.a.id, people.adminA.id, 'ADMIN'],
    [firms.a.id, people.staffA.id, 'STAFF'],
    [firms.a.id, people.managerA.id, 'MANAGER'],
    [firms.a.id, people.bookkeeperA.id, 'BOOKKEEPER'],
    [firms.a.id, people.taxPreparerA.id, 'TAX_PREPARER'],
    [firms.a.id, people.clientSupportA.id, 'CLIENT_SUPPORT'],
    [firms.a.id, people.businessConsultantA.id, 'BUSINESS_CONSULTANT'],
    [firms.a.id, people.readOnlyA.id, 'READ_ONLY'],
    [firms.b.id, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(db, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  const a = firms.a.id;
  await runInScope(db, { kind: 'business', businessId: a }, async (tx) => {
    for (const [id, name] of [
      [ids.clientX, 'Fake R3 Client X'],
      [ids.clientY, 'Fake R3 Client Y'],
    ] as const) {
      await tx.client.create({
        data: { id, businessId: a, displayName: name, email: `${id.slice(0, 8)}@r3al.test` },
      });
    }
    await tx.clientAccount.create({
      data: {
        id: ids.account,
        businessId: a,
        userId: people.clientA.id,
        clientId: ids.clientX,
        email: people.clientA.email,
        status: 'ACTIVE',
      },
    });
    await tx.task.create({
      data: { id: ids.task, businessId: a, title: 'Fake R3 old title', clientId: ids.clientX },
    });
    await tx.task.create({
      data: { id: ids.goneTask, businessId: a, title: 'Fake R3 gone task', clientId: ids.clientX },
    });
    await tx.esignRequest.create({
      data: {
        id: ids.request,
        businessId: a,
        title: 'Fake R3 Engagement Letter',
        source: 'TAB',
        routing: 'SEQUENTIAL',
        expiryDays: 30,
        reminderFirstAfterDays: 3,
        reminderEveryDays: 3,
        reminderMax: 3,
        expiryWarningDays: 2,
        clientId: ids.clientX,
        senderUserId: people.ownerA.id,
      },
    });
    await tx.esignRecipient.create({
      data: {
        id: ids.recipient,
        businessId: a,
        requestId: ids.request,
        position: 0,
        kind: 'SIGNER',
        role: 'CLIENT',
        routingOrder: 1,
        name: 'Fake R3 Signer',
        email: SIGNER_EMAIL,
        linkType: 'EXTERNAL',
        delivery: 'EMAIL',
        authMethod: 'EMAIL_CODE',
        colorIndex: 0,
      },
    });
  });
  await runInScope(db, { kind: 'business', businessId: firms.b.id }, (tx) =>
    tx.client.create({
      data: { id: ids.clientB, businessId: firms.b.id, displayName: 'Fake R3 Client B' },
    }),
  );
  await db.$disconnect();

  const signer = { entityType: 'esign_recipient', entityId: ids.recipient, actorUserId: null };
  const meta = { requestId: ids.request };
  await seed(a, [
    // AL-R01: as the signer routes write them (no login; ids only).
    {
      ...signer,
      action: 'esign.signer_link_opened',
      metadata: meta,
      ip: '203.0.113.40',
      createdAt: at(10 * HOUR),
    },
    {
      ...signer,
      action: 'esign.signer_code_sent',
      metadata: meta,
      ip: '203.0.113.40',
      createdAt: at(10 * HOUR - 1000),
    },
    {
      ...signer,
      action: 'esign.signer_auth_failed',
      metadata: { ...meta, authMethod: 'EMAIL_CODE' },
      ip: '203.0.113.40',
      createdAt: at(10 * HOUR - 2000),
    },
    {
      ...signer,
      action: 'esign.signer_auth_passed',
      metadata: { ...meta, authMethod: 'EMAIL_CODE' },
      ip: '203.0.113.40',
      createdAt: at(10 * HOUR - 3000),
    },
    {
      ...signer,
      action: 'esign.signer_signed',
      metadata: meta,
      ip: '203.0.113.40',
      createdAt: at(10 * HOUR - 4000),
    },
    // Automated: the request completing on its own.
    {
      action: 'esign.request_completed',
      entityType: 'esign_request',
      entityId: ids.request,
      actorUserId: null,
      createdAt: at(10 * HOUR - 5000),
    },
    // AL-R02 and AL-R04: rows about client X's records, and one about client Y.
    {
      action: 'alclient.updated',
      entityType: 'client',
      entityId: ids.clientX,
      actorUserId: people.ownerA.id,
      createdAt: at(9 * HOUR),
    },
    {
      action: 'altask.updated',
      entityType: 'task',
      entityId: ids.task,
      actorUserId: people.staffA.id,
      createdAt: at(9 * HOUR - 1000),
    },
    {
      action: 'altask.deleted',
      entityType: 'task',
      entityId: ids.goneTask,
      actorUserId: people.staffA.id,
      createdAt: at(9 * HOUR - 2000),
    },
    {
      action: 'alnote.added',
      entityType: 'al_other',
      entityId: 'other-1',
      actorUserId: people.ownerA.id,
      metadata: { clientId: ids.clientX },
      createdAt: at(9 * HOUR - 3000),
    },
    {
      action: 'albulk.updated',
      entityType: 'al_other',
      entityId: null,
      actorUserId: people.ownerA.id,
      metadata: { clientIds: [ids.clientY, ids.clientX] },
      createdAt: at(9 * HOUR - 4000),
    },
    {
      action: 'alportal.viewed',
      entityType: 'al_portal',
      entityId: 'page-1',
      actorUserId: people.clientA.id,
      createdAt: at(9 * HOUR - 5000),
    },
    {
      action: 'alclient.updated',
      entityType: 'client',
      entityId: ids.clientY,
      actorUserId: people.ownerA.id,
      createdAt: at(9 * HOUR - 6000),
    },
    {
      action: 'alaccount.approved',
      entityType: 'client_account',
      entityId: ids.account,
      actorUserId: people.ownerA.id,
      createdAt: at(9 * HOUR - 7000),
    },
    // AL-R07: a recorded failure.
    {
      action: 'payment.failed',
      entityType: 'al_payment',
      entityId: 'pay-1',
      actorUserId: null,
      metadata: { reason: 'card_declined' },
      createdAt: at(8 * HOUR),
    },
    // AL-R08: three pages and more of one filter.
    ...Array.from({ length: 130 }, (_, i) => ({
      action: 'alpage.bulk',
      entityType: 'al_page',
      entityId: `p-${i}`,
      actorUserId: i % 2 ? people.staffA.id : null,
      metadata: { n: i, note: i === 7 ? 'comma, "quote" and\nline' : null },
      requestId: `r3-page-${i}`,
      // Some share a moment: paging breaks the tie by id.
      createdAt: at(7 * HOUR + Math.floor(i / 3) * 1000),
    })),
    // AL-R09: around local midnight and spring forward in Chicago (Mar 8, 2026).
    ...[
      '2026-03-08T05:59:59.999Z', // Mar 7, 11:59:59.999 PM CST
      '2026-03-08T06:00:00.000Z', // Mar 8, 12:00 AM CST
      '2026-03-08T07:59:59.000Z', // 1:59:59 AM CST
      '2026-03-08T08:00:00.000Z', // 3:00:00 AM CDT (2 AM never happens)
      '2026-03-09T04:59:59.999Z', // Mar 8, 11:59:59.999 PM CDT
      '2026-03-09T05:00:00.000Z', // Mar 9, 12:00 AM CDT
    ].map((iso, i) => ({
      action: 'altime.edge',
      entityType: 'al_time',
      entityId: `t-${i}`,
      actorUserId: null,
      createdAt: new Date(iso),
    })),
    // AL-R10: null, empty, false and 0 apart, as an older row stored them.
    {
      action: 'aledge.changed',
      entityType: 'al_edge',
      entityId: 'e-1',
      actorUserId: people.ownerA.id,
      metadata: {
        fields: ['a', 'b', 'c', 'd'],
        changes: {
          a: { from: null, to: '' },
          b: { from: false, to: 0 },
          c: { from: 0, to: false },
          d: { from: '', to: null },
        },
      },
      createdAt: at(6 * HOUR),
    },
    // AL-R12: an entry two years old, kept.
    {
      action: 'alold.kept',
      entityType: 'al_old',
      entityId: 'old-1',
      actorUserId: people.ownerA.id,
      createdAt: at(730 * DAY),
    },
  ]);
  // Firm B names client X's id too: never in firm A's log.
  await seed(firms.b.id, [
    {
      action: 'alnote.added',
      entityType: 'al_other',
      entityId: 'b-1',
      actorUserId: people.ownerB.id,
      metadata: { clientId: ids.clientX },
      createdAt: at(9 * HOUR),
    },
  ]);
  // AL-R02: the task renamed and the other deleted since their rows were written.
  const db2 = owner();
  await runInScope(db2, { kind: 'business', businessId: a }, async (tx) => {
    await tx.task.update({ where: { id: ids.task }, data: { title: 'Fake R3 new title' } });
    await tx.task.delete({ where: { id: ids.goneTask } });
  });
  await db2.$disconnect();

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

describe('AL-R01: signer attribution', () => {
  it('a verified signer by name, an Unverified visitor before, System for automated events', async () => {
    const { items } = await all('?action=esign.');
    const by = (action: string) => items.find((e) => e.action === action)!;
    for (const action of [
      'esign.signer_link_opened',
      'esign.signer_code_sent',
      'esign.signer_auth_failed',
    ]) {
      expect(by(action).actor, action).toEqual({
        kind: 'VISITOR',
        userId: null,
        name: 'Unverified visitor',
      });
    }
    for (const action of ['esign.signer_auth_passed', 'esign.signer_signed']) {
      expect(by(action).actor, action).toEqual({
        kind: 'SIGNER',
        userId: null,
        name: 'Fake R3 Signer',
      });
    }
    expect(by('esign.request_completed').actor).toBeNull();
    // The signer's record is named; the refused code is a failure.
    expect(by('esign.signer_signed').entity.name).toBe(
      'Fake R3 Signer (Fake R3 Engagement Letter)',
    );
    expect(by('esign.signer_auth_failed').outcome).toBe('FAILED');
    expect(JSON.stringify(items)).not.toContain(SIGNER_EMAIL);
  });

  it('the export names them the same way, never the email', async () => {
    const res = await exportCsv('?action=esign.&entityType=esign_recipient');
    expect(res.status).toBe(200);
    const records = csvRecords(res.text);
    const actor = records[0]!.indexOf('Actor');
    const kind = records[0]!.indexOf('Actor type');
    const rows = records.slice(1);
    expect(rows.map((r) => `${r[actor]}|${r[kind]}`).sort()).toEqual(
      [
        'Fake R3 Signer|SIGNER',
        'Fake R3 Signer|SIGNER',
        'Unverified visitor|VISITOR',
        'Unverified visitor|VISITOR',
        'Unverified visitor|VISITOR',
      ].sort(),
    );
    expect(res.text).not.toContain(SIGNER_EMAIL);
    expect(res.text).not.toMatch(/,System,SYSTEM,esign\.signer_/);
  });

  it('makes a formula-like signer name inert in the CSV', async () => {
    const formulaName = '=HYPERLINK("https://example.invalid","Open")';
    const prisma = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
    try {
      await runInScope(prisma, { kind: 'business', businessId: firms.a.id }, (tx) =>
        tx.esignRecipient.updateMany({
          where: { businessId: firms.a.id, id: ids.recipient },
          data: { name: formulaName },
        }),
      );
      const res = await exportCsv('?action=esign.&entityType=esign_recipient');
      expect(res.status).toBe(200);
      const records = csvRecords(res.text);
      const actor = records[0]!.indexOf('Actor');
      expect(records.slice(1).map((row) => row[actor])).toContain(`'${formulaName}`);
    } finally {
      await runInScope(prisma, { kind: 'business', businessId: firms.a.id }, (tx) =>
        tx.esignRecipient.updateMany({
          where: { businessId: firms.a.id, id: ids.recipient },
          data: { name: 'Fake R3 Signer' },
        }),
      );
      await prisma.$disconnect();
    }
  });
});

describe('AL-R02: record names and links', () => {
  it('the current name after a rename; a readable label and no link after a delete', async () => {
    const { items } = await all('?action=altask.');
    const renamed = items.find((e) => e.action === 'altask.updated')!;
    expect(renamed.entity).toMatchObject({
      name: 'Fake R3 new title',
      deleted: false,
      linked: true,
    });
    const gone = items.find((e) => e.action === 'altask.deleted')!;
    expect(gone.entity).toMatchObject({
      id: ids.goneTask,
      name: 'Deleted task',
      deleted: true,
      linked: false,
    });
  });

  it('links only types with a page, and only for the firm’s managers', async () => {
    const page = await read('?entityType=esign_request');
    expect(page.items[0]?.entity).toMatchObject({
      name: 'Fake R3 Engagement Letter',
      linked: true,
    });
    const other = await read('?entityType=al_other');
    expect(other.items.every((e) => !e.entity.linked)).toBe(true);
    const admin = await read('?entityType=client', people.adminA);
    expect(admin.items.length).toBeGreaterThan(0);
    expect(admin.items.every((e) => e.entity.linked)).toBe(true);
  });
});

describe('AL-R04: the affected-client filter', () => {
  it('finds the rows about the client, their records, the rows naming them and their own actions', async () => {
    const { items, total } = await all(`?clientId=${ids.clientX}`);
    expect(total).toBe(items.length);
    expect(items.map((e) => e.action).sort()).toEqual(
      [
        'esign.request_completed',
        'esign.signer_auth_failed',
        'esign.signer_auth_passed',
        'esign.signer_code_sent',
        'esign.signer_link_opened',
        'esign.signer_signed',
        'alaccount.approved',
        'albulk.updated',
        'alclient.updated',
        'alnote.added',
        'alportal.viewed',
        'altask.updated',
      ].sort(),
    );
    // A record deleted since (the gone task) no longer says whose it was: its row is found by
    // record type and id, not by this client.
    expect(items.some((e) => e.action === 'altask.deleted')).toBe(false);
    // Client Y's own row is not client X's; the bulk row names both.
    const y = await all(`?clientId=${ids.clientY}`);
    expect(y.items.map((e) => e.action).sort()).toEqual(['albulk.updated', 'alclient.updated']);
    // Combined with another filter.
    const tasks = await read(`?clientId=${ids.clientX}&action=altask.`);
    expect(tasks.total).toBe(1);
    // Reading the log about the client is not an action on the client.
    const again = await all(`?clientId=${ids.clientX}`);
    expect(again.items.some((e) => e.action === 'audit_log.viewed')).toBe(false);
  });

  it('another firm’s client, or an id that is no client, matches nothing', async () => {
    for (const id of [ids.clientB, randomUUID()]) {
      const page = await read(`?clientId=${id}`);
      expect([page.items.length, page.total]).toEqual([0, 0]);
    }
    // Firm B's row naming client X stays in firm B.
    const b = await read(`?clientId=${ids.clientX}`, people.ownerB, 'b');
    expect(b.total).toBe(0);
  });

  it('names the filtered client on every page, so the screen never opens the client', async () => {
    const viewed = async () =>
      (await rowsWhere(firms.a.id, { action: 'client.viewed' })).map((r) => r.id);
    const before = await viewed();
    const first = await read(`?clientId=${ids.clientX}&limit=5`);
    expect(first.client).toEqual({ id: ids.clientX, name: 'Fake R3 Client X' });
    expect(first.nextCursor).not.toBeNull();
    const next = await read(
      `?clientId=${ids.clientX}&limit=5&cursor=${encodeURIComponent(first.nextCursor!)}`,
    );
    expect(next.client).toEqual({ id: ids.clientX, name: 'Fake R3 Client X' });
    // An id in capitals is the same client.
    const upper = await read(`?clientId=${ids.clientX.toUpperCase()}`);
    expect(upper.client).toEqual({ id: ids.clientX, name: 'Fake R3 Client X' });
    expect((await read(`?clientId=${ids.clientY}`, people.adminA)).client).toEqual({
      id: ids.clientY,
      name: 'Fake R3 Client Y',
    });
    // No filter, another firm's client or an id that is no client: no name.
    expect((await read('?action=alpage.&limit=1')).client).toBeNull();
    for (const id of [ids.clientB, randomUUID()]) {
      expect((await read(`?clientId=${id}`)).client).toBeNull();
    }
    // Naming the client is not viewing it: no client.viewed entry is written.
    expect(await viewed()).toEqual(before);
  });

  it('adds no contact details to rows or the export, and is refused when not an id', async () => {
    const page = await read(`?clientId=${ids.clientX}`);
    expect(JSON.stringify(page)).not.toContain('@r3al.test');
    const res = await exportCsv(`?clientId=${ids.clientX}`);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('@r3al.test');
    expect((await call('?clientId=jamie@example.test', people.ownerA)).status).toBe(400);
  });
});

describe('AL-R05: total and outcome', () => {
  it('every page counts the whole filtered read', async () => {
    const first = await read('?action=alpage.&limit=20');
    expect(first.total).toBe(130);
    expect(first.items).toHaveLength(20);
  });
});

describe('AL-R06: permissions on list, filters and export', () => {
  it('Owner and Admin read and export; Staff and clients 403; signed out 401', async () => {
    for (const who of [people.ownerA, people.adminA]) {
      expect((await call('?action=alpage.', who)).status).toBe(200);
      expect((await exportCsv('?action=alpage.', who)).status).toBe(200);
    }
    const deniedReaders = [
      people.staffA,
      people.clientA,
      people.managerA,
      people.bookkeeperA,
      people.taxPreparerA,
      people.clientSupportA,
      people.businessConsultantA,
      people.readOnlyA,
    ];
    for (const who of deniedReaders) {
      const list = await call(`?clientId=${ids.clientX}&action=altask.`, who);
      expect([list.status, codeOf(list)]).toEqual([403, 'FORBIDDEN']);
      const csv = await exportCsv(`?clientId=${ids.clientX}`, who);
      expect([csv.status, codeOf(csv)]).toEqual([403, 'FORBIDDEN']);
    }
    expect((await call('', null)).status).toBe(401);
    expect((await exportCsv('', null)).status).toBe(401);
  });

  it('a bookmarked or shared link grants nothing: another firm 404, another reader’s cursor 400', async () => {
    expect((await call(`?clientId=${ids.clientX}`, people.ownerB, 'a')).status).toBe(404);
    const page = await read('?action=alpage.&limit=10');
    const shared = `?action=alpage.&limit=10&cursor=${encodeURIComponent(page.nextCursor!)}`;
    expect((await call(shared, people.adminA)).status).toBe(400);
    expect((await call(shared, people.ownerA)).status).toBe(200);
    // The same cursor with another client filter is refused too.
    const moved = `${shared}&clientId=${ids.clientX}`;
    expect((await call(moved, people.ownerA)).status).toBe(400);
  });
});

describe('AL-R07: event and outcome coverage', () => {
  it('staff, client, signer and automated events; denied and failed ones say so', async () => {
    // A real refused export, as Staff.
    await exportCsv('?action=alpage.', people.staffA);
    const { items } = await all(
      '?from=' +
        encodeURIComponent(at(12 * HOUR).toISOString()) +
        '&to=' +
        encodeURIComponent(new Date().toISOString()),
    );
    const kinds = new Set<string>(items.map((e) => e.actor?.kind ?? 'SYSTEM'));
    for (const kind of ['STAFF', 'CLIENT', 'SIGNER', 'VISITOR', 'SYSTEM']) {
      expect(kinds.has(kind), kind).toBe(true);
    }
    const denied = items.find(
      (e) => e.action === 'access.denied' && e.actor?.userId === people.staffA.id,
    )!;
    expect(denied).toMatchObject({
      outcome: 'DENIED',
      actor: { kind: 'STAFF', userId: people.staffA.id },
      entity: { type: 'route', id: 'GET /business/audit-log/export' },
    });
    expect(denied.at).toMatch(/Z$/);
    expect(typeof denied.ip).toBe('string');
    expect(items.find((e) => e.action === 'payment.failed')?.outcome).toBe('FAILED');
    expect(items.find((e) => e.action === 'alclient.updated')?.outcome).toBe('COMPLETED');
    // An export is recorded with its filters and count, never the rows it held.
    const exported = await rowsWhere(firms.a.id, { action: 'audit_log.exported' });
    expect(exported.length).toBeGreaterThan(0);
    for (const row of exported) {
      expect(JSON.stringify(row.metadata)).not.toContain('r3-page-');
      expect(JSON.stringify(row.metadata)).not.toContain('Fake R3');
    }
  });
});

describe('AL-R08: the full filtered export', () => {
  it('matches every page of the list: ids, count, details and both times, no duplicates', async () => {
    const listed = await all('?action=alpage.', 37);
    expect(listed.items).toHaveLength(130);
    expect(new Set(listed.items.map((e) => e.id)).size).toBe(130);
    const res = await exportCsv('?action=alpage.');
    expect(res.status).toBe(200);
    const [head, ...rows] = csvRecords(res.text);
    expect(head).toEqual([
      'Entry id',
      'Time (UTC)',
      'Time (America/Chicago)',
      'Actor',
      'Actor type',
      'Action',
      'Outcome',
      'Record type',
      'Record id',
      'Record',
      'IP',
      'Request id',
      'Details',
    ]);
    expect(rows).toHaveLength(130);
    expect(rows.map((r) => r[0])).toEqual(listed.items.map((e) => e.id));
    for (const [i, r] of rows.entries()) {
      const e = listed.items[i]!;
      expect(r[1]).toBe(e.at);
      // The firm's local time is the same moment, the zone named.
      const local = r[2]!;
      expect(local).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} C[SD]T$/);
      const offset = local.endsWith('CDT') ? 5 : 6;
      const back = Date.parse(`${local.slice(0, 10)}T${local.slice(11, 19)}Z`) + offset * HOUR;
      expect(back).toBe(Math.floor(Date.parse(e.at) / 1000) * 1000);
      expect(r[3]).toBe(e.actor?.name ?? 'System');
      expect(r[11]).toBe(e.requestId);
      expect(JSON.parse(r[12]!)).toEqual(e.metadata);
    }
    // The quoted note reads back whole.
    expect(rows.some((r) => r[12]!.includes('comma, \\"quote\\" and\\nline'))).toBe(true);
    // Nothing unrelated.
    expect(rows.every((r) => r[5] === 'alpage.bulk')).toBe(true);
  });
});

describe('AL-R09: time boundaries in the firm’s zone', () => {
  it('a local day holds its own midnight, the spring-forward hour, and nothing of the next day', async () => {
    // Mar 8, 2026 in Chicago: 06:00Z to 04:59:59.999Z the next day (a 23-hour day).
    const day = await all(
      `?action=altime.edge&from=${encodeURIComponent('2026-03-08T06:00:00.000Z')}&to=${encodeURIComponent('2026-03-09T04:59:59.999Z')}`,
    );
    expect(day.items.map((e) => e.at).sort()).toEqual([
      '2026-03-08T06:00:00.000Z',
      '2026-03-08T07:59:59.000Z',
      '2026-03-08T08:00:00.000Z',
      '2026-03-09T04:59:59.999Z',
    ]);
    const before = await all(
      `?action=altime.edge&from=${encodeURIComponent('2026-03-07T06:00:00.000Z')}&to=${encodeURIComponent('2026-03-08T05:59:59.999Z')}`,
    );
    expect(before.items.map((e) => e.at)).toEqual(['2026-03-08T05:59:59.999Z']);
    // Stored and returned in UTC; the export names CST before and CDT after the jump.
    const res = await exportCsv(
      `?action=altime.edge&from=${encodeURIComponent('2026-03-07T00:00:00.000Z')}&to=${encodeURIComponent('2026-03-10T00:00:00.000Z')}`,
    );
    const local = new Map(
      csvRecords(res.text)
        .slice(1)
        .map((r) => [r[1], r[2]]),
    );
    expect(local.get('2026-03-08T05:59:59.999Z')).toBe('2026-03-07 23:59:59 CST');
    expect(local.get('2026-03-08T06:00:00.000Z')).toBe('2026-03-08 00:00:00 CST');
    expect(local.get('2026-03-08T07:59:59.000Z')).toBe('2026-03-08 01:59:59 CST');
    expect(local.get('2026-03-08T08:00:00.000Z')).toBe('2026-03-08 03:00:00 CDT');
    expect(local.get('2026-03-09T04:59:59.999Z')).toBe('2026-03-08 23:59:59 CDT');
    expect(local.get('2026-03-09T05:00:00.000Z')).toBe('2026-03-09 00:00:00 CDT');
  });
});

describe('AL-R10: before-and-after values', () => {
  it('null, empty, false and 0 stay apart after a reload and in the export', async () => {
    for (let i = 0; i < 2; i++) {
      const page = await read('?action=aledge.changed');
      expect(page.items[0]?.metadata['changes']).toEqual({
        a: { from: null, to: '' },
        b: { from: false, to: 0 },
        c: { from: 0, to: false },
        d: { from: '', to: null },
      });
    }
    const res = await exportCsv('?action=aledge.changed');
    const details = JSON.parse(csvRecords(res.text)[1]![12]!) as Record<string, unknown>;
    expect(details['changes']).toEqual({
      a: { from: null, to: '' },
      b: { from: false, to: 0 },
      c: { from: 0, to: false },
      d: { from: '', to: null },
    });
  });

  it('a real update lists only the fields that changed', async () => {
    const res = await request(app.getHttpServer())
      .patch(`/api/v1/business/clients/${ids.clientY}`)
      .set('x-business-id', firms.a.id)
      .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`)
      .set('authorization', `Bearer ${await tokenFor(people.ownerA.email)}`)
      .send({ displayName: 'Fake R3 Client Y', email: `y-new-${run}@r3al.test` });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [row] = await rowsWhere(firms.a.id, {
      action: 'client.updated',
      entityId: ids.clientY,
    });
    const meta = row!.metadata as { fields: string[]; changes: Record<string, unknown> };
    expect(meta.fields).toEqual(['email']);
    expect(Object.keys(meta.changes)).toEqual(['email']);
    expect((meta.changes['email'] as { to: unknown }).to).toBe(`y-new-${run}@r3al.test`);
    // The older row is as it was.
    const older = await read('?action=aledge.changed');
    expect(older.items[0]?.metadata['fields']).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('AL-R11: redaction', () => {
  const SECRET = `fake-secret-${run}`;
  it('payment and integration credential events keep evidence, never the secrets', async () => {
    const audit = app.get(AuditService);
    await audit.log(
      'integration.connected',
      { type: 'al_integration', id: 'quickbooks' },
      {
        provider: 'quickbooks',
        apiKey: `${SECRET}-api`,
        clientSecret: `${SECRET}-client`,
        webhookSecret: `${SECRET}-hook`,
        accessToken: `${SECRET}-token`,
        password: `${SECRET}-pass`,
      },
      { businessId: firms.a.id },
    );
    await audit.log(
      'payment.card_saved',
      { type: 'al_payment', id: 'pay-2' },
      {
        cardNumber: '4242424242424242',
        cvc: '123',
        last4: '4242',
        amountCents: 12500,
        mfaCode: '654321',
        signingLink: `https://portal.example.test/lvp/sign/${SECRET}`,
        receipt: `https://files.example.test/r.pdf?X-Amz-Signature=${SECRET}`,
      },
      { businessId: firms.a.id },
    );
    const stored = await rowsWhere(firms.a.id, {
      action: { in: ['integration.connected', 'payment.card_saved'] },
    });
    expect(stored).toHaveLength(2);
    const page = await read('?action=integration.connected');
    const card = await read('?action=payment.card_saved');
    const csv = await exportCsv('?action=payment.');
    const csv2 = await exportCsv('?action=integration.');
    for (const text of [
      JSON.stringify(stored),
      JSON.stringify(page),
      JSON.stringify(card),
      csv.text,
      csv2.text,
    ]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain('4242424242424242');
      expect(text).not.toContain('654321');
    }
    // The evidence stays: what happened, the provider, the last 4 and the amount.
    expect(card.items[0]?.metadata).toMatchObject({
      last4: '4242',
      amountCents: 12500,
      cvc: '[redacted]',
    });
    expect(page.items[0]?.metadata).toMatchObject({ provider: 'quickbooks', apiKey: '[redacted]' });
  });
});

describe('AL-R12: retention and retrieval', () => {
  it('says how long entries are kept; an authorized reader finds a two-year-old entry', async () => {
    const page = await read('');
    expect(page.retention).toEqual({
      days: expect.any(Number),
      source: 'FIRMIVRA',
      appDeletes: false,
    });
    expect(page.retention!.days).toBeGreaterThanOrEqual(730);
    // The 30-day default view is only a view: the old entry is not in it, but it is kept.
    expect((await all('?action=alold.')).items).toHaveLength(0);
    const found = await all(
      `?action=alold.&from=${encodeURIComponent(at(740 * DAY).toISOString())}&to=${encodeURIComponent(at(400 * DAY).toISOString())}`,
    );
    expect(found.items.map((e) => e.action)).toEqual(['alold.kept']);
    // Staff cannot reach it.
    const staff = await call(
      `?action=alold.&from=${encodeURIComponent(at(740 * DAY).toISOString())}&to=${encodeURIComponent(at(400 * DAY).toISOString())}`,
      people.staffA,
    );
    expect(staff.status).toBe(403);
  });
});

describe('AL-R13: integrity', () => {
  it('the app’s database role cannot change, delete or empty the log, in any form', async () => {
    const appDb = createPrismaClient(fx.appUrl, TEST_CLIENT_OPTIONS);
    const scope = { kind: 'business', businessId: firms.a.id } as const;
    for (const sql of [
      `UPDATE audit_logs SET action = 'changed' WHERE business_id = '${firms.a.id}'`,
      `DELETE FROM audit_logs WHERE business_id = '${firms.a.id}'`,
      'TRUNCATE audit_logs',
    ]) {
      await expect(
        runInScope(appDb, scope, (tx) => tx.$executeRawUnsafe(sql)),
        sql,
      ).rejects.toThrow(/permission denied|must be owner/i);
    }
    await appDb.$disconnect();
    // Every seeded row is still there, unchanged.
    expect(await rowsWhere(firms.a.id, { action: 'alpage.bulk' })).toHaveLength(130);
  });
});
