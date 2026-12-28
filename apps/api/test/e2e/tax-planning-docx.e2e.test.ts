// End-to-end: Tax Planning Review 3 (R02), the plan's Word-style document view and its editable
// Word file (.docx). Both read the plan's client-facing sections (the same as its PDF), never
// typed again: the plan as it is now (marked Draft until it is finalized) or a kept version from
// its own snapshot, so a reviewed version stays the same after a revision. No staff notes,
// figures, assumptions or files. The layout saved with the plan (logo place, margins) is in the
// file. Making
// one sends nothing and keeps nothing; each download is audited. Another firm's staff, and staff
// who do not reach the client, get 404.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { PlanWordDocument, PlanVersionList, TaxPlanDetail } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { inflateRawSync } from 'node:zlib';
import mammoth from 'mammoth';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t76d-${key}-${run}@t76.test` });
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
/** A file route's answer, with its bytes. */
async function raw(path: string, who: Who | null = ownerA, firm: 'a' | 'b' = 'a') {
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
/** The files in the .docx (report-formats' zip: deflate, sizes in the local headers). */
function unzip(bytes: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const packed = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + bytes.readUInt16LE(at + 28);
    files.set(name, inflateRawSync(bytes.subarray(start, start + packed)).toString('latin1'));
    at = start + packed;
  }
  return files;
}
const docx = async (path: string, who: Who = ownerA) => {
  const { res, bytes } = await raw(path, who);
  expect(res.status, bytes.toString('utf8').slice(0, 300)).toBe(200);
  expect(res.headers['content-type']).toBe(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  expect(res.headers['cache-control']).toBe('no-store');
  expect(bytes.subarray(0, 4).toString('latin1')).toBe('PK\x03\x04');
  return {
    bytes,
    disposition: String(res.headers['content-disposition']),
    files: unzip(bytes),
    text: (await mammoth.extractRawText({ buffer: bytes })).value,
  };
};
const refused = async (path: string, who: Who | null, firm: 'a' | 'b' = 'a') => {
  const { res, bytes } = await raw(path, who, firm);
  const body = JSON.parse(bytes.toString('utf8')) as { error?: { code?: string } };
  expect(res.headers['content-type']).toMatch(/application\/json/);
  return [res.status, body.error?.code];
};
const view = async (path: string, who: Who = ownerA) => {
  const res = await call('get', path, who);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.headers['cache-control']).toBe('no-store');
  return PlanWordDocument.parse(res.body);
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
      where: { entityId, action: { startsWith: 'tax_plan.docx_' } },
      select: { action: true, metadata: true, actorUserId: true },
      orderBy: { createdAt: 'asc' },
    }),
  );
/** What a view or a Word file must leave alone: the plan, its versions and events, and anything sent. */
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

// What only staff may read: none of it may be in the view or the Word file.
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

const made = {} as { planId: string; strategyId: string; v1: Buffer; v1View: PlanWordDocument };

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
      const slug = `t76d-${key}-${run}`;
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

describe('a plan’s document view and Word file', () => {
  it('shows a plan in progress as a Draft, with the client-facing sections only', async () => {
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
    // The document view: the plan's own sections, nothing typed again, nothing staff-only.
    const shown = await view(`/plans/${id}/document`, staffA);
    expect(shown).toMatchObject({
      firmName: `Fake Firm A ${run}`,
      clientName: `Jamie Sample ${run} (fake)`,
      planName: PLAN_NAME,
      taxYear: 2026,
      version: null,
      draft: true,
      workingCopy: false,
      finalVersion: null,
      clientNotes: CLIENT_NOTE,
      strategies: [{ name: STRATEGY, category: 'Retirement', estimateCents: 123_400 }],
      projectedSavingsCents: 123_400,
      brandColor: '#0a7f5a',
      logo: null,
    });
    expect(shown.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(JSON.stringify(shown)).not.toMatch(STAFF_ONLY);

    // Before anyone lays the document out, the Word file has the default margins.
    const defaults = await docx(`/plans/${id}/docx`, staffA);
    expect(await footprint(id)).toEqual(before);
    expect(defaults.files.get('word/document.xml')).toContain('w:left="1440"');

    // The Word file: the same sections, with the layout saved with the plan, marked Draft.
    const saved = await call('put', `/plans/${id}/layout`, ownerA, {
      etag: null,
      layout: { logo: 'center', margins: 'wide', texts: {}, boxes: [], pictures: [] },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const laidOut = await footprint(id);
    const file = await docx(`/plans/${id}/docx`);
    expect(file.disposition).toBe(`attachment; filename="Fake-Plan-${run}-2026-draft.docx"`);
    for (const part of [
      `Fake Firm A ${run}`,
      PLAN_NAME,
      `Prepared for Jamie Sample ${run} (fake)`,
      'Draft as of',
      'this plan has not been finalized',
      CLIENT_NOTE,
      STRATEGY,
      'Retirement',
      '$1,234',
      'Projected savings (estimated)',
    ])
      expect(file.text).toContain(part);
    expect(file.text).not.toMatch(STAFF_ONLY);
    expect(file.files.get('word/header1.xml')).toContain('DRAFT');
    expect(file.files.get('word/footer1.xml')).toContain('Tax year 2026 - Draft');
    expect(file.files.get('word/document.xml')).toContain('w:left="2160"');
    expect(file.files.get('word/styles.xml')).toContain('w:color="0A7F5A"');
    // Nothing was kept, changed or sent; each download is audited, the view is a read.
    expect(await footprint(id)).toEqual(laidOut);
    expect(
      PlanVersionList.parse(ok(await call('get', `/plans/${id}/versions`, ownerA))).items,
    ).toEqual([]);
    expect(await auditRows(id)).toEqual([
      {
        action: 'tax_plan.docx_downloaded',
        actorUserId: staffA.id,
        metadata: { clientId: clients.mine, version: null, draft: true },
      },
      {
        action: 'tax_plan.docx_downloaded',
        actorUserId: ownerA.id,
        metadata: { clientId: clients.mine, version: null, draft: true },
      },
    ]);

    // No version kept yet, and the Word file takes no choices in its query.
    expect(await refused(`/plans/${id}/versions/1/docx`, ownerA)).toEqual([404, 'NOT_FOUND']);
    expect((await call('get', `/plans/${id}/versions/1/document`, ownerA)).status).toBe(404);
    expect(await refused(`/plans/${id}/docx?logo=top`, ownerA)).toEqual([400, 'VALIDATION_FAILED']);
    expect(await refused(`/plans/${id}/docx?margins=0`, ownerA)).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(await refused(`/plans/${id}/docx?to=client`, ownerA)).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(await refused(`/plans/${id}/versions/0/docx`, ownerA)).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect((await auditRows(id)).length).toBe(2);
  });

  it('shows a finalized plan as its kept version, the same from both routes', async () => {
    const id = made.planId;
    ok(await call('post', `/plans/${id}/finalize`, ownerA, await withEtag(id)));
    const before = await footprint(id);
    const current = await view(`/plans/${id}/document`);
    const kept = await view(`/plans/${id}/versions/1/document`);
    expect(current).toEqual(kept);
    expect(kept).toMatchObject({ version: 1, draft: false, planName: PLAN_NAME });
    made.v1View = kept;

    const now = await docx(`/plans/${id}/docx`);
    const v1 = await docx(`/plans/${id}/versions/1/docx`);
    expect(v1.disposition).toBe(`attachment; filename="Fake-Plan-${run}-2026-v1.docx"`);
    expect(v1.bytes.equals(now.bytes)).toBe(true);
    expect(v1.text).not.toMatch(/draft/i);
    expect(v1.files.get('word/footer1.xml')).toContain('Tax year 2026 - Version 1');
    made.v1 = v1.bytes;
    expect(await footprint(id)).toEqual(before);
  });

  it('keeps a reviewed version unchanged after a revision', async () => {
    const id = made.planId;
    const renamed = `Revised Plan ${run}`;
    const newNote = `Newnote${run} (fake)`;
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

    // The plan as it is now is a Draft with the changes.
    const draft = await view(`/plans/${id}/document`);
    expect(draft).toMatchObject({ draft: true, planName: renamed, clientNotes: newNote });
    expect(draft.strategies[0]!.estimateCents).toBe(987_600);
    const working = await docx(`/plans/${id}/docx`);
    expect(working.disposition).toBe(`attachment; filename="Revised-Plan-${run}-2026-draft.docx"`);
    for (const part of [renamed, newNote, '$9,876']) expect(working.text).toContain(part);

    // Version 1, the one reviewed, reads as it was kept: the same sections, the same bytes.
    expect(await view(`/plans/${id}/versions/1/document`)).toEqual(made.v1View);
    expect((await docx(`/plans/${id}/versions/1/docx`)).bytes.equals(made.v1)).toBe(true);
  });

  it('is for the firm’s own staff who reach the client: 404 for anyone else, 401 signed out', async () => {
    const id = made.planId;
    const audited = (await auditRows(id)).length;
    for (const path of [
      `/plans/${id}/document`,
      `/plans/${id}/versions/1/document`,
      `/plans/${id}/docx`,
      `/plans/${id}/versions/1/docx`,
    ]) {
      expect(await refused(path, ownerB, 'b')).toEqual([404, 'NOT_FOUND']);
      expect((await raw(path, ownerB, 'a')).res.status).toBeGreaterThanOrEqual(403);
      expect((await raw(path, null)).res.status).toBe(401);
    }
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
    expect(await refused(`/plans/${other.id}/document`, staffA)).toEqual([404, 'NOT_FOUND']);
    expect(await refused(`/plans/${other.id}/docx`, staffA)).toEqual([404, 'NOT_FOUND']);
    expect((await view(`/plans/${other.id}/document`, ownerA)).draft).toBe(true);
    expect(await refused(`/plans/${randomUUID()}/docx`, ownerA)).toEqual([404, 'NOT_FOUND']);
    expect((await auditRows(id)).length).toBe(audited);
    expect(
      await inFirm('b', (tx) =>
        tx.auditLog.count({ where: { businessId: firms.b, entityId: { in: [id, other.id] } } }),
      ),
    ).toBe(0);
  });
});
