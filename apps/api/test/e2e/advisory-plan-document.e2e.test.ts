// Business Advisory Review 3 BP-05: the business plan's paged document through the API: saved with
// its layout and read back, two staff members never overwriting each other, a locked plan, its
// pictures, its PDF, and what a version keeps of it. Staff reach their own clients' plans only and
// another firm reaches none. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  DownloadLink,
  type PlanDoc,
  type PlanDocBlock,
  PlanDocPictureFile,
  PlanDocView,
  UploadTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { REPORT_FILES, type ReportFiles } from '../../src/reports/report-files.js';
import { DOCUMENTS_CONFIG, type DocumentsConfig } from '../../src/storage/config.js';
import {
  DOCUMENT_STORAGE,
  type DocumentStorage,
  type FileFacts,
} from '../../src/storage/document-storage.js';
import { pdf, sha256 } from '../office-files.js';
import { pdfPages } from '../plan-pdf-text.js';
import { MemoryUploads, ticketKey } from '../memory-uploads.js';

/** Document storage in memory: `objects.set(key, bytes)` is the browser's PUT. */
class MemoryStorage implements DocumentStorage {
  readonly objects = new Map<string, Buffer>();
  readonly uploads = new MemoryUploads(this.objects);
  presignUpload(file: FileFacts) {
    return this.uploads.presign(file);
  }
  completeUpload(key: string, uploadId: string, sizeBytes: number) {
    return this.uploads.complete(key, uploadId, sizeBytes);
  }
  abortUpload(key: string, uploadId: string) {
    return this.uploads.abort(key, uploadId);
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
    return Promise.resolve(`memory:${file.key}`);
  }
}
const storage = new MemoryStorage();
const config: DocumentsConfig = {
  bucket: 'unused',
  region: 'us-east-1',
  forcePathStyle: true,
  scanMode: 'local',
};
/** The generated PDFs, in memory, by key. */
const reports = new Map<string, Uint8Array>();
const reportFiles: ReportFiles = {
  put: (key, bytes) => {
    reports.set(key, bytes);
    return Promise.resolve();
  },
  presignDownload: ({ key }) => Promise.resolve(`https://files.test/${key}?signed=1`),
  remove: (key) => {
    reports.delete(key);
    return Promise.resolve();
  },
};

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({
  id: randomUUID(),
  email: `bp05-${key}-${run}@bp05.test`,
  name: `Fake BP05 ${key}`,
});
const people = {
  ownerA: person('owner-a'),
  staffIn: person('staff-assigned'),
  staffOut: person('staff-other'),
  ownerB: person('owner-b'),
};
type Person = (typeof people)[keyof typeof people];
type Firm = 'a' | 'b';
const firms = {} as Record<Firm, string>;
let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.52.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.7`;

async function asOwner<T>(businessId: string | null, work: Parameters<typeof runInScope<T>>[2]) {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(
      owner,
      businessId ? { kind: 'business', businessId } : { kind: 'platform' },
      work,
    );
  } finally {
    await owner.$disconnect();
  }
}

async function tokenFor(who: Person): Promise<string> {
  const cached = tokens.get(who.email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .set('x-forwarded-for', viewer())
    .send({ email: who.email });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const { token } = res.body as { token: string };
  tokens.set(who.email, token);
  return token;
}
async function call(
  method: 'get' | 'post' | 'put',
  path: string,
  who: Person = people.ownerA,
  body?: object,
  f: Firm = who === people.ownerB ? 'b' : 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/advisory/plans/${path}`)
    .set('authorization', `Bearer ${await tokenFor(who)}`)
    .set('x-forwarded-for', viewer())
    .set('x-business-id', firms[f]);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const view = async (id: string, who?: Person) =>
  PlanDocView.parse(ok(await call('get', `${id}/document`, who)));
const pdfOf = async (res: Response) => {
  const key = new URL(DownloadLink.parse(ok(res)).url).pathname.slice(1);
  return pdfPages(reports.get(key)!);
};

const words = (text: string): PlanDocBlock => ({
  id: randomUUID(),
  type: 'text',
  paragraphs: [{ style: 'p', align: 'left', runs: [{ text }] }],
});
const docOf = (...blocks: PlanDocBlock[]): PlanDoc => ({
  sections: [{ id: randomUUID(), title: 'Market (fake)', newPage: false, blocks }],
});

