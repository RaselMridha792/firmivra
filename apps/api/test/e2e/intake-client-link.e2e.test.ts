// Intake Forms Review 3, R2-19b/21: a client's request email carries a no-login secure link
// ("Fill Out This Form") next to "Complete in My Client Portal". The link is the leads' secure
// link (/portal/{slug}/intake-link..., contract: packages/types/src/intake/link.ts), issued for
// each email of a client's form sent by email: only its hash is kept, it expires with the form (or
// sooner), a newer email replaces it (only once that email went), Turn off secure link ends it, and
// so do the submit, completion, archiving and any change to the client's portal logins. It opens
// only that form of that client, as the client's oldest active primary login (the one the email
// with the link went to), only while the client can still act on it (opening submits nothing);
// saving, files (into that client's documents, in the form's slots) and submitting are the
// client's own actions. The link never signs: a form that needs a signature is signed in the
// portal. Synthetic data only.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AppointmentRecord,
  AssignedFormRecord,
  INTAKE_FORMS,
  IntakeAgreementBlock,
  type IntakeFormDefinition,
  IntakeUpload,
  intakeStepFields,
  LinkIntake,
  MyIntake,
  SendIntakeFormResult,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { LOCAL_PASSWORD } from '../../src/auth/identity/local-identity.provider.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { FIRMIVRA_BRANDING } from '../../src/notify/branding.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';
import {
  INTAKE_PORTAL_ACTION,
  INTAKE_SECURE_LINK_ACTION,
  render,
  type RenderedEmail,
} from '../../src/notify/templates.js';
import { IntakeScheduleJobs } from '../../src/intake-workspace/intake-schedule.jobs.js';
import { DOCUMENTS_CONFIG } from '../../src/storage/config.js';
import {
  DOCUMENT_STORAGE,
  type DocumentStorage,
  type FileFacts,
} from '../../src/storage/document-storage.js';
import { signatureFor } from '../intake-signing.js';
import { MemoryUploads } from '../memory-uploads.js';
import { pdf, sha256 } from '../office-files.js';

/** Storage in memory: `put(ticket, bytes)` is the browser's PUT. */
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
    return Promise.resolve(`memory:${file.key}?download`);
  }
  put(ticket: { url: string }, bytes: Buffer) {
    this.objects.set(ticket.url.slice('memory:'.length), bytes);
  }
}
const storage = new MemoryStorage();

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const outbox: NotifyMessage[] = [];
/** The mail service refuses while set (a failed send). */
let failMail = false;
const MIN = 60_000;
const person = (key: string) => ({ id: randomUUID(), email: `r3cl-${key}-${run}@r3cl.test` });
const staff = {
  ownerA: person('owner-a'),
  supportA: person('support-a'),
  ownerB: person('owner-b'),
};
/**
 * Each client has its own ACTIVE PRIMARY portal login (the email's recipient), except `nologin`
 * (none); `pair` has a second, newer one (`pairNewer`).
 */
const CLIENTS = [
  'flow',
  'rotate',
  'expire',
  'archived',
  'portal',
  'locked',
  'nologin',
  'deact',
  'turnoff',
  'mover',
  'pair',
  'remind',
  'failsend',
  'sign',
  // Appointments Review 4 (R10): the service's client agreement turned off.
  'off',
  'offportal',
  'offlegal',
] as const;
type ClientKey = (typeof CLIENTS)[number];
const logins = Object.fromEntries(CLIENTS.map((k) => [k, person(`login-${k}`)])) as Record<
  ClientKey,
  { id: string; email: string }
>;
const pairNewer = person('login-pair-newer');
const leadEmail = `r3cl-lead-${run}@lead.test`;
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
const ids = {} as Record<string, string>;
let app: INestApplication;
let portalOrigin = '';
const tokens = new Map<string, string>();
let viewers = 0;
/** A new viewer on its own /24 network (opening a link is limited per network). */
const viewer = () => `198.${51 + Math.floor(++viewers / 250)}.${viewers % 250}.7`;
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};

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
const inFirmA = <T>(work: Parameters<typeof runInScope<T>>[2]) =>
  asOwner({ kind: 'business', businessId: firms.a.id }, work);

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .set('x-forwarded-for', `${viewer()}, 10.0.0.5`)
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

/** A member on the firm's API (firm A's owner unless said). */
async function firmCall(
  method: 'get' | 'post',
  path: string,
  body?: object,
  who: { email: string } = staff.ownerA,
  firm: 'a' | 'b' = 'a',
) {
  const token = await tokenFor(who.email);
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', firms[firm].id)
    .set('x-forwarded-for', `${viewer()}, 10.0.0.5`)
    .set('authorization', `Bearer ${token}`);
  return body ? req.send(body) : req;
}

/**
 * A browser on one firm's link page: its own IP, its cookie jar and the portal's origin (and its
 * User-Agent when given).
 */
function visitor(slug: string, userAgent?: string) {
  const ip = viewer();
  const jar = new Map<string, string>();
  const keep = (res: Response) => {
    const raw = res.headers['set-cookie'] as unknown;
    for (const c of Array.isArray(raw) ? (raw as string[]) : []) {
      const [pair] = c.split(';');
      const at = pair!.indexOf('=');
      const name = pair!.slice(0, at);
      if (name.startsWith('fv_il_')) jar.set(name, pair!.slice(at + 1));
    }
    return res;
  };
  const send = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object) => {
    let req = request(app.getHttpServer())
      [method](`/api/v1/portal/${slug}/intake-link${path}`)
      .set('x-forwarded-for', `${ip}, 10.0.0.5`)
      .set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    if (userAgent) req = req.set('user-agent', userAgent);
    if (method !== 'get') req = req.set('origin', portalOrigin);
    return (body ? req.send(body) : req).then(keep);
  };
  return {
    ip,
    get: (path = '') => send('get', path),
    post: (path: string, body: object) => send('post', path, body),
    put: (path: string, body: object) => send('put', path, body),
    del: (path: string) => send('delete', path),
  };
}
type Visitor = ReturnType<typeof visitor>;

