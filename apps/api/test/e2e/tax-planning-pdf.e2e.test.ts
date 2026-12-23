// End-to-end: Tax Planning Review 3 (R01), a plan as a PDF. Preview and download of the plan as it
// is now (marked Draft until it is finalized) and of each kept version, drawn from the version's
// own snapshot so a revision never changes it. Only what the client reads is on it: no staff
// notes, figures, assumptions or files. Making one sends nothing and keeps nothing; each is
// audited. Another firm's staff, and staff who do not reach the client, get 404.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { PlanVersionList, TaxPlanDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { pdfPages } from '../plan-pdf-text.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t76p-${key}-${run}@t76.test` });
const people = { ownerA: person('owner-a'), staffA: person('staff-a'), ownerB: person('owner-b') };
type Who = (typeof people)[keyof typeof people];
const { ownerA, staffA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
const clients = {} as Record<'mine' | 'other', string>;
let documentId = '';

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.58.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
  method: 'get' | 'post' | 'patch' | 'put',
  path: string,
  who: Who | undefined,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
/** A PDF route's answer, with the file's bytes when it is one. */
async function pdf(path: string, who: Who | null = ownerA, firm: 'a' | 'b' = 'a') {
  let req = request(app.getHttpServer())
    .get(`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  const res = await req.buffer(true).parse((incoming, done) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => done(null, Buffer.concat(chunks)));
  });
  return { res, bytes: res.body as Buffer };
}
const file = async (path: string, who: Who = ownerA) => {
  const { res, bytes } = await pdf(path, who);
  expect(res.status, bytes.toString('utf8').slice(0, 300)).toBe(200);
  expect(res.headers['content-type']).toBe('application/pdf');
  expect(res.headers['cache-control']).toBe('no-store');
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  return {
    bytes,
    disposition: String(res.headers['content-disposition']),
    pages: await pdfPages(new Uint8Array(bytes)),
  };
};
const refused = async (path: string, who: Who | null, firm: 'a' | 'b' = 'a') => {
  const { res, bytes } = await pdf(path, who, firm);
  const body = JSON.parse(bytes.toString('utf8')) as { error?: { code?: string } };
  expect(res.headers['content-type']).toMatch(/application\/json/);
  return [res.status, body.error?.code];
};

const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const plan = async (id: string) =>
  TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, ownerA)));
const withEtag = async (id: string, body: object = {}) => ({
  ...body,
  etag: (await plan(id)).etag,
});
const auditRows = (entityId: string) =>
  inFirm('a', (tx) =>
    tx.auditLog.findMany({
      where: { entityId, action: { startsWith: 'tax_plan.pdf_' } },
      select: { action: true, metadata: true, actorUserId: true },
      orderBy: { createdAt: 'asc' },
    }),
  );
/** What making a PDF must leave alone: the plan, its versions and events, and anything sent. */
const footprint = (planId: string) =>
  inFirm('a', async (tx) => ({
    plan: await tx.taxPlan.findUniqueOrThrow({
      where: { businessId_id: { businessId: firms.a, id: planId } },
      select: { status: true, updatedAt: true, deliveredAt: true, deliveredVersion: true },
    }),
    versions: await tx.taxPlanVersion.count({ where: { planId } }),
    events: await tx.taxPlanEvent.count({ where: { planId } }),
    threads: await tx.messageThread.count({ where: { clientId: clients.mine } }),
    messages: await tx.message.count({ where: { thread: { clientId: clients.mine } } }),
    notifications: await tx.notification.count({ where: { businessId: firms.a } }),
    documents: await tx.document.count({ where: { clientId: clients.mine } }),
  }));

// What only staff may read: none of it may be on a PDF.
const STAFF_NOTE = `STAFFNOTE${run}`;
const ASSUMPTION = `STAFFASSUMPTION${run}`;
const OVERRIDE_REASON = `STAFFOVERRIDE${run}`;
const FIGURE_NOTE = `STAFFFIGURENOTE${run}`;
const FILE_NAME = `Unshared-file-${run}.pdf`;
const STAFF_ONLY = new RegExp(
  [STAFF_NOTE, ASSUMPTION, OVERRIDE_REASON, FIGURE_NOTE, `Unshared-file-${run}`, '87,654'].join(
    '|',
  ),
);
const CLIENT_NOTE = `Clientnote${run} bring your statement (fake)`;
const PLAN_NAME = `Fake Plan ${run}`;
const STRATEGY = `Fakestrategy${run}`;

const made = {} as { planId: string; strategyId: string; v1: Buffer };

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake T76 ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `t76p-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Fake Firm ${key.toUpperCase()} ${run}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', staffA.id, 'STAFF'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    await tx.businessSettings.create({
      data: { businessId, timezone: 'America/New_York', brandColor: '#0a7f5a' },
    });
    clients.mine = (
      await tx.client.create({
        data: { businessId, displayName: `Jamie Sample ${run} (fake)`, assignedUserId: staffA.id },
        select: { id: true },
      })
    ).id;
    clients.other = (
      await tx.client.create({
        data: { businessId, displayName: `Riley Example ${run} (fake)` },
        select: { id: true },
      })
    ).id;
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
      select: { id: true },
    });
    const engagement = await tx.engagement.create({
      data: { businessId, clientId: clients.mine, serviceId: service.id, title: 'Fake engagement' },
      select: { id: true },
    });
    documentId = (
      await tx.document.create({
        data: {
          businessId,
          clientId: clients.mine,
          engagementId: engagement.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: FILE_NAME,
          contentType: 'application/pdf',
          sizeBytes: 1234,
          sha256: 'c'.repeat(64),
          s3Key: `tenant/${businessId}/documents/${randomUUID()}`,
        },
        select: { id: true },
      })
    ).id;
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('a plan’s PDF', () => {
  it('previews and downloads a plan in progress as a Draft, with the client-facing content only', async () => {
    const created = TaxPlanDetail.parse(
      ok(
        await call('post', '/plans', ownerA, {
          clientId: clients.mine,
          planYear: 2026,
          name: PLAN_NAME,
          filingStatus: 'SINGLE',
        }),
        201,
      ),
    );
    const id = (made.planId = created.id);
    ok(
      await call(
        'patch',
        `/plans/${id}`,
        ownerA,
        await withEtag(id, { notes: STAFF_NOTE, clientNotes: CLIENT_NOTE }),
      ),
    );
    ok(
      await call(
        'put',
        `/plans/${id}/inputs`,
        ownerA,
        await withEtag(id, {
          inputs: [
            {
              key: 'agi',
              kind: 'PROJECTED',
              taxYear: 2026,
              amountCents: 8_765_400,
              source: 'Client estimate',
              note: FIGURE_NOTE,
            },
          ],
        }),
      ),
    );
    const withStrategy = TaxPlanDetail.parse(
      ok(
        await call('post', `/plans/${id}/strategies`, ownerA, {
          kind: 'CUSTOM',
          name: STRATEGY,
          category: 'RETIREMENT',
          estimatedSavingsCents: 123_400,
          assumptions: ASSUMPTION,
        }),
        201,
      ),
    );
    made.strategyId = withStrategy.strategies[0]!.id;
    ok(
      await call(
        'patch',
        `/plans/${id}/strategies/${made.strategyId}`,
        ownerA,
        await withEtag(id, { overrideSavingsCents: 123_400, overrideReason: OVERRIDE_REASON }),
      ),
    );
    ok(await call('post', `/plans/${id}/documents`, ownerA, { documentId }), 201);

    const before = await footprint(id);
    const preview = await file(`/plans/${id}/pdf`);
    expect(preview.disposition).toBe(`inline; filename="Fake-Plan-${run}-2026-draft.pdf"`);
    const text = preview.pages.join(' ');
    for (const part of [
      `Fake Firm A ${run}`,
      PLAN_NAME,
      `Prepared for Jamie Sample ${run} (fake)`,
      'Tax year',
      '2026',
      'Draft as of',
      'this plan has not been finalized',
      CLIENT_NOTE,
      STRATEGY,
      'Retirement',
      '$1,234',
      'Projected savings (estimated)',
      'Tax year 2026 - Draft',
      'Page 1 of 1',
    ])
      expect(text).toContain(part);
    for (const page of preview.pages) expect(page).toContain('DRAFT');
    expect(text).not.toMatch(STAFF_ONLY);

    const download = await file(`/plans/${id}/pdf?mode=download`, staffA);
    expect(download.disposition).toBe(`attachment; filename="Fake-Plan-${run}-2026-draft.pdf"`);
    expect(download.pages.join(' ')).not.toMatch(STAFF_ONLY);

    // Nothing was kept, changed or sent.
    expect(await footprint(id)).toEqual(before);
    expect(
      PlanVersionList.parse(ok(await call('get', `/plans/${id}/versions`, ownerA))).items,
    ).toEqual([]);
    // Each one is audited: who, the plan, the client and the version, never the content.
    const rows = await auditRows(id);
    expect(rows).toEqual([
      {
        action: 'tax_plan.pdf_previewed',
        actorUserId: ownerA.id,
        metadata: { clientId: clients.mine, version: null, draft: true },
      },
      {
        action: 'tax_plan.pdf_downloaded',
        actorUserId: staffA.id,
        metadata: { clientId: clients.mine, version: null, draft: true },
      },
    ]);

    // No version has been kept yet, and the query is checked.
    expect(await refused(`/plans/${id}/versions/1/pdf`, ownerA)).toEqual([404, 'NOT_FOUND']);
    expect(await refused(`/plans/${id}/pdf?mode=send`, ownerA)).toEqual([400, 'VALIDATION_FAILED']);
    expect(await refused(`/plans/${id}/pdf?to=client`, ownerA)).toEqual([400, 'VALIDATION_FAILED']);
    expect(await refused(`/plans/${id}/versions/0/pdf`, ownerA)).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect((await auditRows(id)).length).toBe(2);
  });

  it('draws a finalized version without the Draft mark, the same from both routes', async () => {
    const id = made.planId;
    ok(await call('post', `/plans/${id}/finalize`, ownerA, await withEtag(id)));
    const before = await footprint(id);
    const current = await file(`/plans/${id}/pdf`);
    expect(current.disposition).toBe(`inline; filename="Fake-Plan-${run}-2026-v1.pdf"`);
    const text = current.pages.join(' ');
    for (const part of [PLAN_NAME, CLIENT_NOTE, STRATEGY, '$1,234', 'Tax year 2026 - Version 1'])
      expect(text).toContain(part);
    expect(text).not.toMatch(/draft/i);
    expect(text).not.toMatch(STAFF_ONLY);

    const kept = await file(`/plans/${id}/versions/1/pdf?mode=download`);
    expect(kept.disposition).toBe(`attachment; filename="Fake-Plan-${run}-2026-v1.pdf"`);
    expect(kept.bytes.equals(current.bytes)).toBe(true);
    made.v1 = kept.bytes;
    expect(await footprint(id)).toEqual(before);
    expect((await auditRows(id)).slice(2)).toEqual([
      {
        action: 'tax_plan.pdf_previewed',
        actorUserId: ownerA.id,
        metadata: { clientId: clients.mine, version: 1, draft: false },
      },
      {
        action: 'tax_plan.pdf_downloaded',
        actorUserId: ownerA.id,
        metadata: { clientId: clients.mine, version: 1, draft: false },
      },
    ]);
  });

  it('keeps an older finalized version unchanged after a revision', async () => {
    const id = made.planId;
    const renamed = `Revised Plan ${run}`;
    const newNote = `Newnote${run} (fake)`;
    const added = `Addedstrategy${run}`;
    ok(
      await call(
        'post',
        `/plans/${id}/revise`,
        ownerA,
        await withEtag(id, { reason: 'The client asked for a change (fake)' }),
      ),
    );
    ok(
      await call(
        'patch',
        `/plans/${id}`,
        ownerA,
        await withEtag(id, { name: renamed, clientNotes: newNote }),
      ),
    );
    ok(
      await call(
        'patch',
        `/plans/${id}/strategies/${made.strategyId}`,
        ownerA,
        await withEtag(id, { overrideSavingsCents: 987_600, overrideReason: OVERRIDE_REASON }),
      ),
    );
    ok(
      await call('post', `/plans/${id}/strategies`, ownerA, {
        kind: 'CUSTOM',
        name: added,
        category: 'BUSINESS',
        estimatedSavingsCents: 50_000,
      }),
      201,
    );
    // The client is renamed too: the version keeps the name it was made with.
    await inFirm('a', (tx) =>
      tx.client.update({
        where: { businessId_id: { businessId: firms.a, id: clients.mine } },
        data: { displayName: `Jamie Renamed ${run} (fake)` },
      }),
    );

    // The plan as it is now is a Draft again, with the changes; version 1 is as it was.
    const draft = await file(`/plans/${id}/pdf`);
    expect(draft.disposition).toBe(`inline; filename="Revised-Plan-${run}-2026-draft.pdf"`);
    const working = draft.pages.join(' ');
    for (const part of [renamed, newNote, added, '$9,876', 'DRAFT', `Jamie Renamed ${run}`])
      expect(working).toContain(part);
    expect(working).not.toMatch(STAFF_ONLY);
    const afterRevise = await file(`/plans/${id}/versions/1/pdf`);
    expect(afterRevise.bytes.equals(made.v1)).toBe(true);

    // Finalized again: version 2 has the changes, version 1 still has none of them.
    ok(await call('post', `/plans/${id}/finalize`, ownerA, await withEtag(id)));
    const v2 = await file(`/plans/${id}/pdf`);
    expect(v2.disposition).toBe(`inline; filename="Revised-Plan-${run}-2026-v2.pdf"`);
    const second = v2.pages.join(' ');
    for (const part of [renamed, newNote, added, '$9,876', 'Tax year 2026 - Version 2'])
      expect(second).toContain(part);
    expect(second).not.toMatch(/draft/i);

    const v1 = await file(`/plans/${id}/versions/1/pdf`);
    expect(v1.bytes.equals(made.v1)).toBe(true);
    const first = v1.pages.join(' ');
    for (const part of [PLAN_NAME, CLIENT_NOTE, '$1,234', `Jamie Sample ${run}`, 'Version 1'])
      expect(first).toContain(part);
    expect(first).not.toMatch(new RegExp(`${renamed}|${newNote}|${added}|9,876|Jamie Renamed`));
  });

  it('is for the firm’s own staff who reach the client: 404 for anyone else, 401 signed out', async () => {
    const id = made.planId;
    const audited = (await auditRows(id)).length;
    for (const path of [
      `/plans/${id}/pdf`,
      `/plans/${id}/versions/1/pdf`,
      `/plans/${id}/pdf?mode=download`,
    ]) {
      // Another firm's owner, in their own firm and pointing at this one.
      expect(await refused(path, ownerB, 'b')).toEqual([404, 'NOT_FOUND']);
      expect((await pdf(path, ownerB, 'a')).res.status).toBeGreaterThanOrEqual(403);
      expect((await pdf(path, null)).res.status).toBe(401);
    }
    // Staff reach only their assigned clients' plans.
    const other = TaxPlanDetail.parse(
      ok(
        await call('post', '/plans', ownerA, {
          clientId: clients.other,
          planYear: 2026,
          name: `Other Plan ${run}`,
        }),
        201,
      ),
    );
    expect(await refused(`/plans/${other.id}/pdf`, staffA)).toEqual([404, 'NOT_FOUND']);
    expect((await file(`/plans/${other.id}/pdf`, ownerA)).pages[0]).toContain('DRAFT');
    expect(await refused(`/plans/${randomUUID()}/pdf`, ownerA)).toEqual([404, 'NOT_FOUND']);
    // A refusal is not audited as a PDF, and firm B holds no row about firm A's plan.
    expect((await auditRows(id)).length).toBe(audited);
    expect(
      await inFirm('b', (tx) =>
        tx.auditLog.count({ where: { businessId: firms.b, entityId: { in: [id, other.id] } } }),
      ),
    ).toBe(0);
  });
});
