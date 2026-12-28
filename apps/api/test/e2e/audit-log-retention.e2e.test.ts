// End-to-end: Audit Log Review 3 (firmivra-team #82), on synthetic data only. AL-R12: how long a
// firm's entries are kept (Firmivra's audit retention policy, 7 years unless the policy says
// otherwise), that nothing in the app removes one before then, and that an authorized reader
// retrieves entries far older than the 30-day default view, page by page and in the export.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, type Prisma, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { AUDIT_LOG_MAX_RANGE_DAYS, type AuditEntry, AuditLogPage } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `alret-${key}-${run}@alret.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
const DAY = 24 * 60 * 60_000;
/** Firmivra's audit retention when the policy row has none (audit-log.service.ts). */
const DEFAULT_RETENTION_DAYS = 2555;
/** The longest range one read takes (AuditLogQuery). */
const MAX_RANGE_DAYS = AUDIT_LOG_MAX_RANGE_DAYS;
const now = Date.now();
const at = (msAgo: number) => new Date(now - msAgo);
const iso = (d: Date) => encodeURIComponent(d.toISOString());

/** Firm A's retained history: ages in days, all inside 7 years, none inside the default view. */
const AGES = { sixAndHalfYears: 2372, threeYears: 1100, overAYear: 400 } as const;
const PAGED = 60;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewerSeq = 0;
const newViewer = () => `198.20.${(viewerSeq >> 8) & 255}.${viewerSeq++ & 255}`;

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
async function all(
  query: string,
  limit = 50,
  who: { email: string } = people.ownerA,
  firm: 'a' | 'b' = 'a',
): Promise<{ items: AuditEntry[]; total: number; pages: number }> {
  const items: AuditEntry[] = [];
  let cursor: string | null = null;
  let total = -1;
  let pages = 0;
  do {
    const c: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    const page = await read(`${query}&limit=${limit}${c}`, who, firm);
    if (total === -1) total = page.total ?? -1;
    expect(page.total).toBe(total);
    items.push(...page.items);
    cursor = page.nextCursor;
    pages++;
  } while (cursor);
  return { items, total, pages };
}

const range = (from: Date, to: Date) => `from=${iso(from)}&to=${iso(to)}`;
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const owner = () => createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);

/** Rows written straight into a firm's log, dated as the owner role may date them. */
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
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
  );
  await db.$disconnect();
  return rows;
}

/** The CSV's data lines (no cell here holds a comma or a line break). */
const csvLines = (text: string) =>
  text
    .replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), '')
    .split('\r\n')
    .filter(Boolean);

