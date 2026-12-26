// End-to-end: R11 step 5, portal intake forms (contract B: packages/types/src/intake/schemas.ts
// and client.ts, every portal response parsed with its schemas), and the firm's send, review,
// Needs Correction and unlock (intakes.ts). The firm sends an intake for an ACTIVE engagement; the
// client (from the session) autosaves it step by step; SSNs are sealed at rest and come back as
// last 4. Only the PRIMARY login changes it. A submitted version is locked; Owner and Admin start
// the next version.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope, type TxClient } from '@firmivra/db';
import { testDatabaseUrls } from '@firmivra/db/testing';
import {
  INTAKE_LIMITS,
  IntakeList,
  IntakeUpload,
  IntakeView,
  MyIntake,
  MyIntakeList,
  OkResponse,
  SavedIntakeStep,
  UploadTicket,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { IntakeSignaturesService } from '../../src/agreements/intake-signatures.service.js';
import type { IntakeSignInput } from '../../src/intake/intake-signing.js';
import { IntakesService } from '../../src/intake/intakes.service.js';
import type { SignedBy } from '../../src/intake/intake-submit.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import {
  NOTIFY_SERVICE,
  type NotifyMessage,
  type NotifyService,
} from '../../src/notify/notify.types.js';
import { DOCUMENTS_CONFIG } from '../../src/storage/config.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../../src/storage/document-storage.js';
import { bigPdf, MemoryUploads, ticketKey } from '../memory-uploads.js';
import { pdf, sha256 } from '../office-files.js';

/** Storage in memory: `uploads.send(ticket, bytes)` is the browser's PUT (or its parts). */
const objects = new Map<string, Buffer>();
const uploads = new MemoryUploads(objects);
const storage: DocumentStorage = {
  presignUpload: (f) => uploads.presign(f),
  completeUpload: (key, uploadId, sizeBytes) => uploads.complete(key, uploadId, sizeBytes),
  abortUpload: (key, uploadId) => uploads.abort(key, uploadId),
  head: (key, { checksum = false } = {}) => {
    const b = objects.get(key);
    return Promise.resolve(
      b
        ? { sizeBytes: b.length, sha256: checksum ? sha256(b) : null, contentEncoding: null }
        : null,
    );
  },
  read: (key) => Promise.resolve(objects.get(key) ?? null),
  remove: (key) => {
    objects.delete(key);
    return Promise.resolve();
  },
  presignDownload: (f) => Promise.resolve(`memory:${f.key}?download`),
} as DocumentStorage;

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r11i-${key}-${run}@r11.test` });
const people = {
  owner: person('owner'),
  staff: person('staff'),
  one: person('one'),
  two: person('two'),
  spouse: person('spouse'),
  ownerB: person('owner-b'),
  clientB: person('client-b'),
};
const ids = {
  firmA: '',
  firmB: '',
  slugA: `r11i-a-${run}`,
  slugB: `r11i-b-${run}`,
  clientOne: '',
  clientTwo: '',
  accountOne: '',
  tax: '',
  other: '',
  pending: '',
  twoTax: '',
  submitTax: '',
  expiring: '',
  closing: '',
  intake: '',
  sent: '',
};

let app: INestApplication;
const tokens = new Map<string, string>();

async function tokenFor(email: string): Promise<string> {
  const cached = tokens.get(email);
  if (cached) return cached;
  const res = await request(app.getHttpServer())
    .post('/api/v1/dev/token')
    .send({ email })
    .expect(200);
  const token = (res.body as { token: string }).token;
  tokens.set(email, token);
  return token;
}

async function portal(
  method: 'get' | 'post' | 'put' | 'delete',
  path: string,
  who: { email: string },
  body?: object,
  slug = ids.slugA,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/portal/${slug}/me/intakes${path}`)
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

async function firm(
  method: 'get' | 'post',
  path: string,
  who: { email: string },
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res;
};
/** Contract B's portal intake. */
const mine = (res: Response) => MyIntake.parse(ok(res).body);
/** The firm's view (intakes.ts). */
const view = (res: Response) => IntakeView.parse(ok(res).body);
const saved = (res: Response) => SavedIntakeStep.parse(ok(res).body);
/** The firm (Owner) sends client One's engagement its intake. */
const send = async (engagementId: string, body: object = {}) =>
  IntakeView.parse(
    ok(await firm('post', `/engagements/${engagementId}/intakes`, people.owner, body), 201).body,
  );

