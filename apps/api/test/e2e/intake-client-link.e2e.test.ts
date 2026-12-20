// Intake Forms Review 3, R2-19b/21: a client's request email carries a no-login secure link
// ("Fill Out This Form") next to "Complete in My Client Portal". The link is the leads' secure
// link (/portal/{slug}/intake-link..., contract: packages/types/src/intake/link.ts), issued for
// each email of a client's form sent by email: only its hash is kept, it expires with the form (or
// sooner), a newer email replaces it, Turn off secure link ends it. It opens only that form of that
// client (opening submits nothing); saving, files (into that client's documents, in the form's
// slots) and submitting are the client's own actions. Synthetic data only.
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  AssignedFormRecord,
  INTAKE_FORMS,
  type IntakeFormDefinition,
  IntakeUpload,
  intakeStepFields,
  LinkIntake,
  SendIntakeFormResult,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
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
import { DOCUMENTS_CONFIG } from '../../src/storage/config.js';
import {
  DOCUMENT_STORAGE,
  type DocumentStorage,
  type FileFacts,
} from '../../src/storage/document-storage.js';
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
const person = (key: string) => ({ id: randomUUID(), email: `r3cl-${key}-${run}@r3cl.test` });
const staff = {
  ownerA: person('owner-a'),
  supportA: person('support-a'),
  ownerB: person('owner-b'),
};
/** Each client has its own ACTIVE PRIMARY portal login (the email's recipient). */
const CLIENTS = ['flow', 'rotate', 'expire', 'archived', 'portal'] as const;
type ClientKey = (typeof CLIENTS)[number];
const logins = Object.fromEntries(CLIENTS.map((k) => [k, person(`login-${k}`)])) as Record<
  ClientKey,
  { id: string; email: string }
>;
const firms = {} as Record<'a' | 'b', { id: string; slug: string }>;
const ids = {} as Record<string, string>;
let app: INestApplication;
let portalOrigin = '';
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.71.${100 + Math.floor(++viewers / 250)}.${viewers % 250}`;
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

/** A browser on one firm's link page: its own IP, its cookie jar and the portal's origin. */
function visitor(slug: string) {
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
    if (method !== 'get') req = req.set('origin', portalOrigin);
    return (body ? req.send(body) : req).then(keep);
  };
  return {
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

/** The newest email of a template to a client's login. */
const lastMail = (key: ClientKey, template: 'intake.sent' | 'intake.reminder' = 'intake.sent') =>
  outbox.filter((m) => m.template === template && m.to === logins[key].email).at(-1);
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
async function open(token: string, slug = firms.a.slug): Promise<{ v: Visitor; res: Response }> {
  const v = visitor(slug);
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
      select: { status: true, expiresAt: true, accessTokenHash: true, accessTokenExpiresAt: true },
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
    for (const key of CLIENTS) {
      const p = logins[key];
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
      await tx.clientAccount.create({
        data: {
          businessId,
          userId: logins[key].id,
          clientId: client.id,
          email: logins[key].email,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
        },
      });
    }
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
    const { v, res } = await open(tokenOf(lastMail('flow'))!);
    const shown = LinkIntake.parse(ok(res));
    expect(shown).toMatchObject({ id, recipient: 'CLIENT', status: 'SENT', canEdit: true });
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

    const sent = LinkIntake.parse(ok(await v.post('/submit', { consent: true })));
    expect(sent).toMatchObject({ status: 'SUBMITTED', canEdit: false });
    const audit = await inFirmA((tx) =>
      tx.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'intake.submitted' } }),
    );
    expect(audit.metadata).toMatchObject({ via: 'link' });
    expectError(
      await v.put('/steps/goals', { answers: stepAnswers('goals') }),
      409,
      'INTAKE_LOCKED',
    );

    // Completed by the firm: the link opens nothing any more.
    ok(await firmCall('post', `/intakes/${id}/complete`, {}));
    expectError(await v.get(), 410, 'LINK_INVALID');
    expectError((await open(tokenOf(lastMail('flow'))!)).res, 410, 'LINK_INVALID');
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
