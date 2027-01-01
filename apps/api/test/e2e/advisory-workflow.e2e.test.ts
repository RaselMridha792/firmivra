// Business Advisory Review 3 BA-07 (Acceptance review): one client's whole workflow through the
// API, as staff and the client do it: the portal invitation, Add Advisory Client with a package,
// a document request and the client's file answering it (the receipt), the plan sent for
// approval and approved, a revised plan and its fresh approval, the PDF of each version, then the
// service's closeout. Another firm reaches none of it. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AdvisoryClientDetail,
  AdvisoryDeliverables,
  AdvisoryPlanDetail,
  AdvisoryWorkstream,
  AdvisoryWorkstreamEngagement,
  DownloadLink,
  FirmDocument,
  FirmDocumentRequest,
  MyAdvisory,
  MyAdvisoryPlan,
  MyDocument,
  MyDocumentRequestList,
  UploadTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';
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
const outbox: NotifyMessage[] = [];

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string, pool: 'STAFF' | 'CLIENT') => ({
  id: randomUUID(),
  email: `ba07-${key}-${run}@ba07.test`,
  name: `Fake BA07 ${key}`,
  pool,
});
const people = {
  ownerA: person('owner-a', 'STAFF'),
  ownerB: person('owner-b', 'STAFF'),
  client: person('client', 'CLIENT'),
  clientB: person('client-b', 'CLIENT'),
};
type Person = (typeof people)[keyof typeof people];
type Firm = 'a' | 'b';
const firms = {} as Record<Firm, { id: string; slug: string }>;
const ids = {} as Record<'client' | 'clientB' | 'service' | 'package', string>;

