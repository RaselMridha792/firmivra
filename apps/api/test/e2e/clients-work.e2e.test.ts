// End-to-end (R1, Oct 20): the clients list's work fields and filters, GET /business/clients/summary
// and POST /business/clients/bulk (contract in packages/types/src/clients). Each firm's rows,
// counts and changes are its own: firm B's clients, services, invoices and appointments never
// reach firm A's answers, and firm B's ids in a request are 404. Staff count only their own
// clients; bulk is Owner and Admin. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  BulkClientsResponse,
  ClientExportLink,
  ClientOverviewSummary,
  ClientRecord,
  ClientsSummary,
  ClientTimelinePage,
  ListClientsResponse,
  UploadTargets,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { REPORT_FILES, type ReportFiles } from '../../src/reports/report-files.js';

/** The reports file store in memory (the export's CSV). */
class MemoryFiles implements ReportFiles {
  readonly objects = new Map<string, Buffer>();
  put(key: string, bytes: Uint8Array) {
    this.objects.set(key, Buffer.from(bytes));
    return Promise.resolve();
  }
  presignDownload(input: { key: string }) {
    return Promise.resolve(`memory:${input.key}`);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
const files = new MemoryFiles();

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r1w-${key}-${run}@r1w.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  clientA: person('client-a'),
  ownerB: person('owner-b'),
};
type Person = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', { id: string }>;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
/** The firm's calendar day (no settings row: America/New_York). */
const nyDay = (offset: number) => {
  // Calendar days from today in New York, not 24-hour steps (a daylight-saving change between
  // would land on the wrong day).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
    new Date(),
  );
  const d = new Date(`${today}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
/** 16:00 UTC on that New York day: 11:00 or 12:00 there, so never on another calendar day. */
const onDay = (offset: number) => new Date(`${nyDay(offset)}T16:00:00.000Z`);
/**
 * A fixture appointment's start: a slot of its own on that New York day (06:00 UTC, then every 90
 * minutes, all within the day there), so the hour-long fixtures of one staff member never overlap
 * (appointments_no_double_booking_staff), whatever the time of day the suite runs. A start taken
 * from `Date.now()` could land on another test's fixed one.
 */
const slotsTaken = new Map<number, number>();
const slotOn = (offset: number) => {
  const n = slotsTaken.get(offset) ?? 0;
  slotsTaken.set(offset, n + 1);
  return new Date(Date.parse(`${nyDay(offset)}T06:00:00.000Z`) + n * 90 * 60_000);
};

let app: INestApplication;
const db = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
const inFirm = <T>(k: 'a' | 'b', work: (tx: TxClient) => Promise<T>) =>
  runInScope(
    db,
    {
      kind: 'business',
      businessId: firms[k].id,
      actorUserId: (k === 'a' ? people.ownerA : people.ownerB).id,
    },
    work,
  );

async function call(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  who: Person,
  firm: 'a' | 'b' = 'a',
  body?: object,
  pool: 'STAFF' | 'CLIENT' = 'STAFF',
) {
  const { token } = await app.get(TokenService).signLocal(who.id, pool);
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/clients${path}`)
    .set('x-business-id', firms[firm].id)
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (body: unknown) => (body as { error?: { code: string } }).error?.code;
async function list(query: string, who: Person = people.ownerA) {
  const res = await call('get', query, who);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ListClientsResponse.parse(res.body);
}
async function summary(who: Person, firm: 'a' | 'b' = 'a') {
  const res = await call('get', '/summary', who, firm);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ClientsSummary.parse(res.body);
}

const ids = {} as Record<
  'w1' | 'w2' | 'w3' | 'w4' | 'w5' | 'b1' | 'personal' | 'books' | 'tag',
  string
>;

beforeAll(async () => {
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    await tx.user.createMany({
      data: Object.entries(people).map(([key, p]) => ({
        ...p,
        cognitoSub: p.id,
        pool: key === 'clientA' ? 'CLIENT' : 'STAFF',
        name: `Fake R1W ${key}`,
      })),
    });
    for (const key of ['a', 'b'] as const) {
      const slug = `r1w-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true },
      });
    }
  });
  for (const [k, userId, role] of [
    ['a', people.ownerA.id, 'OWNER'],
    ['a', people.adminA.id, 'ADMIN'],
    ['a', people.staffA.id, 'STAFF'],
    ['b', people.ownerB.id, 'OWNER'],
  ] as const) {
    await runInScope(db, { kind: 'business', businessId: firms[k].id }, (tx) =>
      tx.membership.create({ data: { businessId: firms[k].id, userId, role, status: 'ACTIVE' } }),
    );
  }

  /** An OPEN invoice of `cents` with `paid` cents received in cash. */
  const invoice = async (
    tx: TxClient,
    businessId: string,
    clientId: string,
    cents: number,
    paid: number,
    by: string,
  ) => {
    const { id } = await tx.invoice.create({
      data: { businessId, clientId, number: `INV-${randomUUID()}` },
    });
    await tx.invoiceLine.create({
      data: { businessId, invoiceId: id, description: 'Fake', unitAmountCents: cents },
    });
    await tx.invoice.update({ where: { id }, data: { status: 'OPEN', issuedAt: new Date() } });
    if (paid > 0) {
      await tx.offlinePayment.create({
        data: {
          businessId,
          invoiceId: id,
          recordedByUserId: by,
          method: 'CASH',
          amountCents: paid,
          receivedOn: new Date(`${nyDay(0)}T00:00:00.000Z`),
          idempotencyKey: randomUUID(),
        },
      });
    }
  };

  // Firm A: w1 is Staff's, active, with open work; w2 new and unassigned; w3 archived; w4 has
  // only a completed engagement; w5 is at the Inactive stage (still listed).
  await inFirm('a', async (tx) => {
    const businessId = firms.a.id;
    const client = (key: string, extra: object = {}) =>
      tx.client
        .create({ data: { businessId, displayName: `Work ${key} (fake)`, ...extra } })
        .then((c) => c.id);
    ids.w1 = await client('w1', {
      assignedUserId: people.staffA.id,
      status: 'ACTIVE',
      lastActivityAt: ago(2),
    });
    ids.w2 = await client('w2');
    ids.w3 = await client('w3', { archivedAt: new Date() });
    ids.w4 = await client('w4', { status: 'PENDING_DOCUMENTS', lastActivityAt: ago(40) });
    ids.w5 = await client('w5', { status: 'INACTIVE' });
    // w1's own portal login: a client of this firm, refused on the firm's routes (403).
    await tx.clientAccount.create({
      data: {
        businessId,
        userId: people.clientA.id,
        email: people.clientA.email,
        clientId: ids.w1,
        status: 'ACTIVE',
      },
    });
    ids.personal = (
      await tx.service.create({ data: { businessId, kind: 'ANNUAL_TAX', name: 'Personal Tax' } })
    ).id;
    ids.books = (
      await tx.service.create({ data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' } })
    ).id;
    // N8-33: a draft and an inactive service are in no tab (her drafts showed with zero clients).
    await tx.service.createMany({
      data: [
        { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping (Copy)', status: 'DRAFT' },
        { businessId, kind: 'PAYROLL', name: 'Old Payroll', status: 'INACTIVE' },
      ],
    });
    const open = await tx.engagement.create({
      data: { businessId, clientId: ids.w1, serviceId: ids.personal, title: 'Fake 2025 return' },
    });
    await tx.engagement.create({
      data: {
        businessId,
        clientId: ids.w4,
        serviceId: ids.books,
        title: 'Fake bookkeeping',
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });
    for (const status of ['REQUESTED', 'REJECTED', 'ACCEPTED'] as const) {
      await tx.documentRequest.create({
        data: {
          businessId,
          clientId: ids.w1,
          engagementId: open.id,
          title: `Fake ${status}`,
          status,
          statusNote: status === 'REJECTED' ? 'Fake: the page is unreadable' : null,
        },
      });
    }
    await invoice(tx, businessId, ids.w1, 50_000, 20_000, people.ownerA.id);
    const visit = (startsAt: Date, status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED') =>
      tx.appointment.create({
        data: {
          businessId,
          clientId: ids.w1,
          staffUserId: people.ownerA.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          locationKind: 'PHONE',
          status,
          cancelledAt: status === 'CANCELLED' ? new Date() : null,
        },
      });
    await visit(slotOn(-5));
    await visit(slotOn(2), 'CANCELLED');
    await visit(slotOn(4));
  });

  // Firm B: one client with an open Personal Tax engagement and a balance.
  await inFirm('b', async (tx) => {
    const businessId = firms.b.id;
    ids.b1 = (
      await tx.client.create({
        data: { businessId, displayName: 'Work B (fake)', status: 'ACTIVE' },
      })
    ).id;
    const svc = await tx.service.create({
      data: { businessId, kind: 'ANNUAL_TAX', name: 'Personal Tax' },
    });
    await tx.engagement.create({
      data: { businessId, clientId: ids.b1, serviceId: svc.id, title: 'Fake B return' },
    });
    await invoice(tx, businessId, ids.b1, 70_000, 0, people.ownerB.id);
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(REPORT_FILES)
    .useValue(files)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

describe('GET /business/clients: the work around each client', () => {
  it('sends the stage, open services, missing documents, balance, last activity and next appointment', async () => {
    const page = await list('?limit=100');
    const w1 = page.items.find((r) => r.id === ids.w1);
    expect(w1).toMatchObject({
      status: 'ACTIVE',
      services: [{ id: ids.personal, name: 'Personal Tax', kind: 'ANNUAL_TAX' }],
      missingDocuments: 2,
      balanceDueCents: 30_000,
    });
    expect(w1?.lastActivityAt).not.toBeNull();
    // The next SCHEDULED visit, not the canceled one before it or the past one.
    expect(Date.parse(w1!.nextAppointmentAt!)).toBeGreaterThan(Date.now() + 3 * DAY);
    const w4 = page.items.find((r) => r.id === ids.w4);
    expect(w4).toMatchObject({
      status: 'PENDING_DOCUMENTS',
      services: [],
      missingDocuments: 0,
      balanceDueCents: 0,
      nextAppointmentAt: null,
    });
    // Firm B's client never appears; the total counts firm A's live clients.
    expect(page.items.map((r) => r.id)).not.toContain(ids.b1);
    expect(page.total).toBe(4);
  });

  it('filters by stage, service and last-activity days, and pages by number with the total', async () => {
    expect((await list('?clientStatus=NEW')).items.map((r) => r.id)).toEqual([ids.w2]);
    expect((await list(`?serviceId=${ids.personal}`)).items.map((r) => r.id)).toEqual([ids.w1]);
    const recent = await list(`?lastActivityFrom=${nyDay(-10)}&lastActivityTo=${nyDay(0)}`);
    expect(recent.items.map((r) => r.id)).toEqual([ids.w1]);
    // Firm B's service id names nothing in firm A: no rows, not an error.
    // The owner client sees every firm's rows, so the firm is named (row order is not).
    const svcB = await inFirm('b', (tx) =>
      tx.service.findFirstOrThrow({ where: { businessId: firms.b.id }, select: { id: true } }),
    );
    expect((await list(`?serviceId=${svcB.id}`)).items).toEqual([]);
    const first = await list('?page=1&limit=3');
    const second = await list('?page=2&limit=3');
    expect(first.items).toHaveLength(3);
    expect(second.items).toHaveLength(1);
    expect([first.total, second.total, first.nextCursor]).toEqual([4, 4, null]);
    const both = await call('get', '?page=1&cursor=abc', people.ownerA);
    expect([both.status, codeOf(both.body)]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('Clients Review 3 R07: More Filters takes several services, a client in any of them', async () => {
    // w2 is enrolled in Bookkeeping for this test; w4's Bookkeeping is completed, so not enrolled.
    const extra = await inFirm('a', (tx) =>
      tx.engagement.create({
        data: {
          businessId: firms.a.id,
          clientId: ids.w2,
          serviceId: ids.books,
          title: 'Fake R07 bookkeeping',
          status: 'ACTIVE',
        },
      }),
    );
    try {
      const any = await list(`?serviceIds=${ids.personal},${ids.books}`);
      expect(any.items.map((r) => r.id).sort()).toEqual([ids.w1, ids.w2].sort());
      expect(any.total).toBe(2);
      // Firm B's service names nothing in firm A.
      const svcB = await inFirm('b', (tx) =>
        tx.service.findFirstOrThrow({ where: { businessId: firms.b.id }, select: { id: true } }),
      );
      expect((await list(`?serviceIds=${ids.books},${svcB.id}`)).items.map((r) => r.id)).toEqual([
        ids.w2,
      ]);
      // One service is serviceId; a repeated one, a bad id and both parameters are refused.
      for (const bad of [
        `?serviceIds=${ids.books}`,
        `?serviceIds=${ids.books},${ids.books}`,
        `?serviceIds=${ids.books},nope`,
        `?serviceId=${ids.books}&serviceIds=${ids.personal},${ids.books}`,
      ]) {
        const res = await call('get', bad, people.ownerA);
        expect([bad, res.status, codeOf(res.body)]).toEqual([bad, 400, 'VALIDATION_FAILED']);
      }
    } finally {
      await inFirm('a', async (tx) => {
        await tx.engagementStatusHistory.deleteMany({ where: { engagementId: extra.id } });
        await tx.engagement.delete({ where: { id: extra.id } });
      });
    }
  });

  it('filters to the clients the Pending Documents and Balances Due cards count (E1)', async () => {
    // A settled invoice owes nothing: w2's is paid in full.
    await inFirm('a', async (tx) => {
      const { id } = await tx.invoice.create({
        data: { businessId: firms.a.id, clientId: ids.w2, number: `INV-${randomUUID()}` },
      });
      await tx.invoiceLine.create({
        data: {
          businessId: firms.a.id,
          invoiceId: id,
          description: 'Fake',
          unitAmountCents: 9_000,
        },
      });
      await tx.invoice.update({ where: { id }, data: { status: 'OPEN', issuedAt: new Date() } });
      await tx.offlinePayment.create({
        data: {
          businessId: firms.a.id,
          invoiceId: id,
          recordedByUserId: people.ownerA.id,
          method: 'CASH',
          amountCents: 9_000,
          receivedOn: new Date(`${nyDay(0)}T00:00:00.000Z`),
          idempotencyKey: randomUUID(),
        },
      });
    });
    const s = await summary(people.ownerA);
    const docs = await list('?owes=DOCUMENTS');
    const owed = await list('?owes=BALANCE');
    expect(docs.items.map((r) => r.id)).toEqual([ids.w1]);
    expect(owed.items.map((r) => r.id)).toEqual([ids.w1]);
    // Each card's number is its list's total.
    expect([docs.total, owed.total]).toEqual([
      s.kpis.pendingDocuments.value,
      s.kpis.balancesDue.value,
    ]);
    // Staff see only their own; firm B's owing clients never appear in firm A.
    expect((await list('?owes=BALANCE', people.staffA)).items.map((r) => r.id)).toEqual([ids.w1]);
    expect((await list('?owes=DOCUMENTS&clientStatus=NEW')).items).toEqual([]);
    const bad = await call('get', '?owes=OVERDUE', people.ownerA);
    expect([bad.status, codeOf(bad.body)]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('gives Staff only their own clients, with the same work fields', async () => {
    const page = await list('', people.staffA);
    expect(page.items.map((r) => r.id)).toEqual([ids.w1]);
    expect(page.total).toBe(1);
  });
});

describe('GET /business/clients/summary', () => {
  it("counts the firm's cards and tabs; archived clients are in none of them", async () => {
    const s = await summary(people.ownerA);
    expect(s.kpis).toEqual({
      totalClients: { value: 4, previous: 0 },
      // Clients Review 2: New Clients is the New tab's count; the month's additions are their own.
      newClients: { value: 1, previous: null },
      addedThisMonth: { value: 5, previous: 0 },
      activeClients: { value: 1, previous: null },
      pendingDocuments: { value: 1, previous: null },
      balancesDue: { value: 1, previous: null },
      inactiveClients: { value: 1, previous: null },
    });
    expect(s.counts).toMatchObject({ all: 4, active: 1, new: 1, inactive: 1 });
    // N8-33: only active services are tabs and Service choices; drafts and inactive ones are not.
    expect(s.counts.byService).toEqual([
      { id: ids.books, name: 'Bookkeeping', kind: 'BOOKKEEPING', count: 0 },
      { id: ids.personal, name: 'Personal Tax', kind: 'ANNUAL_TAX', count: 1 },
    ]);
  });

  it('gives Staff their own counts, keeps each firm to its own and refuses a client', async () => {
    const staff = await summary(people.staffA);
    expect(staff.kpis.totalClients.value).toBe(1);
    expect(staff.counts.byService.find((x) => x.id === ids.personal)?.count).toBe(1);
    const b = await summary(people.ownerB, 'b');
    expect(b.kpis.totalClients.value).toBe(1);
    expect(b.kpis.balancesDue.value).toBe(1);
    expect(b.counts.byService.map((x) => x.id)).not.toContain(ids.personal);
    expect((await call('get', '/summary', people.ownerB, 'a')).status).toBe(404);
    expect((await call('get', '/summary', people.clientA, 'a', undefined, 'CLIENT')).status).toBe(
      403,
    );
  });
});

describe('POST /business/clients/bulk', () => {
  const bulk = (who: Person, body: object, firm: 'a' | 'b' = 'a') =>
    call('post', '/bulk', who, firm, body);

  it('assigns several clients, each audited on its own; an archived one is skipped', async () => {
    const res = await bulk(people.adminA, {
      action: 'ASSIGN',
      clientIds: [ids.w2, ids.w4, ids.w3],
      assignedUserId: people.staffA.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(BulkClientsResponse.parse(res.body)).toEqual({
      updated: 2,
      unchanged: 0,
      skipped: [{ clientId: ids.w3, code: 'CLIENT_ARCHIVED' }],
    });
    const after = await inFirm('a', async (tx) => ({
      assigned: await tx.client.findMany({
        where: { id: { in: [ids.w2, ids.w4, ids.w3] } },
        select: { id: true, assignedUserId: true },
      }),
      audit: await tx.auditLog.findMany({
        where: {
          businessId: firms.a.id,
          action: 'client.updated',
          entityId: { in: [ids.w2, ids.w4] },
        },
      }),
      bulk: await tx.auditLog.findFirst({
        where: { businessId: firms.a.id, action: 'clients.bulk_changed' },
      }),
    }));
    const byId = Object.fromEntries(after.assigned.map((c) => [c.id, c.assignedUserId]));
    expect([byId[ids.w2], byId[ids.w4], byId[ids.w3]]).toEqual([
      people.staffA.id,
      people.staffA.id,
      null,
    ]);
    expect(after.audit).toHaveLength(2);
    expect(after.bulk?.metadata).toEqual({
      action: 'ASSIGN',
      updated: 2,
      unchanged: 0,
      skipped: 1,
    });
  });

  // Clients Review 2 (§6 Multi client mutations): unassigning several clients at once ("Nobody"
  // in Assign Staff Member sends assignedUserId null). Staff may not; each current client is left
  // with nobody and audited on its own, an archived one is skipped and keeps its assignee, and the
  // Staff member who had a client no longer reaches it.
  it('unassigns several clients at once (Nobody); Staff may not; the old assignee loses reach', async () => {
    const [u1, u2, u3] = await inFirm('a', (tx) => {
      const make = (i: number, extra: { assignedUserId: string; archivedAt?: Date }) =>
        tx.client
          .create({
            data: { businessId: firms.a.id, displayName: `Unassign ${i} (fake)`, ...extra },
          })
          .then((c) => c.id);
      return Promise.all([
        make(1, { assignedUserId: people.staffA.id }),
        make(2, { assignedUserId: people.adminA.id }),
        make(3, { assignedUserId: people.staffA.id, archivedAt: new Date() }),
      ]);
    });
    const body = { action: 'ASSIGN', clientIds: [u1, u2, u3], assignedUserId: null };
    expect((await bulk(people.staffA, body)).status).toBe(403);
    expect((await call('get', `/${u1}`, people.staffA)).status).toBe(200);

    const res = await bulk(people.adminA, body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(BulkClientsResponse.parse(res.body)).toEqual({
      updated: 2,
      unchanged: 0,
      skipped: [{ clientId: u3, code: 'CLIENT_ARCHIVED' }],
    });
    const after = await inFirm('a', async (tx) => ({
      rows: await tx.client.findMany({
        where: { id: { in: [u1, u2, u3] } },
        select: { id: true, assignedUserId: true },
      }),
      audit: await tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'client.updated', entityId: { in: [u1, u2, u3] } },
        select: { entityId: true, metadata: true },
      }),
    }));
    const byId = Object.fromEntries(after.rows.map((c) => [c.id, c.assignedUserId]));
    expect([byId[u1], byId[u2], byId[u3]]).toEqual([null, null, people.staffA.id]);
    expect(after.audit.map((a) => a.entityId).sort()).toEqual([u1, u2].sort());
    for (const entry of after.audit) {
      expect(entry.metadata).toMatchObject({ fields: ['assignedUserId'] });
    }
    // The server enforces it: Staff reach only their own clients, and u1 is no longer theirs.
    expect((await call('get', `/${u1}`, people.staffA)).status).toBe(404);
    const owned = await call('get', `/${u1}`, people.ownerA);
    expect(owned.body).toMatchObject({ id: u1, assignedTo: null });
  });

  it('archives and restores several clients', async () => {
    const archive = await bulk(people.ownerA, { action: 'ARCHIVE', clientIds: [ids.w2, ids.w4] });
    expect(BulkClientsResponse.parse(archive.body)).toEqual({
      updated: 2,
      unchanged: 0,
      skipped: [],
    });
    const restore = await bulk(people.ownerA, { action: 'RESTORE', clientIds: [ids.w2, ids.w4] });
    expect(BulkClientsResponse.parse(restore.body)).toEqual({
      updated: 2,
      unchanged: 0,
      skipped: [],
    });
    // Clients Review 3 R18: the same request again changes nothing and says so.
    const again = await bulk(people.ownerA, { action: 'RESTORE', clientIds: [ids.w2, ids.w4] });
    expect(BulkClientsResponse.parse(again.body)).toEqual({
      updated: 0,
      unchanged: 2,
      skipped: [],
    });
    const rows = await inFirm('a', (tx) =>
      tx.client.findMany({
        where: { id: { in: [ids.w2, ids.w4] } },
        select: { archivedAt: true },
      }),
    );
    expect(rows.every((r) => r.archivedAt === null)).toBe(true);
  });

  it("refuses another firm's client or member as a whole (404) and changes nothing", async () => {
    const before = await inFirm('a', (tx) =>
      tx.client.findUniqueOrThrow({ where: { id: ids.w2 }, select: { archivedAt: true } }),
    );
    const mixed = await bulk(people.ownerA, { action: 'ARCHIVE', clientIds: [ids.w2, ids.b1] });
    expect([mixed.status, codeOf(mixed.body)]).toEqual([404, 'NOT_FOUND']);
    const member = await bulk(people.ownerA, {
      action: 'ASSIGN',
      clientIds: [ids.w2],
      assignedUserId: people.ownerB.id,
    });
    expect([member.status, codeOf(member.body)]).toEqual([404, 'NOT_FOUND']);
    const after = await inFirm('a', (tx) =>
      tx.client.findUniqueOrThrow({ where: { id: ids.w2 }, select: { archivedAt: true } }),
    );
    expect(after.archivedAt).toEqual(before.archivedAt);
    const bClient = await inFirm('b', (tx) =>
      tx.client.findUniqueOrThrow({ where: { id: ids.b1 }, select: { archivedAt: true } }),
    );
    expect(bClient.archivedAt).toBeNull();
  });

  it('is Owner and Admin only, and refuses bad input before anything changes', async () => {
    expect((await bulk(people.staffA, { action: 'ARCHIVE', clientIds: [ids.w1] })).status).toBe(
      403,
    );
    const empty = await bulk(people.ownerA, { action: 'ARCHIVE', clientIds: [] });
    expect([empty.status, codeOf(empty.body)]).toEqual([400, 'VALIDATION_FAILED']);
    const tooMany = await bulk(people.ownerA, {
      action: 'ARCHIVE',
      clientIds: Array.from({ length: 101 }, () => randomUUID()),
    });
    expect(tooMany.status).toBe(400);
    const leaked = await bulk(people.ownerA, {
      action: 'ARCHIVE',
      clientIds: [ids.w2],
      businessId: firms.b.id,
    });
    expect(leaked.status).toBe(400);
  });
});

describe('services from advisory enrollment (E3)', () => {
  it('counts an enrolled advisory workstream as the service, in the row, the filter and the tab', async () => {
    const svc = await inFirm('a', async (tx) => {
      const service = await tx.service.create({
        data: { businessId: firms.a.id, kind: 'BUSINESS_DEVELOPMENT', name: 'Growth Advisory' },
      });
      // w5 is enrolled (no engagement: the advisory module keeps it as a workstream); w2 only
      // showed interest, which is not an enrolment.
      for (const [clientId, status] of [
        [ids.w5, 'ACCEPTED'],
        [ids.w2, 'PROPOSED'],
      ] as const) {
        const advisory = await tx.advisoryClient.create({
          data: { businessId: firms.a.id, clientId },
        });
        await tx.advisoryWorkstream.create({
          data: {
            businessId: firms.a.id,
            advisoryClientId: advisory.id,
            serviceId: service.id,
            status,
          },
        });
      }
      return service.id;
    });
    const filtered = await list(`?serviceId=${svc}`);
    expect(filtered.items.map((r) => r.id)).toEqual([ids.w5]);
    expect(filtered.items[0]?.services.map((s) => s.name)).toContain('Growth Advisory');
    const s = await summary(people.ownerA);
    expect(s.counts.byService.find((b) => b.id === svc)).toMatchObject({ count: 1 });
    // Firm B's tabs never see firm A's enrolments.
    const b = await summary(people.ownerB, 'b');
    expect(b.counts.byService.some((x) => x.id === svc)).toBe(false);
  });
});

describe('a requested (pending) service (Clients Review Two N8-23)', () => {
  it('shows on the row as requested, but is not counted in the tab or listed by its filter', async () => {
    const svc = await inFirm('a', async (tx) => {
      const service = await tx.service.create({
        data: { businessId: firms.a.id, kind: 'PAYROLL', name: 'Payroll (fake)' },
      });
      await tx.engagement.create({
        data: {
          businessId: firms.a.id,
          clientId: ids.w2,
          serviceId: service.id,
          title: 'Requested (from an intake send)',
          status: 'PENDING',
        },
      });
      return service.id;
    });
    const all = await list('?limit=100');
    const row = all.items.find((r) => r.id === ids.w2);
    expect(row?.services.find((s) => s.id === svc)).toMatchObject({ requested: true });
    expect((await list(`?serviceId=${svc}`)).items).toEqual([]);
    const s = await summary(people.ownerA);
    expect(s.counts.byService.find((b) => b.id === svc)).toMatchObject({ count: 0 });
  });
});

describe("E2: a client's Last Activity is its latest event", () => {
  const e = {} as Record<'msg' | 'doc' | 'task' | 'note' | 'held' | 'both' | 'none', string>;

  beforeAll(async () => {
    await inFirm('a', async (tx) => {
      const businessId = firms.a.id;
      const owner = people.ownerA.id;
      for (const key of Object.keys({
        msg: 1,
        doc: 1,
        task: 1,
        note: 1,
        held: 1,
        both: 1,
        none: 1,
      })) {
        e[key as keyof typeof e] = (
          await tx.client.create({ data: { businessId, displayName: `Activity ${key} (fake)` } })
        ).id;
      }
      const message = async (clientId: string, at: Date) => {
        const thread = await tx.messageThread.create({
          data: { businessId, clientId, subject: 'Fake thread' },
        });
        await tx.message.create({
          data: {
            businessId,
            threadId: thread.id,
            senderUserId: owner,
            direction: 'FIRM_TO_CLIENT',
            body: 'Fake message',
            createdAt: at,
          },
        });
      };
      const note = (clientId: string, at: Date) =>
        tx.note.create({
          data: { businessId, clientId, body: 'Fake note', authorUserId: owner, createdAt: at },
        });
      await message(e.msg, onDay(-3));
      const engagement = await tx.engagement.create({
        data: { businessId, clientId: e.doc, serviceId: ids.personal, title: 'Fake activity' },
      });
      const tag = randomUUID();
      await tx.document.create({
        data: {
          businessId,
          clientId: e.doc,
          engagementId: engagement.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'fake.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: tag.replace(/-/g, '').padEnd(64, '0'),
          s3Key: `tenant/${businessId}/e2e/${tag}.pdf`,
          createdAt: onDay(-4),
        },
      });
      await tx.task.create({
        data: {
          businessId,
          clientId: e.task,
          title: 'Fake done task',
          status: 'DONE',
          completedAt: onDay(-5),
        },
      });
      await note(e.note, onDay(-6));
      const visit = (
        clientId: string,
        startsAt: Date,
        status: 'COMPLETED' | 'SCHEDULED' | 'CANCELLED',
      ) =>
        tx.appointment.create({
          data: {
            businessId,
            clientId,
            staffUserId: owner,
            startsAt,
            endsAt: new Date(startsAt.getTime() + 3_600_000),
            locationKind: 'PHONE',
            status,
            cancelledAt: status === 'CANCELLED' ? new Date() : null,
          },
        });
      await visit(e.held, onDay(-7), 'COMPLETED');
      // The latest of several: a note 6 days ago, then a message 2 days ago.
      await note(e.both, onDay(-6));
      await message(e.both, onDay(-2));
      // None of these is activity: a canceled visit, one still to come, an open task, a draft.
      await visit(e.none, slotOn(-1), 'CANCELLED');
      await visit(e.none, slotOn(9), 'SCHEDULED');
      await tx.task.create({ data: { businessId, clientId: e.none, title: 'Fake open task' } });
      await tx.invoice.create({
        data: { businessId, clientId: e.none, number: `INV-${randomUUID()}` },
      });
    });
  });

  it('N8-05: Activity lists each recorded event with its link; a firm message off the timeline moves Last Activity but adds no row', async () => {
    const feed = async (id: string, query = '?limit=50') =>
      ClientTimelinePage.parse((await call('get', `/${id}/timeline${query}`, people.ownerA)).body);
    const rows = (await list('?limit=100')).items;
    // e.msg's only event is a firm message not added to the timeline: it is its Last Activity,
    // and the feed has no row for it (her N8-05 opt-in). e.none has no event at all.
    expect(rows.find((r) => r.id === e.msg)?.lastActivityAt).toBe(onDay(-3).toISOString());
    expect((await feed(e.msg)).items).toEqual([]);
    expect((await feed(e.none)).items).toEqual([]);
    const doc = (await feed(e.doc)).items;
    expect(doc).toHaveLength(1);
    expect(doc[0]).toMatchObject({
      kind: 'DOCUMENT',
      title: 'fake.pdf',
      summary: 'Uploaded by the client',
      occurredAt: onDay(-4).toISOString(),
    });
    expect(doc[0]?.href).toMatch(/^\/documents\/[0-9a-f-]{36}$/);
    expect((await feed(e.task)).items[0]).toMatchObject({
      kind: 'TASK',
      title: 'Fake done task',
      summary: 'Task completed',
    });
    expect((await feed(e.task)).items[0]?.href).toMatch(/^\/tasks\/[0-9a-f-]{36}$/);
    expect((await feed(e.note)).items[0]).toMatchObject({
      kind: 'NOTE',
      href: `/clients/${e.note}/notes`,
    });
    expect((await feed(e.held)).items[0]?.href).toMatch(/^\/calendar\/[0-9a-f-]{36}$/);
    // The note and the firm message: only the note is a row.
    expect((await feed(e.both)).items.map((x) => x.kind)).toEqual(['NOTE']);

    // w1's own portal reply and a recorded assignment change are rows; a view never is.
    const thread = await inFirm('a', async (tx) => {
      const t = await tx.messageThread.create({
        data: { businessId: firms.a.id, clientId: ids.w1, subject: 'Fake reply thread' },
      });
      await tx.message.create({
        data: {
          businessId: firms.a.id,
          threadId: t.id,
          senderUserId: people.clientA.id,
          direction: 'CLIENT_TO_FIRM',
          body: 'Fake reply',
        },
      });
      await tx.auditLog.create({
        data: {
          businessId: firms.a.id,
          actorUserId: people.ownerA.id,
          action: 'client.assignment_changed',
          entityType: 'client',
          entityId: ids.w1,
        },
      });
      return t.id;
    });
    const w1 = (await feed(ids.w1)).items;
    expect(w1).toContainEqual(
      expect.objectContaining({
        kind: 'MESSAGE',
        title: 'Fake reply thread',
        summary: 'Reply from the client',
        href: `/messages?thread=${thread}`,
      }),
    );
    expect(w1).toContainEqual(
      expect.objectContaining({ kind: 'OTHER', title: 'Assigned staff changed', href: null }),
    );
    expect(JSON.stringify(w1)).not.toMatch(/viewed|Viewed/);
    const times = w1.map((x) => x.occurredAt);
    expect([...times].sort().reverse()).toEqual(times);
    // Paged: the next page starts after the last row shown.
    const first = await feed(ids.w1, '?limit=1');
    expect(first.nextCursor).not.toBeNull();
    const next = await feed(ids.w1, `?limit=1&cursor=${first.nextCursor}`);
    expect(next.items[0]?.id).not.toBe(first.items[0]?.id);
    expect(next.items[0]?.id).toBe(w1[1]?.id);
  });

  it('is each kind of event, the latest of several, and null for none', async () => {
    const rows = (await list('?limit=100')).items;
    const at = (id: string) => rows.find((r) => r.id === id)?.lastActivityAt;
    expect(at(e.msg)).toBe(onDay(-3).toISOString());
    expect(at(e.doc)).toBe(onDay(-4).toISOString());
    expect(at(e.task)).toBe(onDay(-5).toISOString());
    expect(at(e.note)).toBe(onDay(-6).toISOString());
    expect(at(e.held)).toBe(onDay(-7).toISOString());
    expect(at(e.both)).toBe(onDay(-2).toISOString());
    expect(at(e.none)).toBeNull();
  });

  it("counts the client's own recorded changes, never a view (the owner's clarification)", async () => {
    const edited = await inFirm('a', async (tx) => {
      const c = await tx.client.create({
        data: { businessId: firms.a.id, displayName: 'Activity edited (fake)' },
      });
      await tx.auditLog.create({
        data: {
          businessId: firms.a.id,
          action: 'client.profile_updated',
          entityType: 'client',
          entityId: c.id,
          createdAt: onDay(-8),
        },
      });
      // Opening the record later is no activity.
      await tx.auditLog.create({
        data: {
          businessId: firms.a.id,
          action: 'client_portal.viewed',
          entityType: 'client',
          entityId: c.id,
          createdAt: onDay(-1),
        },
      });
      return c.id;
    });
    const rows = (await list('?limit=100')).items;
    expect(rows.find((r) => r.id === edited)?.lastActivityAt).toBe(onDay(-8).toISOString());
  });

  it('Clients Review 3 R04: Archive and Restore move the directory Last Activity at once', async () => {
    const id = await inFirm('a', async (tx) => {
      const c = await tx.client.create({
        data: { businessId: firms.a.id, displayName: 'Activity archived (fake)' },
      });
      await tx.note.create({
        data: {
          businessId: firms.a.id,
          clientId: c.id,
          authorUserId: people.ownerA.id,
          body: 'Fake older note',
          createdAt: onDay(-5),
        },
      });
      return c.id;
    });
    const before = (await list('?limit=100')).items.find((r) => r.id === id)?.lastActivityAt;
    expect(before).toBe(onDay(-5).toISOString());
    const started = Date.now();
    for (const step of ['archive', 'restore']) {
      const res = await call('post', `/${id}/${step}`, people.ownerA);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    // The very next read: the Restore is the latest event, not the note.
    const after = (await list('?limit=100')).items.find((r) => r.id === id)?.lastActivityAt;
    expect(new Date(after ?? 0).getTime()).toBeGreaterThanOrEqual(started - 1000);
  });

  it("filters on the firm's days, both ends included, by the latest event only", async () => {
    const mine = Object.values(e);
    const within = async (from: number, to: number) =>
      (await list(`?limit=100&lastActivityFrom=${nyDay(from)}&lastActivityTo=${nyDay(to)}`)).items
        .map((r) => r.id)
        .filter((id) => mine.includes(id))
        .sort();
    expect(await within(-5, -4)).toEqual([e.doc, e.task].sort());
    expect(await within(-4, -4)).toEqual([e.doc]);
    expect(await within(-3, -2)).toEqual([e.msg, e.both].sort());
    // Its note 6 days ago is not its latest event: the both-client is not in that day.
    expect(await within(-6, -6)).toEqual([e.note]);
    expect(await within(-30, 0)).toEqual(mine.filter((id) => id !== e.none).sort());
  });
});

describe('Clients Review 3 R16: Activity and Last Activity agree; what is activity, what is audit only', () => {
  const feed = async (id: string) =>
    ClientTimelinePage.parse((await call('get', `/${id}/timeline?limit=50`, people.ownerA)).body)
      .items;
  const lastActivity = async (id: string) =>
    (await list('?limit=100')).items.find((r) => r.id === id)?.lastActivityAt;
  /** A route outside /business/clients (a service's own lifecycle). */
  const engagementCall = async (path: string, body: object) => {
    const { token } = await app.get(TokenService).signLocal(people.ownerA.id, 'STAFF');
    return request(app.getHttpServer())
      .post(`/api/v1/business/engagements${path}`)
      .set('x-business-id', firms.a.id)
      .set('authorization', `Bearer ${token}`)
      .send(body);
  };
  const newClient = (name: string) =>
    inFirm('a', (tx) =>
      tx.client.create({
        data: { businessId: firms.a.id, displayName: `${name} (fake)`, status: 'NEW' },
      }),
    );

  it("a service added and paused is a row that opens the client's Services; opening it is not", async () => {
    const c = await newClient('R16 service');
    const added = await call('post', `/${c.id}/engagements`, people.ownerA, 'a', {
      serviceId: ids.personal,
      title: 'Fake R16 return',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const engagementId = (added.body as { id: string }).id;
    const paused = await engagementCall(`/${engagementId}/pause`, { reason: 'Fake pause' });
    expect(paused.status, JSON.stringify(paused.body)).toBe(200);
    // Opening the service later is audit only.
    await inFirm('a', (tx) =>
      tx.auditLog.create({
        data: {
          businessId: firms.a.id,
          actorUserId: people.ownerA.id,
          action: 'engagement.viewed',
          entityType: 'engagement',
          entityId: engagementId,
          createdAt: new Date(Date.now() + 60_000),
        },
      }),
    );

    const rows = await feed(c.id);
    const services = rows.filter((r) => r.title.startsWith('Service'));
    expect(services.map((r) => r.title)).toEqual(['Service paused', 'Service added']);
    for (const r of services) {
      expect(r).toMatchObject({
        kind: 'OTHER',
        summary: 'Personal Tax',
        href: `/clients/${c.id}/services`,
      });
      expect(r.createdBy?.userId).toBe(people.ownerA.id);
    }
    expect(JSON.stringify(rows)).not.toMatch(/viewed|Viewed|Fake pause/);
    // The directory's Last Activity is the newest row, never the view after it.
    expect(await lastActivity(c.id)).toBe(rows[0]?.occurredAt);

    // Another client's service is never in this client's Activity.
    const other = await newClient('R16 other');
    expect((await feed(other.id)).filter((r) => r.title.startsWith('Service'))).toEqual([]);
  });

  it('Bookkeeping Activity moves Last Activity as it shows in Activity', async () => {
    const c = await newClient('R16 books');
    await inFirm('a', async (tx) => {
      const businessId = firms.a.id;
      const books = await tx.engagement.create({
        data: { businessId, clientId: c.id, serviceId: ids.books, title: 'Fake R16 books' },
      });
      await tx.bookkeepingProfile.create({ data: { businessId, engagementId: books.id } });
      await tx.note.create({
        data: {
          businessId,
          clientId: c.id,
          body: 'Fake note',
          authorUserId: people.ownerA.id,
          createdAt: onDay(-3),
        },
      });
      await tx.bookkeepingActivity.create({
        data: {
          businessId,
          engagementId: books.id,
          kind: 'STATUS_CHANGE',
          summary: 'Fake bookkeeping step',
          actorUserId: people.ownerA.id,
          createdAt: onDay(-1),
        },
      });
    });
    const rows = await feed(c.id);
    expect(rows[0]).toMatchObject({ summary: 'Bookkeeping', occurredAt: onDay(-1).toISOString() });
    expect(await lastActivity(c.id)).toBe(onDay(-1).toISOString());
  });

  it('a change of stage or assignee alone says so; lifecycle is audited, export and views are audit only', async () => {
    const c = await newClient('R16 lifecycle');
    // One after another: each is a request of its own.
    const steps = [
      () => call('post', `/${c.id}/status`, people.ownerA, 'a', { status: 'INACTIVE' }),
      () =>
        call('post', '/bulk', people.ownerA, 'a', {
          action: 'ASSIGN',
          clientIds: [c.id],
          assignedUserId: people.staffA.id,
        }),
      () => call('post', `/${c.id}/archive`, people.ownerA),
      () => call('post', `/${c.id}/restore`, people.ownerA),
    ];
    for (const step of steps) {
      const res = await step();
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const viewed = await call('get', `/${c.id}/summary`, people.ownerA);
    expect(viewed.status).toBe(200);
    const exported = await call('post', '/export', people.ownerA, 'a', { search: 'R16 lifecycle' });
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);

    // Each change is in the audit log, with what changed; the export and the view too.
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: {
          businessId: firms.a.id,
          OR: [{ entityId: c.id }, { action: 'clients.exported' }],
          createdAt: { gte: new Date(Date.now() - 5 * 60_000) },
        },
        select: { action: true, metadata: true },
      }),
    );
    const actions = audit.map((a) => a.action);
    for (const action of [
      'client.updated',
      'client.archived',
      'client.restored',
      'client.viewed',
      'clients.exported',
    ]) {
      expect(actions).toContain(action);
    }
    expect(audit.map((a) => a.metadata)).toContainEqual({
      fields: ['status'],
      from: 'NEW',
      to: 'INACTIVE',
    });

    // Activity: the changes in words, newest first; never the view or the export.
    const rows = await feed(c.id);
    expect(rows.map((r) => r.title)).toEqual([
      'Client restored',
      'Client archived',
      'Assigned staff changed',
      'Status changed',
    ]);
    expect(rows.every((r) => r.kind === 'OTHER' && r.href === null)).toBe(true);
    expect(await lastActivity(c.id)).toBe(rows[0]?.occurredAt);
  });
});

describe('Clients Review 3 R22: intake forms in Activity, as Last Activity counts them', () => {
  const feed = async (id: string) =>
    ClientTimelinePage.parse((await call('get', `/${id}/timeline?limit=50`, people.ownerA)).body)
      .items;
  const lastActivity = async (id: string) =>
    (await list('?limit=100')).items.find((r) => r.id === id)?.lastActivityAt;
  const newClient = (name: string) =>
    inFirm('a', (tx) =>
      tx.client.create({
        data: { businessId: firms.a.id, displayName: `${name} (fake)`, status: 'NEW' },
      }),
    );

  it('sent, submitted and completed are rows with the form title only, opening the form record', async () => {
    const c = await newClient('R22 intake');
    const other = await newClient('R22 other');
    const businessId = firms.a.id;
    const owner = people.ownerA.id;
    const hour = 3_600_000;
    // A service of its own with the client agreement off: the submit needs no signature.
    const { intake, title, draft } = await inFirm('a', async (tx) => {
      const service = await tx.service.create({
        data: { businessId, kind: 'ANNUAL_TAX', name: 'Fake R22 Tax', agreementOff: true },
      });
      const engagement = await tx.engagement.create({
        data: { businessId, clientId: c.id, serviceId: service.id, title: 'Fake R22 return' },
      });
      const form = await tx.intakeForm.create({
        data: {
          businessId,
          serviceId: service.id,
          version: 1,
          title: 'Fake R22 intake',
          status: 'PUBLISHED',
          publishedAt: new Date(),
        },
      });
      const intake = await tx.intake.create({
        data: {
          businessId,
          formId: form.id,
          engagementId: engagement.id,
          createdByUserId: owner,
          sentAt: new Date(Date.now() - 2 * hour),
        },
      });
      const draft = await tx.intakeSubmission.create({
        data: {
          businessId,
          intakeId: intake.id,
          version: 1,
          answers: { income: 'Fake answer R22-secret' },
        },
      });
      return { intake, title: form.title, draft };
    });
    // Submitted, then completed, each in its own transaction (each at its own now()).
    await inFirm('a', (tx) =>
      tx.intakeSubmission.update({ where: { id: draft.id }, data: { submittedAt: new Date() } }),
    );
    await inFirm('a', (tx) =>
      tx.intake.update({
        where: { id: intake.id },
        data: { status: 'COMPLETED', completedByUserId: owner },
      }),
    );

    const rows = (await feed(c.id)).filter((r) => r.summary?.startsWith('Intake form'));
    expect(rows.map((r) => r.summary)).toEqual([
      'Intake form completed',
      'Intake form submitted',
      'Intake form sent',
    ]);
    for (const r of rows) {
      expect(r).toMatchObject({ kind: 'OTHER', title, href: `/intake-forms/${intake.id}` });
    }
    expect(rows.map((r) => r.createdBy?.userId ?? null)).toEqual([owner, null, owner]);
    // The answers never show; the directory's Last Activity is the newest row.
    expect(JSON.stringify(rows)).not.toContain('R22-secret');
    const all = await feed(c.id);
    expect(await lastActivity(c.id)).toBe(all[0]?.occurredAt);
    expect(all[0]?.summary).toBe('Intake form completed');
    // Another client's Activity has none of them.
    expect((await feed(other.id)).filter((r) => r.summary?.startsWith('Intake form'))).toEqual([]);
  });
});

describe('Clients Review 3 R17: one client through New, Active, Inactive, Archive and Restore', () => {
  /** Any route of the API (the helper above is /business/clients only). */
  const at = async (
    method: 'get' | 'post',
    path: string,
    who: { id: string },
    body?: object,
    pool: 'STAFF' | 'CLIENT' = 'STAFF',
  ) => {
    const { token } = await app.get(TokenService).signLocal(who.id, pool);
    const req = request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('authorization', `Bearer ${token}`);
    if (pool === 'STAFF') req.set('x-business-id', firms.a.id);
    return body === undefined ? req : req.send(body);
  };
  const portal = (path: string, login: { id: string }) =>
    at('get', `/portal/r1w-a-${run}/me${path}`, login, undefined, 'CLIENT');

  it('stage, archive and restore each do only their own part; the services, files, consent and portal login stay', async () => {
    const login = { id: randomUUID() };
    await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.user.create({
        data: {
          id: login.id,
          cognitoSub: login.id,
          pool: 'CLIENT',
          email: `r17-${run}@r1w.test`,
          name: 'R17 client (fake)',
        },
      }),
    );
    const c = await inFirm('a', async (tx) => {
      const businessId = firms.a.id;
      const client = await tx.client.create({
        data: { businessId, displayName: 'R17 lifecycle (fake)', status: 'NEW' },
      });
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: login.id,
          clientId: client.id,
          email: `r17-${run}@r1w.test`,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
        },
      });
      const plan = await tx.engagement.create({
        data: {
          businessId,
          clientId: client.id,
          serviceId: ids.personal,
          title: 'Fake R17 return',
          status: 'ACTIVE',
        },
      });
      const tag = randomUUID();
      const doc = await tx.document.create({
        data: {
          businessId,
          clientId: client.id,
          engagementId: plan.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'fake-r17.pdf',
          contentType: 'application/pdf',
          sizeBytes: 100,
          sha256: tag.replace(/-/g, '').padEnd(64, '0'),
          s3Key: `tenant/${businessId}/e2e/${tag}.pdf`,
        },
      });
      await tx.communicationConsent.create({
        data: {
          businessId,
          clientId: client.id,
          channel: 'SMS',
          status: 'OPTED_OUT',
          source: 'fake',
        },
      });
      return { id: client.id, plan: plan.id, doc: doc.id };
    });
    /** What none of the steps may change: the services' plan status, the file, consent, the login. */
    const kept = () =>
      inFirm('a', async (tx) => ({
        plans: await tx.engagement.findMany({
          where: { businessId: firms.a.id, clientId: c.id },
          orderBy: { createdAt: 'asc' },
          select: { id: true, status: true },
        }),
        doc: await tx.document.findFirst({
          where: { businessId: firms.a.id, id: c.doc },
          select: { trashedAt: true, archivedAt: true },
        }),
        consent: await tx.communicationConsent.findMany({
          where: { businessId: firms.a.id, clientId: c.id },
          select: { channel: true, status: true },
        }),
        login: await tx.clientAccount.findFirst({
          where: { businessId: firms.a.id, userId: login.id },
          select: { status: true, portalRole: true, clientId: true },
        }),
      }));
    const before = await kept();
    expect(before.login).toEqual({ status: 'ACTIVE', portalRole: 'PRIMARY', clientId: c.id });
    const stage = async (status: string, expected = 200) => {
      const res = await call('post', `/${c.id}/status`, people.ownerA, 'a', { status });
      expect(res.status, JSON.stringify(res.body)).toBe(expected);
      return res;
    };
    // What a member may do with the client: add a service, write to them, bill them.
    const work = async () => ({
      service: await call('post', `/${c.id}/engagements`, people.ownerA, 'a', {
        serviceId: ids.books,
        title: `Fake R17 books ${randomUUID().slice(0, 4)}`,
      }),
      message: await at('post', `/business/clients/${c.id}/message-threads`, people.ownerA, {
        subject: 'Fake R17 subject',
        body: 'Fake R17 body',
      }),
      invoice: await at('post', '/business/invoices', people.ownerA, {
        clientId: c.id,
        lines: [{ description: 'Fake R17 line', unitAmountCents: 1000 }],
        dueOn: nyDay(10),
      }),
    });
    const statuses = (w: Awaited<ReturnType<typeof work>>) =>
      [w.service, w.message, w.invoice].map((r) => [r.status, codeOf(r.body) ?? null]);

    // New, Active, Inactive: a stage only. Each is recorded from and to; nothing else changes.
    await stage('ACTIVE');
    await stage('INACTIVE');
    const stages = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, entityId: c.id, action: 'client.updated' },
        orderBy: { createdAt: 'asc' },
        select: { metadata: true },
      }),
    );
    expect(stages.map((a) => a.metadata)).toEqual([
      { fields: ['status'], from: 'NEW', to: 'ACTIVE' },
      { fields: ['status'], from: 'ACTIVE', to: 'INACTIVE' },
    ]);
    expect(await kept()).toEqual(before);
    // Inactive is not archived: the client can still be served, written to and billed (a new
    // service and a thread are 201; a draft invoice is 200).
    const inactive = await work();
    expect(statuses(inactive)).toEqual([
      [201, null],
      [201, null],
      [200, null],
    ]);
    // ... and still uses the portal: their files and where to upload.
    expect((await portal('/documents', login)).status).toBe(200);
    const targets = await portal('/documents/upload-targets', login);
    expect(targets.status).toBe(200);
    expect(UploadTargets.parse(targets.body).tax.length).toBeGreaterThan(0);
    const afterInactive = await kept();

    // Archive: the client leaves the active list; services, files, consent and the login stay.
    const archived = await call('post', `/${c.id}/archive`, people.ownerA);
    expect(archived.status, JSON.stringify(archived.body)).toBe(200);
    expect(await kept()).toEqual(afterInactive);
    // While archived, nothing new is done for them: each says to restore the client first.
    expect(statuses(await work())).toEqual([
      [409, 'CLIENT_ARCHIVED'],
      [409, 'CLIENT_ARCHIVED'],
      [409, 'CLIENT_ARCHIVED'],
    ]);
    const stageWhileArchived = await stage('ACTIVE', 409);
    expect(codeOf(stageWhileArchived.body)).toBe('CLIENT_ARCHIVED');
    // The portal login still signs in, but the client has nowhere to upload to.
    const files = await portal('/documents', login);
    expect(files.status, JSON.stringify(files.body)).toBe(200);
    expect(JSON.stringify(files.body)).toContain(c.doc);
    const archivedTargets = await portal('/documents/upload-targets', login);
    expect(archivedTargets.status).toBe(200);
    expect(UploadTargets.parse(archivedTargets.body)).toMatchObject({
      tax: [],
      business: [],
      taxReturns: [],
    });

    // Restore: the client is back at the stage it had, and can be served again.
    const restored = await call('post', `/${c.id}/restore`, people.ownerA);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(ClientRecord.parse(restored.body).status).toBe('INACTIVE');
    expect(await kept()).toEqual(afterInactive);
    expect(statuses(await work())).toEqual([
      [201, null],
      [201, null],
      [200, null],
    ]);
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: {
          businessId: firms.a.id,
          entityId: c.id,
          action: { in: ['client.archived', 'client.restored'] },
        },
        orderBy: { createdAt: 'asc' },
        select: { action: true },
      }),
    );
    expect(audit.map((a) => a.action)).toEqual(['client.archived', 'client.restored']);
  });
});

describe('More Filters and Added Last 30 Days (E2 additions)', () => {
  const f = {} as Record<'a' | 'b' | 'c', string>;

  beforeAll(async () => {
    await inFirm('a', async (tx) => {
      const businessId = firms.a.id;
      const tag = await tx.tag.create({ data: { businessId, name: `Fake VIP ${run}` } });
      ids.tag = tag.id;
      f.a = (
        await tx.client.create({
          data: {
            businessId,
            displayName: 'Filter A (fake)',
            accountType: 'BUSINESS',
            priority: 'HIGH',
            source: 'REFERRAL',
          },
        })
      ).id;
      await tx.clientProfile.create({
        data: { businessId, clientId: f.a, state: 'TX', city: 'Fake Austin' },
      });
      await tx.clientTag.create({ data: { businessId, clientId: f.a, tagId: tag.id } });
      f.b = (
        await tx.client.create({
          data: { businessId, displayName: 'Filter B (fake)', createdAt: onDay(-60) },
        })
      ).id;
      await tx.clientProfile.create({
        data: { businessId, clientId: f.b, state: 'GA', county: 'Fake Fulton' },
      });
      f.c = (await tx.client.create({ data: { businessId, displayName: 'Filter C (fake)' } })).id;
      const deadline = (clientId: string, status: 'UPCOMING' | 'COMPLETED') =>
        tx.complianceDeadline.create({
          data: {
            businessId,
            clientId,
            name: 'Fake 941',
            type: 'TAX_FILING',
            dueOn: new Date(`${nyDay(5)}T00:00:00.000Z`),
            status,
            completedAt: status === 'COMPLETED' ? new Date() : null,
          },
        });
      await deadline(f.b, 'UPCOMING');
      await deadline(f.c, 'COMPLETED');
      const visit = (clientId: string, status: 'SCHEDULED' | 'CANCELLED', startsAt = slotOn(3)) =>
        tx.appointment.create({
          data: {
            businessId,
            clientId,
            staffUserId: people.adminA.id,
            startsAt,
            endsAt: new Date(startsAt.getTime() + 3_600_000),
            locationKind: 'PHONE',
            status,
            cancelledAt: status === 'CANCELLED' ? new Date() : null,
          },
        });
      await visit(f.b, 'SCHEDULED');
      await visit(f.c, 'CANCELLED');
    });
  });

  const mine = (items: { id: string }[]) =>
    items
      .map((r) => r.id)
      .filter((id) => Object.values(f).includes(id))
      .sort();
  const only = async (query: string) => mine((await list(`?limit=100&${query}`)).items);

  it('narrows by type, place, priority, source, tag and when the client was added', async () => {
    expect(await only('accountType=BUSINESS')).toEqual([f.a]);
    expect(await only('state=tx')).toEqual([f.a]);
    expect(await only('place=austin')).toEqual([f.a]);
    expect(await only('place=fulton')).toEqual([f.b]);
    expect(await only('priority=HIGH')).toEqual([f.a]);
    expect(await only('source=REFERRAL')).toEqual([f.a]);
    expect(await only(`tagId=${ids.tag}`)).toEqual([f.a]);
    // Added Last 30 Days: by the creation date, not the New stage.
    expect(await only(`addedFrom=${nyDay(-29)}`)).toEqual([f.a, f.c].sort());
  });

  it('narrows by an open deadline and a scheduled appointment on those days', async () => {
    expect(await only(`deadlineFrom=${nyDay(4)}&deadlineTo=${nyDay(6)}`)).toEqual([f.b]);
    expect(await only(`deadlineFrom=${nyDay(6)}`)).toEqual([]);
    expect(await only(`appointmentFrom=${nyDay(3)}&appointmentTo=${nyDay(3)}`)).toEqual([f.b]);
    expect(await only(`appointmentTo=${nyDay(2)}`)).toEqual([]);
  });

  it('narrows by a balance due or documents owed, or none', async () => {
    const has = async (query: string, id: string) =>
      (await list(`?limit=100&${query}`)).items.some((r) => r.id === id);
    expect([await has('balance=DUE', ids.w1), await has('balance=DUE', f.a)]).toEqual([
      true,
      false,
    ]);
    expect([await has('balance=NONE', ids.w1), await has('balance=NONE', f.a)]).toEqual([
      false,
      true,
    ]);
    expect([await has('documents=MISSING', ids.w1), await has('documents=MISSING', f.a)]).toEqual([
      true,
      false,
    ]);
    expect([await has('documents=NONE', ids.w1), await has('documents=NONE', f.a)]).toEqual([
      false,
      true,
    ]);
  });

  it('refuses a bad filter as 400', async () => {
    for (const query of [
      'state=Georgia',
      'balance=SOME',
      'priority=URGENT',
      'tagId=nope',
      `deadlineFrom=${nyDay(5)}&deadlineTo=${nyDay(1)}`,
    ]) {
      const res = await call('get', `?${query}`, people.ownerA);
      expect(res.status, query).toBe(400);
    }
  });
});

describe('POST /business/clients/export (E2 additions)', () => {
  it("exports the list's clients with minimal fields, for those with EXPORT, audited", async () => {
    const formula = await inFirm('a', (tx) =>
      tx.client.create({ data: { businessId: firms.a.id, displayName: '=Fake formula' } }),
    );
    const res = await call('post', '/export', people.ownerA, 'a', { search: 'Filter A' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const link = ClientExportLink.parse(res.body);
    expect(link.rowCount).toBe(1);
    expect(link.fileName).toMatch(/^clients-\d{4}-\d{2}-\d{2}\.csv$/);
    const key = link.url.replace(/^memory:/, '');
    expect(key.startsWith(`tenant/${firms.a.id}/reports/`)).toBe(true);
    const csv = files.objects.get(key)!.toString('utf8');
    const [head, row] = csv
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(head).toBe(
      '"Client","Type","Email","Phone","Stage","Services","Assigned to","Missing documents","Balance due","Last activity","Next appointment","Added","Archived"',
    );
    expect(row).toContain('"Filter A (fake)","Business"');
    // A name a spreadsheet would read as a formula starts with a quote.
    const all = ClientExportLink.parse(
      (await call('post', '/export', people.ownerA, 'a', { search: 'Fake formula' })).body,
    );
    const text = files.objects.get(all.url.replace(/^memory:/, ''))!.toString('utf8');
    expect(text).toContain(`"'=Fake formula"`);
    expect(formula.id).toBeTruthy();
    // Staff's default grid has no Clients EXPORT; a client login none either.
    expect((await call('post', '/export', people.staffA, 'a', {})).status).toBe(403);
    // Bad filters are 400, before anything is written.
    expect((await call('post', '/export', people.ownerA, 'a', { state: 'Georgia' })).status).toBe(
      400,
    );
    const [audit] = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'clients.exported' },
        orderBy: { createdAt: 'asc' },
        select: { metadata: true },
      }),
    );
    expect(audit?.metadata).toEqual({ rows: 1, filters: ['search', 'status'] });
    // Clients Review 3 R15: Export Selected records how many clients were chosen (never their ids).
    ClientExportLink.parse(
      (
        await call('post', '/export', people.ownerA, 'a', {
          status: 'all',
          clientIds: [formula.id, formula.id],
        })
      ).body,
    );
    const [selected] = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'clients.exported' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { metadata: true },
      }),
    );
    expect(selected?.metadata).toEqual({ rows: 1, filters: ['clientIds', 'status'], selected: 1 });
  });
});

describe('Bulk Add Tag, Change Status and Export Selected (E2 additions)', () => {
  it("tags several clients, skipping an archived one; another firm's tag changes nothing", async () => {
    const tag = await inFirm('a', (tx) =>
      tx.tag.create({ data: { businessId: firms.a.id, name: `Fake bulk ${run}` } }),
    );
    const theirs = await inFirm('b', (tx) =>
      tx.tag.create({ data: { businessId: firms.b.id, name: `Fake B ${run}` } }),
    );
    const clients = await inFirm('a', (tx) =>
      tx.client.findMany({
        where: { businessId: firms.a.id, displayName: { startsWith: 'Filter' } },
        select: { id: true },
        orderBy: { displayName: 'asc' },
      }),
    );
    const [a, b] = clients.map((c) => c.id) as [string, string];
    const refused = await call('post', '/bulk', people.ownerA, 'a', {
      action: 'TAG',
      clientIds: [a],
      tagId: theirs.id,
    });
    expect(refused.status).toBe(404);
    const res = await call('post', '/bulk', people.ownerA, 'a', {
      action: 'TAG',
      clientIds: [a, b, ids.w3],
      tagId: tag.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(BulkClientsResponse.parse(res.body)).toEqual({
      updated: 2,
      unchanged: 0,
      skipped: [{ clientId: ids.w3, code: 'CLIENT_ARCHIVED' }],
    });
    const tagged = await inFirm('a', (tx) =>
      tx.clientTag.findMany({ where: { tagId: tag.id }, select: { clientId: true } }),
    );
    expect(tagged.map((t) => t.clientId).sort()).toEqual([a, b].sort());
    // Again: nothing new to add, nothing written twice, and R18 counts it as unchanged.
    const again = await call('post', '/bulk', people.ownerA, 'a', {
      action: 'TAG',
      clientIds: [a],
      tagId: tag.id,
    });
    expect(BulkClientsResponse.parse(again.body)).toEqual({
      updated: 0,
      unchanged: 1,
      skipped: [],
    });
    const logs = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'client.tags_set', entityId: a },
        select: { metadata: true },
      }),
    );
    expect(logs.filter((l) => (l.metadata as { bulk?: boolean }).bulk)).toHaveLength(1);
  });

  it('sets the stage of several clients, audited from and to; Staff may not', async () => {
    const [x, y] = (
      await inFirm('a', (tx) =>
        tx.client.findMany({
          where: { businessId: firms.a.id, displayName: { startsWith: 'Filter' } },
          select: { id: true },
          orderBy: { displayName: 'asc' },
        }),
      )
    ).map((c) => c.id) as [string, string];
    const res = await call('post', '/bulk', people.ownerA, 'a', {
      action: 'STAGE',
      clientIds: [x, y],
      status: 'INACTIVE',
    });
    expect(BulkClientsResponse.parse(res.body)).toEqual({ updated: 2, unchanged: 0, skipped: [] });
    const rows = await inFirm('a', (tx) =>
      tx.client.findMany({ where: { id: { in: [x, y] } }, select: { status: true } }),
    );
    expect(rows.map((r) => r.status)).toEqual(['INACTIVE', 'INACTIVE']);
    const [entry] = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, action: 'client.updated', entityId: x },
        orderBy: { createdAt: 'desc' },
        select: { metadata: true },
      }),
    );
    expect(entry?.metadata).toMatchObject({ fields: ['status'], to: 'INACTIVE', bulk: true });
    // R18: already Inactive: unchanged, and no second status entry.
    const again = await call('post', '/bulk', people.ownerA, 'a', {
      action: 'STAGE',
      clientIds: [x, y],
      status: 'INACTIVE',
    });
    expect(BulkClientsResponse.parse(again.body)).toEqual({
      updated: 0,
      unchanged: 2,
      skipped: [],
    });
    const entries = await inFirm('a', (tx) =>
      tx.auditLog.count({
        where: {
          businessId: firms.a.id,
          action: 'client.updated',
          entityId: x,
          metadata: { path: ['to'], equals: 'INACTIVE' },
        },
      }),
    );
    expect(entries).toBe(1);
    const staff = await call('post', '/bulk', people.staffA, 'a', {
      action: 'STAGE',
      clientIds: [ids.w1],
      status: 'ACTIVE',
    });
    expect(staff.status).toBe(403);
  });

  it("exports only the clients chosen; another firm's refuses the export", async () => {
    const res = await call('post', '/export', people.ownerA, 'a', {
      status: 'all',
      clientIds: [ids.w1, ids.w2],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(ClientExportLink.parse(res.body).rowCount).toBe(2);
    const refused = await call('post', '/export', people.ownerA, 'a', {
      clientIds: [ids.w1, ids.b1],
    });
    expect(refused.status).toBe(404);
  });
});

describe("POST /business/clients/{id}/status: one client's stage (Clients Review 3 R17)", () => {
  it('sets, marks inactive and reactivates one client, audited as bulk; Archive stays separate', async () => {
    const id = (
      await inFirm('a', (tx) =>
        tx.client.create({
          data: { businessId: firms.a.id, displayName: 'Status one (fake)', status: 'NEW' },
        }),
      )
    ).id;
    const entries = () =>
      inFirm('a', (tx) =>
        tx.auditLog.findMany({
          where: { businessId: firms.a.id, action: 'client.updated', entityId: id },
          orderBy: { createdAt: 'asc' },
          select: { metadata: true },
        }),
      );
    // The record carries the stage for the header.
    const read = await call('get', `/${id}`, people.ownerA);
    expect(ClientRecord.parse(read.body).status).toBe('NEW');

    const inactive = await call('post', `/${id}/status`, people.adminA, 'a', {
      status: 'INACTIVE',
    });
    expect(inactive.status, JSON.stringify(inactive.body)).toBe(200);
    const record = ClientRecord.parse(inactive.body);
    expect(record.status).toBe('INACTIVE');
    // Inactive is not archived.
    expect(record.archivedAt).toBeNull();
    expect((await entries()).map((e) => e.metadata)).toEqual([
      { fields: ['status'], from: 'NEW', to: 'INACTIVE' },
    ]);

    // The same stage again changes nothing and writes no entry.
    const again = await call('post', `/${id}/status`, people.ownerA, 'a', {
      status: 'INACTIVE',
    });
    expect(again.status).toBe(200);
    expect(await entries()).toHaveLength(1);

    const reactivated = await call('post', `/${id}/status`, people.ownerA, 'a', {
      status: 'ACTIVE',
    });
    expect(ClientRecord.parse(reactivated.body).status).toBe('ACTIVE');
    expect((await entries()).map((e) => e.metadata)).toEqual([
      { fields: ['status'], from: 'NEW', to: 'INACTIVE' },
      { fields: ['status'], from: 'INACTIVE', to: 'ACTIVE' },
    ]);

    // Archive is its own action: an archived client's stage can't be set.
    expect((await call('post', `/${id}/archive`, people.ownerA)).status).toBe(200);
    const archived = await call('post', `/${id}/status`, people.ownerA, 'a', {
      status: 'ON_HOLD',
    });
    expect(archived.status).toBe(409);
    expect(codeOf(archived.body)).toBe('CLIENT_ARCHIVED');
    const row = await inFirm('a', (tx) =>
      tx.client.findUniqueOrThrow({ where: { id }, select: { status: true } }),
    );
    expect(row.status).toBe('ACTIVE');
  });

  it("is Owner and Admin only, refuses a bad stage and another firm's client", async () => {
    const staff = await call('post', `/${ids.w1}/status`, people.staffA, 'a', {
      status: 'ACTIVE',
    });
    expect(staff.status).toBe(403);
    const bad = await call('post', `/${ids.w1}/status`, people.ownerA, 'a', {
      status: 'ARCHIVED',
    });
    expect(bad.status).toBe(400);
    const other = await call('post', `/${ids.b1}/status`, people.ownerA, 'a', {
      status: 'ACTIVE',
    });
    expect(other.status).toBe(404);
    const before = await inFirm('b', (tx) =>
      tx.client.findUniqueOrThrow({ where: { id: ids.b1 }, select: { status: true } }),
    );
    expect(before.status).toBe('ACTIVE');
  });
});

describe('linked profiles (Clients Review 2, G9)', () => {
  it('links two clients once, both list it, Staff reach only their own pair, audited without the note', async () => {
    const [biz, owner, other] = await inFirm('a', (tx) =>
      Promise.all([
        tx.client.create({
          data: {
            businessId: firms.a.id,
            displayName: 'Link bakery (fake)',
            accountType: 'BUSINESS',
            assignedUserId: people.staffA.id,
          },
        }),
        tx.client.create({
          data: {
            businessId: firms.a.id,
            displayName: 'Link owner (fake)',
            assignedUserId: people.staffA.id,
          },
        }),
        tx.client.create({ data: { businessId: firms.a.id, displayName: 'Link other (fake)' } }),
      ]),
    );
    const added = await call('post', `/${biz.id}/links`, people.ownerA, 'a', {
      linkedClientId: owner.id,
      role: 'OWNER',
      note: 'Fake: signs for the bakery',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    expect(added.body).toMatchObject({ role: 'OWNER', side: 'LINKED', other: { id: owner.id } });
    const linkId = (added.body as { id: string }).id;

    // The other profile lists it too, read the other way.
    const fromOwner = await call('get', `/${owner.id}/links`, people.ownerA);
    expect(fromOwner.body).toMatchObject({
      items: [{ id: linkId, side: 'ADDED_TO', other: { id: biz.id, accountType: 'BUSINESS' } }],
    });

    // Once per pair, never to itself.
    const twice = await call('post', `/${owner.id}/links`, people.ownerA, 'a', {
      linkedClientId: biz.id,
      role: 'SPOUSE',
    });
    expect([twice.status, codeOf(twice.body)]).toEqual([409, 'ALREADY_LINKED']);
    const self = await call('post', `/${biz.id}/links`, people.ownerA, 'a', {
      linkedClientId: biz.id,
      role: 'OTHER',
    });
    expect([self.status, codeOf(self.body)]).toEqual([400, 'SELF_LINK']);

    // Staff: a client not theirs is 404, and a link to one stays out of their list.
    const notTheirs = await call('post', `/${biz.id}/links`, people.staffA, 'a', {
      linkedClientId: other.id,
      role: 'RELATED_BUSINESS',
    });
    expect(notTheirs.status).toBe(404);
    const byOwner = await call('post', `/${biz.id}/links`, people.ownerA, 'a', {
      linkedClientId: other.id,
      role: 'RELATED_BUSINESS',
    });
    expect(byOwner.status).toBe(201);
    const staffList = await call('get', `/${biz.id}/links`, people.staffA);
    expect((staffList.body as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
      linkId,
    ]);
    const otherLink = (byOwner.body as { id: string }).id;
    expect((await call('delete', `/${biz.id}/links/${otherLink}`, people.staffA)).status).toBe(404);

    // Another firm: 404 on the client and on the link.
    expect((await call('get', `/${biz.id}/links`, people.ownerB, 'b')).status).toBe(404);
    expect(
      (await call('patch', `/${biz.id}/links/${linkId}`, people.ownerB, 'b', { role: 'FAMILY' }))
        .status,
    ).toBe(404);

    // Change, then take it off.
    const changed = await call('patch', `/${owner.id}/links/${linkId}`, people.staffA, 'a', {
      role: 'RESPONSIBLE_PARTY',
      note: '',
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body).toMatchObject({ role: 'RESPONSIBLE_PARTY', note: null, side: 'ADDED_TO' });
    expect((await call('delete', `/${biz.id}/links/${linkId}`, people.ownerA)).body).toEqual({
      ok: true,
    });
    const after = await call('get', `/${owner.id}/links`, people.ownerA);
    expect((after.body as { items: unknown[] }).items).toEqual([]);

    const rows = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: {
          businessId: firms.a.id,
          action: { in: ['client.link_added', 'client.link_changed', 'client.link_removed'] },
          entityId: { in: [biz.id, owner.id] },
        },
        select: { action: true, metadata: true },
      }),
    );
    expect(rows.map((r) => r.action).sort()).toEqual([
      'client.link_added',
      'client.link_added',
      'client.link_changed',
      'client.link_removed',
    ]);
    expect(JSON.stringify(rows)).not.toContain('signs for the bakery');
  });
});

describe('GET /business/clients/{id}/summary: the Overview summaries (Clients Review 2 N8-12)', () => {
  /** A client of Staff's with some of everything, made here so no other test's counts move. */
  async function summaryClient() {
    // The client's own portal login: a client's message comes from it.
    const login = { id: randomUUID(), email: `r1w-summary-${randomUUID().slice(0, 8)}@r1w.test` };
    await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.user.create({
        data: { ...login, cognitoSub: login.id, pool: 'CLIENT', name: 'Fake R1W summary' },
      }),
    );
    return inFirm('a', async (tx) => {
      const businessId = firms.a.id;
      const owner = people.ownerA.id;
      const c = await tx.client.create({
        data: {
          businessId,
          displayName: `Summary ${randomUUID().slice(0, 6)} (fake)`,
          assignedUserId: people.staffA.id,
        },
      });
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: login.id,
          email: login.email,
          clientId: c.id,
          status: 'ACTIVE',
        },
      });
      const open = await tx.engagement.create({
        data: { businessId, clientId: c.id, serviceId: ids.personal, title: 'Fake summary return' },
      });
      // Requested (pending) counts as the card lists it; a completed one does not.
      const requested = await tx.engagement.create({
        data: {
          businessId,
          clientId: c.id,
          serviceId: ids.books,
          title: 'Fake requested books',
          status: 'PENDING',
        },
      });
      await tx.engagement.create({
        data: {
          businessId,
          clientId: c.id,
          serviceId: ids.books,
          title: 'Fake old books',
          status: 'COMPLETED',
          completedAt: new Date(),
        },
      });
      for (const status of ['REQUESTED', 'REJECTED', 'REQUESTED', 'ACCEPTED'] as const) {
        await tx.documentRequest.create({
          data: {
            businessId,
            clientId: c.id,
            engagementId: open.id,
            title: `Fake ${status}`,
            status,
            statusNote: status === 'REJECTED' ? 'Fake: unreadable' : null,
          },
        });
      }
      // Two OPEN invoices still owing (125.00 and 40.00), one paid in full.
      for (const [cents, paid] of [
        [20_000, 7_500],
        [4_000, 0],
        [9_000, 9_000],
      ] as const) {
        const { id } = await tx.invoice.create({
          data: { businessId, clientId: c.id, number: `INV-${randomUUID()}` },
        });
        await tx.invoiceLine.create({
          data: { businessId, invoiceId: id, description: 'Fake', unitAmountCents: cents },
        });
        await tx.invoice.update({ where: { id }, data: { status: 'OPEN', issuedAt: new Date() } });
        if (paid > 0) {
          await tx.offlinePayment.create({
            data: {
              businessId,
              invoiceId: id,
              recordedByUserId: owner,
              method: 'CASH',
              amountCents: paid,
              receivedOn: new Date(`${nyDay(0)}T00:00:00.000Z`),
              idempotencyKey: randomUUID(),
            },
          });
        }
      }
      // Two unread client messages; a read one and the firm's own are not counted.
      const thread = await tx.messageThread.create({
        data: { businessId, clientId: c.id, subject: 'Fake summary thread' },
      });
      for (const [direction, read] of [
        ['CLIENT_TO_FIRM', false],
        ['CLIENT_TO_FIRM', false],
        ['CLIENT_TO_FIRM', true],
        ['FIRM_TO_CLIENT', false],
      ] as const) {
        const m = await tx.message.create({
          data: {
            businessId,
            threadId: thread.id,
            senderUserId: direction === 'CLIENT_TO_FIRM' ? login.id : owner,
            direction,
            body: 'Fake message',
          },
        });
        // A new message starts unread; the firm then reads this one.
        if (read) await tx.message.update({ where: { id: m.id }, data: { readAt: new Date() } });
      }
      // Intake forms: two open (sent, in progress), one completed.
      const formFor = async (serviceId: string) =>
        (await tx.intakeForm.findFirst({ where: { businessId, serviceId } })) ??
        tx.intakeForm.create({
          data: {
            businessId,
            serviceId,
            version: 1,
            title: 'Fake summary intake',
            status: 'PUBLISHED',
            publishedAt: new Date(),
          },
        });
      const forms = { personal: await formFor(ids.personal), books: await formFor(ids.books) };
      for (const status of ['SENT', 'IN_PROGRESS', 'COMPLETED'] as const) {
        const books = status === 'IN_PROGRESS';
        const intake = await tx.intake.create({
          data: {
            businessId,
            formId: books ? forms.books.id : forms.personal.id,
            engagementId: books ? requested.id : open.id,
          },
        });
        if (status !== 'SENT') {
          await tx.intake.update({ where: { id: intake.id }, data: { status } });
        }
      }
      // The next scheduled appointment is in 6 days; a cancelled sooner one and a past one aren't.
      // Each in a slot of its own (slotOn): the staff member is the same for every client.
      const visit = (at: Date, status: 'SCHEDULED' | 'CANCELLED' = 'SCHEDULED') =>
        tx.appointment.create({
          data: {
            businessId,
            clientId: c.id,
            staffUserId: owner,
            startsAt: at,
            endsAt: new Date(at.getTime() + 3_600_000),
            locationKind: 'PHONE',
            status,
            cancelledAt: status === 'CANCELLED' ? new Date() : null,
          },
          select: { id: true },
        });
      await visit(slotOn(-3));
      await visit(slotOn(2), 'CANCELLED');
      const next = await visit(slotOn(6));
      await visit(slotOn(9));
      return { id: c.id, name: c.displayName, next: next.id };
    });
  }
  const summaryOf = async (id: string, who: Person = people.ownerA) => {
    const res = await call('get', `/${id}/summary`, who);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const parsed = ClientOverviewSummary.parse(res.body);
    expect(parsed).toEqual(res.body);
    return parsed;
  };

  it('each figure matches its source: the list row, the services, intake forms and messages', async () => {
    const c = await summaryClient();
    const s = await summaryOf(c.id);
    expect(s).toMatchObject({
      balanceDueCents: 16_500,
      openInvoices: 2,
      missingDocuments: 3,
      unreadMessages: 2,
      openIntakeForms: 2,
      activeServices: 2,
      nextAppointment: { id: c.next },
      timeZone: 'America/New_York',
    });

    // The clients list counts the same balance, documents and next appointment.
    const row = (await list(`?search=${encodeURIComponent(c.name)}`)).items.find(
      (r) => r.id === c.id,
    );
    expect(row).toMatchObject({
      balanceDueCents: s.balanceDueCents,
      missingDocuments: s.missingDocuments,
      nextAppointmentAt: s.nextAppointment?.startsAt,
    });
    // The Overview's Active Services lists what the card counts (Pending or Active).
    const services = (await call('get', `/${c.id}/services`, people.ownerA)).body as {
      items: { status: string }[];
    };
    expect(services.items.filter((i) => ['PENDING', 'ACTIVE'].includes(i.status))).toHaveLength(
      s.activeServices,
    );
    // The Intake Forms tab lists the open ones with their status.
    const intakes = (await call('get', `/${c.id}/intakes`, people.ownerA)).body as {
      items: { status: string }[];
    };
    expect(intakes.items.map((i) => i.status).sort()).toEqual(['COMPLETED', 'IN_PROGRESS', 'SENT']);
    // The Messages tab: the unread counts of the client's threads add up to the figure.
    const threads = (await call('get', `/${c.id}/message-threads`, people.ownerA)).body as {
      items: { unreadCount: number }[];
    };
    expect(threads.items.reduce((n, t) => n + t.unreadCount, 0)).toBe(s.unreadMessages);

    // Audited as a view of the client, with no figures.
    const audit = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { businessId: firms.a.id, entityId: c.id, action: 'client.viewed' },
        select: { metadata: true },
      }),
    );
    expect(audit.map((a) => a.metadata)).toContainEqual({ view: 'summary' });
  });

  it('a client with nothing open reads zeros and no appointment', async () => {
    const bare = await inFirm('a', (tx) =>
      tx.client.create({ data: { businessId: firms.a.id, displayName: 'Summary bare (fake)' } }),
    );
    expect(await summaryOf(bare.id)).toEqual({
      balanceDueCents: 0,
      openInvoices: 0,
      missingDocuments: 0,
      unreadMessages: 0,
      openIntakeForms: 0,
      activeServices: 0,
      nextAppointment: null,
      timeZone: 'America/New_York',
    });
  });

  it('Staff reach their own client only; another firm and a client login never do', async () => {
    const c = await summaryClient();
    expect((await summaryOf(c.id, people.staffA)).missingDocuments).toBe(3);
    const others = await inFirm('a', (tx) =>
      tx.client.create({ data: { businessId: firms.a.id, displayName: 'Summary others (fake)' } }),
    );
    const notTheirs = await call('get', `/${others.id}/summary`, people.staffA);
    expect([notTheirs.status, codeOf(notTheirs.body)]).toEqual([404, 'NOT_FOUND']);
    const otherFirm = await call('get', `/${c.id}/summary`, people.ownerB, 'b');
    expect([otherFirm.status, codeOf(otherFirm.body)]).toEqual([404, 'NOT_FOUND']);
    const portal = await call(
      'get',
      `/${ids.w1}/summary`,
      people.clientA,
      'a',
      undefined,
      'CLIENT',
    );
    expect(portal.status).toBe(403);
    expect((await call('get', '/not-a-uuid/summary', people.ownerA)).status).toBe(400);
  });
});
