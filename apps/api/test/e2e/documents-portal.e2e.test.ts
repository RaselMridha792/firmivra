// End-to-end: R5 part 2. The portal's documents (lists, view, download, categories, upload
// targets, uploads and confirm) with the household rules (Rasel, q12), the document requests on
// both sides with their state machine, the request path of confirm, the scan results that reopen
// a request (q22) or accept a password-protected PDF unscanned (q24) and ignore a refused upload,
// the bell items and emails through R6's Notifier (q27's recipients), isolation between clients,
// logins and firms, and the audit (ids only). Storage is in memory here (CI has no s3mock).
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
  ClientPortalDocumentsSummary,
  DOCUMENT_ERRORS,
  DownloadLink,
  FirmDocument,
  FirmDocumentRequest,
  FirmDocumentRequestList,
  MyDocument,
  MyDocumentCategoryList,
  MyDocumentList,
  MyDocumentRequest,
  MyDocumentRequestList,
  type NotificationEvent,
  PORTAL_BLOCKED_TEXT,
  PortalCustomTab,
  PortalCustomTabList,
  UploadTargets,
  UploadPutTicket,
  UploadTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { storedType } from '../../src/notifications/notification-text.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';
import { DOCUMENTS_CONFIG, type DocumentsConfig } from '../../src/storage/config.js';
import {
  DOCUMENT_STORAGE,
  type DocumentStorage,
  type FileFacts,
} from '../../src/storage/document-storage.js';
import { ScanResultsService, type ScanResult } from '../../src/storage/scan-results.service.js';
import { DOCX, office, pdf, sha256 } from '../office-files.js';
import { bigPdf, MemoryUploads, ticketKey } from '../memory-uploads.js';

/** Storage in memory: `objects.set(key, bytes)` is the browser's PUT. */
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
  head(key: string, { checksum = false } = {}) {
    const b = this.objects.get(key);
    const found = b && {
      sizeBytes: b.length,
      sha256: checksum ? sha256(b) : null,
      contentEncoding: null,
    };
    return Promise.resolve(found ?? null);
  }
  read(key: string) {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  remove(key: string) {
    this.objects.delete(key);
    return Promise.resolve();
  }
  presignDownload(file: { key: string; disposition?: 'attachment' | 'inline' }) {
    // R07 View: the link says whether the browser opens the file in the tab.
    return Promise.resolve(
      `memory:${file.key}?${file.disposition === 'inline' ? 'inline' : 'download'}`,
    );
  }
}
const storage = new MemoryStorage();
/** SCAN_MODE: local marks a confirmed file CLEAN; guardduty leaves it PENDING for a result. */
const config: DocumentsConfig = {
  bucket: 'unused',
  region: 'us-east-1',
  forcePathStyle: true,
  scanMode: 'local',
};
const outbox: NotifyMessage[] = [];

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string, pool: 'STAFF' | 'CLIENT' = 'CLIENT') => ({
  id: randomUUID(),
  email: `r5p-${key}-${run}@r5.test`,
  name: `Fake R5 ${key}`,
  pool,
});
const people = {
  ownerA: person('owner-a', 'STAFF'),
  adminA: person('admin-a', 'STAFF'),
  staffA: person('staff-a', 'STAFF'),
  staffA2: person('staff-a2', 'STAFF'),
  ownerB: person('owner-b', 'STAFF'),
  primary: person('primary'),
  spouse: person('spouse'),
  authorized: person('authorized'),
  other: person('other'),
  stop: person('stop'),
  clientB: person('client-b'),
};
type Person = (typeof people)[keyof typeof people];
type Firm = 'a' | 'b';
const firms = {} as Record<Firm, { id: string; slug: string }>;
/** c1 is staffA's with three logins; c2 has `other`; c3 (`stop`) has only a PENDING service. */
const ids = {} as Record<
  'c1' | 'c2' | 'c3' | 'cB' | 'e1' | 'e1b' | 'e1p' | 'e2' | 'e3p' | 'eB' | 'cat' | 'old',
  string
>;
const accounts = {} as Record<'primary' | 'spouse' | 'authorized', string>;

let app: INestApplication;
let scans: ScanResultsService;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.51.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.6`;

async function asOwner<T>(businessId: string | null, work: Parameters<typeof runInScope<T>>[2]) {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    const scope = businessId
      ? ({ kind: 'business', businessId } as const)
      : ({ kind: 'platform' } as const);
    return await runInScope(owner, scope, work);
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

/** A portal call (`/me...` on the firm's portal) or a firm call (`/business...`). */
async function call(
  method: 'get' | 'post' | 'patch',
  path: string,
  who: Person,
  body?: object,
  firm: Firm = 'a',
) {
  const portal = path.startsWith('/me');
  const req = request(app.getHttpServer())
    [method](portal ? `/api/v1/portal/${firms[firm].slug}${path}` : `/api/v1/business${path}`)
    .set('authorization', `Bearer ${await tokenFor(who)}`)
    .set('x-forwarded-for', viewer());
  if (!portal) req.set('x-business-id', firms[firm].id);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string; message: string } }).error;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)?.code], JSON.stringify(res.body)).toEqual([status, code]);
/** Parses with the contract and refuses anything it does not name (a leaked field fails). */
function exact<S extends z.ZodType>(schema: S, res: Response): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

const facts = (bytes: Buffer, fileName = 'W-2_2025.pdf', contentType = 'application/pdf') => ({
  fileName,
  contentType,
  sizeBytes: bytes.length,
  sha256: sha256(bytes),
});
/** Step 1, the PUT and step 3 (portal for client logins, firm route for staff); or step 1's error. */
async function upload(
  who: Person,
  body: Record<string, unknown>,
  bytes: Buffer = pdf(),
  firm: Firm = 'a',
) {
  const portal = who.pool === 'CLIENT';
  const { clientId = ids.c1, ...rest } = body;
  const described = {
    ...facts(bytes, rest['fileName'] as string, rest['contentType'] as string),
    ...rest,
  };
  const start = await call(
    'post',
    portal ? '/me/documents/uploads' : `/clients/${clientId as string}/documents/uploads`,
    who,
    described,
    firm,
  );
  if (start.status !== 200) return { res: start, key: '', token: '' };
  const ticket = exact(UploadTicket, start);
  const key = ticketKey(ticket);
  storage.uploads.send(ticket, bytes);
  const confirm = portal ? '/me/documents/uploads/confirm' : '/documents/uploads/confirm';
  const res = await call('post', confirm, who, { uploadToken: ticket.uploadToken }, firm);
  return { res, key, token: ticket.uploadToken };
}
const mine = async (who: Person, body: Record<string, unknown>, bytes?: Buffer) =>
  exact(MyDocument, (await upload(who, { serviceId: ids.e1, ...body }, bytes)).res);
const firmFile = async (body: Record<string, unknown>, bytes?: Buffer) =>
  exact(FirmDocument, (await upload(people.ownerA, { serviceId: ids.e1, ...body }, bytes)).res);
const newRequest = async (body: Record<string, unknown> = {}, who: Person = people.ownerA) =>
  exact(
    FirmDocumentRequest,
    await call('post', `/clients/${ids.c1}/document-requests`, who, {
      serviceId: ids.e1,
      title: 'W-2 from your employer',
      ...body,
    }),
  );
const decide = (id: string, action: 'accept' | 'reject' | 'cancel', who: Person = people.ownerA) =>
  call(
    'post',
    `/document-requests/${id}/${action}`,
    who,
    action === 'reject' ? { reason: 'Pages are missing' } : {},
  );
const requestRow = (id: string) =>
  asOwner(firms.a.id, (tx) => tx.documentRequest.findUniqueOrThrow({ where: { id } }));
const keyOf = async (documentId: string) =>
  (await asOwner(firms.a.id, (tx) => tx.document.findUniqueOrThrow({ where: { id: documentId } })))
    .s3Key;
const scan = async (documentId: string, status: ScanResult['status'], reasons?: string[]) =>
  scans.recordScanResult({ key: await keyOf(documentId), status, reasons });
const auditOf = (entityId: string) =>
  asOwner(firms.a.id, (tx) =>
    tx.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } }),
  );
/** The bell items of one event written for a record, as [type, recipient] pairs, sorted. */
const bellsOf = async (entityId: string, event: NotificationEvent) =>
  (
    await asOwner(firms.a.id, (tx) =>
      tx.notification.findMany({
        where: { businessId: firms.a.id, entityId, type: storedType(event) },
        select: { type: true, recipientUserId: true },
      }),
    )
  )
    .map((n) => [n.type, n.recipientUserId])
    .sort();
/** What `bellsOf` gives when exactly `who` got an `event` item. */
const bells = (event: NotificationEvent, who: Person[]) =>
  who.map((p) => [storedType(event), p.id]).sort();
/** q27: news about c1 reaches its assigned member and every Owner and Admin, never staffA2. */
const c1Staff = () => [people.ownerA, people.adminA, people.staffA];
const myList = async (who: Person, query = '') =>
  exact(MyDocumentList, await call('get', `/me/documents${query}`, who));
/** Holds SCAN_MODE=guardduty (files stay PENDING) while `work` runs. */
async function scanned<T>(work: () => Promise<T>): Promise<T> {
  config.scanMode = 'guardduty';
  try {
    return await work();
  } finally {
    config.scanMode = 'local';
  }
}

/**
 * Holds the request's row lock (FOR UPDATE, another session) while `work` starts, until `waiters`
 * sessions wait behind it (directly or behind each other), then lets them all go at once: the
 * calls race for the request, whatever their timing.
 */
async function racing<T>(requestId: string, waiters: number, work: () => Promise<T>): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  let started: Promise<T> | undefined;
  try {
    await runInScope(
      owner,
      { kind: 'business', businessId: firms.a.id },
      async (tx) => {
        const [me] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM document_requests
          WHERE id = ${requestId}::uuid FOR UPDATE`;
        started = work();
        for (let i = 0; i < 200; i++) {
          const [row] = await owner.$queryRaw<{ n: number }[]>`
            WITH w AS (SELECT pid, pg_blocking_pids(pid) AS b FROM pg_stat_activity)
            SELECT count(*)::int AS n FROM w
            WHERE ${me?.pid}::int = ANY(w.b)
               OR EXISTS (SELECT 1 FROM w AS v WHERE ${me?.pid}::int = ANY(v.b) AND v.pid = ANY(w.b))`;
          if ((row?.n ?? 0) >= waiters) return;
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        throw new Error('the calls never waited on the request');
      },
      { timeout: 20_000 },
    );
    return await started!;
  } finally {
    await owner.$disconnect();
  }
}

