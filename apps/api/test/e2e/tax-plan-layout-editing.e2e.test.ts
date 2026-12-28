// End-to-end: Tax Planning Review 3 (R02), editing the plan's document in the app. Staff change
// the document's text, place text boxes and pictures on a page, and choose the logo's place and
// the margins; the layout is saved with the plan for every staff member (the working copy) and a
// kept version keeps the layout it had when it was kept. Download Word and the PDF use it. The
// document's title and note are the plan's own. A finalized plan's document is frozen until Revise,
// and is sent as it was finalized. A save someone else made in between is 409, and pictures are
// uploaded in three steps under the firm's own prefix. Every save and upload is audited. Another
// firm's staff get 404. Synthetic data only.
import { createHash, randomUUID } from 'node:crypto';
import { deflateSync, crc32, inflateRawSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  type PlanLayoutInput,
  PlanLayoutView,
  PlanPictureFile,
  type SavePlanLayoutRequest,
  TaxPlanClientView,
  TaxPlanDetail,
  UploadPutTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { DOCUMENTS_CONFIG } from '../../src/storage/config.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../../src/storage/document-storage.js';
import { pdfPages } from '../plan-pdf-text.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t76e-${key}-${run}@t76.test` });
const people = { ownerA: person('owner-a'), adminA: person('admin-a'), ownerB: person('owner-b') };
type Who = (typeof people)[keyof typeof people];
const { ownerA, adminA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
let clientId = '';

/** Storage in memory: `put(ticket, bytes)` is the browser's PUT. */
class MemoryStorage implements DocumentStorage {
  readonly objects = new Map<string, Buffer>();
  presignUpload(file: { key: string; contentType: string }) {
    return Promise.resolve({
      method: 'PUT' as const,
      url: `memory:${file.key}`,
      headers: { 'content-type': file.contentType },
    });
  }
  completeUpload() {
    return Promise.resolve('MISSING' as const);
  }
  abortUpload() {
    return Promise.resolve();
  }
  head(key: string) {
    const b = this.objects.get(key);
    return Promise.resolve(b ? { sizeBytes: b.length, sha256: null, contentEncoding: null } : null);
  }
  read(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
  presignDownload(file: { key: string }) {
    return Promise.resolve(`memory:${file.key}?download`);
  }
  put(ticket: UploadPutTicket, bytes: Buffer) {
    this.objects.set(ticket.url.slice('memory:'.length), bytes);
  }
  keysOf(prefix: string) {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix));
  }
}
const storage = new MemoryStorage();

/** A real PNG of `width` by `height` transparent pixels (synthetic). */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((width * 4 + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const PICTURE = png(40, 20);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.59.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.6`;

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
  who: Who | null,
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
async function raw(path: string, who: Who = ownerA) {
  const res = await request(app.getHttpServer())
    .get(`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms.a)
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`)
    .buffer(true)
    .parse((incoming, done) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => done(null, Buffer.concat(chunks)));
    });
  expect(res.status, String(res.body).slice(0, 300)).toBe(200);
  return { res, bytes: res.body as Buffer };
}
/** The files in a .docx (report-formats' zip: deflate, sizes in the local headers). */
function unzip(bytes: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const packed = bytes.readUInt32LE(at + 18);
    const nameLength = bytes.readUInt16LE(at + 26);
    const name = bytes.subarray(at + 30, at + 30 + nameLength).toString('utf8');
    const start = at + 30 + nameLength + bytes.readUInt16LE(at + 28);
    files.set(name, inflateRawSync(bytes.subarray(start, start + packed)));
    at = start + packed;
  }
  return files;
}
const documentXml = async (path: string) =>
  unzip((await raw(path)).bytes)
    .get('word/document.xml')!
    .toString('utf8');

const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const refused = (res: Response) => [
  res.status,
  (res.body as { error?: { code?: string } }).error?.code,
];
const layoutOf = async (path: string, who: Who = ownerA) => {
  const res = await call('get', path, who);
  expect(res.headers['cache-control']).toBe('no-store');
  return PlanLayoutView.parse(ok(res));
};
const save = (
  id: string,
  etag: string | null,
  layout: PlanLayoutInput,
  who: Who = ownerA,
  plan?: SavePlanLayoutRequest['plan'],
) => call('put', `/plans/${id}/layout`, who, { etag, layout, ...(plan ? { plan } : {}) });
const planEtag = async (id: string) =>
  TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, ownerA))).etag;
const audits = (id: string, prefix: string) =>
  inFirm('a', (tx) =>
    tx.auditLog.findMany({
      where: { entityId: id, action: { startsWith: prefix } },
      select: { action: true, metadata: true, actorUserId: true },
      orderBy: { createdAt: 'asc' },
    }),
  );
const addPictureTicket = (id: string, who: Who = ownerA) =>
  call('post', `/plans/${id}/layout/pictures/upload`, who, {
    contentType: 'image/png',
    sizeBytes: PICTURE.length,
    sha256: sha(PICTURE),
  });
/** The three steps of adding a picture; `stored` is what reaches storage. */
async function addPicture(id: string, stored: Buffer = PICTURE, who: Who = ownerA) {
  const ticket = UploadPutTicket.parse(ok(await addPictureTicket(id, who)));
  storage.put(ticket, stored);
  return call('post', `/plans/${id}/layout/pictures`, who, { uploadToken: ticket.uploadToken });
}

const PLAN_NAME = `Fake Layout Plan ${run}`;
const TITLE = `Fake year-end plan ${run}`;
const NOTE = `Fakenote${run} bring your statement`;
const BOX_TEXT = `Fakebox${run} call us before December 31`;
const BLANK: PlanLayoutInput = {
  logo: 'left',
  margins: 'normal',
  texts: {},
  boxes: [],
  pictures: [],
};
const made = {} as { planId: string; pictureId: string; etag: string };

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
      firms[key] = (
        await tx.business.create({
          data: {
            slug: `t76e-${key}-${run}`,
            name: `Fake Firm ${key.toUpperCase()} ${run}`,
            status: 'ACTIVE',
          },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', adminA.id, 'ADMIN'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  await inFirm('a', async (tx) => {
    await tx.businessSettings.create({
      data: { businessId: firms.a, timezone: 'America/New_York' },
    });
    clientId = (
      await tx.client.create({
        data: { businessId: firms.a, displayName: `Jamie Sample ${run} (fake)` },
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(DOCUMENT_STORAGE)
    .useValue(storage)
    .overrideProvider(DOCUMENTS_CONFIG)
    .useValue({ bucket: 'test', region: 'us-east-1', forcePathStyle: true, scanMode: 'local' })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  const created = TaxPlanDetail.parse(
    ok(
      await call('post', '/plans', ownerA, {
        clientId,
        planYear: 2026,
        name: PLAN_NAME,
        filingStatus: 'SINGLE',
      }),
      201,
    ),
  );
  made.planId = created.id;
  ok(
    await call('post', `/plans/${created.id}/strategies`, ownerA, {
      kind: 'CUSTOM',
      name: `Fakestrategy${run}`,
      category: 'RETIREMENT',
      estimatedSavingsCents: 100_000,
    }),
    201,
  );
});

afterAll(async () => {
  await app.close();
});

describe('the document layout of a plan', () => {
  it('starts with the default layout, for every staff member', async () => {
    const id = made.planId;
    const first = await layoutOf(`/plans/${id}/layout`);
    expect(first).toEqual({
      layout: BLANK,
      version: null,
      saved: false,
      etag: null,
      updatedAt: null,
      updatedByName: null,
      canEdit: true,
      lockedReason: null,
      plan: { name: PLAN_NAME, clientNotes: null, etag: await planEtag(id) },
    });
    expect(await layoutOf(`/plans/${id}/layout`, adminA)).toEqual(first);
  });

  it('uploads a picture in three steps under the firm’s own prefix', async () => {
    const id = made.planId;
    const file = PlanPictureFile.parse(ok(await addPicture(id)));
    expect(file).toMatchObject({ type: 'image/png', widthPx: 40, heightPx: 20 });
    made.pictureId = file.id;
    expect(storage.keysOf(`tenant/${firms.a}/tax-plan-layouts/${id}/`)).toEqual([
      `tenant/${firms.a}/tax-plan-layouts/${id}/${file.id}.png`,
    ]);
    expect(await audits(id, 'tax_plan.layout_picture')).toEqual([
      {
        action: 'tax_plan.layout_picture_uploaded',
        actorUserId: ownerA.id,
        metadata: { clientId, pictureId: file.id, contentType: 'image/png' },
      },
    ]);
    // Not yet placed: nobody can read it from the plan.
    expect(refused(await call('get', `/plans/${id}/layout/pictures/${file.id}`, ownerA))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    // Bytes that are not what the ticket said, or not a picture at all, are refused and removed.
    const changed = await addPicture(
      id,
      Buffer.concat([PICTURE.subarray(0, -1), Buffer.from([0])]),
    );
    expect(refused(changed)).toEqual([400, 'VALIDATION_FAILED']);
    expect(storage.keysOf(`tenant/${firms.a}/tax-plan-layouts/${id}/`)).toHaveLength(1);
    expect(
      refused(
        await call('post', `/plans/${id}/layout/pictures/upload`, ownerA, {
          contentType: 'image/gif',
          sizeBytes: 10,
          sha256: sha(PICTURE),
        }),
      ),
    ).toEqual([400, 'VALIDATION_FAILED']);
    // A ticket is for its own plan and person: 410 elsewhere.
    const ticket = UploadPutTicket.parse(ok(await addPictureTicket(id)));
    storage.put(ticket, PICTURE);
    expect(
      refused(
        await call('post', `/plans/${id}/layout/pictures`, adminA, {
          uploadToken: ticket.uploadToken,
        }),
      ),
    ).toEqual([410, 'UPLOAD_EXPIRED']);
  });

  it('saves the text, boxes and picture staff placed, for every staff member', async () => {
    const id = made.planId;
    const layout: PlanLayoutInput = {
      logo: 'right',
      margins: 'wide',
      texts: { notesHeading: 'Before we meet', preparedFor: `For Jamie ${run} (fake)` },
      boxes: [{ id: randomUUID(), page: 1, x: 72, y: 300, width: 216, text: BOX_TEXT }],
      pictures: [
        { id: made.pictureId, type: 'image/png', page: 1, x: 300, y: 420, width: 120, height: 60 },
      ],
    };
    // The title and the note staff change in the document are the plan's own, saved with it.
    const saved = PlanLayoutView.parse(
      ok(
        await save(id, null, layout, ownerA, {
          etag: await planEtag(id),
          name: TITLE,
          clientNotes: NOTE,
        }),
      ),
    );
    expect(saved).toMatchObject({
      layout,
      version: null,
      saved: true,
      updatedByName: 'Fake T76 ownerA',
      canEdit: true,
    });
    expect(saved.etag).toBe(saved.updatedAt);
    made.etag = saved.etag!;
    // Another staff member sees the same layout.
    expect(await layoutOf(`/plans/${id}/layout`, adminA)).toEqual(saved);
    // One source: the plan, its document and the client's view have the same title and note.
    const plan = TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, ownerA)));
    expect(plan).toMatchObject({ name: TITLE, clientNotes: NOTE, status: 'IN_PROGRESS' });
    expect(saved.plan).toEqual({ name: TITLE, clientNotes: NOTE, etag: plan.etag });
    const client = TaxPlanClientView.parse(
      ok(await call('get', `/plans/${id}/client-view`, ownerA)),
    );
    expect(client).toMatchObject({ planName: TITLE, clientNotes: NOTE });
    expect(await audits(id, 'tax_plan.updated')).toEqual([
      {
        action: 'tax_plan.updated',
        actorUserId: ownerA.id,
        metadata: { clientId, fields: ['clientNotes', 'name'] },
      },
    ]);
    expect(await audits(id, 'tax_plan.layout_saved')).toEqual([
      {
        action: 'tax_plan.layout_saved',
        actorUserId: ownerA.id,
        metadata: {
          clientId,
          logo: 'right',
          margins: 'wide',
          changedTexts: ['notesHeading', 'preparedFor'],
          boxes: 1,
          pictures: 1,
          picturesAdded: [made.pictureId],
        },
      },
    ]);
    // The picture can be read now that it is placed.
    const shown = await raw(`/plans/${id}/layout/pictures/${made.pictureId}`);
    expect(shown.res.headers['content-type']).toBe('image/png');
    expect(shown.res.headers['cache-control']).toMatch(/no-store/);
    expect(shown.bytes.equals(PICTURE)).toBe(true);
  });

  it('refuses a save over someone else’s, a taken name and an unknown picture', async () => {
    const id = made.planId;
    expect(refused(await save(id, null, BLANK, adminA))).toEqual([409, 'SAVE_CONFLICT']);
    // The plan was changed elsewhere meanwhile, or the name is another plan's: the whole save is
    // refused, the layout with the plan.
    const before = await layoutOf(`/plans/${id}/layout`);
    const other = { ...BLANK, margins: 'narrow' as const };
    expect(
      refused(
        await save(id, made.etag, other, ownerA, {
          etag: '2000-01-01T00:00:00.000Z',
          clientNotes: 'Lost note (fake)',
        }),
      ),
    ).toEqual([409, 'SAVE_CONFLICT']);
    const taken = `Fake taken name ${run}`;
    ok(
      await call('post', '/plans', ownerA, {
        clientId,
        planYear: 2026,
        name: taken,
        filingStatus: 'SINGLE',
      }),
      201,
    );
    expect(
      refused(
        await save(id, made.etag, other, ownerA, {
          etag: before.plan!.etag,
          name: taken.toUpperCase(),
        }),
      ),
    ).toEqual([409, 'DUPLICATE_PLAN']);
    expect(await layoutOf(`/plans/${id}/layout`)).toEqual(before);
    const unknown = {
      ...BLANK,
      pictures: [
        {
          id: randomUUID(),
          type: 'image/png' as const,
          page: 1,
          x: 0,
          y: 0,
          width: 50,
          height: 50,
        },
      ],
    };
    expect(refused(await save(id, made.etag, unknown))).toEqual([400, 'VALIDATION_FAILED']);
    // Off the page, an unknown field, or a box with no text: 400 before anything is read.
    for (const layout of [
      { ...BLANK, boxes: [{ id: randomUUID(), page: 1, x: 600, y: 10, width: 216, text: 'x' }] },
      { ...BLANK, colour: 'red' },
      { ...BLANK, texts: { notesHeading: '' } },
      // The title and the note are the plan's, never kept in the layout.
      { ...BLANK, texts: { title: 'Fake title' } },
      { ...BLANK, texts: { notes: 'Fake note' } },
    ])
      expect(refused(await save(id, made.etag, layout as PlanLayoutInput))).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
    // Nothing changed.
    expect((await layoutOf(`/plans/${id}/layout`)).etag).toBe(made.etag);
  });

  it('makes the Word file and the PDF with the saved layout', async () => {
    const id = made.planId;
    const file = unzip((await raw(`/plans/${id}/docx`)).bytes);
    const xml = file.get('word/document.xml')!.toString('utf8');
    expect(xml).toContain(TITLE);
    expect(xml).toContain(NOTE);
    expect(xml).toContain(`For Jamie ${run} (fake)`);
    expect(xml).not.toContain(PLAN_NAME);
    expect(xml).toContain(BOX_TEXT);
    expect(xml).toContain('w:left="2160"');
    expect(xml).toContain('r:embed="rIdPic1"');
    expect(file.get('word/media/picture1.png')!.equals(PICTURE)).toBe(true);
    const pdf = await pdfPages((await raw(`/plans/${id}/pdf`)).bytes);
    expect(pdf[0]).toContain(TITLE);
    expect(pdf[0]).toContain(BOX_TEXT);
  });

  it('freezes the document with the finalized plan, and sends it as it was finalized', async () => {
    const id = made.planId;
    ok(await call('post', `/plans/${id}/finalize`, ownerA, { etag: await planEtag(id) }));
    const working = await layoutOf(`/plans/${id}/layout`);
    const kept = await layoutOf(`/plans/${id}/versions/1/layout`);
    expect(kept).toMatchObject({
      layout: working.layout,
      version: 1,
      saved: true,
      canEdit: false,
      plan: null,
    });

    // Finalized: the document is read-only with the reason, and nothing changes it, the picture
    // upload and the plan's title included.
    const REASON = 'Use Revise to change a finalized plan';
    expect(working).toMatchObject({ canEdit: false, lockedReason: REASON });
    const changed = { ...working.layout, margins: 'narrow' as const, boxes: [] };
    for (const res of [
      await save(id, working.etag, changed),
      await save(id, working.etag, changed, ownerA, {
        etag: working.plan!.etag,
        name: `${TITLE} again`,
      }),
      await addPictureTicket(id),
    ]) {
      expect(refused(res)).toEqual([409, 'INVALID_STATUS']);
      expect(JSON.stringify(res.body)).toContain(REASON);
    }
    expect(await layoutOf(`/plans/${id}/layout`)).toEqual(working);
    // Without a version asked for, the Word file is the finalized one.
    expect(await documentXml(`/plans/${id}/docx`)).toBe(
      await documentXml(`/plans/${id}/versions/1/docx`),
    );

    // Signed off and sent: what the client is sent has the finalized layout.
    ok(
      await call('post', `/plans/${id}/staff-approvals`, ownerA, {
        etag: await planEtag(id),
        version: 1,
      }),
    );
    const sent = TaxPlanDetail.parse(
      ok(await call('post', `/plans/${id}/send`, ownerA, { channel: 'PORTAL_MESSAGE' })),
    );
    expect(sent.workflow.sentVersion).toBe(2);
    const second = await layoutOf(`/plans/${id}/versions/2/layout`);
    expect(second.layout).toEqual(kept.layout);
    expect(refused(await save(id, working.etag, changed))).toEqual([409, 'INVALID_STATUS']);
  });

  it('opens the document again with Revise; the kept versions stay as they were', async () => {
    const id = made.planId;
    const kept = await layoutOf(`/plans/${id}/versions/1/layout`);
    ok(
      await call('post', `/plans/${id}/revise`, ownerA, {
        etag: await planEtag(id),
        reason: 'The client asked for a change (fake)',
      }),
    );
    const working = await layoutOf(`/plans/${id}/layout`);
    expect(working).toMatchObject({ canEdit: true, lockedReason: null, layout: kept.layout });
    const next = PlanLayoutView.parse(
      ok(await save(id, working.etag, { ...working.layout, texts: {}, boxes: [], pictures: [] })),
    );
    expect(next.layout.texts).toEqual({});
    // Version 1 keeps what it had, and its Word file too; its picture is still there.
    expect(await layoutOf(`/plans/${id}/versions/1/layout`)).toEqual(kept);
    expect(await documentXml(`/plans/${id}/versions/1/docx`)).toContain(BOX_TEXT);
    expect(await documentXml(`/plans/${id}/docx`)).not.toContain(BOX_TEXT);
    expect(storage.keysOf(`tenant/${firms.a}/tax-plan-layouts/${id}/`)).toContain(
      `tenant/${firms.a}/tax-plan-layouts/${id}/${made.pictureId}.png`,
    );
    expect(
      (await raw(`/plans/${id}/layout/pictures/${made.pictureId}`)).bytes.equals(PICTURE),
    ).toBe(true);
    // A version that does not exist has no layout.
    expect(refused(await call('get', `/plans/${id}/versions/9/layout`, ownerA))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    const frozen = await inFirm('a', (tx) =>
      tx.taxPlanLayout.findMany({ where: { planId: id }, select: { version: true } }),
    );
    expect(frozen.map((r) => r.version).sort()).toEqual([1, 2, null]);
    made.etag = next.etag!;
  });

  it('never sends a document or a note changed after it was finalized', async () => {
    const id = made.planId;
    const finalizeAgain = async () => {
      const done = TaxPlanDetail.parse(
        ok(await call('post', `/plans/${id}/finalize`, ownerA, { etag: await planEtag(id) })),
      );
      ok(
        await call('post', `/plans/${id}/staff-approvals`, ownerA, {
          etag: await planEtag(id),
          version: done.workflow.finalizedVersion,
        }),
      );
      ok(
        await call('post', `/plans/${id}/review`, ownerA, {
          etag: await planEtag(id),
          reviewerUserId: adminA.id,
        }),
      );
    };
    const send = () => call('post', `/plans/${id}/send`, ownerA, { channel: 'PORTAL_MESSAGE' });
    const STALE = 'The plan changed after it was finalized';

    // Sent for internal review, the document may change; it is then finalized again before a send.
    await finalizeAgain();
    let now = await layoutOf(`/plans/${id}/layout`);
    expect(now.canEdit).toBe(true);
    ok(await save(id, now.etag, { ...now.layout, margins: 'narrow' }));
    const laidOut = await send();
    expect(refused(laidOut)).toEqual([409, 'PLAN_NOT_READY']);
    expect(JSON.stringify(laidOut.body)).toContain(STALE);

    await finalizeAgain();
    now = await layoutOf(`/plans/${id}/layout`);
    ok(
      await save(id, now.etag, now.layout, ownerA, {
        etag: now.plan!.etag,
        clientNotes: `Another fake note ${run}`,
      }),
    );
    const noted = await send();
    expect(refused(noted)).toEqual([409, 'PLAN_NOT_READY']);
    expect(JSON.stringify(noted.body)).toContain(STALE);
    made.etag = (await layoutOf(`/plans/${id}/layout`)).etag!;
  });

  it('takes no change on an archived plan, and is 404 for another firm', async () => {
    const id = made.planId;
    ok(await call('post', `/plans/${id}/archive`, ownerA));
    expect((await layoutOf(`/plans/${id}/layout`)).canEdit).toBe(false);
    expect(refused(await save(id, made.etag, BLANK))).toEqual([409, 'PLAN_ARCHIVED']);
    expect(refused(await addPictureTicket(id))).toEqual([409, 'PLAN_ARCHIVED']);
    ok(await call('post', `/plans/${id}/restore`, ownerA));

    for (const res of [
      await call('get', `/plans/${id}/layout`, ownerB, undefined, 'b'),
      await call('get', `/plans/${id}/versions/1/layout`, ownerB, undefined, 'b'),
      await call('put', `/plans/${id}/layout`, ownerB, { etag: null, layout: BLANK }, 'b'),
      await call('get', `/plans/${id}/layout/pictures/${made.pictureId}`, ownerB, undefined, 'b'),
      await call(
        'post',
        `/plans/${id}/layout/pictures/upload`,
        ownerB,
        { contentType: 'image/png', sizeBytes: PICTURE.length, sha256: sha(PICTURE) },
        'b',
      ),
    ])
      expect(refused(res)).toEqual([404, 'NOT_FOUND']);
    expect((await call('get', `/plans/${id}/layout`, null)).status).toBe(401);
    // Firm A's layout is untouched by firm B's tries.
    expect((await layoutOf(`/plans/${id}/layout`)).etag).toBe(made.etag);
  });
});