/** Until another backend waits for a lock (at most 5 s): a request blocked on a row lock. */
async function waitForLockWait(): Promise<void> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
  try {
    for (let i = 0; i < 50; i++) {
      const [row] = await owner.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`;
      if (row && row.n > 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('NO LOCK WAIT SEEN');
  } finally {
    await owner.$disconnect();
  }
}

/** One owner-role transaction in firm A, optionally as a signed-in user. */
async function inFirm<T>(fn: (tx: TxClient) => Promise<T>, actorUserId?: string): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
  try {
    return await runInScope(owner, { kind: 'business', businessId: ids.firmA, actorUserId }, fn);
  } finally {
    await owner.$disconnect();
  }
}

/** Firm A's Max file size per file (Intake Form Settings); null takes its settings row away. */
const fileSizeLimit = (mb: number | null) =>
  inFirm(async (tx) => {
    const where = { businessId: ids.firmA };
    if (mb === null) await tx.intakeSettings.deleteMany({ where });
    else
      await tx.intakeSettings.upsert({
        where,
        create: { ...where, maxFileSizeMb: mb },
        update: { maxFileSizeMb: mb },
      });
  });

const ACKS = [
  { key: 'read', label: 'I read it', text: 'Synthetic acknowledgment.', required: true },
];
/** Firm A's current firm-wide agreement version (synthetic), which a signature covers. */
let firmWide: { id: string; agreementId: string; bodySha256: string; pdfSha256: string | null };

/** Publishes a new firm-wide agreement for firm A (as the owner client, like the seed). */
const publishFirmWide = () =>
  inFirm(async (tx) => {
    const agreement = await tx.firmAgreement.create({
      data: { businessId: ids.firmA, scope: 'ALL_INTAKES', createdByUserId: people.owner.id },
    });
    firmWide = await tx.firmAgreementVersion.create({
      data: {
        businessId: ids.firmA,
        agreementId: agreement.id,
        version: 1,
        title: 'Client intake agreement (sample)',
        bodyMarkdown: '# Sample agreement\n\nNot legal text.',
        acknowledgments: ACKS,
        publishedByUserId: people.owner.id,
      },
      select: { id: true, agreementId: true, bodySha256: true, pdfSha256: true },
    });
    return agreement.id;
  });

/**
 * Test stand-in for R14's sign(): the intake_signatures row the database needs for a submit,
 * covering the firm-wide version, by the signing client's login (the transaction's actor), with
 * the names and source the submit gave.
 */
const signAsOne = async (tx: TxClient, input: IntakeSignInput): Promise<SignedBy> => {
  if (input.signer.kind !== 'client') throw new Error('a portal signer');
  const sig = await tx.intakeSignature.create({
    data: {
      businessId: input.businessId,
      submissionId: input.submissionId,
      intakeId: input.intakeId,
      clientAccountId: input.signer.clientAccountId,
      printedName: input.signature.signer.printedName,
      signatureText:
        input.signature.signer.method === 'TYPED'
          ? input.signature.signer.typedSignature
          : input.signature.signer.printedName,
      acknowledgments: ACKS.map((a) => ({ agreementVersionId: firmWide.id, ...a, checked: true })),
      answersSha256: '0'.repeat(64), // replaced by the database
      evidenceSha256: sha256(Buffer.from(randomUUID())),
      ip: input.ip,
      userAgent: input.userAgent,
      agreements: {
        create: {
          agreementVersionId: firmWide.id,
          bodySha256: firmWide.bodySha256,
          pdfSha256: firmWide.pdfSha256,
        },
      },
    },
  });
  return { name: sig.printedName, signedAt: sig.signedAt, ip: sig.ip, userAgent: sig.userAgent };
};
/**
 * The submits sign with R14's IntakeSignaturesService (INTAKE_SIGNING), watched: the submission
 * of each call, and `hold`, which a call waits for before it signs (inside the submit's
 * transaction).
 */
const signed: string[] = [];
/** Intake Form Settings > Notify additional emails (I7): the notices, recorded, not sent. */
const notices: NotifyMessage[] = [];
/** Send confirmation email to client: the confirmations, recorded, not sent. */
const confirmations: NotifyMessage[] = [];
let hold: { entered: () => void; until: Promise<void> } | null = null;
/**
 * How many of the next submit attempts get a save landing between their check and their lock:
 * right after the check reads the intake's files (each attempt's first read; the second is under
 * the lock), the draft's city flips between two valid answers.
 */
let landSaves = 0;
let slotReads = 0;
const landSave = (intakeId: string) =>
  inFirm(
    (tx) => tx.$executeRaw`
      UPDATE intake_submissions
      SET answers = answers || jsonb_build_object('city',
        CASE WHEN answers->>'city' = 'Atlanta' THEN 'Decatur' ELSE 'Atlanta' END)
      WHERE intake_id = ${intakeId}::uuid AND submitted_at IS NULL`,
  );

/** Contract B's signature for firm A's current firm-wide agreement, by client One. */
const signature = (name = 'One Sample', typed = name) => ({
  agreements: [{ agreementId: firmWide.agreementId, version: 1, bodySha256: firmWide.bodySha256 }],
  acknowledgments: [{ agreementId: firmWide.agreementId, key: 'read' }],
  signer: { printedName: name, method: 'TYPED' as const, typedSignature: typed },
});

/** What a submit does to the database (submit itself waits on R14's signing service). */
const markSubmitted = (intakeId: string) =>
  inFirm(async (tx) => {
    const draft = await tx.intakeSubmission.findFirstOrThrow({
      where: { intakeId },
      orderBy: { version: 'desc' },
    });
    const signed = await signAsOne(tx, {
      businessId: ids.firmA,
      intakeId,
      submissionId: draft.id,
      serviceId: null,
      signer: { kind: 'client', clientAccountId: ids.accountOne },
      signature: signature(),
      ip: '203.0.113.7',
      userAgent: 'test',
    });
    await tx.intakeSubmission.update({
      where: { id: draft.id },
      data: {
        submittedAt: new Date(),
        signerName: signed.name,
        signedAt: signed.signedAt,
        signerIp: signed.ip,
        signerUserAgent: signed.userAgent,
      },
    });
    await tx.intake.update({
      where: { id: intakeId },
      data: { status: 'SUBMITTED', correctionNote: null },
    });
  }, people.one.id);

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      const pool = ['one', 'two', 'spouse', 'clientB'].includes(key) ? 'CLIENT' : 'STAFF';
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool, email: p.email, name: `Fake ${key}` },
      });
    }
    ids.firmA = (
      await tx.business.create({ data: { slug: ids.slugA, name: 'A', status: 'ACTIVE' } })
    ).id;
    ids.firmB = (
      await tx.business.create({ data: { slug: ids.slugB, name: 'B', status: 'ACTIVE' } })
    ).id;
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    const A = { businessId: ids.firmA };
    for (const [userId, role] of [
      [people.owner.id, 'OWNER'],
      [people.staff.id, 'STAFF'],
    ] as const) {
      await tx.membership.create({ data: { ...A, userId, role, status: 'ACTIVE' } });
    }
    ids.clientOne = (
      await tx.client.create({
        data: { ...A, displayName: 'One', assignedUserId: people.staff.id },
      })
    ).id;
    ids.clientTwo = (await tx.client.create({ data: { ...A, displayName: 'Two' } })).id;
    for (const [p, clientId] of [
      [people.one, ids.clientOne],
      [people.two, ids.clientTwo],
    ] as const) {
      const account = await tx.clientAccount.create({
        data: {
          ...A,
          userId: p.id,
          clientId,
          email: p.email,
          portalRole: 'PRIMARY',
          status: 'ACTIVE',
        },
      });
      if (p === people.one) ids.accountOne = account.id;
    }
    // Client One's spouse: a second login of the same record, which reads but never changes.
    await tx.clientAccount.create({
      data: {
        ...A,
        userId: people.spouse.id,
        clientId: ids.clientOne,
        email: people.spouse.email,
        portalRole: 'SPOUSE',
        status: 'ACTIVE',
      },
    });
    const tax = await tx.service.create({ data: { ...A, kind: 'ANNUAL_TAX', name: `Tax ${run}` } });
    const other = await tx.service.create({ data: { ...A, kind: 'OTHER', name: `Other ${run}` } });
    const engagement = (clientId: string, serviceId: string, title: string, status = 'ACTIVE') =>
      tx.engagement
        .create({
          data: { ...A, clientId, serviceId, title, taxYear: 2025, status: status as 'ACTIVE' },
        })
        .then((e) => e.id);
    ids.tax = await engagement(ids.clientOne, tax.id, '2025 return');
    ids.other = await engagement(ids.clientOne, other.id, 'Other work');
    ids.pending = await engagement(ids.clientOne, tax.id, 'Not yet', 'PENDING');
    ids.twoTax = await engagement(ids.clientTwo, tax.id, 'Two return');
    ids.submitTax = await engagement(ids.clientOne, tax.id, '2025 amended');
    ids.expiring = await engagement(ids.clientOne, tax.id, '2025 expiring');
    ids.closing = await engagement(ids.clientOne, tax.id, '2025 closing');
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmB }, async (tx) => {
    const B = { businessId: ids.firmB };
    await tx.membership.create({
      data: { ...B, userId: people.ownerB.id, role: 'OWNER', status: 'ACTIVE' },
    });
    // Intake guide A SH-06.5: firm B lists its own address; firm A's submits never reach it.
    await tx.intakeSettings.create({
      data: { ...B, notifyAdditionalEmails: ['office-b@r11.test'] },
    });
    const client = await tx.client.create({ data: { ...B, displayName: 'B client' } });
    await tx.clientAccount.create({
      data: {
        ...B,
        userId: people.clientB.id,
        clientId: client.id,
        email: people.clientB.email,
        portalRole: 'PRIMARY',
        status: 'ACTIVE',
      },
    });
  });
  await owner.$disconnect();
  await publishFirmWide();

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
    .useValue({ bucket: 'unused', region: 'us-east-1', forcePathStyle: true, scanMode: 'local' })
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  const notify = nest.get<NotifyService>(NOTIFY_SERVICE);
  const realSend = notify.send.bind(notify);
  notify.send = async (message) => {
    if (message.template === 'intake.received') {
      confirmations.push(message as NotifyMessage);
      return;
    }
    if (message.template !== 'intake.submitted-notice') return realSend(message);
    notices.push(message as NotifyMessage);
    // A send that went out has a result (#74: History counts only those).
    return { providerMessageId: null };
  };
  const signatures = nest.get(IntakeSignaturesService);
  const sign = signatures.sign.bind(signatures);
  signatures.sign = async (tx, input) => {
    signed.push(input.submissionId);
    if (hold) {
      hold.entered();
      await hold.until;
    }
    return sign(tx, input);
  };
  const intakes = nest.get(IntakesService);
  const slotFiles = intakes['slotFiles'].bind(intakes);
  intakes['slotFiles'] = async (tx, businessId, intakeId) => {
    const files = await slotFiles(tx, businessId, intakeId);
    if (landSaves > 0 && slotReads++ % 2 === 0) {
      landSaves--;
      await landSave(intakeId);
    }
    return files;
  };
  await nest.listen(0, '127.0.0.1');
  app = nest;
});

afterAll(async () => {
  await app.close();
});

describe('portal: list, read and autosave', () => {
  it("the firm sends an intake; the client lists and opens it in contract B's shapes", async () => {
    expect(codeOf(await firm('post', `/engagements/${ids.other}/intakes`, people.owner, {}))).toBe(
      'NO_INTAKE_FORM',
    );
    expect(
      codeOf(await firm('post', `/engagements/${ids.pending}/intakes`, people.owner, {})),
    ).toBe('ENGAGEMENT_NOT_ACTIVE');
    const sent = await send(ids.tax, { dueOn: '2026-12-01' });
    expect(sent).toMatchObject({ status: 'SENT', version: 1, formVersion: 1, locked: false });
    ids.intake = sent.id;

    const list = MyIntakeList.parse(ok(await portal('get', '', people.one)).body);
    expect(list.items).toEqual([
      {
        id: ids.intake,
        form: 'ANNUAL_TAX',
        title: sent.definition.title,
        service: { id: ids.tax, title: '2025 return' },
        status: 'SENT',
        dueOn: '2026-12-01',
        version: 1,
        submittedAt: null,
        correction: null,
        updatedAt: expect.any(String) as string,
      },
    ]);
    const intake = mine(await portal('get', `/${ids.intake}`, people.one));
    expect(intake).toMatchObject({
      id: ids.intake,
      status: 'SENT',
      taxYear: 2025,
      answers: {},
      uploads: [],
      savedSteps: [],
      signature: null,
      canEdit: true,
      canSubmit: true,
    });
    expect(intake.definition.key).toBe('ANNUAL_TAX');
    // Intake Review 2 23-h: the form keeps its progress bar (no setting turned it off).
    expect(intake.showProgressBar).toBe(true);
    // The spouse's login reads the same intake but may not change it.
    const spouse = mine(await portal('get', `/${ids.intake}`, people.spouse));
    expect(spouse).toMatchObject({ id: ids.intake, canEdit: false, canSubmit: false });
  });

  it('saves a step, seals the SSN at rest and returns its last 4 only', async () => {
    const first = saved(
      await portal('put', `/${ids.intake}/steps/personal`, people.one, {
        answers: { firstName: 'One', lastName: 'Sample', ssn: '123-45-6789' },
      }),
    );
    expect(first.step).toBe('personal');
    const read = mine(await portal('get', `/${ids.intake}`, people.one));
    // The first save moves it from SENT to IN_PROGRESS.
    expect(read).toMatchObject({
      status: 'IN_PROGRESS',
      answers: { firstName: 'One', ssn: { last4: '6789' } },
      savedSteps: ['personal'],
    });
    expect(read.updatedAt >= first.savedAt).toBe(true);
    const stored = await inFirm((tx) =>
      tx.intakeSubmission.findFirstOrThrow({ where: { intakeId: ids.intake } }),
    );
    expect(JSON.stringify(stored.answers)).not.toContain('123-45-6789');
    expect(JSON.stringify(stored.answers)).not.toContain('123456789');

    // An unchanged number comes back as its last 4 and keeps the stored one.
    saved(
      await portal('put', `/${ids.intake}/steps/personal`, people.one, {
        answers: { firstName: 'Uno', lastName: 'Sample', ssn: { last4: '6789' } },
      }),
    );
    expect(mine(await portal('get', `/${ids.intake}`, people.one)).answers).toMatchObject({
      firstName: 'Uno',
      ssn: { last4: '6789' },
    });
    const wrong = await portal('put', `/${ids.intake}/steps/personal`, people.one, {
      answers: { ssn: { last4: '0000' } },
    });
    expect(codeOf(wrong)).toBe('VALIDATION_FAILED');
    const unknown = await portal('put', `/${ids.intake}/steps/personal`, people.one, {
      answers: { notAField: 'x' },
    });
    expect(codeOf(unknown)).toBe('VALIDATION_FAILED');
    expect(
      codeOf(await portal('put', `/${ids.intake}/steps/nope`, people.one, { answers: {} })),
    ).toBe('VALIDATION_FAILED');
  });

  it('only the PRIMARY login changes it: the spouse gets 403 FORBIDDEN and nothing is saved', async () => {
    const before = mine(await portal('get', `/${ids.intake}`, people.one));
    const save = await portal('put', `/${ids.intake}/steps/personal`, people.spouse, {
      answers: { firstName: 'Spouse' },
    });
    expect(save.status).toBe(403);
    expect(codeOf(save)).toBe('FORBIDDEN');
    const upload = await portal('post', `/${ids.intake}/uploads`, people.spouse, {
      slot: 'incomeDocuments',
      fileName: 'w2.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
      sha256: 'a'.repeat(64),
    });
    expect(codeOf(upload)).toBe('FORBIDDEN');
    const confirm = await portal('post', `/${ids.intake}/uploads/confirm`, people.spouse, {
      uploadToken: 'fake-token',
    });
    expect(codeOf(confirm)).toBe('FORBIDDEN');
    const submit = await portal('post', `/${ids.intake}/submit`, people.spouse, {
      signature: {
        agreements: [{ agreementId: randomUUID(), version: 1, bodySha256: 'a'.repeat(64) }],
        acknowledgments: [],
        signer: { printedName: 'Spouse', method: 'TYPED', typedSignature: 'Spouse' },
      },
    });
    expect(codeOf(submit)).toBe('FORBIDDEN');
    expect(signed).toEqual([]);
    expect(mine(await portal('get', `/${ids.intake}`, people.one))).toEqual(before);
  });

  it("another client, and the same person at another firm, can't reach it", async () => {
    expect((await portal('get', `/${ids.intake}`, people.two)).status).toBe(404);
    const save = await portal('put', `/${ids.intake}/steps/personal`, people.two, {
      answers: { firstName: 'X' },
    });
    expect(save.status).toBe(404);
    const b = await portal('get', `/${ids.intake}`, people.clientB, undefined, ids.slugB);
    expect(b.status).toBe(404);
    const list = MyIntakeList.parse(ok(await portal('get', '', people.two)).body);
    expect(list.items).toEqual([]);
  });

  it('an EXPIRED intake reads, and every change is 410 INTAKE_EXPIRED (403 first for the spouse)', async () => {
    const sent = await send(ids.expiring);
    await inFirm((tx) => tx.intake.update({ where: { id: sent.id }, data: { status: 'EXPIRED' } }));
    ids.expiring = sent.id;
    const read = mine(await portal('get', `/${sent.id}`, people.one));
    expect(read).toMatchObject({ status: 'EXPIRED', canEdit: false, canSubmit: false });
    const save = await portal('put', `/${sent.id}/steps/personal`, people.one, { answers: {} });
    expect(save.status).toBe(410);
    expect(codeOf(save)).toBe('INTAKE_EXPIRED');
    const ticket = await portal('post', `/${sent.id}/uploads`, people.one, {
      slot: 'incomeDocuments',
      fileName: 'w2.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1000,
      sha256: 'a'.repeat(64),
    });
    expect(codeOf(ticket)).toBe('INTAKE_EXPIRED');
    const spouse = await portal('put', `/${sent.id}/steps/personal`, people.spouse, {
      answers: {},
    });
    expect(codeOf(spouse)).toBe('FORBIDDEN');
  });

  it('lists open ones first by due date, then the rest', async () => {
    const closing = await send(ids.closing, { dueOn: '2026-11-01' });
    ids.closing = closing.id;
    const list = MyIntakeList.parse(ok(await portal('get', '', people.one)).body);
    expect(list.items.map((i) => i.id)).toEqual([ids.closing, ids.intake, ids.expiring]);
  });
});

describe('firm: send, review, correct and unlock', () => {
  it("lists a client's intakes for the members who reach the client", async () => {
    const owner = IntakeList.parse(
      ok(await firm('get', `/clients/${ids.clientOne}/intakes`, people.owner)).body,
    );
    expect(owner.items.map((i) => i.id)).toContain(ids.intake);
    ok(await firm('get', `/clients/${ids.clientOne}/intakes`, people.staff));
    expect((await firm('get', `/clients/${ids.clientTwo}/intakes`, people.staff)).status).toBe(404);
    const b = await firm('get', `/intakes/${ids.intake}`, people.ownerB, undefined, ids.firmB);
    expect(b.status).toBe(404);
    const detail = view(await firm('get', `/intakes/${ids.intake}`, people.staff));
    expect(detail.answers['ssn']).toEqual({ last4: '6789' });
  });

  it('sends an intake once per open engagement', async () => {
    const sent = IntakeView.parse(
      ok(
        await firm('post', `/engagements/${ids.twoTax}/intakes`, people.owner, {
          dueOn: '2026-12-01',
        }),
        201,
      ).body,
    );
    expect(sent).toMatchObject({ status: 'SENT', dueOn: '2026-12-01', version: 1 });
    ids.sent = sent.id;
    expect(codeOf(await firm('post', `/engagements/${ids.twoTax}/intakes`, people.owner, {}))).toBe(
      'INTAKE_OPEN',
    );
    expect(
      (await firm('post', `/engagements/${ids.twoTax}/intakes`, people.staff, {})).status,
    ).toBe(404);
    saved(
      await portal('put', `/${ids.sent}/steps/personal`, people.two, {
        answers: { firstName: 'Two' },
      }),
    );
    expect(mine(await portal('get', `/${ids.sent}`, people.two)).status).toBe('IN_PROGRESS');
  });

  it('a submitted version is locked; Owner and Admin ask for corrections as a new version', async () => {
    expect(
      codeOf(
        await firm('post', `/intakes/${ids.intake}/request-correction`, people.owner, {
          note: 'x',
        }),
      ),
    ).toBe('INVALID_STATUS');
    await markSubmitted(ids.intake);
    const submitted = mine(await portal('get', `/${ids.intake}`, people.one));
    expect(submitted).toMatchObject({
      status: 'SUBMITTED',
      canEdit: false,
      canSubmit: false,
      correction: null,
      signature: { printedName: 'One Sample' },
    });
    expect(submitted.submittedAt).not.toBeNull();
    expect(codeOf(await firm('post', `/engagements/${ids.tax}/intakes`, people.owner, {}))).toBe(
      'INTAKE_OPEN',
    );
    const locked = await portal('put', `/${ids.intake}/steps/personal`, people.one, {
      answers: { firstName: 'Late' },
    });
    expect(locked.status).toBe(409);
    expect(codeOf(locked)).toBe('INTAKE_LOCKED');
    const asStaff = await firm('post', `/intakes/${ids.intake}/request-correction`, people.staff, {
      note: 'Fix the address',
    });
    expect(asStaff.status).toBe(403);
    const corrected = view(
      await firm('post', `/intakes/${ids.intake}/request-correction`, people.owner, {
        note: 'Please fix the address.\nThanks',
      }),
    );
    expect(corrected).toMatchObject({
      status: 'NEEDS_CORRECTION',
      version: 2,
      locked: false,
      correctionNote: 'Please fix the address.\nThanks',
    });
    const reopened = mine(await portal('get', `/${ids.intake}`, people.one));
    expect(reopened).toMatchObject({
      status: 'NEEDS_CORRECTION',
      version: 2,
      canEdit: true,
      correction: { note: 'Please fix the address.\nThanks' },
      answers: { firstName: 'Uno', ssn: { last4: '6789' } },
      savedSteps: ['personal'],
      // The version 1 the firm reviewed was signed.
      signature: { printedName: 'One Sample' },
    });
    expect(reopened.submittedAt).not.toBeNull();
    saved(
      await portal('put', `/${ids.intake}/steps/personal`, people.one, {
        answers: { firstName: 'Fixed', ssn: { last4: '6789' } },
      }),
    );
    expect(mine(await portal('get', `/${ids.intake}`, people.one))).toMatchObject({
      status: 'NEEDS_CORRECTION',
      version: 2,
      answers: { firstName: 'Fixed' },
    });
    const audit = await inFirm((tx) =>
      tx.auditLog.findMany({ where: { businessId: ids.firmA, entityId: ids.intake } }),
    );
    expect(audit.map((a) => a.action)).toContain('intake.correction_requested');
    expect(audit.map((a) => a.action)).toContain('intake.step_saved');
    expect(JSON.stringify(audit)).not.toContain('fix the address');
  });

  it('reviews, completes, and unlocks a completed intake as the next version', async () => {
    await markSubmitted(ids.intake);
    expect(view(await firm('post', `/intakes/${ids.intake}/review`, people.staff, {})).status).toBe(
      'UNDER_REVIEW',
    );
    expect(codeOf(await firm('post', `/intakes/${ids.intake}/review`, people.staff, {}))).toBe(
      'INVALID_STATUS',
    );
    expect(
      view(await firm('post', `/intakes/${ids.intake}/complete`, people.staff, {})).status,
    ).toBe('COMPLETED');
    expect((await firm('post', `/intakes/${ids.intake}/unlock`, people.staff, {})).status).toBe(
      403,
    );
    const unlocked = view(await firm('post', `/intakes/${ids.intake}/unlock`, people.owner, {}));
    expect(unlocked).toMatchObject({
      status: 'IN_PROGRESS',
      version: 3,
      correctionNote: null,
      locked: false,
    });
  });

  it('N8-17: Accept completes a submitted intake and its New client becomes Active; submitting alone never does', async () => {
    const statusOf = async () =>
      (
        await inFirm((tx) =>
          tx.client.findFirstOrThrow({ where: { id: ids.clientOne }, select: { status: true } }),
        )
      ).status;
    const setStatus = (status: 'NEW' | 'ON_HOLD') =>
      inFirm((tx) =>
        tx.client.updateMany({
          where: { businessId: ids.firmA, id: ids.clientOne },
          data: { status },
        }),
      );
    const activation = (clientId: string) =>
      inFirm((tx) =>
        tx.auditLog.findFirst({
          where: { businessId: ids.firmA, entityId: clientId, action: 'client.updated' },
          orderBy: { createdAt: 'desc' },
          select: { metadata: true },
        }),
      );
    await setStatus('NEW');
    await markSubmitted(ids.intake);
    // Submitted: still New.
    expect(await statusOf()).toBe('NEW');
    expect(
      codeOf(await firm('post', `/intakes/${ids.intake}/accept`, people.ownerB, {}, ids.firmB)),
    ).toBe('NOT_FOUND');
    expect(view(await firm('post', `/intakes/${ids.intake}/accept`, people.staff, {})).status).toBe(
      'COMPLETED',
    );
    expect(await statusOf()).toBe('ACTIVE');
    expect((await activation(ids.clientOne))?.metadata).toEqual({
      fields: ['status'],
      from: 'NEW',
      to: 'ACTIVE',
      via: 'intake_accepted',
    });
    expect(codeOf(await firm('post', `/intakes/${ids.intake}/accept`, people.staff, {}))).toBe(
      'INVALID_STATUS',
    );
    // A client past New (On Hold here) stays as it is: a manual status always stands.
    await setStatus('ON_HOLD');
    view(await firm('post', `/intakes/${ids.intake}/unlock`, people.owner, {}));
    await markSubmitted(ids.intake);
    expect(view(await firm('post', `/intakes/${ids.intake}/accept`, people.owner, {})).status).toBe(
      'COMPLETED',
    );
    expect(await statusOf()).toBe('ON_HOLD');
    const accepted = await inFirm((tx) =>
      tx.auditLog.findMany({
        where: { businessId: ids.firmA, entityId: ids.intake, action: 'intake.accepted' },
        orderBy: { createdAt: 'asc' },
        select: { metadata: true },
      }),
    );
    expect(accepted.map((a) => a.metadata)).toEqual([
      { clientId: ids.clientOne, clientActivated: true },
      { clientId: ids.clientOne, clientActivated: false },
    ]);
    // Left as the test before left it: open again, for the upload tests that follow.
    view(await firm('post', `/intakes/${ids.intake}/unlock`, people.owner, {}));
    await setStatus('NEW');
  });
});

describe('portal: uploads', () => {
  const bytes = pdf('intake upload');
  const ticket = (intakeId: string, slot: string, who = people.one) =>
    portal('post', `/${intakeId}/uploads`, who, {
      slot,
      fileName: `${slot}.pdf`,
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
    });

  it("puts a file in an open intake's slot, and takes it out again", async () => {
    // The intake of ids.tax is IN_PROGRESS (version 3) after the firm unlocked it.
    const t = UploadTicket.parse(ok(await ticket(ids.intake, 'incomeDocuments')).body);
    uploads.send(t, bytes);
    const file = IntakeUpload.parse(
      ok(
        await portal('post', `/${ids.intake}/uploads/confirm`, people.one, {
          uploadToken: t.uploadToken,
        }),
      ).body,
    );
    expect(file).toMatchObject({
      slot: 'incomeDocuments',
      fileName: 'incomeDocuments.pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      status: 'READY',
    });
    const withFile = mine(await portal('get', `/${ids.intake}`, people.one));
    expect(withFile.uploads).toEqual([file]);
    const stored = await inFirm((tx) => tx.document.findUniqueOrThrow({ where: { id: file.id } }));
    expect(stored).toMatchObject({ intakeId: ids.intake, intakeSlot: 'incomeDocuments' });

    const spouse = await portal('delete', `/${ids.intake}/uploads/${file.id}`, people.spouse);
    expect(codeOf(spouse)).toBe('FORBIDDEN');
    const removed = OkResponse.parse(
      ok(await portal('delete', `/${ids.intake}/uploads/${file.id}`, people.one)).body,
    );
    expect(removed).toEqual({ ok: true });
    expect(mine(await portal('get', `/${ids.intake}`, people.one)).uploads).toEqual([]);
    // It stays one of the client's documents.
    const kept = await inFirm((tx) => tx.document.findUniqueOrThrow({ where: { id: file.id } }));
    expect(kept).toMatchObject({ intakeId: null, intakeSlot: null, clientId: ids.clientOne });
    expect((await portal('delete', `/${ids.intake}/uploads/${file.id}`, people.one)).status).toBe(
      404,
    );
    const audit = await inFirm((tx) =>
      tx.auditLog.count({ where: { entityId: ids.intake, action: 'intake.upload_removed' } }),
    );
    expect(audit).toBe(1);
  });

  it('takes a file over 16 MB as a multipart upload that confirm completes', async () => {
    // The firm takes files up to 100 MB (Intake Form Settings; 10 MB until it chooses).
    await fileSizeLimit(100);
    const big = bigPdf();
    const t = UploadTicket.parse(
      ok(
        await portal('post', `/${ids.intake}/uploads`, people.one, {
          slot: 'incomeDocuments',
          fileName: 'big-income.pdf',
          contentType: 'application/pdf',
          sizeBytes: big.length,
          sha256: sha256(big),
        }),
      ).body,
    );
    expect(t.method).toBe('MULTIPART');
    uploads.send(t, big);
    const file = IntakeUpload.parse(
      ok(
        await portal('post', `/${ids.intake}/uploads/confirm`, people.one, {
          uploadToken: t.uploadToken,
        }),
      ).body,
    );
    expect(file).toMatchObject({ slot: 'incomeDocuments', sizeBytes: big.length });
    expect(objects.get(ticketKey(t))?.equals(big)).toBe(true);
    expect((await portal('delete', `/${ids.intake}/uploads/${file.id}`, people.one)).status).toBe(
      200,
    );
  });

  it('refuses a slot that is not an upload field, another client, and a closed service', async () => {
    expect(codeOf(await ticket(ids.intake, 'firstName'))).toBe('VALIDATION_FAILED');
    expect((await ticket(ids.intake, 'incomeDocuments', people.two)).status).toBe(404);
    const b = await portal('post', `/${ids.intake}/uploads`, people.clientB, {}, ids.slugB);
    expect([400, 404]).toContain(b.status);
    // The engagement of an open intake is no longer ACTIVE: 409 NO_OPEN_SERVICE.
    const intake = mine(await portal('get', `/${ids.closing}`, people.one));
    await inFirm((tx) =>
      tx.engagement.update({
        where: { id: intake.service.id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      }),
    );
    const closed = await ticket(ids.closing, 'incomeDocuments');
    expect(closed.status).toBe(409);
    expect(codeOf(closed)).toBe('NO_OPEN_SERVICE');
  });
});

describe("portal: uploads within the firm's Max file size per file (I10)", () => {
  const MB = 1024 * 1024;
  const ticket = (sizeBytes: number) =>
    portal('post', `/${ids.intake}/uploads`, people.one, {
      slot: 'incomeDocuments',
      fileName: 'statement.pdf',
      contentType: 'application/pdf',
      sizeBytes,
      sha256: sha256(Buffer.from(`synthetic ${sizeBytes}`)),
    });
  /** Refused at the ticket, naming the firm's limit, before storage is asked for anything. */
  const tooLarge = async (sizeBytes: number, mb: number) => {
    const open = uploads.open.size;
    const res = await ticket(sizeBytes);
    expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([400, 'VALIDATION_FAILED']);
    expect((res.body as { error: { details: unknown } }).error.details).toEqual([
      { path: 'sizeBytes', message: `Files can be at most ${mb} MB` },
    ]);
    expect(uploads.open.size).toBe(open);
  };

  it('10 MB while the firm has no intake settings', async () => {
    await fileSizeLimit(null);
    UploadTicket.parse(ok(await ticket(10 * MB)).body);
    await tooLarge(11 * MB, 10);
  });

  it('the size the firm chose: 50 MB takes 49 MB and refuses 51 MB', async () => {
    await fileSizeLimit(50);
    const t = UploadTicket.parse(ok(await ticket(49 * MB)).body);
    expect(t.method).toBe('MULTIPART');
    await tooLarge(51 * MB, 50);
  });

  it('a firm that saved 25 MB before I10 keeps it: 24 MB in, 26 MB refused', async () => {
    await fileSizeLimit(25);
    UploadTicket.parse(ok(await ticket(24 * MB)).body);
    await tooLarge(26 * MB, 25);
  });

  it("100 MB at most: the platform limit stays on top of the firm's", async () => {
    await fileSizeLimit(100);
    UploadTicket.parse(ok(await ticket(100 * MB)).body);
    const over = await ticket(100 * MB + 1);
    expect([over.status, codeOf(over)]).toEqual([400, 'VALIDATION_FAILED']);
  });

  it('a ticket keeps the size it was given: a limit lowered since does not refuse its confirm', async () => {
    await fileSizeLimit(10);
    const bytes = bigPdf(3 * MB);
    const t = UploadTicket.parse(
      ok(
        await portal('post', `/${ids.intake}/uploads`, people.one, {
          slot: 'incomeDocuments',
          fileName: 'statement.pdf',
          contentType: 'application/pdf',
          sizeBytes: bytes.length,
          sha256: sha256(bytes),
        }),
      ).body,
    );
    uploads.send(t, bytes);
    await fileSizeLimit(2);
    const file = IntakeUpload.parse(
      ok(
        await portal('post', `/${ids.intake}/uploads/confirm`, people.one, {
          uploadToken: t.uploadToken,
        }),
      ).body,
    );
    expect(file.sizeBytes).toBe(bytes.length);
    // A new ticket for the same file is refused now.
    await tooLarge(bytes.length, 2);
    expect((await portal('delete', `/${ids.intake}/uploads/${file.id}`, people.one)).status).toBe(
      200,
    );
    await fileSizeLimit(100);
  });

  it("the intake says the firm's own limit, so its upload fields show it first", async () => {
    const limit = async () => mine(await portal('get', `/${ids.intake}`, people.one)).maxFileSizeMb;
    await fileSizeLimit(null);
    expect(await limit()).toBe(10);
    await fileSizeLimit(50);
    expect(await limit()).toBe(50);
    await fileSizeLimit(100);
  });
});

describe('portal: upload limits, and the general My Documents route', () => {
  const bytes = pdf('limits');
  const intake = { id: '', engagementId: '' };
  const ticket = (slot: string) =>
    portal('post', `/${intake.id}/uploads`, people.one, {
      slot,
      fileName: `${slot}.pdf`,
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
    });
  /** A ticket for the slot whose file is PUT: its key. */
  const put = async (slot: string) => {
    const t = UploadTicket.parse(ok(await ticket(slot)).body);
    const key = ticketKey(t);
    uploads.send(t, bytes);
    return { token: t.uploadToken, key };
  };
  const confirm = (token: string) =>
    portal('post', `/${intake.id}/uploads/confirm`, people.one, { uploadToken: token });
  /** `n` files already in the slot (straight into the database). */
  const fill = (slot: string, n: number) =>
    inFirm((tx) =>
      tx.document.createMany({
        data: Array.from({ length: n }, (_, i) => ({
          businessId: ids.firmA,
          clientId: ids.clientOne,
          engagementId: intake.engagementId,
          intakeId: intake.id,
          intakeSlot: slot,
          direction: 'CLIENT_TO_FIRM' as const,
          fileName: `${slot}-${i}.pdf`,
          contentType: 'application/pdf',
          sizeBytes: 1024,
          sha256: 'c'.repeat(64),
          s3Key: `tenant/${ids.firmA}/documents/${randomUUID()}`,
          uploadedByUserId: people.one.id,
        })),
      }),
    );
  const saved = (key: string) => inFirm((tx) => tx.document.count({ where: { s3Key: key } }));
  const inSlot = (slot: string) =>
    inFirm((tx) => tx.document.count({ where: { intakeId: intake.id, intakeSlot: slot } }));

  it("an intake's ticket confirmed through My Documents is 404: its file is deleted, nothing saved", async () => {
    const serviceId = (
      await inFirm((tx) => tx.engagement.findUniqueOrThrow({ where: { id: ids.tax } }))
    ).serviceId;
    intake.engagementId = await inFirm((tx) =>
      tx.engagement
        .create({
          data: {
            businessId: ids.firmA,
            clientId: ids.clientOne,
            serviceId,
            title: '2025 limits',
            taxYear: 2025,
            status: 'ACTIVE',
          },
        })
        .then((e) => e.id),
    );
    intake.id = (await send(intake.engagementId)).id;
    const { token, key } = await put('governmentId');
    const general = await request(app.getHttpServer())
      .post(`/api/v1/portal/${ids.slugA}/me/documents/uploads/confirm`)
      .set('authorization', `Bearer ${await tokenFor(people.one.email)}`)
      .send({ uploadToken: token });
    expect(general.status, JSON.stringify(general.body)).toBe(404);
    expect(objects.has(key)).toBe(false);
    expect(await saved(key)).toBe(0);
    expect(mine(await portal('get', `/${intake.id}`, people.one)).uploads).toEqual([]);
    // Refused once: the intake's own route does not save it either.
    expect((await confirm(token)).status).not.toBe(200);
    expect(await saved(key)).toBe(0);
  });

  it("409 TOO_MANY_FILES at the ticket and at the confirm: the slot's maxFiles", async () => {
    const max = INTAKE_LIMITS.maxFilesPerSlot; // Annual Tax's slots take the most
    await fill('incomeDocuments', max);
    const full = await ticket('incomeDocuments');
    expect(full.status).toBe(409);
    expect(codeOf(full)).toBe('TOO_MANY_FILES');
    // A ticket for the last place, then another file takes it before the confirm.
    await fill('deductionDocuments', max - 1);
    const { token, key } = await put('deductionDocuments');
    await fill('deductionDocuments', 1);
    const late = await confirm(token);
    expect(late.status).toBe(409);
    expect(codeOf(late)).toBe('TOO_MANY_FILES');
    expect(objects.has(key)).toBe(false);
    expect(await saved(key)).toBe(0);
    expect(await inSlot('deductionDocuments')).toBe(max);
  });

  it('409 TOO_MANY_FILES at the ticket and at the confirm: INTAKE_LIMITS.maxFiles for the form', async () => {
    // 40 files so far; 49 leaves one place.
    await fill('governmentId', INTAKE_LIMITS.maxFiles - 2 * INTAKE_LIMITS.maxFilesPerSlot - 1);
    const { token, key } = await put('socialSecurityCard');
    await fill('dependentDocuments', 1);
    const full = await ticket('socialSecurityCard');
    expect(full.status).toBe(409);
    expect(codeOf(full)).toBe('TOO_MANY_FILES');
    const late = await confirm(token);
    expect(late.status).toBe(409);
    expect(codeOf(late)).toBe('TOO_MANY_FILES');
    expect(objects.has(key)).toBe(false);
    expect(await saved(key)).toBe(0);
    // At the limit the client's intake still reads (contract B: at most 50 uploads).
    const read = mine(await portal('get', `/${intake.id}`, people.one));
    expect(read.uploads).toHaveLength(INTAKE_LIMITS.maxFiles);
  });
});

describe('portal: submit', () => {
  const file = (intakeId: string, slot: string) =>
    inFirm((tx) =>
      tx.document
        .create({
          data: {
            businessId: ids.firmA,
            clientId: ids.clientOne,
            engagementId: ids.submitTax,
            intakeId,
            intakeSlot: slot,
            direction: 'CLIENT_TO_FIRM',
            fileName: `${slot}.pdf`,
            contentType: 'application/pdf',
            sizeBytes: 1024,
            sha256: 'b'.repeat(64),
            s3Key: `tenant/${ids.firmA}/documents/${randomUUID()}`,
            uploadedByUserId: people.one.id,
          },
          select: { id: true },
        })
        .then((d) => d.id),
    );
  const save = (intakeId: string, step: string, answers: object) =>
    portal('put', `/${intakeId}/steps/${step}`, people.one, { answers }).then(saved);

  // Review Two row 21: the firm asks for consent (the setting's default), so every submit gives it.
  const submit = (intakeId: string, body: object = { signature: signature() }) =>
    portal('post', `/${intakeId}/submit`, people.one, { consent: true, ...body });
  const signaturesOf = (intakeId: string) =>
    inFirm((tx) => tx.intakeSignature.count({ where: { intakeId } }));
  const sent = { intakeId: '', spouseId: '' };
  // Tax Returns Review 3 Missing 05: client One's annual return of the engagement submitted here.
  let submitReturn = '';
  beforeAll(async () => {
    submitReturn = await inFirm((tx) =>
      tx.taxReturn
        .create({
          data: {
            businessId: ids.firmA,
            clientId: ids.clientOne,
            engagementId: ids.submitTax,
            taxYear: 2025,
            filingType: 'INDIVIDUAL',
            formType: '1040',
          },
          select: { id: true },
        })
        .then((r) => r.id),
    );
  });

  it('checks the whole form; without a published firm-wide agreement 409 NO_INTAKE_AGREEMENT, nothing changed', async () => {
    const intake = await send(ids.submitTax);
    sent.intakeId = intake.id;
    await save(intake.id, 'personal', {
      firstName: 'One',
      lastName: 'Sample',
      dateOfBirth: '1985-04-12',
      phone: '(404) 555-0123',
      email: 'one.sample@r11.test',
      ssn: '900-12-3456',
      street: '100 Example Way',
      city: 'Atlanta',
      state: 'GA',
      zip: '30301',
      filingStatus: 'MARRIED_FILING_JOINTLY',
      claimedAsDependent: false,
      returnTypes: ['PERSONAL'],
      legalStatus: 'US_CITIZEN',
      armedForces: false,
      hasDependents: false,
    });
    // Incomplete: the spouse section and the documents are missing.
    expect(codeOf(await submit(intake.id))).toBe('VALIDATION_FAILED');
    expect(signed).toEqual([]);

    const spouseId = await file(intake.id, 'spouseGovernmentId');
    await file(intake.id, 'governmentId');
    // Single now: the spouse's ID slot is hidden, so its file leaves the form on submit.
    await save(intake.id, 'personal', {
      // Intake Review 3 AT: the tax year is required.
      taxYear: 2025,
      firstName: 'One',
      lastName: 'Sample',
      dateOfBirth: '1985-04-12',
      phone: '(404) 555-0123',
      email: 'one.sample@r11.test',
      ssn: { last4: '3456' },
      street: '100 Example Way',
      city: 'Atlanta',
      state: 'GA',
      zip: '30301',
      filingStatus: 'SINGLE',
      claimedAsDependent: false,
      returnTypes: ['PERSONAL'],
      legalStatus: 'US_CITIZEN',
      armedForces: false,
      hasDependents: false,
    });
    await save(intake.id, 'documents', {
      socialSecurityCard: { notAvailable: true, reason: 'Ordered a replacement card.' },
      certifyDocuments: true,
      // Intake Review 3 AT: the documents step ends with this acknowledgement.
      documentsAccountedFor: true,
    });
    await save(intake.id, 'review', { paymentPreference: 'PAY_AFTER' });
    sent.spouseId = spouseId;

    // The firm archives its firm-wide agreement and has none published: nothing to sign.
    const before = mine(await portal('get', `/${intake.id}`, people.one));
    await inFirm((tx) =>
      tx.firmAgreement.updateMany({
        where: { businessId: ids.firmA, scope: 'ALL_INTAKES', archivedAt: null },
        data: { archivedAt: new Date() },
      }),
    );
    const none = await submit(intake.id);
    expect(none.status).toBe(409);
    expect(none.body).toMatchObject({
      error: {
        code: 'NO_INTAKE_AGREEMENT',
        message:
          "This form can't be submitted yet: the firm hasn't published an agreement for this service. Please contact the firm.",
      },
    });
    // A firm-wide agreement with no published version is not one either.
    await inFirm((tx) =>
      tx.firmAgreement.create({
        data: { businessId: ids.firmA, scope: 'ALL_INTAKES', createdByUserId: people.owner.id },
      }),
    );
    expect(codeOf(await submit(intake.id))).toBe('NO_INTAKE_AGREEMENT');
    expect(signed).toEqual([]);
    const after = mine(await portal('get', `/${intake.id}`, people.one));
    expect(after).toEqual(before);
    expect(after).toMatchObject({ status: 'IN_PROGRESS', canSubmit: true, version: 1 });
    const unchanged = await inFirm(async (tx) => ({
      spouse: await tx.document.findUniqueOrThrow({ where: { id: spouseId } }),
      version: await tx.intakeSubmission.findFirstOrThrow({ where: { intakeId: intake.id } }),
      signatures: await tx.intakeSignature.count({ where: { intakeId: intake.id } }),
    }));
    expect(unchanged.spouse).toMatchObject({
      intakeId: intake.id,
      intakeSlot: 'spouseGovernmentId',
    });
    expect(unchanged.version).toMatchObject({ submittedAt: null, signerName: null });
    expect(unchanged.signatures).toBe(0);

    // Archive the empty one and publish a firm-wide agreement again for the tests below.
    await inFirm((tx) =>
      tx.firmAgreement.updateMany({
        where: { businessId: ids.firmA, scope: 'ALL_INTAKES', archivedAt: null },
        data: { archivedAt: new Date() },
      }),
    );
    await publishFirmWide();
  });

  it('R3/Appt-R10: the block says whether the submit is signed (firm setting, agreements)', async () => {
    const { intakeId } = sent;
    const block = async () =>
      (
        await request(app.getHttpServer())
          .get(`/api/v1/portal/${ids.slugA}/me/intakes/${intakeId}/agreements`)
          .set('authorization', `Bearer ${await tokenFor(people.one.email)}`)
          .expect(200)
      ).body as { ready: boolean; signatureRequired?: boolean };
    const setRequire = (on: boolean) =>
      inFirm((tx) =>
        tx.intakeSettings.upsert({
          where: { businessId: ids.firmA },
          create: { businessId: ids.firmA, requireSignature: on },
          update: { requireSignature: on },
        }),
      );
    const before = await inFirm((tx) =>
      tx.intakeSettings.findUnique({ where: { businessId: ids.firmA } }),
    );
    // A published firm-wide agreement: always signed.
    await setRequire(false);
    expect(await block()).toMatchObject({ ready: true, signatureRequired: true });
    // None published and Require Signature off: submitted without signing, no empty signature.
    await inFirm((tx) =>
      tx.firmAgreement.updateMany({
        where: { businessId: ids.firmA, scope: 'ALL_INTAKES', archivedAt: null },
        data: { archivedAt: new Date() },
      }),
    );
    expect(await block()).toMatchObject({ ready: false, signatureRequired: false });
    // Require Signature on: signed (and the submit says nothing is published to sign).
    await setRequire(true);
    expect(await block()).toMatchObject({ ready: false, signatureRequired: true });
    await inFirm(async (tx) => {
      if (before) {
        await tx.intakeSettings.update({
          where: { businessId: ids.firmA },
          data: { requireSignature: before.requireSignature },
        });
      } else {
        await tx.intakeSettings.deleteMany({ where: { businessId: ids.firmA } });
      }
    });
    await publishFirmWide();
  });

  it('refuses a body without a signature, and a portal signature with Terms and Privacy', async () => {
    const { intakeId } = sent;
    const missing = await submit(intakeId, {});
    expect(missing.status).toBe(400);
    // Intake Forms Review 3: a form with a published agreement must be signed.
    expect(codeOf(missing)).toBe('SIGNATURE_REQUIRED');
    const legal = await submit(intakeId, {
      signature: { ...signature(), acceptLegal: { termsVersion: 1, privacyVersion: 1 } },
    });
    expect(legal.status).toBe(400);
    expect(codeOf(legal)).toBe('VALIDATION_FAILED');
    // The spouse's login may not sign for the client.
    const spouse = await portal('post', `/${intakeId}/submit`, people.spouse, {
      signature: signature(),
    });
    expect(codeOf(spouse)).toBe('FORBIDDEN');
    expect(signed).toEqual([]);
    // An explicit null is no acceptance (contract B: absent or null): it reaches the signing,
    // which refuses the box left unticked.
    const nulled = await submit(intakeId, {
      signature: { ...signature(), acknowledgments: [], acceptLegal: null },
    });
    expect(codeOf(nulled)).toBe('ACKNOWLEDGMENT_REQUIRED');
    expect(signed).toHaveLength(1);
    expect(await signaturesOf(intakeId)).toBe(0);
  });

  it("R14's refusals lock nothing; the database's name check is 400 SIGNATURE_MISMATCH", async () => {
    const { intakeId } = sent;
    const before = mine(await portal('get', `/${intakeId}`, people.one));
    const base = signature();
    const unticked = await submit(intakeId, { signature: { ...base, acknowledgments: [] } });
    expect(unticked.status).toBe(400);
    expect(codeOf(unticked)).toBe('ACKNOWLEDGMENT_REQUIRED');
    const outdated = await submit(intakeId, {
      signature: { ...base, agreements: [{ ...base.agreements[0]!, version: 2 }] },
    });
    expect(outdated.status).toBe(409);
    expect(codeOf(outdated)).toBe('AGREEMENT_OUTDATED');
    // The same name to the API, not to Postgres' case folding (a dotted capital I).
    const mismatch = await submit(intakeId, {
      signature: signature('İpek Sample', 'i̇pek sample'),
    });
    expect(mismatch.status, JSON.stringify(mismatch.body)).toBe(400);
    expect(codeOf(mismatch)).toBe('SIGNATURE_MISMATCH');
    const after = mine(await portal('get', `/${intakeId}`, people.one));
    expect(after).toEqual(before);
    expect(after).toMatchObject({ status: 'IN_PROGRESS', canSubmit: true, signature: null });
    expect(await signaturesOf(intakeId)).toBe(0);
  });

  it('Review Two row 21: no consent is 400 CONSENT_REQUIRED while the firm asks; the setting off asks none; the firm’s message and redirect', async () => {
    const { intakeId } = sent;
    const view = async () => mine(await portal('get', `/${intakeId}`, people.one));
    expect(await view()).toMatchObject({
      consentRequired: true,
      completion: { message: null, redirectUrl: null },
    });
    const none = await portal('post', `/${intakeId}/submit`, people.one, {
      signature: signature(),
    });
    expect(none.status).toBe(400);
    expect(codeOf(none)).toBe('CONSENT_REQUIRED');
    expect(await signaturesOf(intakeId)).toBe(0);
    // The firm's settings row (made on its first read), then the switch off and its own words.
    ok(await firm('get', '/intake-settings', people.owner));
    const settings = (data: object) =>
      inFirm((tx) => tx.intakeSettings.update({ where: { businessId: ids.firmA }, data }));
    await settings({
      consentRequired: false,
      thankYouMessage: 'Thanks, we have it (fake).',
      redirectAfterCompletion: true,
      redirectUrl: 'https://example.test/next',
    });
    try {
      expect(await view()).toMatchObject({
        consentRequired: false,
        completion: {
          message: 'Thanks, we have it (fake).',
          redirectUrl: 'https://example.test/next',
        },
      });
      // No consent asked: the submit goes on to the signing, which refuses the unticked box.
      const off = await portal('post', `/${intakeId}/submit`, people.one, {
        signature: { ...signature(), acknowledgments: [] },
      });
      expect(codeOf(off)).toBe('ACKNOWLEDGMENT_REQUIRED');
    } finally {
      await settings({
        consentRequired: true,
        thankYouMessage: null,
        redirectAfterCompletion: false,
        redirectUrl: null,
      });
    }
  });

  it('row 23: an upload takes only the firm’s accepted file types (PDF, JPG and PNG until it sets them)', async () => {
    const { intakeId } = sent;
    const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const word = {
      slot: 'incomeDocuments',
      fileName: 'notes-fake.docx',
      contentType: DOCX,
      sizeBytes: 1024,
      sha256: 'c'.repeat(64),
    };
    const refused = await portal('post', `/${intakeId}/uploads`, people.one, word);
    expect(refused.status).toBe(400);
    expect(codeOf(refused)).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(refused.body)).toContain('Your firm takes PDF, JPG or PNG files here');
    const types = (acceptedFileTypes: string[]) =>
      inFirm((tx) =>
        tx.intakeSettings.upsert({
          where: { businessId: ids.firmA },
          create: { businessId: ids.firmA, acceptedFileTypes },
          update: { acceptedFileTypes },
        }),
      );
    await types(['application/pdf', 'image/jpeg', 'image/png', DOCX]);
    try {
      UploadTicket.parse(ok(await portal('post', `/${intakeId}/uploads`, people.one, word)).body);
    } finally {
      await types(['application/pdf', 'image/jpeg', 'image/png']);
    }
  });

  it('a save between the check and the lock starts the submit again; three in a row are 409 INTAKE_CHANGED', async () => {
    const { intakeId } = sent;
    signed.length = 0;
    slotReads = 0;
    landSaves = 3;
    const res = await submit(intakeId);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(codeOf(res)).toBe('INTAKE_CHANGED');
    expect(landSaves).toBe(0);
    expect(signed).toEqual([]);
    expect(await signaturesOf(intakeId)).toBe(0);
    expect(mine(await portal('get', `/${intakeId}`, people.one))).toMatchObject({
      status: 'IN_PROGRESS',
      canSubmit: true,
      signature: null,
    });
  });

  it('saves the review answers, takes hidden-slot files out, signs and locks; an upload waits and is refused', async () => {
    const { intakeId, spouseId } = sent;
    const intake = { id: intakeId };
    // An upload started while the form is open, confirmed while the submit holds the intake.
    const bytes = pdf('late upload');
    const t = UploadTicket.parse(
      ok(
        await portal('post', `/${intakeId}/uploads`, people.one, {
          slot: 'incomeDocuments',
          fileName: 'late.pdf',
          contentType: 'application/pdf',
          sizeBytes: bytes.length,
          sha256: sha256(bytes),
        }),
      ).body,
    );
    uploads.send(t, bytes);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered!: () => void;
    const signing = new Promise<void>((r) => (entered = r));
    hold = { entered, until: gate };
    signed.length = 0;
    // Notify additional emails (I7): two addresses the firm listed hear of the submit.
    await inFirm((tx) =>
      tx.intakeSettings.upsert({
        where: { businessId: ids.firmA },
        // Row 23: and Notify assigned staff member off; and Send confirmation email to client
        // off (the lead link's e2e has it on).
        create: {
          businessId: ids.firmA,
          notifyAdditionalEmails: ['office@r11.test', 'partner@r11.test'],
          notifyAssignedStaff: false,
          sendClientConfirmation: false,
        },
        update: {
          notifyAdditionalEmails: ['office@r11.test', 'partner@r11.test'],
          notifyAssignedStaff: false,
          sendClientConfirmation: false,
        },
      }),
    );
    notices.length = 0;
    // One save lands before the first attempt's lock: the second attempt signs.
    slotReads = 0;
    landSaves = 1;
    const submitting = submit(intake.id, {
      answers: { paymentPreference: 'PAY_NOW_DISCOUNT' },
      signature: signature(),
    });
    await signing;
    hold = null;
    const confirming = portal('post', `/${intakeId}/uploads/confirm`, people.one, {
      uploadToken: t.uploadToken,
    });
    await waitForLockWait();
    release();
    const res = await submitting;
    const submitted = mine(res);
    expect(submitted).toMatchObject({
      status: 'SUBMITTED',
      canEdit: false,
      canSubmit: false,
      version: 1,
      signature: { printedName: 'One Sample' },
    });
    expect(submitted.submittedAt).not.toBeNull();
    expect(submitted.answers['ssn']).toEqual({ last4: '3456' });
    expect(submitted.answers['paymentPreference']).toBe('PAY_NOW_DISCOUNT');
    expect(submitted.uploads.map((u) => u.slot)).toEqual(['governmentId']);
    // Intake guide A AT-07.4: the attachment path and the explained missing item both submit,
    // and the reason is kept for the firm.
    expect(submitted.answers['socialSecurityCard']).toEqual({
      notAvailable: true,
      reason: 'Ordered a replacement card.',
    });
    expect(submitted.answers['documentsAccountedFor']).toBe(true);
    expect(signed).toHaveLength(1);
    expect(landSaves).toBe(0);
    // Once, to each listed address: the form's title and the workspace link, nothing else.
    expect(notices.map((n) => n.to).sort()).toEqual(['office@r11.test', 'partner@r11.test']);
    // SH-06.5: routing is per firm: firm B's listed address hears nothing of firm A's submit.
    expect(notices.some((n) => n.to === 'office-b@r11.test')).toBe(false);
    // The firm turned the client confirmation off: none went out.
    expect(confirmations).toEqual([]);
    for (const n of notices) {
      expect(n.businessId).toBe(ids.firmA);
      // Intake guide A SH-05.1/SH-05.2: the client's name, the form and one link; nothing else.
      expect(Object.keys(n.data).sort()).toEqual(['clientName', 'formTitle', 'link']);
      expect((n.data as { clientName: string }).clientName).toBe('One');
      // IF-N2: the exact record (behind sign-in), never answers.
      expect((n.data as { link: string }).link).toMatch(/\/intake-forms\/[0-9a-f-]{36}$/);
      // SH-05.3: no answers, signer, filenames or download links.
      expect(JSON.stringify(n.data)).not.toMatch(/Sample|3456|PAY_NOW|governmentId|\.pdf|uploads/);
      // SH-06.2: a reply goes to the client who submitted.
      expect(n.replyTo).toBe(people.one.email);
    }
    // SH-06.3: the send's result in the intake's audit log (counts only, no addresses).
    const sentLog = await inFirm((tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { businessId: ids.firmA, entityId: intake.id, action: 'intake.office_notified' },
        select: { metadata: true },
      }),
    );
    expect(sentLog.metadata).toEqual({ sent: 2, skipped: 0, failed: 0, replyToClient: true });
    expect(JSON.stringify(sentLog.metadata)).not.toContain('@');
    expect(codeOf(await confirming)).toBe('INTAKE_LOCKED');
    // Row 23: the client's assigned staff member hears nothing of the submit; the Owner does.
    const told = await inFirm((tx) =>
      tx.notification.findMany({
        where: { businessId: ids.firmA, entityId: intake.id },
        select: { recipientUserId: true },
      }),
    );
    const to = told.map((n) => n.recipientUserId);
    expect(to).toContain(people.owner.id);
    expect(to).not.toContain(people.staff.id);
    await inFirm((tx) =>
      tx.intakeSettings.update({
        where: { businessId: ids.firmA },
        data: { notifyAssignedStaff: true, sendClientConfirmation: true },
      }),
    );
    const stored = await inFirm(async (tx) => ({
      spouse: await tx.document.findUniqueOrThrow({ where: { id: spouseId } }),
      version: await tx.intakeSubmission.findFirstOrThrow({ where: { intakeId: intake.id } }),
      late: await tx.document.count({ where: { intakeId: intake.id, fileName: 'late.pdf' } }),
    }));
    expect(stored.spouse).toMatchObject({ intakeId: null, intakeSlot: null });
    expect(stored.late).toBe(0);
    expect(stored.version).toMatchObject({
      signerName: 'One Sample',
      submittedByUserId: people.one.id,
    });
    expect(stored.version.submittedAt).not.toBeNull();
    expect(JSON.stringify(stored.version.answers)).not.toContain('900123456');
    expect((stored.version.answers as Record<string, unknown>)['socialSecurityCard']).toEqual({
      notAvailable: true,
      reason: 'Ordered a replacement card.',
    });
    expect(mine(await portal('get', `/${intake.id}`, people.one))).toEqual(submitted);

    // Locked: a second submit and a save are refused.
    expect(codeOf(await submit(intake.id))).toBe('INTAKE_LOCKED');
    expect(
      codeOf(await portal('put', `/${intake.id}/steps/review`, people.one, { answers: {} })),
    ).toBe('INTAKE_LOCKED');
  });

  it("Missing 05: the submit linked the intake to its engagement's return and received it there once; the next version does not again", async () => {
    const { intakeId } = sent;
    const link = () =>
      inFirm((tx) =>
        tx.intake.findUniqueOrThrow({
          where: { id: intakeId },
          select: { taxReturnId: true, returnReceivedAt: true },
        }),
      );
    const receipts = () =>
      inFirm((tx) =>
        tx.auditLog.findMany({
          where: {
            businessId: ids.firmA,
            entityType: 'tax_return',
            entityId: submitReturn,
            action: 'tax_return.intake_received',
          },
          select: { metadata: true },
        }),
      );
    const notices = () =>
      inFirm((tx) =>
        tx.notification.findMany({
          where: { businessId: ids.firmA, eventKey: `tax-return:${submitReturn}:intake-received` },
          select: { recipientUserId: true },
        }),
      );
    const first = await link();
    expect(first.taxReturnId).toBe(submitReturn);
    expect(first.returnReceivedAt).not.toBeNull();
    const audit = await receipts();
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toMatchObject({ intakeId, version: 1, linkedAt: 'submit' });
    const told = await notices();
    expect(told.length).toBeGreaterThan(0);
    expect(told.map((n) => n.recipientUserId)).toContain(people.one.id);
    // The firm's list says which return, and when it reached it.
    const listed = IntakeList.parse(
      ok(await firm('get', `/clients/${ids.clientOne}/intakes`, people.owner)).body,
    ).items.find((i) => i.id === intakeId);
    expect(listed).toMatchObject({
      taxReturn: { id: submitReturn, taxYear: 2025, formType: '1040' },
      returnReceivedAt: first.returnReceivedAt!.toISOString(),
    });

    // A correction, then version 2 submitted: the return keeps the first day, nothing new is sent.
    view(
      await firm('post', `/intakes/${intakeId}/request-correction`, people.owner, {
        note: 'Please add the second W-2 (fake).',
      }),
    );
    const again = await submit(intakeId);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(mine(again)).toMatchObject({ status: 'SUBMITTED', version: 2 });
    expect(await link()).toEqual(first);
    expect(await receipts()).toHaveLength(1);
    expect(await notices()).toHaveLength(told.length);
  });
});