let app: INestApplication;
let portalOrigin = '';
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.51.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.7`;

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
const inFirm = <T>(f: Firm, work: Parameters<typeof runInScope<T>>[2]) =>
  asOwner(firms[f].id, work);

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
  f: Firm = 'a',
): Promise<Response> {
  const portal = path.startsWith('/me');
  const req = request(app.getHttpServer())
    [method](portal ? `/api/v1/portal/${firms[f].slug}${path}` : `/api/v1/business${path}`)
    .set('authorization', `Bearer ${await tokenFor(who)}`)
    .set('x-forwarded-for', viewer());
  if (!portal) req.set('x-business-id', firms[f].id);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

/** Fetches a PDF link and answers the text of the stored file. */
const pdfOf = async (res: Response) => {
  const link = DownloadLink.parse(ok(res));
  const key = new URL(link.url).pathname.slice(1);
  const bytes = reports.get(key);
  expect(bytes, key).toBeDefined();
  expect(Buffer.from(bytes!).subarray(0, 5).toString()).toBe('%PDF-');
  return (await pdfPages(bytes!)).join(' ');
};

beforeAll(async () => {
  await asOwner(null, async (tx) => {
    for (const { id, pool, email, name } of Object.values(people))
      await tx.user.create({ data: { id, cognitoSub: id, pool, email, name } });
    for (const key of ['a', 'b'] as const) {
      const slug = `ba07-${key}-${run}`;
      const row = await tx.business.create({
        data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
        select: { id: true },
      });
      firms[key] = { id: row.id, slug };
    }
  });
  for (const [f, userId] of [
    ['a', people.ownerA.id],
    ['b', people.ownerB.id],
  ] as const)
    await inFirm(f, (tx) =>
      tx.membership.create({
        data: { businessId: firms[f].id, userId, role: 'OWNER', status: 'ACTIVE' },
      }),
    );
  await inFirm('a', async (tx) => {
    const businessId = firms.a.id;
    ids.client = (
      await tx.client.create({
        data: { businessId, displayName: 'Morgan Launch (fake)', email: people.client.email },
        select: { id: true },
      })
    ).id;
    await tx.clientProfile.create({
      data: { clientId: ids.client, businessId, businessName: 'Launch Bakery (fake)' },
    });
    ids.service = (
      await tx.service.create({
        data: {
          businessId,
          kind: 'BUSINESS_DEVELOPMENT',
          name: `Business Planning ${run}`,
          status: 'ACTIVE',
        },
        select: { id: true },
      })
    ).id;
    const pack = await tx.servicePackage.create({
      data: {
        businessId,
        name: `Launch Package ${run}`,
        shortDescription: 'Fake package',
        status: 'ACTIVE',
        packagePriceCents: 50_000,
      },
      select: { id: true },
    });
    ids.package = pack.id;
    await tx.servicePackageItem.create({
      data: { businessId, packageId: pack.id, serviceId: ids.service },
    });
  });
  await inFirm('b', async (tx) => {
    ids.clientB = (
      await tx.client.create({
        data: { businessId: firms.b.id, displayName: 'Other Firm Client (fake)' },
        select: { id: true },
      })
    ).id;
    await tx.clientAccount.create({
      data: {
        businessId: firms.b.id,
        userId: people.clientB.id,
        clientId: ids.clientB,
        email: people.clientB.email,
        portalRole: 'PRIMARY',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        phoneVerifiedAt: new Date(),
      },
    });
  });

  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  portalOrigin = new URL(env.PORTAL_BASE_URL).origin;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(DOCUMENT_STORAGE)
    .useValue(storage)
    .overrideProvider(DOCUMENTS_CONFIG)
    .useValue(config)
    .overrideProvider(REPORT_FILES)
    .useValue(reportFiles)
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
});

afterAll(async () => {
  await app.close();
});

describe('BA-07: one client workflow, invitation to closeout', () => {
  const s = {} as {
    advisoryClientId: string;
    workstreamId: string;
    engagementId: string;
    requestId: string;
    planId: string;
  };
  const detail = async () =>
    AdvisoryPlanDetail.parse(ok(await call('get', `/advisory/plans/${s.planId}`, people.ownerA)));
  const setStatus = async (status: string) =>
    call('post', `/advisory/plans/${s.planId}/status`, people.ownerA, {
      status,
      etag: (await detail()).etag,
    });
  /** BP-14: a revision says what changed since the version the client has. */
  const askApproval = async () => {
    const d = await detail();
    return call('post', `/advisory/plans/${s.planId}/request-approval`, people.ownerA, {
      etag: d.etag,
      ...(d.sentAt ? { revisionSummary: 'What changed (fake)' } : {}),
    });
  };

  it('1. invites the client to the portal; the client opens it and signs in', async () => {
    ok(
      await call('post', `/clients/${ids.client}/portal-invitation`, people.ownerA, {
        confirm: true,
      }),
      201,
    );
    const mail = [...outbox].reverse().find((m) => m.to === people.client.email);
    expect(mail?.template).toBe('client.portal-invitation');
    const token = (mail?.data as { link: string }).link.split('#token=')[1]!;
    const opened = await request(app.getHttpServer())
      .post(`/api/v1/portal/${firms.a.slug}/invitation`)
      .set('x-forwarded-for', viewer())
      .set('origin', portalOrigin)
      .send({ token });
    expect(opened.status, JSON.stringify(opened.body)).toBe(200);
    // The sign-up from the invitation (its own flow, tested there) gives the client a login.
    await inFirm('a', (tx) =>
      tx.clientAccount.create({
        data: {
          businessId: firms.a.id,
          userId: people.client.id,
          clientId: ids.client,
          email: people.client.email,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          phoneVerifiedAt: new Date(),
        },
      }),
    );
    const access = ok(await call('get', `/clients/${ids.client}/portal-access`, people.ownerA)) as {
      invitation: { state: string } | null;
    };
    expect(access.invitation?.state).toBe('ACCEPTED');
  });

  it('2. adds the client to the program with a package, and the service gets under way', async () => {
    const added = AdvisoryClientDetail.parse(
      ok(
        await call('post', '/advisory/clients', people.ownerA, {
          clientId: ids.client,
          primaryServiceId: ids.service,
          packageName: `Launch Package ${run}`,
          advisorUserId: people.ownerA.id,
        }),
        201,
      ),
    );
    s.advisoryClientId = added.id;
    const primary = added.workstreams.find((w) => w.role === 'PRIMARY')!;
    expect(primary).toMatchObject({ packageName: `Launch Package ${run}` });
    s.workstreamId = primary.id;
    const started = AdvisoryWorkstream.parse(
      ok(
        await call(
          'patch',
          `/advisory/clients/${s.advisoryClientId}/workstreams/${s.workstreamId}`,
          people.ownerA,
          { status: 'IN_PROGRESS', startedOn: day(0) },
        ),
      ),
    );
    expect(started.status).toBe('IN_PROGRESS');
    const engagement = AdvisoryWorkstreamEngagement.parse(
      ok(
        await call(
          'post',
          `/advisory/clients/${s.advisoryClientId}/workstreams/${s.workstreamId}/engagement`,
          people.ownerA,
          {},
        ),
      ),
    );
    s.engagementId = engagement.engagementId;
  });

  it('3. requests a document; the client answers it in the portal and the firm accepts the receipt', async () => {
    const req = FirmDocumentRequest.parse(
      ok(
        await call('post', `/clients/${ids.client}/document-requests`, people.ownerA, {
          serviceId: s.engagementId,
          title: 'Last year’s profit and loss statement (fake)',
          dueOn: day(14),
        }),
      ),
    );
    s.requestId = req.id;
    const open = MyDocumentRequestList.parse(
      ok(await call('get', '/me/document-requests', people.client)),
    );
    expect(open.items.map((r) => r.id)).toContain(s.requestId);

    const bytes = pdf('profit and loss (fake)');
    const start = await call('post', '/me/documents/uploads', people.client, {
      fileName: 'profit-and-loss.pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      serviceId: s.engagementId,
      requestId: s.requestId,
    });
    const ticket = UploadTicket.parse(ok(start));
    expect(ticketKey(ticket)).toContain(firms.a.id);
    storage.uploads.send(ticket, bytes);
    const doc = MyDocument.parse(
      ok(
        await call('post', '/me/documents/uploads/confirm', people.client, {
          uploadToken: ticket.uploadToken,
        }),
      ),
    );
    expect(doc.requestId).toBe(s.requestId);

    ok(await call('post', `/document-requests/${s.requestId}/accept`, people.ownerA, {}));
    const firmSide = ok(
      await call('get', `/clients/${ids.client}/document-requests`, people.ownerA),
    ) as { items: { id: string; status: string }[] };
    expect(firmSide.items.find((r) => r.id === s.requestId)?.status).toBe('ACCEPTED');
  });

  it('4. writes the plan and sends it for approval; the client approves version 1', async () => {
    ok(
      await call('post', `/advisory/clients/${s.advisoryClientId}/financials`, people.ownerA, {
        periodStart: `${new Date().getUTCFullYear() - 1}-01-01`,
        periodEnd: `${new Date().getUTCFullYear() - 1}-12-31`,
        revenueCents: 24_000_000,
        expensesCents: 19_000_000,
        asOf: day(0),
      }),
      201,
    );
    const plan = AdvisoryPlanDetail.parse(
      ok(
        await call('post', '/advisory/plans', people.ownerA, {
          advisoryClientId: s.advisoryClientId,
          name: `Launch Plan ${run}`,
          targetYear: new Date().getUTCFullYear() + 1,
          planType: 'growth',
          profile: { businessName: 'Launch Bakery (fake)' },
        }),
        201,
      ),
    );
    s.planId = plan.id;
    ok(
      await call('patch', `/advisory/plans/${s.planId}`, people.ownerA, {
        strategy: {
          summary: 'Open the first shop (fake).',
          areas: [{ area: 'BUSINESS_SETUP', objective: 'A shop open by spring (fake)' }],
        },
        step: 5,
        etag: plan.etag,
      }),
    );
    ok(
      await call('post', '/advisory/goals', people.ownerA, {
        advisoryClientId: s.advisoryClientId,
        planId: s.planId,
        title: 'Sign the shop lease (fake)',
        area: 'BUSINESS_SETUP',
        targetDate: day(90),
      }),
      201,
    );
    ok(await setStatus('IN_REVIEW'));
    ok(await askApproval());
    const waiting = MyAdvisoryPlan.parse(
      ok(await call('get', `/me/advisory/plans/${s.planId}`, people.client)),
    );
    expect(waiting).toMatchObject({
      version: 1,
      state: 'AWAITING_APPROVAL',
      can: { approve: true },
    });
    const approved = MyAdvisoryPlan.parse(
      ok(
        await call('post', `/me/advisory/plans/${s.planId}/approve`, people.client, {
          version: 1,
        }),
      ),
    );
    expect(approved).toMatchObject({ state: 'APPROVED', approval: { version: 1 } });
  });

  it('5. revises the plan: version 2 needs, and gets, a fresh approval', async () => {
    ok(await setStatus('DRAFT'));
    const draft = await detail();
    expect(draft.clientApproval).toBeNull();
    ok(
      await call('patch', `/advisory/plans/${s.planId}`, people.ownerA, {
        strategy: {
          summary: 'Open the first shop, then add catering (fake).',
          areas: [{ area: 'BUSINESS_SETUP', objective: 'A shop open by spring (fake)' }],
        },
        etag: draft.etag,
      }),
    );
    ok(await setStatus('IN_REVIEW'));
    ok(await askApproval());
    // The earlier version can no longer be approved: only the revision.
    const stale = await call('post', `/me/advisory/plans/${s.planId}/approve`, people.client, {
      version: 1,
    });
    expect([stale.status, codeOf(stale)]).toEqual([409, 'INVALID_STATUS']);
    const fresh = MyAdvisoryPlan.parse(
      ok(
        await call('post', `/me/advisory/plans/${s.planId}/approve`, people.client, {
          version: 2,
        }),
      ),
    );
    expect(fresh).toMatchObject({
      version: 2,
      state: 'APPROVED',
      approval: { version: 2 },
      summary: 'Open the first shop, then add catering (fake).',
    });
  });

  it('6. downloads each version as a PDF: the client’s words, the approval of exactly that version', async () => {
    const v2 = await pdfOf(
      await call('get', `/advisory/plans/${s.planId}/versions/2/pdf`, people.ownerA),
    );
    expect(v2).toContain(`Launch Plan ${run}`);
    expect(v2).toContain('Version 2');
    expect(v2).toContain('Approved by the client on');
    expect(v2).toContain('Open the first shop, then add catering (fake).');
    expect(v2).toContain('Sign the shop lease (fake)');
    const v1 = await pdfOf(
      await call('get', `/advisory/plans/${s.planId}/versions/1/pdf`, people.ownerA),
    );
    expect(v1).toContain('Open the first shop (fake).');
    // BP-10: version 1 was approved too, and a revision does not take that away.
    expect(v1).toContain('Approved by the client on');
    // The client gets the version they read, the same document.
    const mine = await pdfOf(
      await call('get', `/me/advisory/plans/${s.planId}/pdf`, people.client),
    );
    expect(mine).toContain('Version 2');
    expect(mine).toContain('Approved by the client on');
    const audited = await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { action: 'advisory_plan.downloaded', entityId: s.planId },
        select: { metadata: true },
      }),
    );
    expect(audited.map((a) => (a.metadata as { by: string }).by).sort()).toEqual([
      'CLIENT',
      'STAFF',
      'STAFF',
    ]);
    // Another firm, or a version that does not exist, reaches nothing.
    expect(
      (await call('get', `/me/advisory/plans/${s.planId}/pdf`, people.clientB, undefined, 'b'))
        .status,
    ).toBe(404);
    expect([403, 404]).toContain(
      (await call('get', `/advisory/plans/${s.planId}/versions/2/pdf`, people.ownerB)).status,
    );
    expect(
      (await call('get', `/advisory/plans/${s.planId}/versions/9/pdf`, people.ownerA)).status,
    ).toBe(404);
  });

  it('BA-11: staff-only notes, recommendations and files stay out of the portal; shared ones show under the right service', async () => {
    const make = async (path: string, body: object) =>
      ok(await call('post', path, people.ownerA, body), 201) as { id: string };
    const hiddenRec = await make('/advisory/recommendations', {
      advisoryClientId: s.advisoryClientId,
      title: 'Staff only: renegotiate the lease (fake)',
    });
    const sharedRec = await make('/advisory/recommendations', {
      advisoryClientId: s.advisoryClientId,
      title: 'Open a business savings account (fake)',
      clientVisible: true,
    });
    const hiddenTask = await make('/advisory/action-items', {
      advisoryClientId: s.advisoryClientId,
      title: 'Staff only: check the lender list (fake)',
    });
    const sharedTask = await make('/advisory/action-items', {
      advisoryClientId: s.advisoryClientId,
      title: 'Send three months of bank statements (fake)',
      assigneeKind: 'CLIENT',
      clientVisible: true,
    });
    ok(
      await call('post', `/advisory/action-items/${sharedTask.id}/notes`, people.ownerA, {
        body: 'Staff note: client may be late with this (fake)',
      }),
      201,
    );
    const upload = async (fileName: string, shareWithClient: boolean) => {
      const bytes = pdf(fileName);
      const ticket = UploadTicket.parse(
        ok(
          await call('post', `/clients/${ids.client}/documents/uploads`, people.ownerA, {
            serviceId: s.engagementId,
            shareWithClient,
            fileName,
            contentType: 'application/pdf',
            sizeBytes: bytes.length,
            sha256: sha256(bytes),
          }),
        ),
      );
      storage.uploads.send(ticket, bytes);
      return FirmDocument.parse(
        ok(
          await call('post', '/documents/uploads/confirm', people.ownerA, {
            uploadToken: ticket.uploadToken,
          }),
        ),
      );
    };
    const internal = await upload('internal-review.pdf', false);
    const shared = await upload('cash-flow-template.pdf', true);

    const portal = MyAdvisory.parse(ok(await call('get', '/me/advisory', people.client)));
    const recIds = portal.recommendations.map((r) => r.id);
    expect(recIds).toContain(sharedRec.id);
    expect(recIds).not.toContain(hiddenRec.id);
    const taskIds = portal.tasks.map((t) => t.id);
    expect(taskIds).toContain(sharedTask.id);
    expect(taskIds).not.toContain(hiddenTask.id);
    expect(portal.tasks.find((t) => t.id === sharedTask.id)?.forYou).toBe(true);
    expect(portal.files.find((d) => d.id === shared.id)).toMatchObject({
      fileName: 'cash-flow-template.pdf',
      service: `Business Planning ${run}`,
    });
    expect(portal.files.map((d) => d.id)).not.toContain(internal.id);
    // Not the client's own upload either: only what the firm shared.
    expect(portal.files.map((d) => d.fileName)).not.toContain('profit-and-loss.pdf');
    const text = JSON.stringify(portal);
    for (const secret of ['Staff only', 'Staff note', 'internal-review'])
      expect(text).not.toContain(secret);

    // Another firm's client sees none of it, and can't open the shared file.
    const other = MyAdvisory.parse(
      ok(await call('get', '/me/advisory', people.clientB, undefined, 'b')),
    );
    expect(other.enrolled).toBe(false);
    expect(JSON.stringify(other)).not.toContain(sharedRec.id);
    expect(
      (await call('get', `/me/documents/${shared.id}`, people.clientB, undefined, 'b')).status,
    ).toBe(404);
  });

  it('7. closes the service out: completed, on Services & Deliverables and in the client’s portal', async () => {
    const done = AdvisoryWorkstream.parse(
      ok(
        await call(
          'patch',
          `/advisory/clients/${s.advisoryClientId}/workstreams/${s.workstreamId}`,
          people.ownerA,
          { status: 'COMPLETED', completedOn: day(0) },
        ),
      ),
    );
    expect(done).toMatchObject({ status: 'COMPLETED', completedOn: day(0) });
    const deliverables = AdvisoryDeliverables.parse(
      ok(await call('get', `/advisory/clients/${s.advisoryClientId}/deliverables`, people.ownerA)),
    );
    expect(JSON.stringify(deliverables)).toContain('COMPLETED');
    const portal = MyAdvisory.parse(ok(await call('get', '/me/advisory', people.client)));
    expect(portal.plans.find((p) => p.id === s.planId)).toMatchObject({
      state: 'APPROVED',
      approval: { version: 2 },
    });
  });
});