/** The Tax Planning form with one required upload field on its goals step. */
const SLOT = 'supportingDocuments';
const FORM: IntakeFormDefinition = (() => {
  const form = structuredClone(INTAKE_FORMS.TAX_PLANNING!);
  form.steps
    .find((s) => s.key === 'goals')!
    .sections[0]!.fields.push({
      key: SLOT,
      label: 'Supporting documents',
      required: true,
      type: 'upload',
      notAvailable: false,
      examples: [],
      maxFiles: 2,
    } as never);
  return form;
})();
const complete: Record<string, unknown> = {
  fullName: 'Cleo Client',
  phone: '(404) 555-0123',
  email: `cleo.${run}@client.test`,
  planningFor: 'INDIVIDUAL',
  businessStructure: 'SOLE_PROPRIETORSHIP',
  industry: 'CONSTRUCTION',
  operatingStates: ['GA'],
  accountingMethod: 'CASH',
  planningTaxYear: 2026,
  hasBookkeeper: 'NO',
  services: ['INDIVIDUAL'],
  reasons: ['REDUCE_LIABILITY'],
  multipleStates: false,
  filedRecentReturn: 'YES',
  taxIssues: false,
  taxProfessional: 'NO',
};
const stepAnswers = (key: string) => {
  const keys = new Set(
    intakeStepFields(FORM.steps.find((s) => s.key === key)!)
      .filter((f) => f.type !== 'upload')
      .map((f) => f.key),
  );
  return Object.fromEntries(Object.entries(complete).filter(([k]) => keys.has(k)));
};
const file = (bytes: Buffer) => ({
  slot: SLOT,
  fileName: 'w2-synthetic.pdf',
  contentType: 'application/pdf',
  sizeBytes: bytes.length,
  sha256: sha256(bytes),
});

/** The newest email of a template to a client's login (or another address). */
const lastMail = (
  key: ClientKey | { email: string },
  template: 'intake.sent' | 'intake.reminder' = 'intake.sent',
) => {
  const to = typeof key === 'string' ? logins[key].email : key.email;
  return outbox.filter((m) => m.template === template && m.to === to).at(-1);
};
const tokenOf = (mail: NotifyMessage | undefined) => {
  const link = (mail?.data as { secureLink?: string } | undefined)?.secureLink ?? '';
  return /#token=([A-Za-z0-9_-]{43})$/.exec(link)?.[1];
};

/** Sends firm A's form to a client (by email unless said) and answers the record. */
async function sendTo(key: ClientKey, channel: 'EMAIL' | 'PORTAL' = 'EMAIL') {
  const res = await firmCall('post', '/intakes/send', {
    idempotencyKey: randomUUID(),
    recipient: { kind: 'CLIENT', id: ids[`${key}Client`] },
    formId: ids.template,
    channel,
    subject: 'Your tax planning form',
    message: 'Please fill this in.',
  });
  const sent = SendIntakeFormResult.parse(ok(res));
  ids[`${key}Intake`] = sent.form.id;
  return sent.form.id;
}

/** Opens a link in a new browser: the form it shows. */
async function open(
  token: string,
  slug = firms.a.slug,
  userAgent?: string,
): Promise<{ v: Visitor; res: Response }> {
  const v = visitor(slug, userAgent);
  return { v, res: await v.post('/open', { token }) };
}

/** Ticket, PUT and confirm through the link: the stored file. */
async function upload(v: Visitor, bytes = pdf(`file ${randomUUID()}`)) {
  const ticket = ok(await v.post('/uploads', file(bytes))) as { url: string; uploadToken: string };
  storage.put(ticket, bytes);
  return IntakeUpload.parse(
    ok(await v.post('/uploads/confirm', { uploadToken: ticket.uploadToken })),
  );
}

const linkOf = (intakeId: string) =>
  inFirmA((tx) =>
    tx.intake.findUniqueOrThrow({
      where: { id: intakeId },
      select: {
        status: true,
        sentAt: true,
        expiresAt: true,
        accessTokenHash: true,
        accessTokenExpiresAt: true,
      },
    }),
  );