/** A plan of firm A's client (assigned to `staffIn`) or of firm B's, in the given status. */
async function newPlan(f: Firm = 'a', status: 'DRAFT' | 'IN_REVIEW' | 'FINALIZED' = 'DRAFT') {
  const businessId = firms[f];
  return asOwner(businessId, async (tx) => {
    const client = await tx.client.create({
      data: {
        businessId,
        displayName: `Fake client ${randomUUID().slice(0, 6)}`,
        ...(f === 'a' ? { assignedUserId: people.staffIn.id } : {}),
      },
    });
    const adv = await tx.advisoryClient.create({ data: { businessId, clientId: client.id } });
    const plan = await tx.advisoryPlan.create({
      data: {
        businessId,
        advisoryClientId: adv.id,
        name: 'Fake growth plan',
        targetYear: 2027,
        status,
        ...(status === 'FINALIZED' ? { finalizedAt: new Date(), currentVersion: 1 } : {}),
        strategy: { noFocusArea: true, summary: 'Fake summary' },
        createdByUserId: f === 'a' ? people.ownerA.id : people.ownerB.id,
      },
    });
    return plan.id;
  });
}

beforeAll(async () => {
  await asOwner(null, async (tx) => {
    for (const { id, email, name } of Object.values(people))
      await tx.user.create({ data: { id, cognitoSub: id, pool: 'STAFF', email, name } });
    for (const key of ['a', 'b'] as const) {
      const slug = `bp05-${key}-${run}`;
      firms[key] = (
        await tx.business.create({ data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' } })
      ).id;
    }
  });
  for (const [f, who, role] of [
    ['a', people.ownerA, 'OWNER'],
    ['a', people.staffIn, 'STAFF'],
    ['a', people.staffOut, 'STAFF'],
    ['b', people.ownerB, 'OWNER'],
  ] as const)
    await asOwner(firms[f], (tx) =>
      tx.membership.create({
        data: { businessId: firms[f], userId: who.id, role, status: 'ACTIVE' },
      }),
    );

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
    .useValue(config)
    .overrideProvider(REPORT_FILES)
    .useValue(reportFiles)
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('BP-05: the plan document', () => {
  it('starts empty, then keeps content and layout exactly as saved', async () => {
    const id = await newPlan();
    expect(await view(id)).toMatchObject({
      document: { sections: [] },
      revision: 0,
      savedAt: null,
      savedByName: null,
      canEdit: true,
      lockedReason: null,
      plan: { name: 'Fake growth plan', targetYear: 2027 },
    });
    const document = docOf(
      words('Our market (fake).'),
      {
        id: randomUUID(),
        type: 'table',
        x: 36,
        width: 300,
        header: true,
        columns: [0.7, 0.3],
        rows: [
          ['Rival', 'Share'],
          ['Shop One (fake)', '40%'],
        ],
      },
      { id: randomUUID(), type: 'break' },
      {
        id: randomUUID(),
        type: 'box',
        x: 120,
        width: 200,
        height: 90,
        look: 'outline',
        paragraphs: [{ style: 'h2', align: 'center', runs: [{ text: 'Note', b: true }] }],
      },
    );
    const saved = PlanDocView.parse(
      ok(await call('put', `${id}/document`, people.ownerA, { revision: 0, document })),
    );
    expect(saved).toMatchObject({ revision: 1, savedByName: people.ownerA.name });
    expect(Date.now() - Date.parse(saved.savedAt!)).toBeLessThan(60_000);
    const again = await view(id);
    expect(again.document).toEqual(document);
    expect(again.savedAt).toBe(saved.savedAt);

    const pages = await pdfOf(await call('get', `${id}/document/pdf`));
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain('Shop One (fake)');
    expect(pages[1]).toContain('Working copy.');

    // The audit log has the save, without a word of the text.
    const rows = await asOwner(firms.a, (tx) =>
      tx.auditLog.findMany({ where: { businessId: firms.a, entityId: id } }),
    );
    expect(rows.map((r) => r.action)).toContain('advisory_plan.document_saved');
    expect(JSON.stringify(rows)).not.toContain('Our market');
  });

  it('leaves what the plan builder keeps in the same column alone', async () => {
    const id = await newPlan();
    const sections = [{ key: 'OPERATIONS_STAFFING', included: false, text: 'Theirs (fake)' }];
    await asOwner(firms.a, (tx) =>
      tx.advisoryPlan.update({ where: { id }, data: { document: { sections } } }),
    );
    expect((await view(id)).document).toEqual({ sections: [] });
    const document = docOf(words('Mine (fake)'));
    ok(await call('put', `${id}/document`, people.ownerA, { revision: 0, document }));
    expect((await view(id)).document).toEqual(document);
    const row = await asOwner(firms.a, (tx) =>
      tx.advisoryPlan.findFirstOrThrow({ where: { id }, select: { document: true } }),
    );
    expect(row.document).toMatchObject({ sections });
  });

  it('refuses a save that started from an older one', async () => {
    const id = await newPlan();
    const body = (text: string) => ({ revision: 0, document: docOf(words(text)) });
    ok(await call('put', `${id}/document`, people.ownerA, body('First (fake)')));
    const late = await call('put', `${id}/document`, people.staffIn, body('Second (fake)'));
    expect([late.status, codeOf(late)]).toEqual([409, 'SAVE_CONFLICT']);
    expect(JSON.stringify((await view(id)).document)).toContain('First (fake)');
  });

  it('refuses a document that breaks a rule or is too large', async () => {
    const id = await newPlan();
    const bad = await call('put', `${id}/document`, people.ownerA, {
      revision: 0,
      document: { sections: [], html: '<script>' },
    });
    expect(bad.status).toBe(400);
    const large = docOf(...Array.from({ length: 120 }, () => words('x'.repeat(2_900))));
    const res = await call('put', `${id}/document`, people.ownerA, {
      revision: 0,
      document: large,
    });
    expect([res.status, codeOf(res)]).toEqual([413, 'DOCUMENT_TOO_LARGE']);
  });

  it('shows a finalized plan’s document but does not change it', async () => {
    const id = await newPlan('a', 'FINALIZED');
    const v = await view(id);
    expect(v.canEdit).toBe(false);
    expect(v.lockedReason).toContain('Modify Plan');
    const res = await call('put', `${id}/document`, people.ownerA, {
      revision: 0,
      document: docOf(words('No (fake)')),
    });
    expect([res.status, codeOf(res)]).toEqual([409, 'PLAN_LOCKED']);
  });

  it('takes a picture for its own plan only, and shows it in the PDF', async () => {
    const id = await newPlan();
    const other = await newPlan();
    const upload = async (bytes: Buffer) => {
      const ticket = UploadTicket.parse(
        ok(
          await call('post', `${id}/document/pictures/upload`, people.ownerA, {
            contentType: 'image/png',
            sizeBytes: bytes.length,
            sha256: sha256(bytes),
          }),
        ),
      );
      const key = ticketKey(ticket);
      expect(key).toMatch(new RegExp(`^tenant/${firms.a}/advisory-plan-documents/${id}/`));
      storage.objects.set(key, bytes);
      return { key, uploadToken: ticket.uploadToken };
    };
    const good = await upload(PIXEL);
    // Another member's ticket, and one for another plan, are not usable.
    for (const [plan, who] of [
      [id, people.staffIn],
      [other, people.ownerA],
    ] as const)
      expect(
        (await call('post', `${plan}/document/pictures`, who, { uploadToken: good.uploadToken }))
          .status,
      ).toBe(410);
    const picture = PlanDocPictureFile.parse(
      ok(
        await call('post', `${id}/document/pictures`, people.ownerA, {
          uploadToken: good.uploadToken,
        }),
      ),
    );
    expect(picture).toMatchObject({ widthPx: 1, heightPx: 1 });
    // A file that is not the picture it says it is: refused, and not kept.
    const fake = await upload(pdf('not a picture'));
    expect(
      (
        await call('post', `${id}/document/pictures`, people.ownerA, {
          uploadToken: fake.uploadToken,
        })
      ).status,
    ).toBe(400);
    expect(storage.objects.has(fake.key)).toBe(false);

    const document = docOf({
      id: randomUUID(),
      type: 'picture',
      pictureId: picture.id,
      alt: 'A fake shop front',
      x: 0,
      width: 100,
      height: 100,
    });
    ok(await call('put', `${id}/document`, people.ownerA, { revision: 0, document }));
    expect(
      (await call('put', `${other}/document`, people.ownerA, { revision: 0, document })).status,
    ).toBe(400);
    const file = await call('get', `${id}/document/pictures/${picture.id}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('image/png');
    expect((await call('get', `${other}/document/pictures/${picture.id}`)).status).toBe(404);
    ok(await call('get', `${id}/document/pdf`));
    // Another firm can neither place nor read it in a plan of its own.
    const theirs = await newPlan('b');
    expect(
      (await call('put', `${theirs}/document`, people.ownerB, { revision: 0, document })).status,
    ).toBe(400);
    expect(
      (await call('get', `${theirs}/document/pictures/${picture.id}`, people.ownerB)).status,
    ).toBe(404);
  });

  it('BP-08: takes a logo uploaded for this plan only, and keeps the header, footer and numbers', async () => {
    const id = await newPlan();
    const letterhead = {
      logo: {
        pictureId: randomUUID(),
        ratio: 1,
        side: 'left' as const,
        on: 'selected' as const,
        pages: [1, 3],
      },
      header: 'Fake Bakery',
      footer: 'Confidential (fake)',
      pageNumbers: 'of' as const,
      skipFirst: false,
    };
    const document = { ...docOf(words('Text (fake)')), letterhead };
    // Not uploaded: refused.
    expect(
      (await call('put', `${id}/document`, people.ownerA, { revision: 0, document })).status,
    ).toBe(400);
    storage.objects.set(
      `tenant/${firms.a}/advisory-plan-documents/${id}/${letterhead.logo.pictureId}`,
      PIXEL,
    );
    ok(await call('put', `${id}/document`, people.ownerA, { revision: 0, document }));
    expect((await view(id)).document.letterhead).toEqual(letterhead);
    const [page] = await pdfOf(await call('get', `${id}/document/pdf`));
    for (const text of ['Fake Bakery', 'Confidential (fake)', 'Page 1 of 1'])
      expect(page).toContain(text);
  });

  it('keeps the document in the version a client approves, and makes that version’s PDF of it', async () => {
    const id = await newPlan('a', 'IN_REVIEW');
    ok(
      await call('put', `${id}/document`, people.ownerA, {
        revision: 0,
        document: docOf(words('As it was approved (fake).')),
      }),
    );
    await asOwner(firms.a, async (tx) => {
      const p = await tx.advisoryPlan.findFirstOrThrow({ where: { id } });
      await tx.advisoryPlanVersion.create({
        data: {
          businessId: firms.a,
          planId: id,
          versionNo: 1,
          createdByUserId: people.ownerA.id,
          content: {
            planName: p.name,
            targetYear: 2027,
            document: p.document as object,
            disclaimer: 'Fake',
          },
        },
      });
      await tx.advisoryPlan.update({
        where: { businessId_id: { businessId: firms.a, id } },
        data: { currentVersion: 1 },
      });
    });
    // Later changes to the working copy leave the version as it was.
    ok(
      await call('put', `${id}/document`, people.ownerA, {
        revision: 1,
        document: docOf(words('Changed later (fake).')),
      }),
    );
    const text = (await pdfOf(await call('get', `${id}/versions/1/pdf`))).join(' ');
    expect(text).toContain('As it was approved (fake).');
    expect(text).not.toContain('Changed later');
    expect(text).toContain('Version 1');
  });

  it('BP-12: the executive summary, written last, comes first in the PDF and its version', async () => {
    const id = await newPlan('a', 'IN_REVIEW');
    // A Regular plan has none.
    const write = (before: string | null, text: string | null, who = people.ownerA) =>
      call('put', `${id}/document/summary`, who, { before, text });
    expect((await write(null, 'No (fake)')).status).toBe(400);
    const risks = { key: 'RISKS', included: true, text: 'A rival opens (fake).' };
    await asOwner(firms.a, (tx) =>
      tx.advisoryPlan.update({
        where: { id },
        data: { planType: 'COMPREHENSIVE', document: { sections: [risks] } },
      }),
    );
    const before = (await view(id)).summary;
    expect(before).toMatchObject({ title: 'Executive Summary', text: null });
    expect(before!.unwritten).toContain('Products & Services');
    expect(before!.unwritten).not.toContain('Risks');

    const document = docOf(words('The market (fake).'));
    ok(await call('put', `${id}/document`, people.ownerA, { revision: 0, document }));
    const saved = PlanDocView.parse(ok(await write(null, 'In short (fake).')));
    // The pages and the builder's other sections stay as they were.
    expect(saved).toMatchObject({ revision: 1, document, summary: { text: 'In short (fake).' } });
    const row = await asOwner(firms.a, (tx) => tx.advisoryPlan.findFirstOrThrow({ where: { id } }));
    expect((row.document as { sections: unknown[] }).sections).toContainEqual(risks);
    // Written from older words: refused, and nothing is lost.
    const late = await write(null, 'Over it (fake).', people.staffIn);
    expect([late.status, codeOf(late)]).toEqual([409, 'SAVE_CONFLICT']);
    for (const who of [people.staffOut, people.ownerB])
      expect((await write('In short (fake).', 'Not theirs (fake)', who)).status).toBe(404);

    const inOrder = (pages: string[]) => {
      const text = pages.join(' ');
      expect(text).toContain('In short (fake).');
      expect(text.indexOf('In short (fake).')).toBeLessThan(text.indexOf('The market (fake).'));
    };
    inOrder(await pdfOf(await call('get', `${id}/document/pdf`)));
    await asOwner(firms.a, (tx) =>
      tx.advisoryPlanVersion.create({
        data: {
          businessId: firms.a,
          planId: id,
          versionNo: 1,
          createdByUserId: people.ownerA.id,
          content: {
            planName: row.name,
            targetYear: 2027,
            planType: row.planType,
            document: row.document as object,
            disclaimer: 'Fake',
          },
        },
      }),
    );
    inOrder(await pdfOf(await call('get', `${id}/versions/1/pdf`)));
    const rows = await asOwner(firms.a, (tx) =>
      tx.auditLog.findMany({ where: { businessId: firms.a, entityId: id } }),
    );
    expect(rows.map((r) => r.action)).toContain('advisory_plan.summary_saved');
    expect(JSON.stringify(rows)).not.toContain('In short');
  });

  it('makes the PDF of a version with written sections but no pages from the sections', async () => {
    const id = await newPlan();
    await asOwner(firms.a, (tx) =>
      tx.advisoryPlanVersion.create({
        data: {
          businessId: firms.a,
          planId: id,
          versionNo: 1,
          createdByUserId: people.ownerA.id,
          content: {
            planName: 'Fake growth plan',
            targetYear: 2027,
            planType: 'COMPREHENSIVE',
            document: {
              sections: [{ key: 'RISKS', included: true, text: 'A rival opens (fake).' }],
            },
            disclaimer: 'Fake',
          },
        },
      }),
    );
    const text = (await pdfOf(await call('get', `${id}/versions/1/pdf`))).join(' ');
    expect(text).toContain('A rival opens (fake).');
  });

  it('is out of reach for staff of other clients and for another firm', async () => {
    const id = await newPlan();
    const save = { revision: 0, document: docOf(words('Mine (fake)')) };
    const uploadBody = { contentType: 'image/png', sizeBytes: 1, sha256: '0'.repeat(64) };
    expect((await view(id, people.staffIn)).canEdit).toBe(true);
    for (const who of [people.staffOut, people.ownerB]) {
      expect((await call('get', `${id}/document`, who)).status).toBe(404);
      expect((await call('put', `${id}/document`, who, save)).status).toBe(404);
      expect((await call('get', `${id}/document/pdf`, who)).status).toBe(404);
      expect((await call('get', `${id}/document/pictures/${randomUUID()}`, who)).status).toBe(404);
      expect((await call('post', `${id}/document/pictures/upload`, who, uploadBody)).status).toBe(
        404,
      );
    }
    expect((await view(id)).revision).toBe(0);
  });
});