beforeAll(async () => {
  const db = owner();
  await runInScope(db, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `alret-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  const members = [
    [firms.a.id, people.ownerA.id, 'OWNER'],
    [firms.a.id, people.adminA.id, 'ADMIN'],
    [firms.a.id, people.staffA.id, 'STAFF'],
    [firms.b.id, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(db, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  await db.$disconnect();

  const kept = (action: string, days: number, entityId: string) => ({
    action,
    entityType: 'al_retained',
    entityId,
    actorUserId: people.ownerA.id,
    metadata: { note: `kept ${days} days` },
    ip: '203.0.113.60',
    createdAt: at(days * DAY),
  });
  await seed(firms.a.id, [
    kept('alret.kept', AGES.sixAndHalfYears, 'six-and-half-years'),
    kept('alret.kept', AGES.threeYears, 'three-years'),
    // A multi-page set from a year ago: one an hour, 60 hours in all.
    ...Array.from({ length: PAGED }, (_, i) => ({
      ...kept('alret.paged', AGES.overAYear, `paged-${i}`),
      createdAt: at(AGES.overAYear * DAY + i * 60 * 60_000),
    })),
    // Today's entry, the only one in the default view.
    kept('alret.recent', 0, 'recent'),
  ]);
  // Firm B's entry of the same age and action: never in firm A's log, and the reverse.
  await seed(firms.b.id, [
    { ...kept('alret.kept', AGES.sixAndHalfYears, 'firm-b'), actorUserId: people.ownerB.id },
  ]);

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

describe('AL-R12: retention and retrieval', () => {
  it('names the retention period from Firmivra’s audit retention policy, never the 30-day view', async () => {
    const db = owner();
    const policy = await runInScope(db, { kind: 'platform' }, (tx) =>
      tx.platformSecurityPolicy.findUnique({ where: { id: 1 }, select: { auditRetention: true } }),
    );
    await db.$disconnect();
    const configured = (policy?.auditRetention as { retentionDays?: unknown } | null)
      ?.retentionDays;
    const expected = typeof configured === 'number' ? configured : DEFAULT_RETENTION_DAYS;
    const page = await read('?action=alret.');
    expect(page.retention).toEqual({ days: expected, source: 'FIRMIVRA', appDeletes: false });
    // Every seeded entry is inside it.
    expect(expected).toBeGreaterThan(AGES.sixAndHalfYears);
    // The default view is the last 30 days: only today's entry, though all of them are kept.
    expect(page.items.map((e) => e.entity.id)).toEqual(['recent']);
    expect(page.total).toBe(1);
    expect(await rowsWhere(firms.a.id, { action: { startsWith: 'alret.' } })).toHaveLength(
      PAGED + 3,
    );
  });

  it('an Owner and an Admin each read a 6½-year-old entry with a custom range, as stored', async () => {
    const [stored] = await rowsWhere(firms.a.id, { entityId: 'six-and-half-years' });
    const q = `?action=alret.&${range(
      at((AGES.sixAndHalfYears + 10) * DAY),
      at((AGES.sixAndHalfYears - 10) * DAY),
    )}`;
    for (const who of [people.ownerA, people.adminA]) {
      const page = await read(q, who);
      expect(page.items).toHaveLength(1);
      const [entry] = page.items;
      expect(entry).toMatchObject({
        id: stored!.id,
        at: stored!.createdAt.toISOString(),
        action: 'alret.kept',
        entity: { type: 'al_retained', id: 'six-and-half-years' },
        actor: { kind: 'STAFF', userId: people.ownerA.id },
        metadata: { note: `kept ${AGES.sixAndHalfYears} days` },
        ip: '203.0.113.60',
      });
    }
  });

  it('pages through a year-old multi-page set: every entry once, newest first, as stored', async () => {
    const q = `?action=alret.paged&${range(
      at((AGES.overAYear + 5) * DAY),
      at((AGES.overAYear - 5) * DAY),
    )}`;
    const { items, total, pages } = await all(q, 25);
    expect(total).toBe(PAGED);
    expect(pages).toBe(3);
    const stored = await rowsWhere(firms.a.id, { action: 'alret.paged' });
    expect(items.map((e) => e.id)).toEqual(stored.map((r) => r.id));
    expect(new Set(items.map((e) => e.id)).size).toBe(PAGED);
  });

  it('exports the year-old set in full, with the same ids as the list', async () => {
    const q = `?action=alret.paged&${range(
      at((AGES.overAYear + 5) * DAY),
      at((AGES.overAYear - 5) * DAY),
    )}`;
    const res = await request(app.getHttpServer())
      .get(`/api/v1/business/audit-log/export${q}`)
      .set('x-business-id', firms.a.id)
      .set('x-forwarded-for', `${newViewer()}, 10.0.0.5`)
      .set('authorization', `Bearer ${await tokenFor(people.ownerA.email)}`);
    expect(res.status).toBe(200);
    const [header, ...lines] = csvLines(res.text);
    expect(header!.startsWith('Entry id,')).toBe(true);
    const stored = await rowsWhere(firms.a.id, { action: 'alret.paged' });
    expect(lines.map((l) => l.split(',')[0])).toEqual(stored.map((r) => r.id));
  });

  it('walks back through the whole retention period, a year at a time, and finds every entry once', async () => {
    const { retention } = await read('?action=alret.');
    const seen: (string | null)[] = [];
    // Windows of at most 366 days, end to start with no overlap, back to the oldest kept day.
    for (let end = now; end > now - retention!.days * DAY; end -= MAX_RANGE_DAYS * DAY) {
      const start = Math.max(end - MAX_RANGE_DAYS * DAY + 1, now - retention!.days * DAY);
      const { items } = await all(`?action=alret.&${range(new Date(start), new Date(end))}`, 100);
      seen.push(...items.map((e) => e.entity.id));
    }
    expect(seen).toHaveLength(PAGED + 3);
    expect(new Set(seen).size).toBe(PAGED + 3);
    expect(seen).toEqual(expect.arrayContaining(['recent', 'three-years', 'six-and-half-years']));
    expect(seen).not.toContain('firm-b');
  });

  it('only the firm’s Owner and Admins retrieve old entries; another firm never sees them', async () => {
    const q = `?action=alret.&${range(
      at((AGES.sixAndHalfYears + 10) * DAY),
      at((AGES.sixAndHalfYears - 10) * DAY),
    )}`;
    const staff = await call(q, people.staffA);
    expect([staff.status, codeOf(staff)]).toEqual([403, 'FORBIDDEN']);
    expect((await call(q, null)).status).toBe(401);
    // Firm B's Owner asking for firm A: refused before any read, as if firm A did not exist.
    expect((await call(q, people.ownerB, 'a')).status).toBe(404);
    // In their own firm they see only their own entry of that age.
    const b = await read(q, people.ownerB, 'b');
    expect(b.items.map((e) => e.entity.id)).toEqual(['firm-b']);
    const a = await read(q, people.ownerA, 'a');
    expect(a.items.map((e) => e.entity.id)).toEqual(['six-and-half-years']);
  });

  it('one read covers at most 366 days, and says so', async () => {
    const res = await call(
      `?action=alret.&${range(at((MAX_RANGE_DAYS + 2) * DAY), at(0))}`,
      people.ownerA,
    );
    expect([res.status, codeOf(res)]).toEqual([400, 'VALIDATION_FAILED']);
    expect(JSON.stringify(res.body)).toContain('Use a range of at most 366 days');
  });
});