beforeAll(async () => {
  await asOwner(null, async (tx) => {
    for (const { id, pool, email, name } of Object.values(people)) {
      await tx.user.create({ data: { id, cognitoSub: id, pool, email, name } });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `r5p-${key}-${run}`;
      firms[key] = await tx.business.create({
        data: { slug, name: slug, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  const staff = [
    ['a', people.ownerA, 'OWNER'],
    ['a', people.adminA, 'ADMIN'],
    ['a', people.staffA, 'STAFF'],
    ['a', people.staffA2, 'STAFF'],
    ['b', people.ownerB, 'OWNER'],
  ] as const;
  for (const [firm, p, role] of staff) {
    const businessId = firms[firm].id;
    await asOwner(businessId, (tx) =>
      tx.membership.create({ data: { businessId, userId: p.id, role, status: 'ACTIVE' } }),
    );
  }
  const setUp = (firm: Firm) => {
    const businessId = firms[firm].id;
    return asOwner(businessId, async (tx) => {
      const client = (assignedUserId: string | null = null) =>
        tx.client
          .create({ data: { businessId, displayName: 'R5 Client (fake)', assignedUserId } })
          .then((c) => c.id);
      const login = (
        who: Person,
        clientId: string,
        portalRole: 'PRIMARY' | 'SPOUSE' | 'AUTHORIZED' = 'PRIMARY',
      ) =>
        tx.clientAccount
          .create({
            data: {
              businessId,
              userId: who.id,
              email: who.email,
              clientId,
              portalRole,
              status: 'ACTIVE',
            },
          })
          .then((a) => a.id);
      const service = (kind: 'ANNUAL_TAX' | 'BOOKKEEPING') =>
        tx.service.create({ data: { businessId, kind, name: kind } }).then((s) => s.id);
      const engagement = (
        clientId: string,
        serviceId: string,
        status: 'ACTIVE' | 'PENDING' = 'ACTIVE',
      ) =>
        tx.engagement
          .create({
            data: { businessId, clientId, serviceId, title: 'R5 (fake)', taxYear: 2025, status },
          })
          .then((e) => e.id);
      const tax = await service('ANNUAL_TAX');
      if (firm === 'b') {
        ids.cB = await client();
        await login(people.clientB, ids.cB);
        ids.eB = await engagement(ids.cB, tax);
        return;
      }
      [ids.c1, ids.c2, ids.c3] = [await client(people.staffA.id), await client(), await client()];
      accounts.primary = await login(people.primary, ids.c1);
      accounts.spouse = await login(people.spouse, ids.c1, 'SPOUSE');
      accounts.authorized = await login(people.authorized, ids.c1, 'AUTHORIZED');
      await login(people.other, ids.c2);
      await login(people.stop, ids.c3);
      ids.e1 = await engagement(ids.c1, tax);
      ids.e1b = await engagement(ids.c1, await service('BOOKKEEPING'));
      ids.e1p = await engagement(ids.c1, tax, 'PENDING');
      ids.e2 = await engagement(ids.c2, tax);
      ids.e3p = await engagement(ids.c3, tax, 'PENDING');
      const category = (name: string, archivedAt: Date | null) =>
        tx.documentCategory.create({ data: { businessId, name, archivedAt } }).then((c) => c.id);
      ids.cat = await category('Tax Documents', null);
      ids.old = await category('Old', new Date());
    });
  };
  await setUp('a');
  await setUp('b');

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
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({
      send: (message: NotifyMessage) => {
        outbox.push(message);
        return Promise.resolve();
      },
    })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;
  scans = nest.get(ScanResultsService);
});

afterAll(async () => {
  await app.close();
});

describe('portal uploads (household rules, q12)', () => {
  it('records the login, names the uploader for the household and defaults the tax year', async () => {
    const { res, key } = await upload(people.primary, { serviceId: ids.e1, categoryId: ids.cat });
    const doc = exact(MyDocument, res);
    expect(doc).toMatchObject({
      source: 'MINE',
      status: 'READY',
      taxYear: 2025,
      requestId: null,
      category: { id: ids.cat, name: 'Tax Documents' },
      uploadedBy: { name: people.primary.name },
    });
    const row = await asOwner(firms.a.id, (tx) =>
      tx.document.findUniqueOrThrow({ where: { id: doc.id } }),
    );
    expect([row.direction, row.uploadedByUserId, row.s3Key]).toEqual([
      'CLIENT_TO_FIRM',
      people.primary.id,
      key,
    ]);
    const uploaded = (await auditOf(doc.id)).find((a) => a.action === 'document.uploaded');
    expect(uploaded?.metadata).toMatchObject({
      clientId: ids.c1,
      clientAccountId: accounts.primary,
    });
    expect(JSON.stringify(uploaded?.metadata)).not.toMatch(/W-2|tenant\//);

    // PRIMARY and SPOUSE see the same: the spouse sees it with the uploader's name.
    const forSpouse = await myList(people.spouse);
    expect(forSpouse.items.find((d) => d.id === doc.id)?.uploadedBy).toEqual({
      name: people.primary.name,
    });
    exact(MyDocument, await call('get', `/me/documents/${doc.id}`, people.spouse));
    // An AUTHORIZED login sees only its own uploads.
    expect((await myList(people.authorized)).items.map((d) => d.id)).not.toContain(doc.id);
    expectError(await call('get', `/me/documents/${doc.id}`, people.authorized), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/me/documents/${doc.id}/download`, people.authorized),
      404,
      'NOT_FOUND',
    );
  });

  it('checks the service, request and category: 404 first, then the 409s', async () => {
    const theirs = exact(
      FirmDocumentRequest,
      await call('post', `/clients/${ids.c2}/document-requests`, people.ownerA, {
        serviceId: ids.e2,
        title: 'Theirs',
      }),
    );
    const r = await newRequest();
    const start = (body: Record<string, unknown>, who: Person = people.primary) =>
      call('post', '/me/documents/uploads', who, { ...facts(pdf()), serviceId: ids.e1, ...body });
    expectError(await start({ serviceId: ids.e2 }), 404, 'NOT_FOUND');
    expectError(await start({ serviceId: ids.eB }), 404, 'NOT_FOUND');
    expectError(await start({ requestId: theirs.id }), 404, 'NOT_FOUND');
    expectError(await start({ categoryId: randomUUID() }), 404, 'NOT_FOUND');
    expectError(await start({ serviceId: ids.e1p }), 409, 'NO_OPEN_SERVICE');
    expectError(await start({ serviceId: ids.e1b, requestId: r.id }), 409, 'REQUEST_CLOSED');
    expectError(await start({ categoryId: ids.old }), 409, 'CATEGORY_ARCHIVED');
    expectError(await start({ serviceId: ids.e3p }, people.stop), 409, 'NO_OPEN_SERVICE');
    expectError(await start({ businessId: firms.b.id }), 400, 'VALIDATION_FAILED');
  });

  it("Client Portal Review 3 R09: a tax upload keeps the client's return it is for, and takes its year", async () => {
    const newReturn = (clientId: string, data: { archivedAt?: Date } = {}) =>
      asOwner(firms.a.id, async (tx) => {
        const r = await tx.taxReturn.create({
          data: {
            businessId: firms.a.id,
            clientId,
            taxYear: 2024,
            filingType: 'INDIVIDUAL',
            formType: '1040',
            ...data,
          },
        });
        return r.id;
      });
    const own = await newReturn(ids.c1);
    const theirs = await newReturn(ids.c2);
    const archived = await newReturn(ids.c1, { archivedAt: new Date() });

    // The pop-up offers the household the client's own returns only, and AUTHORIZED none.
    const targets = exact(
      UploadTargets,
      await call('get', '/me/documents/upload-targets', people.primary),
    );
    expect(targets.taxReturns).toContainEqual({
      id: own,
      label: '2024 1040 Return',
      taxYear: 2024,
    });
    expect(targets.taxReturns?.map((r) => r.id)).not.toContain(theirs);
    expect(targets.taxReturns?.map((r) => r.id)).not.toContain(archived);
    expect(
      exact(UploadTargets, await call('get', '/me/documents/upload-targets', people.authorized))
        .taxReturns,
    ).toEqual([]);

    // The file keeps the return and takes its year (the service's is 2025).
    const doc = await mine(people.primary, { taxReturnId: own });
    expect([doc.taxYear, doc.taxReturn]).toEqual([2024, { id: own, label: '2024 1040 Return' }]);
    const row = await asOwner(firms.a.id, (tx) =>
      tx.document.findUniqueOrThrow({ where: { id: doc.id }, select: { taxReturnId: true } }),
    );
    expect(row.taxReturnId).toBe(own);
    // The firm sees it on the client's documents, and the spouse in the portal.
    const firmList = await call('get', `/clients/${ids.c1}/documents`, people.ownerA);
    const listed = (firmList.body as { items: FirmDocument[] }).items.find((d) => d.id === doc.id);
    expect(listed?.taxReturn).toEqual({ id: own, label: '2024 1040 Return' });
    expect(
      exact(MyDocument, await call('get', `/me/documents/${doc.id}`, people.spouse)).taxReturn,
    ).toEqual({ id: own, label: '2024 1040 Return' });
    // A file with no return says so.
    expect((await mine(people.primary, {})).taxReturn).toBeNull();

    // 404 for another client's return, an archived one, an unknown one, and for AUTHORIZED.
    const start = (body: Record<string, unknown>, who: Person = people.primary) =>
      call('post', '/me/documents/uploads', who, { ...facts(pdf()), serviceId: ids.e1, ...body });
    for (const taxReturnId of [theirs, archived, randomUUID()])
      expectError(await start({ taxReturnId }), 404, 'NOT_FOUND');
    const r = await newRequest({ title: 'For the R09 check' });
    expectError(
      await start({ requestId: r.id, taxReturnId: own }, people.authorized),
      404,
      'NOT_FOUND',
    );
  });

  it('DOCUMENTS-LIMIT-01: refuses a file over the firm’s largest document, in the portal and on the client’s page', async () => {
    const MB = 1024 * 1024;
    const limit = (maxFileSizeMb: number) =>
      call('patch', '/document-settings', people.ownerA, { maxFileSizeMb });
    expect((await limit(5)).status).toBe(200);
    const sized = (sizeBytes: number) => ({ ...facts(pdf()), sizeBytes, serviceId: ids.e1 });
    try {
      // The portal's upload screen gets the firm's limit to check a file before it goes.
      expect(
        exact(UploadTargets, await call('get', '/me/documents/upload-targets', people.primary))
          .maxFileSizeMb,
      ).toBe(5);
      const portal = await call('post', '/me/documents/uploads', people.primary, sized(5 * MB + 1));
      expectError(portal, 400, 'VALIDATION_FAILED');
      expect(JSON.stringify(portal.body)).toContain('Files can be at most 5 MB');
      expect(
        (await call('post', '/me/documents/uploads', people.primary, sized(5 * MB))).status,
      ).toBe(200);
      const firm = await call(
        'post',
        `/clients/${ids.c1}/documents/uploads`,
        people.ownerA,
        sized(5 * MB + 1),
      );
      expectError(firm, 400, 'VALIDATION_FAILED');
      expect(JSON.stringify(firm.body)).toContain('Files can be at most 5 MB');
    } finally {
      await limit(100);
    }
  });

  it('answers a request in the confirm: SUBMITTED, audited, and no second file for it', async () => {
    const r = await newRequest();
    const doc = await mine(people.authorized, { requestId: r.id });
    expect([doc.requestId, doc.uploadedBy]).toEqual([r.id, { name: people.authorized.name }]);
    const row = await requestRow(r.id);
    expect(row.status).toBe('SUBMITTED');
    const submitted = (await auditOf(r.id)).find((a) => a.action === 'document_request.submitted');
    expect(submitted?.metadata).toEqual({
      clientId: ids.c1,
      documentId: doc.id,
      from: 'REQUESTED',
      clientAccountId: accounts.authorized,
    });
    // The same transaction as the document.
    const [docXmin, reqXmin] = await asOwner(firms.a.id, async (tx) => {
      const [d] = await tx.$queryRaw<
        { x: string }[]
      >`SELECT xmin::text AS x FROM documents WHERE id = ${doc.id}::uuid`;
      const [q] = await tx.$queryRaw<
        { x: string }[]
      >`SELECT xmin::text AS x FROM document_requests WHERE id = ${r.id}::uuid`;
      return [d?.x, q?.x];
    });
    expect(docXmin).toBe(reqXmin);
    // Client Portal Review 3 R07: before the firm reviews it, a replacement goes on the same
    // request; both files are kept, and the history says it came after a submit.
    const again = await mine(people.primary, { requestId: r.id }, pdf('replacement'));
    expect(again.requestId).toBe(r.id);
    expect((await requestRow(r.id)).status).toBe('SUBMITTED');
    const answers = (await auditOf(r.id)).filter((a) => a.action === 'document_request.submitted');
    expect(answers.map((a) => (a.metadata as { from: string }).from).sort()).toEqual([
      'REQUESTED',
      'SUBMITTED',
    ]);
    expect(
      await asOwner(firms.a.id, (tx) => tx.document.count({ where: { requestId: r.id } })),
    ).toBe(2);
    // The AUTHORIZED login sees its own upload.
    expect((await myList(people.authorized)).items.map((d) => d.id)).toContain(doc.id);
    // R07 (the lead's Dec 13 review): the client's request list carries the files sent for it,
    // newest first, so View opens each one.
    const listed = exact(
      MyDocumentRequestList,
      await call('get', '/me/document-requests', people.primary),
    ).items.find((i) => i.id === r.id);
    expect(listed?.files?.map((f) => f.id)).toEqual([again.id, doc.id]);
    // R06: a file's details name the request it answers and its version, as stored.
    const versions = await asOwner(firms.a.id, (tx) =>
      tx.document.findMany({ where: { requestId: r.id }, select: { id: true, versionNo: true } }),
    );
    for (const file of [doc, again]) {
      const details = exact(
        MyDocument,
        await call('get', `/me/documents/${file.id}`, people.primary),
      );
      expect(details.request).toEqual({ id: r.id, title: 'W-2 from your employer' });
      expect(details.version).toBe(versions.find((v) => v.id === file.id)?.versionNo);
    }
    // A file sent without a request has none.
    const loose = await mine(people.primary, { fileName: 'Loose.pdf' });
    expect(
      exact(MyDocument, await call('get', `/me/documents/${loose.id}`, people.primary)).request,
    ).toBeNull();
  });

  it('refuses at confirm a request closed after the ticket, deleting and auditing the upload', async () => {
    const r = await newRequest();
    const bytes = pdf('closed later');
    const start = await call('post', '/me/documents/uploads', people.primary, {
      ...facts(bytes),
      serviceId: ids.e1,
      requestId: r.id,
    });
    const ticket = exact(UploadPutTicket, start);
    const key = ticket.url.slice('memory:'.length);
    storage.objects.set(key, bytes);
    exact(FirmDocumentRequest, await decide(r.id, 'cancel'));
    const res = await call('post', '/me/documents/uploads/confirm', people.primary, {
      uploadToken: ticket.uploadToken,
    });
    expectError(res, 409, 'REQUEST_CLOSED');
    expect(storage.objects.has(key)).toBe(false);
    const refused = await asOwner(firms.a.id, (tx) =>
      tx.auditLog.findFirst({
        where: {
          action: 'document.upload_refused',
          metadata: { path: ['uploadId'], equals: key.slice(key.lastIndexOf('/') + 1) },
        },
      }),
    );
    expect(refused?.metadata).toMatchObject({ code: 'REQUEST_CLOSED' });
    expect((await requestRow(r.id)).status).toBe('CANCELLED');
  });

  it('binds the token to the login, and re-checks the household rule at confirm', async () => {
    const bytes = pdf('bound');
    const ticketOf = async (who: Person, body: Record<string, unknown> = {}) => {
      const t = exact(
        UploadPutTicket,
        await call('post', '/me/documents/uploads', who, {
          ...facts(bytes),
          serviceId: ids.e1,
          ...body,
        }),
      );
      storage.objects.set(t.url.slice('memory:'.length), bytes);
      return t;
    };
    const t = await ticketOf(people.primary);
    const confirm = (who: Person, uploadToken: string) =>
      call('post', '/me/documents/uploads/confirm', who, { uploadToken });
    expectError(await confirm(people.spouse, t.uploadToken), 410, 'UPLOAD_EXPIRED');
    expectError(
      await call('post', '/documents/uploads/confirm', people.ownerA, {
        uploadToken: t.uploadToken,
      }),
      410,
      'UPLOAD_EXPIRED',
    );
    expectError(await confirm(people.clientB, t.uploadToken), 404, 'NOT_FOUND'); // no login at firm A
    // A login made AUTHORIZED after its ticket may no longer upload without a request: 403, deleted.
    const t2 = await ticketOf(people.spouse);
    const setRole = (portalRole: 'SPOUSE' | 'AUTHORIZED') =>
      asOwner(firms.a.id, (tx) =>
        tx.clientAccount.update({ where: { id: accounts.spouse }, data: { portalRole } }),
      );
    await setRole('AUTHORIZED');
    try {
      expectError(await confirm(people.spouse, t2.uploadToken), 403, 'FORBIDDEN');
      expect(storage.objects.has(t2.url.slice('memory:'.length))).toBe(false);
    } finally {
      await setRole('SPOUSE');
    }
    exact(MyDocument, await confirm(people.primary, t.uploadToken));
    expectError(await confirm(people.primary, t.uploadToken), 410, 'UPLOAD_EXPIRED');
  });

  it('takes a file over 16 MB as a multipart upload that confirm completes', async () => {
    const bytes = bigPdf();
    const body = { ...facts(bytes), serviceId: ids.e1 };
    const ticket = exact(
      UploadTicket,
      await call('post', '/me/documents/uploads', people.primary, body),
    );
    expect(ticket.method).toBe('MULTIPART');
    const { res, key } = await upload(people.primary, { serviceId: ids.e1 }, bigPdf());
    const doc = exact(MyDocument, res);
    expect(doc).toMatchObject({ source: 'MINE', status: 'READY', sizeBytes: bytes.length });
    expect(storage.objects.has(key)).toBe(true);
    // The first ticket was never sent: its parts are missing, so confirm refuses and drops it.
    const confirm = () =>
      call('post', '/me/documents/uploads/confirm', people.primary, {
        uploadToken: ticket.uploadToken,
      });
    expectError(await confirm(), 409, 'UPLOAD_MISMATCH');
    expect(storage.uploads.open.size).toBe(0);
    expectError(await confirm(), 410, 'UPLOAD_EXPIRED');
  });
});

describe('portal lists, views and downloads', () => {
  it('shows the household the firm shared files, never INTERNAL ones, and AUTHORIZED no FIRM files', async () => {
    const shared = await firmFile({ shareWithClient: true, fileName: 'Engagement_Letter.pdf' });
    const internal = await firmFile({ fileName: 'Worksheet.pdf' });
    const firm = await myList(people.primary, '?source=FIRM');
    expect(firm.items.map((d) => d.id)).toContain(shared.id);
    expect(firm.items.map((d) => d.id)).not.toContain(internal.id);
    const item = firm.items.find((d) => d.id === shared.id);
    expect([item?.source, item?.uploadedBy]).toEqual(['FIRM', null]); // no staff names
    expect((await myList(people.primary)).items.map((d) => d.id)).not.toContain(shared.id);
    expect(await myList(people.authorized, '?source=FIRM')).toEqual({
      items: [],
      nextCursor: null,
      years: [],
    });
    for (const who of [people.primary, people.authorized, people.other]) {
      expectError(await call('get', `/me/documents/${internal.id}`, who), 404, 'NOT_FOUND');
      expectError(
        await call('get', `/me/documents/${internal.id}/download`, who),
        404,
        'NOT_FOUND',
      );
    }
    expectError(
      await call('get', `/me/documents/${shared.id}`, people.authorized),
      404,
      'NOT_FOUND',
    );
    exact(MyDocument, await call('get', `/me/documents/${shared.id}`, people.spouse));
    const viewed = (await auditOf(shared.id)).filter((a) => a.action === 'document.viewed');
    expect(viewed.at(-1)?.metadata).toEqual({ clientId: ids.c1, clientAccountId: accounts.spouse });
  });

  it('keeps client A from client B and firm A from firm B', async () => {
    const doc = await mine(people.primary, {});
    expectError(await call('get', `/me/documents/${doc.id}`, people.other), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/me/documents/${doc.id}/download`, people.other),
      404,
      'NOT_FOUND',
    );
    expect((await myList(people.other)).items).toEqual([]);
    // Client B at firm B: firm A's document is not there; firm A's portal is not theirs.
    expectError(
      await call('get', `/me/documents/${doc.id}`, people.clientB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('get', `/me/documents/${doc.id}/download`, people.clientB, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    expectError(await call('get', '/me/documents', people.clientB), 404, 'NOT_FOUND');
    expectError(
      await call('get', `/me/documents/${doc.id}`, people.primary, undefined, 'b'),
      404,
      'NOT_FOUND',
    );
    // Staff sessions never reach the portal routes (401), clients never the firm's (403).
    expect((await call('get', '/me/documents', people.ownerA)).status).toBe(401);
    expect((await call('get', `/clients/${ids.c1}/documents`, people.primary)).status).toBe(403);
  });

  it("CP-PT-03: a file the firm trashed or archived leaves the client's portal and its counts, and comes back when restored", async () => {
    const shared = await firmFile({ shareWithClient: true, fileName: 'Trash_Me.pdf' });
    const firmShared = async () =>
      ClientPortalDocumentsSummary.parse(
        (await call('get', `/client-portal/clients/${ids.c1}/documents/summary`, people.ownerA))
          .body,
      ).firmShared;
    const listed = async () =>
      (await myList(people.primary, '?source=FIRM')).items.map((d) => d.id).includes(shared.id);
    const seen = async () => {
      const view = await call('get', `/me/documents/${shared.id}`, people.primary);
      const download = await call('get', `/me/documents/${shared.id}/download`, people.primary);
      return [await listed(), view.status, download.status];
    };
    const move = async (action: 'trash' | 'untrash' | 'archive' | 'restore') =>
      expect((await call('post', `/documents/${shared.id}/${action}`, people.ownerA)).status).toBe(
        200,
      );
    expect(await seen()).toEqual([true, 200, 200]);
    const counted = await firmShared();

    await move('trash');
    expect(await seen()).toEqual([false, 404, 404]);
    expect(await firmShared()).toBe(counted - 1);
    await move('untrash');
    expect(await seen()).toEqual([true, 200, 200]);
    expect(await firmShared()).toBe(counted);

    await move('archive');
    expect(await seen()).toEqual([false, 404, 404]);
    expect(await firmShared()).toBe(counted - 1);
    await move('restore');
    expect(await seen()).toEqual([true, 200, 200]);

    // A new version supersedes it: the client sees the current one only, the count stays.
    const bytes = pdf(randomUUID());
    const start = await call('post', '/documents/uploads', people.ownerA, {
      clientId: ids.c1,
      serviceId: ids.e1,
      ...facts(bytes, 'Trash_Me_v2.pdf'),
      shareWithClient: true,
      replacesId: shared.id,
    });
    expect([200, 201], JSON.stringify(start.body)).toContain(start.status);
    const ticket = UploadTicket.parse(start.body);
    storage.uploads.send(ticket, bytes);
    const v2 = exact(
      FirmDocument,
      await call('post', '/documents/uploads/confirm', people.ownerA, {
        uploadToken: ticket.uploadToken,
      }),
    );
    expect(await seen()).toEqual([false, 404, 404]);
    const current = await call('get', `/me/documents/${v2.id}`, people.primary);
    expect(current.status, JSON.stringify(current.body)).toBe(200);
    expect(await firmShared()).toBe(counted);
  });

  it('downloads a CLEAN file with the login in the audit, and refuses a pending or changed one', async () => {
    const pending = await scanned(() => mine(people.primary, { fileName: 'Waiting.pdf' }));
    expect(pending.status).toBe('CHECKING');
    expectError(
      await call('get', `/me/documents/${pending.id}/download`, people.primary),
      409,
      'SCAN_PENDING',
    );
    const ready = await mine(people.primary, { fileName: 'Ready.pdf' });
    expect(ready.status).toBe('READY');
    // A stored object that is no longer the confirmed one is FILE_BLOCKED, in the portal's words.
    const key = await keyOf(ready.id);
    const original = storage.objects.get(key)!;
    storage.objects.set(key, Buffer.concat([original, Buffer.from(' ')]));
    const changed = await call('get', `/me/documents/${ready.id}/download`, people.primary);
    expectError(changed, 409, 'FILE_BLOCKED');
    expect(codeOf(changed)?.message).toBe(PORTAL_BLOCKED_TEXT.MINE);
    storage.objects.set(key, original);
    const link = await call('get', `/me/documents/${ready.id}/download`, people.spouse);
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    const issued = (await auditOf(ready.id)).filter(
      (a) => a.action === 'document.download_link_issued',
    );
    expect(issued.at(-1)?.metadata).toMatchObject({
      clientId: ids.c1,
      clientAccountId: accounts.spouse,
    });
  });

  describe("Clients Review 3 R20: once a login has a grant on the firm's file, the grant decides", () => {
    type Login = 'primary' | 'spouse' | 'authorized';
    const grant = (documentId: string, to: Login, data: { canDownload?: boolean } = {}) =>
      asOwner(firms.a.id, (tx) =>
        tx.documentShare.create({
          data: {
            businessId: firms.a.id,
            documentId,
            recipientKind: 'CLIENT',
            clientAccountId: accounts[to],
            grantedByUserId: people.ownerA.id,
            ...data,
          },
        }),
      );
    const revoke = (id: string) =>
      asOwner(firms.a.id, (tx) =>
        tx.documentShare.update({
          where: { id },
          data: { revokedAt: new Date(), revokedByUserId: people.ownerA.id },
        }),
      );
    /** A grant whose end date has passed (it can only be granted with one ahead). */
    const ended = async (documentId: string, to: Login) => {
      const g = await asOwner(firms.a.id, (tx) =>
        tx.documentShare.create({
          data: {
            businessId: firms.a.id,
            documentId,
            recipientKind: 'CLIENT',
            clientAccountId: accounts[to],
            grantedByUserId: people.ownerA.id,
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      );
      await asOwner(firms.a.id, (tx) =>
        tx.documentShare.update({
          where: { id: g.id },
          data: { expiresAt: new Date(Date.now() - 60_000) },
        }),
      );
    };
    const listed = async (who: Person, id: string) =>
      (await myList(who, '?source=FIRM')).items.find((d) => d.id === id);
    /** The list, the view and the download all agree whether this login reaches the file. */
    const reaches = async (who: Person, id: string) => {
      const [inList, one, link] = await Promise.all([
        listed(who, id),
        call('get', `/me/documents/${id}`, who),
        call('get', `/me/documents/${id}/download`, who),
      ]);
      expect(one.status === 200, 'view').toBe(!!inList);
      expect(link.status === 200 || link.status === 403, 'download').toBe(!!inList);
      if (!inList) {
        expectError(one, 404, 'NOT_FOUND');
        expectError(link, 404, 'NOT_FOUND');
      }
      return !!inList;
    };

    it('no grant: the household sees it as before, an AUTHORIZED login does not', async () => {
      const f = await firmFile({ shareWithClient: true, fileName: 'R20_none.pdf' });
      expect(await reaches(people.primary, f.id)).toBe(true);
      expect(await reaches(people.spouse, f.id)).toBe(true);
      expect(await reaches(people.authorized, f.id)).toBe(false);
      expect((await listed(people.primary, f.id))?.viewOnly).toBe(false);
    });

    it('a live grant: that login sees and downloads it, an AUTHORIZED one too', async () => {
      const f = await firmFile({ shareWithClient: true, fileName: 'R20_live.pdf' });
      await grant(f.id, 'authorized');
      expect(await reaches(people.authorized, f.id)).toBe(true);
      const link = await call('get', `/me/documents/${f.id}/download`, people.authorized);
      expect(link.status, JSON.stringify(link.body)).toBe(200);
      exact(DownloadLink, link);
      // The rest of the household has no grant on it and still sees it.
      expect(await reaches(people.primary, f.id)).toBe(true);
      // Rasel, Dec 29: the grant opens that file only. The same login still sees no other firm
      // file: every firm file in its list is one it holds a live grant on.
      const other = await firmFile({ shareWithClient: true, fileName: 'R20_other.pdf' });
      expect(await reaches(people.authorized, other.id)).toBe(false);
      const granted = new Set(
        (
          await asOwner(firms.a.id, (tx) =>
            tx.documentShare.findMany({
              where: {
                clientAccountId: accounts.authorized,
                revokedAt: null,
                OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
              },
              select: { documentId: true },
            }),
          )
        ).map((g) => g.documentId),
      );
      const mine = (await myList(people.authorized, '?source=FIRM')).items.map((d) => d.id);
      expect(mine).toContain(f.id);
      expect(mine.filter((id) => !granted.has(id))).toEqual([]);
    });

    it('an ended grant hides it from that login only', async () => {
      const f = await firmFile({ shareWithClient: true, fileName: 'R20_ended.pdf' });
      await ended(f.id, 'spouse');
      expect(await reaches(people.spouse, f.id)).toBe(false);
      expect(await reaches(people.primary, f.id)).toBe(true);
    });

    it('a revoked grant hides it from that login, in the list, the view and the download', async () => {
      const f = await firmFile({ shareWithClient: true, fileName: 'R20_revoked.pdf' });
      const g = await grant(f.id, 'primary');
      expect(await reaches(people.primary, f.id)).toBe(true);
      await revoke(g.id);
      expect(await reaches(people.primary, f.id)).toBe(false);
      // A second login in the same household, with no grant of its own, still sees it.
      expect(await reaches(people.spouse, f.id)).toBe(true);
    });

    it('view only: it opens to view, and a download is refused (403 VIEW_ONLY)', async () => {
      const f = await firmFile({ shareWithClient: true, fileName: 'R20_view_only.pdf' });
      await grant(f.id, 'spouse', { canDownload: false });
      expect((await listed(people.spouse, f.id))?.viewOnly).toBe(true);
      expect(
        exact(MyDocument, await call('get', `/me/documents/${f.id}`, people.spouse)).viewOnly,
      ).toBe(true);
      const view = await call('get', `/me/documents/${f.id}/download?view=1`, people.spouse);
      expect(view.status, JSON.stringify(view.body)).toBe(200);
      const refused = await call('get', `/me/documents/${f.id}/download`, people.spouse);
      expectError(refused, 403, 'VIEW_ONLY');
      expect(codeOf(refused)?.message).toBe(DOCUMENT_ERRORS.VIEW_ONLY);
      // A Word file opens in no browser tab, so View would save it: refused too.
      const word = await firmFile(
        { shareWithClient: true, fileName: 'R20_view_only.docx', contentType: DOCX },
        office('docx'),
      );
      await grant(word.id, 'spouse', { canDownload: false });
      for (const query of ['', '?view=1'])
        expectError(
          await call('get', `/me/documents/${word.id}/download${query}`, people.spouse),
          403,
          'VIEW_ONLY',
        );
      // The other household login has no grant on it: it downloads as before.
      expect((await listed(people.primary, f.id))?.viewOnly).toBe(false);
      const link = await call('get', `/me/documents/${f.id}/download`, people.primary);
      expect(link.status, JSON.stringify(link.body)).toBe(200);
    });

    it('several grants on one file (one live at a time): the live one decides', async () => {
      const f = await firmFile({ shareWithClient: true, fileName: 'R20_several.pdf' });
      const old = await grant(f.id, 'spouse');
      await revoke(old.id);
      expect(await reaches(people.spouse, f.id)).toBe(false);
      await grant(f.id, 'spouse', { canDownload: false });
      expect(await reaches(people.spouse, f.id)).toBe(true);
      expect((await listed(people.spouse, f.id))?.viewOnly).toBe(true);
      // The view-only grant revoked and one with Download given: the live one decides.
      const g = await asOwner(firms.a.id, (tx) =>
        tx.documentShare.findFirstOrThrow({
          where: { documentId: f.id, clientAccountId: accounts.spouse, revokedAt: null },
        }),
      );
      await revoke(g.id);
      await grant(f.id, 'spouse', { canDownload: true });
      expect((await listed(people.spouse, f.id))?.viewOnly).toBe(false);
      const link = await call('get', `/me/documents/${f.id}/download`, people.spouse);
      expect(link.status, JSON.stringify(link.body)).toBe(200);
    });
  });

  it('R07: View (?view=1) opens a PDF in the tab; any other type still downloads', async () => {
    const shown = await mine(people.primary, { fileName: 'Shown.pdf' });
    const lease = await mine(
      people.primary,
      { fileName: 'Lease.docx', contentType: DOCX },
      office('docx'),
    );
    const link = async (id: string, query = '') =>
      exact(DownloadLink, await call('get', `/me/documents/${id}/download${query}`, people.primary))
        .url;
    expect(await link(shown.id, '?view=1')).toMatch(/\?inline$/);
    expect(await link(shown.id)).toMatch(/\?download$/);
    expect(await link(lease.id, '?view=1')).toMatch(/\?download$/);
  });

  it('downloads only CLEAN files and says BLOCKED in the words the client may see', async () => {
    const { pending, failedFirm, changed } = await scanned(async () => ({
      pending: await mine(people.primary, { fileName: 'Pending.pdf' }),
      failedFirm: await firmFile({ shareWithClient: true }),
      changed: await mine(people.primary, { fileName: 'Changed.pdf' }),
    }));
    expect(pending.status).toBe('CHECKING');
    expectError(
      await call('get', `/me/documents/${pending.id}/download`, people.primary),
      409,
      'SCAN_PENDING',
    );
    expect(await scan(pending.id, 'THREATS_FOUND')).toBe('INFECTED');
    const blocked = await call('get', `/me/documents/${pending.id}/download`, people.primary);
    expectError(blocked, 409, 'FILE_BLOCKED');
    expect(codeOf(blocked)?.message).toBe(PORTAL_BLOCKED_TEXT.MINE);
    expect(
      exact(MyDocument, await call('get', `/me/documents/${pending.id}`, people.primary)).status,
    ).toBe('BLOCKED');
    expect(await scan(failedFirm.id, 'UNSUPPORTED', ['OBJECT_SIZE_LIMIT_EXCEEDED'])).toBe('FAILED');
    const firmBlocked = await call('get', `/me/documents/${failedFirm.id}/download`, people.spouse);
    expect(codeOf(firmBlocked)?.message).toBe(PORTAL_BLOCKED_TEXT.FIRM);
    // The firm's own words stay the contract's; it sees the exact status.
    expect(
      exact(FirmDocument, await call('get', `/documents/${failedFirm.id}`, people.ownerA))
        .scanStatus,
    ).toBe('FAILED');
    // A stored object that is no longer the confirmed one is FILE_BLOCKED, as on the firm side.
    expect(await scan(changed.id, 'NO_THREATS_FOUND')).toBe('CLEAN');
    const key = await keyOf(changed.id);
    const original = storage.objects.get(key)!;
    storage.objects.set(key, Buffer.concat([original, Buffer.from(' ')]));
    expect(
      codeOf(await call('get', `/me/documents/${changed.id}/download`, people.primary))?.message,
    ).toBe(PORTAL_BLOCKED_TEXT.MINE);
    storage.objects.set(key, original);
    const link = await call('get', `/me/documents/${changed.id}/download`, people.spouse);
    expect(link.status, JSON.stringify(link.body)).toBe(200);
    const issued = (await auditOf(changed.id)).filter(
      (a) => a.action === 'document.download_link_issued',
    );
    expect(issued.at(-1)?.metadata).toMatchObject({
      clientId: ids.c1,
      clientAccountId: accounts.spouse,
    });
  });

  it('filters, sorts by name, pages and lists the source years; 400 for a bad cursor or search', async () => {
    for (const fileName of ['b-sorted.pdf', 'a-sorted.pdf', 'c-sorted.pdf']) {
      await mine(people.spouse, { fileName, taxYear: 2024 });
    }
    const page1 = await myList(people.primary, '?sort=name&search=-sorted&limit=2');
    expect(page1.items.map((d) => d.fileName)).toEqual(['a-sorted.pdf', 'b-sorted.pdf']);
    expect(page1.years).toEqual(expect.arrayContaining([2025, 2024]));
    const page2 = await myList(
      people.primary,
      `?sort=name&search=-sorted&limit=2&cursor=${page1.nextCursor}`,
    );
    expect([page2.items.map((d) => d.fileName), page2.nextCursor]).toEqual([
      ['c-sorted.pdf'],
      null,
    ]);
    const newest = await myList(people.primary, '?search=-sorted&taxYear=2024&limit=1');
    expect(newest.items.map((d) => d.fileName)).toEqual(['c-sorted.pdf']);
    const next = await myList(
      people.primary,
      `?search=-sorted&taxYear=2024&limit=1&cursor=${newest.nextCursor}`,
    );
    expect(next.items.map((d) => d.fileName)).toEqual(['a-sorted.pdf']);
    expect(
      (await myList(people.primary, `?categoryId=${ids.cat}`)).items.every(
        (d) => d.category?.id === ids.cat,
      ),
    ).toBe(true);
    expectError(
      await call('get', '/me/documents?sort=name&cursor=bm9wZQ', people.primary),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('get', '/me/documents?search=a%00b', people.primary),
      400,
      'VALIDATION_FAILED',
    );
    const listed = await asOwner(firms.a.id, (tx) =>
      tx.auditLog.findFirst({
        where: { action: 'documents.listed', entityId: ids.c1 },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(listed?.metadata).toMatchObject({ source: 'MINE', clientAccountId: accounts.primary });
  });

  it('lists the active categories, and the open services with their open requests (STOP: empty)', async () => {
    const categories = exact(
      MyDocumentCategoryList,
      await call('get', '/me/document-categories', people.authorized),
    );
    expect(categories.items.map((c) => c.id)).toEqual([ids.cat]);
    const r = await newRequest({ title: 'Targets', dueOn: '2026-11-30' });
    const targets = exact(
      UploadTargets,
      await call('get', '/me/documents/upload-targets', people.primary),
    );
    expect(targets.tax.map((t) => t.serviceId)).toEqual([ids.e1]);
    expect(targets.business.map((t) => t.serviceId)).toEqual([ids.e1b]);
    expect(targets.tax[0]?.openRequests).toContainEqual({
      id: r.id,
      title: 'Targets',
      dueOn: '2026-11-30',
    });
    // AUTHORIZED: only services with an open request.
    const forAuthorized = exact(
      UploadTargets,
      await call('get', '/me/documents/upload-targets', people.authorized),
    );
    expect([forAuthorized.tax.map((t) => t.serviceId), forAuthorized.business]).toEqual([
      [ids.e1],
      [],
    ]);
    expect(
      exact(UploadTargets, await call('get', '/me/documents/upload-targets', people.stop)),
    ).toEqual({ tax: [], business: [], maxFileSizeMb: 100, taxReturns: [] });
    expectError(
      await call('post', '/me/documents/uploads', people.authorized, {
        ...facts(pdf()),
        serviceId: ids.e1,
      }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('document requests', () => {
  it('creates for an open service and tells the PRIMARY login; Staff only their clients, firm B nothing', async () => {
    outbox.length = 0;
    const r = await newRequest({
      categoryId: ids.cat,
      dueOn: '2026-12-01',
      instructions: 'One per employer.',
    });
    expect(r).toMatchObject({
      clientId: ids.c1,
      status: 'REQUESTED',
      dueOn: '2026-12-01',
      category: { id: ids.cat },
      requestedBy: { userId: people.ownerA.id, name: people.ownerA.name },
      documents: [],
      resolvedAt: null,
    });
    // R6's Notifier (q27): the bell item and its email copy for the PRIMARY login only.
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['document.requested', people.primary.email],
    ]);
    expect(await bellsOf(r.id, 'document.requested')).toEqual(
      bells('document.requested', [people.primary]),
    );
    const created = (await auditOf(r.id)).find((a) => a.action === 'document_request.created');
    expect(JSON.stringify(created?.metadata)).not.toMatch(/W-2|employer/);
    const create = (
      body: Record<string, unknown>,
      who: Person = people.ownerA,
      clientId = ids.c1,
      firm: Firm = 'a',
    ) =>
      call(
        'post',
        `/clients/${clientId}/document-requests`,
        who,
        { serviceId: ids.e1, title: 'X', ...body },
        firm,
      );
    expectError(await create({ serviceId: ids.e2 }), 404, 'NOT_FOUND');
    expectError(await create({ serviceId: ids.e1p }), 409, 'NO_OPEN_SERVICE');
    expectError(await create({ categoryId: ids.old }), 409, 'CATEGORY_ARCHIVED');
    expectError(await create({}, people.staffA2), 404, 'NOT_FOUND');
    expectError(await create({}, people.ownerB, ids.c1, 'b'), 404, 'NOT_FOUND');
    expect((await create({}, people.primary)).status).toBe(403);
    exact(FirmDocumentRequest, await create({}, people.staffA));

    const list = (who: Person, query = '', firm: Firm = 'a') =>
      call('get', `/clients/${ids.c1}/document-requests${query}`, who, undefined, firm);
    const items = exact(
      FirmDocumentRequestList,
      await list(people.staffA, '?status=REQUESTED'),
    ).items;
    expect(items.map((i) => i.id)).toContain(r.id);
    expect(items.every((i) => i.status === 'REQUESTED')).toBe(true);
    expectError(await list(people.staffA2), 404, 'NOT_FOUND');
    expectError(await list(people.ownerB, '', 'b'), 404, 'NOT_FOUND');
    for (const action of ['accept', 'reject', 'cancel'] as const) {
      expectError(await decide(r.id, action, people.staffA2), 404, 'NOT_FOUND');
      expectError(
        await call(
          'post',
          `/document-requests/${r.id}/${action}`,
          people.ownerB,
          { reason: 'x' },
          'b',
        ),
        404,
        'NOT_FOUND',
      );
    }
    // The portal: client B and another client never see or answer it.
    const theirs = exact(
      MyDocumentRequestList,
      await call('get', '/me/document-requests', people.other),
    );
    expect(theirs.items.map((i) => i.id)).not.toContain(r.id);
    const answer = (who: Person, firm: Firm = 'a') =>
      call('post', `/me/document-requests/${r.id}/not-available`, who, { reason: 'None' }, firm);
    expectError(await answer(people.other), 404, 'NOT_FOUND');
    expectError(await answer(people.clientB, 'b'), 404, 'NOT_FOUND');
    expectError(await answer(people.authorized), 403, 'FORBIDDEN');
  });

  it('refuses accept and mark missing with nothing submitted, cancels, then refuses every change', async () => {
    const r = await newRequest();
    expectError(await decide(r.id, 'accept'), 409, 'NOTHING_SUBMITTED');
    expectError(await decide(r.id, 'reject'), 409, 'NOTHING_SUBMITTED');
    const cancelled = exact(FirmDocumentRequest, await decide(r.id, 'cancel', people.staffA));
    expect(cancelled).toMatchObject({ id: r.id, status: 'CANCELLED', statusNote: null });
    expect(cancelled.resolvedAt).not.toBeNull();
    for (const action of ['accept', 'reject', 'cancel'] as const) {
      expectError(await decide(r.id, action), 409, 'REQUEST_CLOSED');
    }
    const entries = await auditOf(r.id);
    expect(entries.map((a) => a.action)).toEqual([
      'document_request.created',
      'document_request.cancelled',
    ]);
    expect(entries[1]?.metadata).toEqual({ clientId: ids.c1, from: 'REQUESTED' });
  });

  it('accepts only a CLEAN newest file: NOTHING_SUBMITTED, SCAN_PENDING, then ACCEPTED and closed', async () => {
    const r = await newRequest();
    expectError(await decide(r.id, 'accept'), 409, 'NOTHING_SUBMITTED');
    expectError(await decide(r.id, 'reject'), 409, 'NOTHING_SUBMITTED');
    const doc = await scanned(() => mine(people.primary, { requestId: r.id }));
    expectError(await decide(r.id, 'accept'), 409, 'SCAN_PENDING');
    expect(await scan(doc.id, 'NO_THREATS_FOUND')).toBe('CLEAN');
    const accepted = exact(FirmDocumentRequest, await decide(r.id, 'accept', people.staffA));
    expect(accepted).toMatchObject({ status: 'ACCEPTED', documents: [{ id: doc.id }] });
    expect(accepted.resolvedAt).not.toBeNull();
    for (const action of ['accept', 'reject', 'cancel'] as const) {
      expectError(await decide(r.id, action), 409, 'REQUEST_CLOSED');
    }
    expectError(
      await call('post', `/me/document-requests/${r.id}/not-available`, people.primary, {
        reason: 'x',
      }),
      409,
      'REQUEST_CLOSED',
    );
    const entry = (await auditOf(r.id)).find((a) => a.action === 'document_request.accepted');
    expect(entry?.metadata).toEqual({ clientId: ids.c1, from: 'SUBMITTED', documentId: doc.id });
  });

  it('marks missing (the client sees why and answers again), takes "I don\'t have this", cancels', async () => {
    const r = await newRequest();
    await mine(people.spouse, { requestId: r.id });
    const rejected = exact(FirmDocumentRequest, await decide(r.id, 'reject'));
    expect([rejected.status, rejected.statusNote]).toEqual(['REJECTED', 'Pages are missing']);
    const seen = exact(
      MyDocumentRequestList,
      await call('get', '/me/document-requests', people.authorized),
    );
    expect(seen.items.find((i) => i.id === r.id)).toMatchObject({
      status: 'REJECTED',
      statusNote: 'Pages are missing',
    });
    // Open again: a new upload answers it, and the old reason goes.
    await mine(people.primary, { requestId: r.id });
    expect(await requestRow(r.id)).toMatchObject({ status: 'SUBMITTED', statusNote: null });
    exact(FirmDocumentRequest, await decide(r.id, 'reject'));
    const na = exact(
      MyDocumentRequest,
      await call('post', `/me/document-requests/${r.id}/not-available`, people.spouse, {
        reason: 'We had none',
      }),
    );
    expect([na.status, na.statusNote]).toEqual(['NOT_AVAILABLE', 'We had none']);
    expectError(
      await call('post', `/me/document-requests/${r.id}/not-available`, people.primary, {
        reason: 'x',
      }),
      409,
      'REQUEST_CLOSED',
    );
    expectError(
      (await upload(people.primary, { serviceId: ids.e1, requestId: r.id })).res,
      409,
      'REQUEST_CLOSED',
    );
    expectError(await decide(r.id, 'accept'), 409, 'NOTHING_SUBMITTED');
    // AUTHORIZED sees only open requests; the household sees the answered one too.
    expect(
      exact(
        MyDocumentRequestList,
        await call('get', '/me/document-requests', people.authorized),
      ).items.map((i) => i.id),
    ).not.toContain(r.id);
    expect(
      exact(
        MyDocumentRequestList,
        await call('get', '/me/document-requests', people.primary),
      ).items.map((i) => i.id),
    ).toContain(r.id);
    const cancelled = exact(FirmDocumentRequest, await decide(r.id, 'cancel'));
    expect(cancelled.status).toBe('CANCELLED');
    expectError(await decide(r.id, 'cancel'), 409, 'REQUEST_CLOSED');
    // Client Portal Review 3 R01: the client still sees it, as cancelled (View Items' "Canceled
    // or expired"); nothing on it can be answered any more.
    expect(
      exact(
        MyDocumentRequestList,
        await call('get', '/me/document-requests', people.primary),
      ).items.find((i) => i.id === r.id)?.status,
    ).toBe('CANCELLED');
    // Only the household: an AUTHORIZED login (open requests only) and another client never get it.
    for (const who of [people.authorized, people.other]) {
      expect(
        exact(MyDocumentRequestList, await call('get', '/me/document-requests', who)).items.map(
          (i) => i.id,
        ),
      ).not.toContain(r.id);
    }
    const actions = (await auditOf(r.id)).map((a) => a.action);
    expect(actions).toEqual([
      'document_request.created',
      'document_request.submitted',
      'document_request.rejected',
      'document_request.submitted',
      'document_request.rejected',
      'document_request.not_available',
      'document_request.cancelled',
    ]);
    const answered = (await auditOf(r.id)).find(
      (a) => a.action === 'document_request.not_available',
    );
    expect(answered?.metadata).toEqual({
      clientId: ids.c1,
      from: 'REJECTED',
      clientAccountId: accounts.spouse,
    });
  });

  it('tells the firm (assigned member, Owners and Admins) and the client of each answer and decision', async () => {
    outbox.length = 0;
    const r = await newRequest();
    const answered = await mine(people.spouse, { requestId: r.id });
    expect(await bellsOf(r.id, 'document-request.submitted')).toEqual(
      bells('document-request.submitted', c1Staff()),
    );
    expect(await bellsOf(answered.id, 'document.uploaded')).toEqual([]);
    exact(FirmDocumentRequest, await decide(r.id, 'reject', people.staffA));
    expect(await bellsOf(r.id, 'document-request.rejected')).toEqual(
      bells('document-request.rejected', [people.primary]),
    );
    // An upload started while the request is open, confirmed once it is answered (below).
    const bytes = pdf('answered meanwhile');
    const late = exact(
      UploadPutTicket,
      await call('post', '/me/documents/uploads', people.primary, {
        ...facts(bytes),
        serviceId: ids.e1,
        requestId: r.id,
      }),
    );
    storage.objects.set(late.url.slice('memory:'.length), bytes);
    exact(
      MyDocumentRequest,
      await call('post', `/me/document-requests/${r.id}/not-available`, people.spouse, {
        reason: 'We had none',
      }),
    );
    expect(await bellsOf(r.id, 'document-request.not-available')).toEqual(
      bells('document-request.not-available', c1Staff()),
    );
    // An upload the confirm refuses and a cancel tell nobody.
    expectError(
      await call('post', '/me/documents/uploads/confirm', people.primary, {
        uploadToken: late.uploadToken,
      }),
      409,
      'REQUEST_CLOSED',
    );
    exact(FirmDocumentRequest, await decide(r.id, 'cancel'));
    const all = await asOwner(firms.a.id, (tx) =>
      tx.notification.count({ where: { businessId: firms.a.id, entityId: r.id } }),
    );
    // One requested, three submitted, one rejected, three not-available: no more.
    expect(all).toBe(8);

    const r2 = await newRequest();
    await mine(people.primary, { requestId: r2.id });
    exact(FirmDocumentRequest, await decide(r2.id, 'accept'));
    expect(await bellsOf(r2.id, 'document-request.accepted')).toEqual(
      bells('document-request.accepted', [people.primary]),
    );
    // A client's upload that answers no request; the firm's own uploads tell nobody.
    const theirs = await mine(people.spouse, {});
    expect(await bellsOf(theirs.id, 'document.uploaded')).toEqual(
      bells('document.uploaded', c1Staff()),
    );
    const own = await firmFile({});
    expect(await bellsOf(own.id, 'document.uploaded')).toEqual([]);
    // Decisions have no email copy: only the two requests' emails, to the PRIMARY login.
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['document.requested', people.primary.email],
      ['document.requested', people.primary.email],
    ]);
  });

  it('lists open requests first for the household', async () => {
    const items = exact(
      MyDocumentRequestList,
      await call('get', '/me/document-requests', people.primary),
    ).items;
    const open = items.map((i) => ['REQUESTED', 'REJECTED'].includes(i.status));
    expect(open).toEqual([...open].sort((a, b) => Number(b) - Number(a)));
    // Client Portal Review 3 R01: a request the firm cancelled is listed too (closed, after the
    // open ones), for View Items' "Canceled or expired".
    const cancelled = await newRequest();
    exact(FirmDocumentRequest, await decide(cancelled.id, 'cancel'));
    const after = exact(
      MyDocumentRequestList,
      await call('get', '/me/document-requests', people.primary),
    ).items;
    const at = after.findIndex((i) => i.id === cancelled.id);
    expect(after[at]?.status).toBe('CANCELLED');
    expect(after.slice(at).every((i) => !['REQUESTED', 'REJECTED'].includes(i.status))).toBe(true);
  });

  it('takes no "I don\'t have this" from an archived client: 404 first, then NO_OPEN_SERVICE', async () => {
    const r = await newRequest();
    const theirs = exact(
      FirmDocumentRequest,
      await call('post', `/clients/${ids.c2}/document-requests`, people.ownerA, {
        serviceId: ids.e2,
        title: 'Their W-2',
      }),
    );
    const answer = (id: string) =>
      call('post', `/me/document-requests/${id}/not-available`, people.primary, {
        reason: 'We had none',
      });
    const setArchived = (archivedAt: Date | null) =>
      asOwner(firms.a.id, (tx) =>
        tx.client.update({ where: { id: ids.c1 }, data: { archivedAt } }),
      );
    await setArchived(new Date());
    try {
      expectError(await answer(theirs.id), 404, 'NOT_FOUND');
      expectError(await answer(r.id), 409, 'NO_OPEN_SERVICE');
    } finally {
      await setArchived(null);
    }
    expect(await requestRow(r.id)).toMatchObject({ status: 'REQUESTED', statusNote: null });
    expect((await auditOf(r.id)).map((a) => a.action)).toEqual(['document_request.created']);
    expect(exact(MyDocumentRequest, await answer(r.id)).status).toBe('NOT_AVAILABLE');
  });

  it("puts two logins' answers to one request in order when they confirm at once (the request lock; R07 keeps both)", async () => {
    const r = await newRequest();
    const ticketOf = async (who: Person, label: string) => {
      const bytes = pdf(label);
      const t = exact(
        UploadPutTicket,
        await call('post', '/me/documents/uploads', who, {
          ...facts(bytes),
          serviceId: ids.e1,
          requestId: r.id,
        }),
      );
      const key = t.url.slice('memory:'.length);
      storage.objects.set(key, bytes);
      return { who, key, uploadToken: t.uploadToken };
    };
    const tickets = [
      await ticketOf(people.primary, 'race 1'),
      await ticketOf(people.spouse, 'race 2'),
    ];
    const results = await racing(r.id, 2, () =>
      Promise.all(
        tickets.map((t) =>
          call('post', '/me/documents/uploads/confirm', t.who, { uploadToken: t.uploadToken }),
        ),
      ),
    );
    // R07: the second is a replacement, so both are taken; the lock still puts them in order,
    // so exactly one answers the open request and the other follows it.
    expect(results.map((res) => res.status)).toEqual([200, 200]);
    for (const t of tickets) expect(storage.objects.has(t.key)).toBe(true);
    const submitted = (await auditOf(r.id)).filter(
      (a) => a.action === 'document_request.submitted',
    );
    expect(submitted.map((a) => (a.metadata as { from: string }).from).sort()).toEqual([
      'REQUESTED',
      'SUBMITTED',
    ]);
    expect((await requestRow(r.id)).status).toBe('SUBMITTED');
    const saved = await asOwner(firms.a.id, (tx) =>
      tx.document.count({ where: { requestId: r.id } }),
    );
    expect(saved).toBe(2);
  });

  it('keeps a cancel and a confirm at once consistent', async () => {
    const r = await newRequest();
    const bytes = pdf('cancel race');
    const t = exact(
      UploadPutTicket,
      await call('post', '/me/documents/uploads', people.primary, {
        ...facts(bytes),
        serviceId: ids.e1,
        requestId: r.id,
      }),
    );
    const key = t.url.slice('memory:'.length);
    storage.objects.set(key, bytes);
    const [cancel, confirm] = await racing(r.id, 2, () =>
      Promise.all([
        decide(r.id, 'cancel'),
        call('post', '/me/documents/uploads/confirm', people.primary, {
          uploadToken: t.uploadToken,
        }),
      ]),
    );
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((await requestRow(r.id)).status).toBe('CANCELLED');
    const actions = (await auditOf(r.id)).map((a) => a.action);
    const saved = await asOwner(firms.a.id, (tx) =>
      tx.document.count({ where: { requestId: r.id } }),
    );
    if (confirm.status === 200) {
      // The upload came first: saved and SUBMITTED, then cancelled.
      expect(actions).toEqual([
        'document_request.created',
        'document_request.submitted',
        'document_request.cancelled',
      ]);
      expect([saved, storage.objects.has(key)]).toEqual([1, true]);
    } else {
      expectError(confirm, 409, 'REQUEST_CLOSED');
      expect(actions).toEqual(['document_request.created', 'document_request.cancelled']);
      expect([saved, storage.objects.has(key)]).toEqual([0, false]);
    }
  });
});

describe('scan results (q22, q24)', () => {
  it('puts a request back to REQUESTED when its newest file ends INFECTED or FAILED', async () => {
    const r = await newRequest();
    const first = await scanned(() => mine(people.primary, { requestId: r.id }));
    expect(await scan(first.id, 'THREATS_FOUND')).toBe('INFECTED');
    expect(await requestRow(r.id)).toMatchObject({ status: 'REQUESTED' });
    expectError(await decide(r.id, 'accept'), 409, 'NOTHING_SUBMITTED');
    const reopened = (await auditOf(r.id)).find((a) => a.action === 'document_request.reopened');
    expect(reopened?.metadata).toEqual({
      clientId: ids.c1,
      documentId: first.id,
      scanStatus: 'INFECTED',
    });
    const targets = exact(
      UploadTargets,
      await call('get', '/me/documents/upload-targets', people.authorized),
    );
    expect(targets.tax[0]?.openRequests.map((o) => o.id)).toContain(r.id);
    // A result is set once.
    expect(await scan(first.id, 'NO_THREATS_FOUND')).toBe('IGNORED');

    // An older file's result never reopens a request a newer file answers.
    const second = await scanned(() => mine(people.primary, { requestId: r.id }));
    exact(FirmDocumentRequest, await decide(r.id, 'reject'));
    const third = await scanned(() => mine(people.primary, { requestId: r.id }));
    expect(await scan(second.id, 'UNSUPPORTED', ['EXTRACTED_FILE_COUNT_LIMIT_EXCEEDED'])).toBe(
      'FAILED',
    );
    expect((await requestRow(r.id)).status).toBe('SUBMITTED');
    expect(await scan(third.id, 'UNSUPPORTED', ['PASSWORD_PROTECTED'])).toBe('UNSCANNED');
    exact(FirmDocumentRequest, await decide(r.id, 'accept'));
  });

  it('reopens only a SUBMITTED request: cancelled, missing and "I don\'t have this" stay', async () => {
    const [cancelled, missing, none] = [await newRequest(), await newRequest(), await newRequest()];
    const files = await scanned(async () => [
      await mine(people.primary, { requestId: cancelled.id }),
      await mine(people.primary, { requestId: missing.id }),
      await mine(people.primary, { requestId: none.id }),
    ]);
    exact(FirmDocumentRequest, await decide(cancelled.id, 'cancel'));
    exact(FirmDocumentRequest, await decide(missing.id, 'reject'));
    exact(FirmDocumentRequest, await decide(none.id, 'reject'));
    exact(
      MyDocumentRequest,
      await call('post', `/me/document-requests/${none.id}/not-available`, people.primary, {
        reason: 'We had none',
      }),
    );
    for (const file of files) expect(await scan(file.id, 'THREATS_FOUND')).toBe('INFECTED');
    expect(await requestRow(cancelled.id)).toMatchObject({ status: 'CANCELLED' });
    expect(await requestRow(missing.id)).toMatchObject({
      status: 'REJECTED',
      statusNote: 'Pages are missing',
    });
    expect(await requestRow(none.id)).toMatchObject({
      status: 'NOT_AVAILABLE',
      statusNote: 'We had none',
    });
    for (const r of [cancelled, missing, none]) {
      const actions = (await auditOf(r.id)).map((a) => a.action);
      expect(actions).not.toContain('document_request.reopened');
    }
  });

  it('answers UNKNOWN (for redelivery) to a result that comes before the confirm, then records it', async () => {
    const r = await newRequest();
    const bytes = pdf('early result');
    const t = await scanned(async () =>
      exact(
        UploadPutTicket,
        await call('post', '/me/documents/uploads', people.primary, {
          ...facts(bytes),
          serviceId: ids.e1,
          requestId: r.id,
        }),
      ),
    );
    const key = t.url.slice('memory:'.length);
    storage.objects.set(key, bytes);
    expect(await scans.recordScanResult({ key, status: 'NO_THREATS_FOUND' })).toBe('UNKNOWN');
    const doc = await scanned(async () =>
      exact(
        MyDocument,
        await call('post', '/me/documents/uploads/confirm', people.primary, {
          uploadToken: t.uploadToken,
        }),
      ),
    );
    expect(doc.status).toBe('CHECKING');
    expectError(await decide(r.id, 'accept'), 409, 'SCAN_PENDING');
    // The redelivered message.
    expect(await scans.recordScanResult({ key, status: 'NO_THREATS_FOUND' })).toBe('CLEAN');
    exact(FirmDocumentRequest, await decide(r.id, 'accept'));
  });

  it('ignores a result for an upload the confirm refused; one never confirmed stays UNKNOWN', async () => {
    const ticketOf = async (label: string) => {
      const t = exact(
        UploadPutTicket,
        await call('post', '/me/documents/uploads', people.primary, {
          ...facts(pdf(label)),
          serviceId: ids.e1,
        }),
      );
      return { key: t.url.slice('memory:'.length), uploadToken: t.uploadToken };
    };
    const refused = await ticketOf('refused');
    storage.objects.set(refused.key, pdf('another file'));
    expectError(
      await call('post', '/me/documents/uploads/confirm', people.primary, {
        uploadToken: refused.uploadToken,
      }),
      409,
      'UPLOAD_MISMATCH',
    );
    const audits = () =>
      asOwner(firms.a.id, (tx) => tx.auditLog.count({ where: { businessId: firms.a.id } }));
    const before = await audits();
    expect(await scans.recordScanResult({ key: refused.key, status: 'THREATS_FOUND' })).toBe(
      'IGNORED',
    );
    // A clean result for a refused key is IGNORED too: no document is ever saved for it.
    expect(await scans.recordScanResult({ key: refused.key, status: 'NO_THREATS_FOUND' })).toBe(
      'IGNORED',
    );
    const saved = await asOwner(firms.a.id, (tx) =>
      tx.document.count({ where: { s3Key: refused.key } }),
    );
    expect([saved, await audits()]).toEqual([0, before]);
    // Firm A's refusal never answers for firm B's prefix.
    const elsewhere = refused.key.replace(firms.a.id, firms.b.id);
    expect(await scans.recordScanResult({ key: elsewhere, status: 'THREATS_FOUND' })).toBe(
      'UNKNOWN',
    );
    const never = await ticketOf('never confirmed');
    storage.objects.set(never.key, pdf('never confirmed'));
    expect(await scans.recordScanResult({ key: never.key, status: 'NO_THREATS_FOUND' })).toBe(
      'UNKNOWN',
    );
  });

  it('tells the PRIMARY login of a shared firm file once it is CLEAN, never of an internal or blocked one', async () => {
    outbox.length = 0;
    const shared = { shareWithClient: true };
    const primaryOnly = bells('document.shared', [people.primary]);
    // SCAN_MODE=local: CLEAN at confirm, so the confirm tells the client; a late result is
    // IGNORED and tells nobody again.
    const local = await firmFile(shared);
    expect(await bellsOf(local.id, 'document.shared')).toEqual(primaryOnly);
    expect(await scan(local.id, 'NO_THREATS_FOUND')).toBe('IGNORED');
    expect(await bellsOf(local.id, 'document.shared')).toEqual(primaryOnly);
    // GuardDuty: nothing while the file is checked, then exactly one bell when it is CLEAN
    // (q24's UNSCANNED is CLEAN too); a repeated result adds none.
    const [waiting, locked, infected, failed] = await scanned(async () => [
      await firmFile(shared),
      await firmFile(shared),
      await firmFile(shared),
      await firmFile(shared),
    ]);
    expect(await bellsOf(waiting.id, 'document.shared')).toEqual([]);
    expect(await scan(waiting.id, 'NO_THREATS_FOUND')).toBe('CLEAN');
    expect(await bellsOf(waiting.id, 'document.shared')).toEqual(primaryOnly);
    expect(await scan(waiting.id, 'NO_THREATS_FOUND')).toBe('IGNORED');
    expect(await bellsOf(waiting.id, 'document.shared')).toEqual(primaryOnly);
    expect(await scan(locked.id, 'UNSUPPORTED', ['PASSWORD_PROTECTED'])).toBe('UNSCANNED');
    expect(await bellsOf(locked.id, 'document.shared')).toEqual(primaryOnly);
    expect(await scan(infected.id, 'THREATS_FOUND')).toBe('INFECTED');
    expect(await scan(failed.id, 'ACCESS_DENIED')).toBe('PENDING');
    // INTERNAL files and the client's own uploads never tell the client, in either mode.
    const internal = await firmFile({});
    const [internalScanned, theirs] = await scanned(async () => [
      await firmFile({}),
      await mine(people.primary, {}),
    ]);
    expect(await scan(internalScanned.id, 'NO_THREATS_FOUND')).toBe('CLEAN');
    expect(await scan(theirs.id, 'NO_THREATS_FOUND')).toBe('CLEAN');
    for (const d of [infected, failed, internal, internalScanned, theirs]) {
      expect(await bellsOf(d.id, 'document.shared')).toEqual([]);
    }
    // Client Portal Review 3 R08: one email copy per file told (local, waiting, locked), to the
    // PRIMARY login's own email, never naming the file; none for the rest.
    expect(outbox.map((m) => [m.template, m.to])).toEqual([
      ['document.shared', people.primary.email],
      ['document.shared', people.primary.email],
      ['document.shared', people.primary.email],
    ]);
    expect(JSON.stringify(outbox)).not.toContain('W-2_2025');
    // Its own data (the lead's Dec 13 review): the client's name and the link, nothing of an
    // appointment's (no Invalid Date startsAt).
    for (const m of outbox) expect(Object.keys(m.data).sort()).toEqual(['link', 'name']);
  });

  it('C2-055: a firm file made client-visible later tells the PRIMARY login: at once when clean, by its scan result while checked', async () => {
    const primaryOnly = bells('document.shared', [people.primary]);
    const show = async (id: string, clientVisible: boolean) =>
      expect(
        (await call('post', `/documents/${id}/visibility`, people.ownerA, { clientVisible }))
          .status,
      ).toBe(200);
    const clean = await firmFile({});
    expect(await bellsOf(clean.id, 'document.shared')).toEqual([]);
    await show(clean.id, true);
    expect(await bellsOf(clean.id, 'document.shared')).toEqual(primaryOnly);
    // Shown again (no change) or hidden: nobody is told again.
    await show(clean.id, true);
    await show(clean.id, false);
    expect(await bellsOf(clean.id, 'document.shared')).toEqual(primaryOnly);
    // Still being checked: the scan result tells, once.
    const waiting = await scanned(() => firmFile({}));
    await show(waiting.id, true);
    expect(await bellsOf(waiting.id, 'document.shared')).toEqual([]);
    expect(await scan(waiting.id, 'NO_THREATS_FOUND')).toBe('CLEAN');
    expect(await bellsOf(waiting.id, 'document.shared')).toEqual(primaryOnly);
  });

  it('accepts a password-protected PDF unscanned, fails other file reasons, and waits on our side', async () => {
    const { pdfFile, docx, ours, denied } = await scanned(async () => ({
      pdfFile: await mine(people.primary, {}),
      docx: await mine(
        people.primary,
        { fileName: 'Lease.docx', contentType: DOCX },
        office('docx'),
      ),
      ours: await mine(people.primary, {}),
      denied: await mine(people.primary, {}),
    }));
    expect(await scan(pdfFile.id, 'UNSUPPORTED', ['PASSWORD_PROTECTED'])).toBe('UNSCANNED');
    expect(
      exact(MyDocument, await call('get', `/me/documents/${pdfFile.id}`, people.primary)).status,
    ).toBe('READY');
    const entry = (await auditOf(pdfFile.id)).find((a) => a.action === 'document.scanned');
    expect(entry?.metadata).toEqual({
      clientId: ids.c1,
      scanStatus: 'CLEAN',
      result: 'UNSUPPORTED',
      reasons: ['PASSWORD_PROTECTED'],
      unscanned: true,
    });
    expect(await scan(docx.id, 'UNSUPPORTED', ['PASSWORD_PROTECTED'])).toBe('FAILED');
    expect(await scan(ours.id, 'UNSUPPORTED', ['UNSUPPORTED_STORAGE_CLASS'])).toBe('PENDING');
    expect(await scan(denied.id, 'ACCESS_DENIED')).toBe('PENDING');
    expect(await scan(denied.id, 'FAILED')).toBe('PENDING');
    const pending = await asOwner(firms.a.id, (tx) =>
      tx.document.findMany({
        where: { id: { in: [ours.id, denied.id] } },
        select: { scanStatus: true },
      }),
    );
    expect(pending.map((d) => d.scanStatus)).toEqual(['PENDING', 'PENDING']);
    // Found by the key in its own firm only: firm B's prefix with firm A's object has no
    // document there (UNKNOWN, firm A's file untouched); a key outside the prefixes is IGNORED.
    const key = await keyOf(ours.id);
    const elsewhere = key.replace(firms.a.id, firms.b.id);
    expect(await scans.recordScanResult({ key: elsewhere, status: 'THREATS_FOUND' })).toBe(
      'UNKNOWN',
    );
    const ignored = ['not-a-key', `${key}/x`, key.replace('/documents/', '/other/')];
    for (const k of ignored) {
      expect(await scans.recordScanResult({ key: k, status: 'THREATS_FOUND' })).toBe('IGNORED');
    }
    const untouched = await asOwner(firms.a.id, (tx) =>
      tx.document.findUniqueOrThrow({ where: { id: ours.id }, select: { scanStatus: true } }),
    );
    expect(untouched.scanStatus).toBe('PENDING');
  });
});

describe('Tax Returns Review 2 (TR-2): a request made from a tax return', () => {
  it('names the return and its year; the file that answers it takes the year', async () => {
    const [ours, theirs] = await asOwner(firms.a.id, async (tx) => {
      const made = (clientId: string, engagementId: string | null) =>
        tx.taxReturn
          .create({
            data: {
              businessId: firms.a.id,
              clientId,
              engagementId,
              taxYear: 2024,
              filingType: 'INDIVIDUAL',
            },
          })
          .then((r) => r.id);
      return [await made(ids.c1, ids.e1), await made(ids.c2, null)] as const;
    });
    const ask = (body: Record<string, unknown>) =>
      call('post', `/clients/${ids.c1}/document-requests`, people.ownerA, {
        serviceId: ids.e1,
        title: 'W-2 for the return (fake)',
        ...body,
      });
    // Another client's return, or none: 404, before the service's 409.
    expectError(await ask({ taxReturnId: theirs }), 404, 'NOT_FOUND');
    expectError(await ask({ taxReturnId: randomUUID(), serviceId: ids.e1p }), 404, 'NOT_FOUND');
    // The year is the return's, never sent.
    expectError(await ask({ taxReturnId: ours, taxYear: 2023 }), 400, 'VALIDATION_FAILED');
    const r = await newRequest({ taxReturnId: ours });
    expect(await requestRow(r.id)).toMatchObject({ taxReturnId: ours, taxYear: 2024 });
    // F10b: the firm and the portal see the year and the return.
    expect([r.taxYear, r.taxReturn]).toEqual([2024, { id: ours, label: '2024 Tax Return' }]);
    const portalView = (
      (await call('get', '/me/document-requests', people.primary)).body as {
        items: { id: string; taxYear?: number | null; taxReturn?: unknown }[];
      }
    ).items.find((i) => i.id === r.id);
    expect(portalView).toMatchObject({
      taxYear: 2024,
      taxReturn: { id: ours, label: '2024 Tax Return' },
    });
    const created = (await auditOf(r.id)).find((a) => a.action === 'document_request.created');
    expect(created?.metadata).toMatchObject({ taxReturnId: ours });
    // The client's file takes the return's 2024, not the service's 2025 or the year it named.
    const doc = await mine(people.primary, { requestId: r.id, taxYear: 2025 });
    expect([doc.requestId, doc.taxYear]).toEqual([r.id, 2024]);
    // A request made anywhere else names neither.
    const plain = await newRequest();
    expect(await requestRow(plain.id)).toMatchObject({ taxReturnId: null, taxYear: null });
  });
});

describe('a portal upload to a Bookkeeping service (Bookkeeping Review 2, A01)', () => {
  it("shows in that client's Bookkeeping Activity as the client's, with no staff author", async () => {
    const businessId = firms.a.id;
    // A Bookkeeping service of its own, so the other tests' lists stay as they are.
    const books = await asOwner(businessId, async (tx) => {
      const { serviceId } = await tx.engagement.findUniqueOrThrow({ where: { id: ids.e1b } });
      const data = { businessId, clientId: ids.c1, serviceId, title: 'R60 books (fake)' };
      const e = await tx.engagement.create({ data: { ...data, status: 'ACTIVE' } });
      await tx.bookkeepingProfile.create({ data: { businessId, engagementId: e.id } });
      return e.id;
    });
    const doc = await mine(people.primary, {
      serviceId: books,
      fileName: 'Fake client bank statement.pdf',
    });
    const feed = await asOwner(businessId, (tx) =>
      tx.bookkeepingActivity.findMany({
        where: { businessId, engagementId: books },
        select: { kind: true, summary: true, actorUserId: true, details: true },
      }),
    );
    try {
      expect(feed).toEqual([
        {
          kind: 'OTHER',
          summary: 'The client uploaded Fake client bank statement.pdf',
          actorUserId: null,
          details: { documentId: doc.id },
        },
      ]);
    } finally {
      // Closed again, so no other test lists it among the client's open services.
      await asOwner(businessId, (tx) =>
        tx.engagement.update({
          where: { id: books },
          data: { status: 'COMPLETED', completedAt: new Date() },
        }),
      );
    }
  });
});

describe('a document request of a Bookkeeping service and its automatic status', () => {
  it('follows the upload, a file that fails its scan, and the cancel', async () => {
    const businessId = firms.a.id;
    const books = await asOwner(businessId, async (tx) => {
      const { serviceId } = await tx.engagement.findUniqueOrThrow({ where: { id: ids.e1b } });
      const data = { businessId, clientId: ids.c1, serviceId, title: 'Status books (fake)' };
      const e = await tx.engagement.create({ data: { ...data, status: 'ACTIVE' } });
      await tx.bookkeepingProfile.create({ data: { businessId, engagementId: e.id } });
      return e.id;
    });
    const status = async () =>
      (
        await asOwner(businessId, (tx) =>
          tx.bookkeepingProfile.findFirstOrThrow({ where: { businessId, engagementId: books } }),
        )
      ).status;
    try {
      const r = await newRequest({ serviceId: books });
      expect(await status()).toBe('MISSING_DOCUMENTS');
      const doc = await scanned(() => mine(people.primary, { serviceId: books, requestId: r.id }));
      expect(await status()).toBe('NOT_STARTED');
      expect(await scan(doc.id, 'THREATS_FOUND')).toBe('INFECTED');
      expect(await status()).toBe('MISSING_DOCUMENTS');
      exact(FirmDocumentRequest, await decide(r.id, 'cancel'));
      expect(await status()).toBe('NOT_STARTED');
    } finally {
      await asOwner(businessId, (tx) =>
        tx.engagement.update({
          where: { id: books },
          data: { status: 'COMPLETED', completedAt: new Date() },
        }),
      );
    }
  });
});

describe('CP-5d: a custom document tab (Client Portal Review One)', () => {
  it('keeps the tab on a file uploaded through it, lists only its files, and keeps them once archived', async () => {
    const businessId = firms.a.id;
    // Custom tabs show only in a business portal (guide 9.3).
    await asOwner(businessId, (tx) =>
      tx.client.update({ where: { id: ids.c1 }, data: { accountType: 'BUSINESS' } }),
    );
    try {
      const made = await call('post', '/settings/portal-tabs/custom', people.ownerA, {
        label: 'Fake receipts',
        module: 'DOCUMENTS',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const tab = PortalCustomTab.parse(made.body);
      const through = await mine(people.primary, {
        portalTabId: tab.id,
        fileName: 'Fake receipt.pdf',
      });
      const plain = await mine(people.primary, { fileName: 'Fake statement.pdf' });
      const tabOf = async (id: string) =>
        (
          await asOwner(businessId, (tx) =>
            tx.document.findUniqueOrThrow({ where: { id }, select: { portalTabId: true } }),
          )
        ).portalTabId;
      expect([await tabOf(through.id), await tabOf(plain.id)]).toEqual([tab.id, null]);
      const tabList = (who: Person) => call('get', `/me/documents?portalTabId=${tab.id}`, who);
      expect(exact(MyDocumentList, await tabList(people.primary)).items.map((d) => d.id)).toEqual([
        through.id,
      ]);
      // The tab is the client's: the household's other logins see it too.
      expect(exact(MyDocumentList, await tabList(people.spouse)).items.map((d) => d.id)).toEqual([
        through.id,
      ]);
      // My Uploads keeps every file the client sent, through a tab or not.
      const all = exact(MyDocumentList, await call('get', '/me/documents', people.primary));
      expect(all.items.map((d) => d.id)).toEqual(expect.arrayContaining([through.id, plain.id]));
      // A client of the firm with a Personal portal never sees it, by list or by upload.
      expectError(await tabList(people.other), 404, 'NOT_FOUND');
      expectError(
        (await upload(people.other, { serviceId: ids.e2, portalTabId: tab.id })).res,
        404,
        'NOT_FOUND',
      );
      // Archived: gone by id; the file stays with its client and keeps the tab.
      exact(
        PortalCustomTabList,
        await call('post', `/settings/portal-tabs/custom/${tab.id}/archive`, people.ownerA, {}),
      );
      expectError(await tabList(people.primary), 404, 'NOT_FOUND');
      expectError(
        (await upload(people.primary, { serviceId: ids.e1, portalTabId: tab.id })).res,
        404,
        'NOT_FOUND',
      );
      expect(await tabOf(through.id)).toBe(tab.id);
      const after = exact(MyDocumentList, await call('get', '/me/documents', people.primary));
      expect(after.items.map((d) => d.id)).toContain(through.id);
    } finally {
      // A Personal portal again, as the other tests expect.
      await asOwner(businessId, (tx) =>
        tx.client.update({ where: { id: ids.c1 }, data: { accountType: 'INDIVIDUAL' } }),
      );
    }
  });
});