beforeAll(async () => {
  process.env['KMS_MODE'] ??= 'local';
  process.env['LOCAL_KMS_KEY'] ??= randomBytes(32).toString('base64');
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(staff)) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    }
    for (const [key, p] of [
      ...CLIENTS.map((k) => [k, logins[k]] as const),
      ['pair-newer', pairNewer] as const,
    ]) {
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'CLIENT', email: p.email, name: `Cleo ${key}` },
      });
    }
    for (const key of ['a', 'b'] as const) {
      firms[key] = await tx.business.create({
        data: { slug: `r3cl-${key}-${run}`, name: `R3 Client link ${key}`, status: 'ACTIVE' },
        select: { id: true, slug: true },
      });
    }
  });
  for (const [firm, userId, role] of [
    ['a', staff.ownerA.id, 'OWNER'],
    ['a', staff.supportA.id, 'CLIENT_SUPPORT'],
    ['b', staff.ownerB.id, 'OWNER'],
  ] as const) {
    await asOwner({ kind: 'business', businessId: firms[firm].id }, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm].id, userId, role, status: 'ACTIVE' },
      }),
    );
  }
  await inFirmA(async (tx) => {
    const businessId = firms.a.id;
    // No agreement to sign in this firm: a client's form is then submitted without a signature.
    await tx.intakeSettings.create({ data: { businessId, requireSignature: false } });
    const service = await tx.service.create({
      data: { businessId, kind: 'TAX_PLANNING', name: `Tax Planning ${run}`, status: 'ACTIVE' },
      select: { id: true },
    });
    ids.service = service.id;
    const form = await tx.intakeForm.create({
      data: {
        businessId,
        serviceId: service.id,
        version: 1,
        title: 'Tax Planning Intake',
        definition: FORM as object,
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
      select: { templateId: true },
    });
    ids.template = form.templateId as string;
    for (const key of CLIENTS) {
      const client = await tx.client.create({
        data: { businessId, displayName: `Cleo ${key} (fake)`, email: logins[key].email },
        select: { id: true },
      });
      ids[`${key}Client`] = client.id;
      await tx.engagement.create({
        data: { businessId, clientId: client.id, serviceId: service.id, title: `${key} planning` },
      });
      if (key === 'nologin') continue;
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: logins[key].id,
          clientId: client.id,
          email: logins[key].email,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
          emailVerifiedAt: new Date(),
          // `pair`: this login is the older of the client's two primary logins.
          ...(key === 'pair' ? { createdAt: new Date(Date.now() - 86_400_000) } : {}),
        },
      });
    }
    await tx.clientAccount.create({
      data: {
        businessId,
        userId: pairNewer.id,
        clientId: ids.pairClient!,
        email: pairNewer.email,
        portalRole: 'PRIMARY',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    ids.lead = (
      await tx.lead.create({
        data: {
          businessId,
          serviceId: service.id,
          status: 'CONTACTED',
          submittedAt: new Date(),
          firstName: 'Lee',
          lastName: 'Lead (fake)',
          email: leadEmail,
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
  portalOrigin = new URL(env.PORTAL_BASE_URL).origin;
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
    .overrideProvider(NOTIFY_SERVICE)
    .useValue({
      send: (message: NotifyMessage) => {
        if (failMail) return Promise.reject(new Error('Throttling'));
        outbox.push(message);
        return Promise.resolve();
      },
    })
    .overrideProvider(DOCUMENT_STORAGE)
    .useValue(storage)
    .overrideProvider(DOCUMENTS_CONFIG)
    .useValue({ bucket: 'unused', region: 'us-east-1', forcePathStyle: true, scanMode: 'local' })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.init();
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe("a client's request email carries a secure link (R2-19b/21)", () => {
  it('the email has "Fill Out This Form" to the link and a separate "Complete in My Client Portal"', async () => {
    const id = await sendTo('flow');
    const mail = lastMail('flow');
    expect(mail).toBeDefined();
    const data = mail!.data as { link: string; secureLink?: string; secureLinkExpiresAt?: Date };
    expect(data.link).toBe(`${portalOrigin}/${firms.a.slug}/intake/${id}`);
    expect(data.secureLink).toMatch(
      new RegExp(`^${portalOrigin}/${firms.a.slug}/form#token=[A-Za-z0-9_-]{43}$`),
    );
    const html = (
      render(
        'intake.sent',
        mail!.data as never,
        { ...FIRMIVRA_BRANDING, name: 'Firm (fake)', isFirm: true },
        { linkOrigins: [portalOrigin] },
      ) as RenderedEmail
    ).html;
    expect(html).toContain(INTAKE_SECURE_LINK_ACTION);
    expect(html).toContain(INTAKE_PORTAL_ACTION);
    // Only the hash is kept, with an expiry no later than the form's.
    const row = await linkOf(id);
    expect(row.accessTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(tokenOf(mail)!);
    expect(row.accessTokenExpiresAt!.getTime()).toBeLessThanOrEqual(row.expiresAt!.getTime());
    expect(data.secureLinkExpiresAt?.getTime()).toBe(row.accessTokenExpiresAt!.getTime());
    // The firm's record shows it on.
    const record = AssignedFormRecord.parse(ok(await firmCall('get', `/intakes/${id}/record`)));
    expect(record.secureLink).toEqual({
      active: true,
      expiresAt: row.accessTokenExpiresAt!.toISOString(),
    });
  });

  it('opening shows the form and submits nothing; saving, a file and submitting are the client’s', async () => {
    const id = ids.flowIntake!;
    const token = tokenOf(lastMail('flow'))!;
    const { v, res } = await open(token);
    const shown = LinkIntake.parse(ok(res));
    expect(shown).toMatchObject({
      id,
      recipient: 'CLIENT',
      status: 'SENT',
      canEdit: true,
      signInToSign: false,
    });
    expect(shown.firstName).toBe('Cleo');
    expect((await linkOf(id)).status).toBe('SENT');
    expect(
      await inFirmA((tx) =>
        tx.auditLog.count({ where: { entityId: id, action: 'intake.submitted' } }),
      ),
    ).toBe(0);

    for (const step of FORM.steps) {
      ok(await v.put(`/steps/${step.key}`, { answers: stepAnswers(step.key) }));
    }
    expect(LinkIntake.parse(ok(await v.get())).status).toBe('IN_PROGRESS');

    // The file is one of this client's documents, in the form's slot, with no signed-in uploader.
    const saved = await upload(v);
    expect(saved).toMatchObject({ slot: SLOT, status: 'READY' });
    const doc = await inFirmA((tx) => tx.document.findUniqueOrThrow({ where: { id: saved.id } }));
    expect(doc).toMatchObject({
      clientId: ids.flowClient,
      intakeId: id,
      intakeSlot: SLOT,
      direction: 'CLIENT_TO_FIRM',
      uploadedByUserId: null,
      scanStatus: 'CLEAN',
    });
    expect(doc.s3Key.startsWith(`tenant/${firms.a.id}/documents/`)).toBe(true);
    expect(LinkIntake.parse(ok(await v.get())).uploads.map((u) => u.id)).toEqual([saved.id]);
    // No other client got it.
    expect(
      await inFirmA((tx) =>
        tx.document.count({ where: { intakeId: id, clientId: { not: ids.flowClient } } }),
      ),
    ).toBe(0);

    // The answer says it was submitted, and shows no answers or files: the link has ended.
    const sent = LinkIntake.parse(ok(await v.post('/submit', { consent: true })));
    expect(sent).toMatchObject({
      status: 'SUBMITTED',
      canEdit: false,
      answers: {},
      uploads: [],
      savedSteps: [],
      signature: null,
    });
    const audit = await inFirmA((tx) =>
      tx.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'intake.submitted' } }),
    );
    expect(audit.metadata).toMatchObject({ via: 'link' });
    expect(await linkOf(id)).toMatchObject({
      status: 'SUBMITTED',
      accessTokenHash: null,
      accessTokenExpiresAt: null,
    });
    // The firm's record shows it off, and the link opens nothing any more.
    const record = AssignedFormRecord.parse(ok(await firmCall('get', `/intakes/${id}/record`)));
    expect(record.secureLink).toEqual({ active: false, expiresAt: null });
    // Intake guide B BK-02.2: each file says which upload question it answers.
    expect(record.documents.map((d) => [d.id, d.slot])).toEqual([[saved.id, SLOT]]);
    expectError(
      await v.put('/steps/goals', { answers: stepAnswers('goals') }),
      410,
      'LINK_INVALID',
    );
    expectError((await open(token)).res, 410, 'LINK_INVALID');

    // Completed, then unlocked by the firm: the emailed link stays dead; the next email has a new one.
    ok(await firmCall('post', `/intakes/${id}/complete`, {}));
    ok(await firmCall('post', `/intakes/${id}/unlock`, {}));
    expect(await linkOf(id)).toMatchObject({ status: 'IN_PROGRESS', accessTokenHash: null });
    expectError((await open(token)).res, 410, 'LINK_INVALID');
    ok(await firmCall('post', `/intakes/${id}/resend`));
    const fresh = tokenOf(lastMail('flow'))!;
    expect(fresh).not.toBe(token);
    expect(LinkIntake.parse(ok((await open(fresh)).res))).toMatchObject({
      id,
      status: 'IN_PROGRESS',
      canEdit: true,
    });
  });

  it('a resend rotates the link (the older one is dead); Turn off ends it until the next email', async () => {
    const id = await sendTo('rotate');
    const first = tokenOf(lastMail('rotate'))!;
    const { v: v1, res } = await open(first);
    ok(res);
    ok(await firmCall('post', `/intakes/${id}/resend`));
    const second = tokenOf(lastMail('rotate'))!;
    expect(second).not.toBe(first);
    expectError(await v1.get(), 410, 'LINK_INVALID');
    expectError((await open(first)).res, 410, 'LINK_INVALID');
    const { v: v2, res: again } = await open(second);
    expect(LinkIntake.parse(ok(again)).id).toBe(id);

    // This link reaches only its own intake: another client's file is 404 here.
    const other = await upload(v2);
    const flowFile = await inFirmA((tx) =>
      tx.document.findFirstOrThrow({ where: { intakeId: ids.flowIntake }, select: { id: true } }),
    );
    expectError(await v2.del(`/uploads/${flowFile.id}`), 404, 'NOT_FOUND');
    // Remove takes its own file out of the form; it stays one of the client's documents.
    ok(await v2.del(`/uploads/${other.id}`));
    const kept = await inFirmA((tx) => tx.document.findUniqueOrThrow({ where: { id: other.id } }));
    expect(kept).toMatchObject({ clientId: ids.rotateClient, intakeId: null, trashedAt: null });

    // Who may turn it off: not Client Support (no Edit on Intake Forms), not another firm.
    expectError(
      await firmCall('post', `/intakes/${id}/secure-link/turn-off`, undefined, staff.supportA),
      403,
      'FORBIDDEN',
    );
    expectError(
      await firmCall('post', `/intakes/${id}/secure-link/turn-off`, undefined, staff.ownerB, 'b'),
      404,
      'NOT_FOUND',
    );
    expect(LinkIntake.parse(ok(await v2.get())).id).toBe(id);

    const off = AssignedFormRecord.parse(
      ok(await firmCall('post', `/intakes/${id}/secure-link/turn-off`)),
    );
    expect(off.secureLink).toEqual({ active: false, expiresAt: null });
    expect(off.history.map((e) => e.kind)).toContain('LINK_OFF');
    expect((await linkOf(id)).accessTokenHash).toBeNull();
    expectError(await v2.get(), 410, 'LINK_INVALID');
    expectError((await open(second)).res, 410, 'LINK_INVALID');

    // The next email carries a new link that works.
    ok(await firmCall('post', `/intakes/${id}/remind`));
    const third = tokenOf(lastMail('rotate'))!;
    expect(LinkIntake.parse(ok((await open(third)).res)).id).toBe(id);
  });

  it('an expired link, an archived form and an archived client are refused', async () => {
    const id = await sendTo('expire');
    const token = tokenOf(lastMail('expire'))!;
    await inFirmA((tx) =>
      tx.intake.update({
        where: { id },
        data: { accessTokenExpiresAt: new Date(Date.now() - 60_000) },
      }),
    );
    expectError((await open(token)).res, 410, 'LINK_INVALID');
    const record = AssignedFormRecord.parse(ok(await firmCall('get', `/intakes/${id}/record`)));
    expect(record.secureLink.active).toBe(false);
    // Archiving ends the link for good: a restore never opens an older email's link again.
    ok(await firmCall('post', `/intakes/${id}/archive`));
    expect((await linkOf(id)).accessTokenHash).toBeNull();

    await sendTo('archived');
    const live = tokenOf(lastMail('archived'))!;
    const { v, res } = await open(live);
    ok(res);
    await inFirmA((tx) =>
      tx.client.update({ where: { id: ids.archivedClient }, data: { archivedAt: new Date() } }),
    );
    expectError(await v.get(), 410, 'LINK_INVALID');
    expectError((await open(live)).res, 410, 'LINK_INVALID');
  });

  it('another firm opens nothing with the link', async () => {
    const token = tokenOf(lastMail('rotate'))!;
    expectError((await open(token, firms.b.slug)).res, 410, 'LINK_INVALID');
  });

  it('a form delivered in the portal only has no link', async () => {
    const id = await sendTo('portal', 'PORTAL');
    expect(lastMail('portal')).toBeUndefined();
    expect((await linkOf(id)).accessTokenHash).toBeNull();
    const record = AssignedFormRecord.parse(ok(await firmCall('get', `/intakes/${id}/record`)));
    expect(record.secureLink).toEqual({ active: false, expiresAt: null });
  });
});

describe('the link acts only as the login it was emailed to, and only while that holds (R2-19b/21)', () => {
  it('a locked portal, no portal login, or a deactivated portal opens nothing', async () => {
    // Locked: the link refuses while the lock stands.
    await sendTo('locked');
    const locked = tokenOf(lastMail('locked'))!;
    ok((await open(locked)).res);
    await inFirmA((tx) =>
      tx.clientPortalLock.create({
        data: {
          businessId: firms.a.id,
          clientId: ids.lockedClient!,
          lockedByUserId: staff.ownerA.id,
        },
      }),
    );
    expectError((await open(locked)).res, 410, 'LINK_INVALID');

    // No portal login: nothing is emailed, so no link is kept.
    const none = await sendTo('nologin');
    expect(outbox.filter((m) => m.to === logins.nologin.email)).toEqual([]);
    expect((await linkOf(none)).accessTokenHash).toBeNull();

    // Deactivate Portal: every link of the client's forms ends with its logins.
    const id = await sendTo('deact');
    const token = tokenOf(lastMail('deact'))!;
    const { v, res } = await open(token);
    ok(res);
    ok(await firmCall('post', `/client-portal/clients/${ids.deactClient}/deactivate`, {}));
    expect((await linkOf(id)).accessTokenHash).toBeNull();
    expectError(await v.get(), 410, 'LINK_INVALID');
    expectError((await open(token)).res, 410, 'LINK_INVALID');
  });

  it('Turn off mid-session refuses the file being uploaded and the submit', async () => {
    const id = await sendTo('turnoff');
    const { v, res } = await open(tokenOf(lastMail('turnoff'))!);
    ok(res);
    for (const step of FORM.steps) {
      ok(await v.put(`/steps/${step.key}`, { answers: stepAnswers(step.key) }));
    }
    const bytes = pdf(`file ${randomUUID()}`);
    const ticket = ok(await v.post('/uploads', file(bytes))) as {
      url: string;
      uploadToken: string;
    };
    storage.put(ticket, bytes);
    ok(await firmCall('post', `/intakes/${id}/secure-link/turn-off`));
    expectError(
      await v.post('/uploads/confirm', { uploadToken: ticket.uploadToken }),
      410,
      'LINK_INVALID',
    );
    expectError(await v.post('/submit', { consent: true }), 410, 'LINK_INVALID');
    expect(await linkOf(id)).toMatchObject({ status: 'IN_PROGRESS', accessTokenHash: null });
    expect(await inFirmA((tx) => tx.document.count({ where: { intakeId: id } }))).toBe(0);
  });

  it('a change of the login’s sign-in email ends the link', async () => {
    const id = await sendTo('mover');
    const token = tokenOf(lastMail('mover'))!;
    const { v, res } = await open(token);
    ok(res);
    const moved = `r3cl-moved-${run}@r3cl.test`;
    const bearer = await tokenFor(logins.mover.email);
    const profile = (path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/v1/portal/${firms.a.slug}/me/profile${path}`)
        .set('authorization', `Bearer ${bearer}`)
        .set('x-forwarded-for', `${viewer()}, 10.0.0.5`)
        .send(body);
    ok(await profile('/email-change', { email: moved, currentPassword: LOCAL_PASSWORD }));
    const code = (
      outbox.find((m) => m.template === 'client.email-change-code' && m.to === moved)?.data as
        { code: string } | undefined
    )?.code;
    expect(code).toMatch(/^\d{6}$/);
    ok(await profile('/email-change/verify', { email: moved, code }));
    expect((await linkOf(id)).accessTokenHash).toBeNull();
    expectError(await v.get(), 410, 'LINK_INVALID');
    expectError((await open(token)).res, 410, 'LINK_INVALID');
  });

  it('with two primary logins only the older one’s email carries the link', async () => {
    const id = await sendTo('pair');
    const older = lastMail('pair');
    const newer = lastMail(pairNewer);
    expect(older).toBeDefined();
    expect(newer).toBeDefined();
    expect((newer!.data as { secureLink?: string }).secureLink).toBeUndefined();
    expect((newer!.data as { link: string }).link).toBe(
      `${portalOrigin}/${firms.a.slug}/intake/${id}`,
    );
    const token = tokenOf(older)!;
    expect(LinkIntake.parse(ok((await open(token)).res)).id).toBe(id);
    // One link per send: the newer login's copy replaced nothing.
    expect(await linkOf(id)).toMatchObject({
      accessTokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(LinkIntake.parse(ok((await open(token)).res)).id).toBe(id);
  });
});

describe('sending and reminders keep the link as the firm left it (R2-19b/21)', () => {
  it('a failed send leaves the previous link working', async () => {
    const id = await sendTo('failsend');
    const token = tokenOf(lastMail('failsend'))!;
    const before = (await linkOf(id)).accessTokenHash;
    failMail = true;
    try {
      ok(await firmCall('post', `/intakes/${id}/resend`));
    } finally {
      failMail = false;
    }
    expect((await linkOf(id)).accessTokenHash).toBe(before);
    expect(LinkIntake.parse(ok((await open(token)).res)).id).toBe(id);
  });

  it('a scheduled reminder renews a link that is on; after Turn off it goes with the portal button only', async () => {
    const jobs = app.get(IntakeScheduleJobs);
    const id = await sendTo('remind');
    const first = tokenOf(lastMail('remind'))!;
    const row = await linkOf(id);
    const plan = await inFirmA((tx) =>
      tx.intake.findUniqueOrThrow({
        where: { id },
        select: { reminderFirstMinutes: true, reminderFinalMinutes: true },
      }),
    );
    expect(row.expiresAt).not.toBeNull();
    expect(plan.reminderFirstMinutes).not.toBeNull();
    expect(plan.reminderFinalMinutes).not.toBeNull();
    const at = (ms: number) => ({ now: new Date(ms), businessIds: [firms.a.id] });
    await jobs.run(
      'intake-reminders',
      at(row.sentAt!.getTime() + plan.reminderFirstMinutes! * MIN + MIN),
    );
    const renewed = tokenOf(lastMail('remind', 'intake.reminder'));
    expect(renewed).toBeDefined();
    expect(renewed).not.toBe(first);
    expectError((await open(first)).res, 410, 'LINK_INVALID');
    expect(LinkIntake.parse(ok((await open(renewed!)).res)).id).toBe(id);

    ok(await firmCall('post', `/intakes/${id}/secure-link/turn-off`));
    const reminders = () =>
      outbox.filter((m) => m.template === 'intake.reminder' && m.to === logins.remind.email);
    expect(reminders()).toHaveLength(1);
    await jobs.run(
      'intake-reminders',
      at(row.expiresAt!.getTime() - plan.reminderFinalMinutes! * MIN + MIN),
    );
    expect(reminders()).toHaveLength(2);
    const final = reminders().at(-1)!.data as { link: string; secureLink?: string };
    expect(final.secureLink).toBeUndefined();
    expect(final.link).toBe(`${portalOrigin}/${firms.a.slug}/intake/${id}`);
    expect((await linkOf(id)).accessTokenHash).toBeNull();
    expectError((await open(renewed!)).res, 410, 'LINK_INVALID');
  });
});

describe('signing stays where it is recorded (R2-19b/21)', () => {
  it('a lead’s submit without a signature is 400 VALIDATION_FAILED before anything is saved', async () => {
    ok(
      await firmCall('post', '/intakes/send', {
        idempotencyKey: randomUUID(),
        recipient: { kind: 'LEAD', id: ids.lead },
        formId: ids.template,
        channel: 'EMAIL',
        subject: 'Your tax planning form',
        message: 'Please fill this in.',
      }),
    );
    const mail = outbox
      .filter((m) => m.template === 'intake.lead-link' && m.to === leadEmail)
      .at(-1);
    const token = /#token=([A-Za-z0-9_-]{43})$/.exec((mail?.data as { link: string }).link)?.[1];
    const { v, res } = await open(token!);
    const shown = LinkIntake.parse(ok(res));
    expect(shown).toMatchObject({ recipient: 'LEAD', signInToSign: false });
    const refused = await v.post('/submit', { answers: { fullName: 'Lee Lead' }, consent: true });
    expectError(refused, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(refused.body)).toContain('signature');
    expect(LinkIntake.parse(ok(await v.get()))).toMatchObject({ status: 'SENT', canEdit: true });
  });

  it('a client form that needs a signature is signed in the portal, never through the link', async () => {
    await inFirmA((tx) =>
      tx.intakeSettings.update({
        where: { businessId: firms.a.id },
        data: { requireSignature: true },
      }),
    );
    try {
      const id = await sendTo('sign');
      const { v, res } = await open(tokenOf(lastMail('sign'))!);
      expect(LinkIntake.parse(ok(res))).toMatchObject({ id, signInToSign: true, canEdit: true });
      for (const step of FORM.steps) {
        ok(await v.put(`/steps/${step.key}`, { answers: stepAnswers(step.key) }));
      }
      expectError(await v.post('/submit', { consent: true }), 409, 'SIGN_IN_TO_SIGN');
      const signature = signatureFor(
        { agreementId: randomUUID(), version: 1, bodySha256: 'a'.repeat(64) },
        'Cleo Sign',
      );
      expectError(await v.post('/submit', { consent: true, signature }), 400, 'SIGN_IN_TO_SIGN');
      expect(await linkOf(id)).toMatchObject({ status: 'IN_PROGRESS' });
      expect(await inFirmA((tx) => tx.intakeSignature.count({ where: { intakeId: id } }))).toBe(0);
    } finally {
      await inFirmA((tx) =>
        tx.intakeSettings.update({
          where: { businessId: firms.a.id },
          data: { requireSignature: false },
        }),
      );
    }
  });
});

describe("Appointments Review 4 (R10): the service's client agreement turned off", () => {
  const setOff = (agreementOff: boolean) =>
    inFirmA((tx) => tx.service.update({ where: { id: ids.service! }, data: { agreementOff } }));
  const requireSignature = (on: boolean) =>
    inFirmA((tx) =>
      tx.intakeSettings.update({
        where: { businessId: firms.a.id },
        data: { requireSignature: on },
      }),
    );
  const signatures = (intakeId: string) =>
    inFirmA((tx) => tx.intakeSignature.count({ where: { intakeId } }));
  const submitted = (intakeId: string) =>
    inFirmA((tx) =>
      tx.intakeSubmission.findFirstOrThrow({
        where: { intakeId },
        orderBy: { version: 'desc' },
        select: { submittedAt: true, signerName: true, signedAt: true },
      }),
    );
  /** Saves every step and one file through the link. */
  const fill = async (v: Visitor) => {
    for (const step of FORM.steps) {
      ok(await v.put(`/steps/${step.key}`, { answers: stepAnswers(step.key) }));
    }
    await upload(v);
  };

  it("a client's link submits without signing, even with Require Signature on; the linked appointment shows the form", async () => {
    await requireSignature(true);
    await setOff(true);
    try {
      // An appointment of the client the form is sent for (a random day in 2031, 15:00 to 16:00).
      const day = 1 + Math.floor(Math.random() * 300);
      const appointmentId = await inFirmA(
        async (tx) =>
          (
            await tx.appointment.create({
              data: {
                businessId: firms.a.id,
                clientId: ids.offClient!,
                staffUserId: staff.ownerA.id,
                startsAt: new Date(Date.UTC(2031, 0, day, 15)),
                endsAt: new Date(Date.UTC(2031, 0, day, 16)),
                locationKind: 'VIDEO',
              },
              select: { id: true },
            })
          ).id,
      );
      const sent = SendIntakeFormResult.parse(
        ok(
          await firmCall('post', '/intakes/send', {
            idempotencyKey: randomUUID(),
            recipient: { kind: 'CLIENT', id: ids.offClient },
            formId: ids.template,
            channel: 'EMAIL',
            subject: 'Your tax planning form',
            message: 'Please fill this in.',
            appointmentId,
          }),
        ),
      );
      const id = sent.form.id;
      const { v, res } = await open(tokenOf(lastMail('off'))!);
      // Nothing to sign, so the link itself submits it (no "sign in to sign").
      expect(LinkIntake.parse(ok(res))).toMatchObject({
        id,
        recipient: 'CLIENT',
        signInToSign: false,
      });
      expect(IntakeAgreementBlock.parse(ok(await v.get('/agreements')))).toMatchObject({
        signatureRequired: false,
      });
      await fill(v);
      const done = LinkIntake.parse(ok(await v.post('/submit', { consent: true })));
      expect(done).toMatchObject({ status: 'SUBMITTED', signature: null });
      expect(await signatures(id)).toBe(0);
      const version = await submitted(id);
      expect(version.submittedAt).not.toBeNull();
      expect(version).toMatchObject({ signerName: null, signedAt: null });
      expect(
        await inFirmA((tx) =>
          tx.intake.findUniqueOrThrow({
            where: { id },
            select: { status: true, appointmentId: true },
          }),
        ),
      ).toEqual({ status: 'SUBMITTED', appointmentId });

      // The appointment it was sent for shows the form, and its completion follows the form.
      const related = async () =>
        AppointmentRecord.parse(ok(await firmCall('get', `/appointments/${appointmentId}/record`)))
          .related.intakeForm;
      expect(await related()).toMatchObject({ id, completed: false });
      ok(await firmCall('post', `/intakes/${id}/complete`, {}));
      expect(await related()).toMatchObject({ id, completed: true });
    } finally {
      await setOff(false);
      await requireSignature(false);
    }
  });

  it('the portal: with the agreement on, 400 SIGNATURE_REQUIRED as before; turned off, the block asks for none and the submit needs none', async () => {
    await requireSignature(true);
    try {
      const id = await sendTo('offlegal');
      const { v } = await open(tokenOf(lastMail('offlegal'))!);
      await fill(v);
      const portal = async (method: 'get' | 'post', path: string, body?: object) => {
        // The token first: a request started before another one finishes loses its server.
        const bearer = await tokenFor(logins.offlegal.email);
        const req = request(app.getHttpServer())
          [method](`/api/v1/portal/${firms.a.slug}/me/intakes/${id}${path}`)
          .set('x-forwarded-for', `${viewer()}, 10.0.0.5`)
          .set('authorization', `Bearer ${bearer}`);
        return body ? req.send(body) : req;
      };
      expect(IntakeAgreementBlock.parse(ok(await portal('get', '/agreements')))).toMatchObject({
        signatureRequired: true,
      });
      expectError(await portal('post', '/submit', { consent: true }), 400, 'SIGNATURE_REQUIRED');

      await setOff(true);
      expect(IntakeAgreementBlock.parse(ok(await portal('get', '/agreements')))).toMatchObject({
        signatureRequired: false,
      });
      const done = MyIntake.parse(ok(await portal('post', '/submit', { consent: true })));
      expect(done).toMatchObject({ status: 'SUBMITTED', signature: null });
      expect(await signatures(id)).toBe(0);
      expect(await submitted(id)).toMatchObject({ signerName: null });
    } finally {
      await setOff(false);
      await requireSignature(false);
    }
  });

  it("a lead's link: with the agreement on, 400 VALIDATION_FAILED as before; turned off, it submits without a signature", async () => {
    const email = `r3cl-lead-off-${run}@lead.test`;
    const leadId = await inFirmA(
      async (tx) =>
        (
          await tx.lead.create({
            data: {
              businessId: firms.a.id,
              serviceId: ids.service!,
              status: 'CONTACTED',
              submittedAt: new Date(),
              firstName: 'Lou',
              lastName: 'Lead (fake)',
              email,
            },
            select: { id: true },
          })
        ).id,
    );
    ok(
      await firmCall('post', '/intakes/send', {
        idempotencyKey: randomUUID(),
        recipient: { kind: 'LEAD', id: leadId },
        formId: ids.template,
        channel: 'EMAIL',
        subject: 'Your tax planning form',
        message: 'Please fill this in.',
      }),
    );
    const mail = outbox.filter((m) => m.template === 'intake.lead-link' && m.to === email).at(-1);
    const token = /#token=([A-Za-z0-9_-]{43})$/.exec((mail?.data as { link: string }).link)?.[1];
    const { v, res } = await open(token!);
    const shown = LinkIntake.parse(ok(res));
    expect(shown).toMatchObject({ recipient: 'LEAD' });
    await fill(v);
    // On: a lead's link always signs (refused before anything is saved).
    expectError(await v.post('/submit', { consent: true }), 400, 'VALIDATION_FAILED');
    expect(IntakeAgreementBlock.parse(ok(await v.get('/agreements'))).signatureRequired).toBe(
      undefined,
    );

    await setOff(true);
    try {
      expect(IntakeAgreementBlock.parse(ok(await v.get('/agreements')))).toMatchObject({
        signatureRequired: false,
      });
      const done = LinkIntake.parse(ok(await v.post('/submit', { consent: true })));
      expect(done.status).toBe('SUBMITTED');
      expect(await signatures(shown.id)).toBe(0);
      expect(await submitted(shown.id)).toMatchObject({ signerName: null, signedAt: null });
    } finally {
      await setOff(false);
    }
  });
  it("a lead's link, turned off, still keeps the lead's Terms and Privacy acceptance when the firm has published them", async () => {
    // Terms and Privacy version 1 for firm A (insert-only: they stay; nothing after this reads
    // them). A client's form is not affected: the client accepted them at sign-up.
    await inFirmA((tx) =>
      tx.firmLegalDocument.createMany({
        data: (['TERMS', 'PRIVACY'] as const).map((kind) => ({
          businessId: firms.a.id,
          kind,
          version: 1,
          body: 'Synthetic. Not legal text.',
          publishedByUserId: staff.ownerA.id,
        })),
      }),
    );
    const email = `r3cl-lead-legal-${run}@lead.test`;
    const leadId = await inFirmA(
      async (tx) =>
        (
          await tx.lead.create({
            data: {
              businessId: firms.a.id,
              serviceId: ids.service!,
              status: 'CONTACTED',
              submittedAt: new Date(),
              firstName: 'Lia',
              lastName: 'Lead (fake)',
              email,
            },
            select: { id: true },
          })
        ).id,
    );
    ok(
      await firmCall('post', '/intakes/send', {
        idempotencyKey: randomUUID(),
        recipient: { kind: 'LEAD', id: leadId },
        formId: ids.template,
        channel: 'EMAIL',
        subject: 'Your tax planning form',
        message: 'Please fill this in.',
      }),
    );
    const mail = outbox.filter((m) => m.template === 'intake.lead-link' && m.to === email).at(-1);
    const token = /#token=([A-Za-z0-9_-]{43})$/.exec((mail?.data as { link: string }).link)?.[1];
    const { v, res } = await open(token!, firms.a.slug, 'R10 synthetic browser');
    const shown = LinkIntake.parse(ok(res));
    await fill(v);
    const acceptances = () =>
      inFirmA((tx) =>
        tx.intakeLegalAcceptance.findMany({
          where: { submission: { intakeId: shown.id } },
          include: { legalDocument: { select: { kind: true, version: true } } },
          orderBy: { legalDocument: { kind: 'asc' } },
        }),
      );
    await setOff(true);
    try {
      expect(IntakeAgreementBlock.parse(ok(await v.get('/agreements')))).toMatchObject({
        signatureRequired: false,
        legal: { terms: { version: 1 }, privacy: { version: 1 } },
      });
      expectError(await v.post('/submit', { consent: true }), 400, 'VALIDATION_FAILED');
      expectError(
        await v.post('/submit', {
          consent: true,
          acceptLegal: { termsVersion: 2, privacyVersion: 1 },
        }),
        409,
        'TERMS_OUTDATED',
      );
      expect(await acceptances()).toEqual([]);
      expect((await linkOf(shown.id)).status).not.toBe('SUBMITTED');
      const done = LinkIntake.parse(
        ok(
          await v.post('/submit', {
            consent: true,
            acceptLegal: { termsVersion: 1, privacyVersion: 1 },
          }),
        ),
      );
      expect(done).toMatchObject({ status: 'SUBMITTED', signature: null });
      expect(await signatures(shown.id)).toBe(0);
      const version = await submitted(shown.id);
      const rows = await acceptances();
      // LegalDocumentKind's order: TERMS, then PRIVACY.
      expect(rows.map((r) => r.legalDocument)).toEqual([
        { kind: 'TERMS', version: 1 },
        { kind: 'PRIVACY', version: 1 },
      ]);
      for (const row of rows) {
        expect(row).toMatchObject({ ip: v.ip, userAgent: 'R10 synthetic browser' });
        expect(row.acceptedAt.getTime()).toBe(version.submittedAt!.getTime());
      }
    } finally {
      await setOff(false);
    }
  });

  it("a client's link takes no Terms and Privacy acceptance (400): the client accepted them at sign-up", async () => {
    await setOff(true);
    try {
      const id = await sendTo('offportal');
      const { v } = await open(tokenOf(lastMail('offportal'))!);
      await fill(v);
      expectError(
        await v.post('/submit', {
          consent: true,
          acceptLegal: { termsVersion: 1, privacyVersion: 1 },
        }),
        400,
        'VALIDATION_FAILED',
      );
      expect(LinkIntake.parse(ok(await v.post('/submit', { consent: true })))).toMatchObject({
        id,
        status: 'SUBMITTED',
      });
    } finally {
      await setOff(false);
    }
  });
});
