// End-to-end: Bookkeeping Review 3 Flow-N12, reading the statement PDF attached to a
// reconciliation (POST /business/bookkeeping/reconciliations/{id}/statement/read). The proposal
// compares the statement with the ledger and is never saved: the reconciliation changes only when
// staff use its own save and lines routes. Scans, other files and unscanned files get no proposal.
// Staff reach only their clients; firm B gets 404. The audit row holds ids and counts, never the
// statement's text. Synthetic data only.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import type { z } from 'zod';
import {
  BookkeepingAccount,
  BookkeepingClientWorkspace,
  BookkeepingPeriod,
  BookkeepingReconciliation,
  BookkeepingStatementRead,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from '../../src/storage/document-storage.js';
import { BANK_STATEMENT, scannedPdf, statementPdf } from '../statement-pdf.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `n12-${key}-${run}@n12.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  staff2A: person('staff2-a'),
  ownerB: person('owner-b'),
};
type Who = { email: string };
const ids = { firmA: '', firmB: '', client: '' };

/** The statement files, by S3 key: only read() is used by this route. */
const objects = new Map<string, Uint8Array>();
const storage = {
  read: (key: string) => Promise.resolve(objects.get(key) ?? null),
} as unknown as DocumentStorage;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => {
  viewers += 1;
  return `198.55.${Math.floor(viewers / 250)}.${(viewers % 250) + 1}, 10.0.0.5`;
};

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
  method: 'get' | 'post' | 'patch',
  path: string,
  who: Who | undefined,
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  let req = request(app.getHttpServer())
    [method](`/api/v1/business/bookkeeping${path}`)
    .set('x-business-id', businessId)
    .set('x-forwarded-for', viewer());
  if (who) req = req.set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}

const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);

function exact<S extends z.ZodType>(schema: S, res: Response, status = 200): z.output<S> {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  const parsed = schema.parse(res.body);
  expect(parsed).toEqual(res.body);
  return parsed;
}

async function asOwner<T>(
  businessId: string,
  work: Parameters<typeof runInScope<T>>[2],
): Promise<T> {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  try {
    return await runInScope(owner, { kind: 'business', businessId }, work);
  } finally {
    await owner.$disconnect();
  }
}

const read = (recon: string, who: Who = people.staffA, businessId = ids.firmA) =>
  call('post', `/reconciliations/${recon}/statement/read`, who, {}, businessId);

let engagementId = '';
let recon = '';
let account = '';
const ledger = { deposit: '', rent: '', fee: '' };

/** A document of the client, with its bytes in the fake storage; CLEAN unless told otherwise. */
async function mkDocument(
  bytes: Uint8Array,
  file: { contentType?: string; scan?: 'CLEAN' | 'PENDING'; name?: string } = {},
): Promise<string> {
  const key = `tenant/${ids.firmA}/documents/${randomUUID()}`;
  objects.set(key, bytes);
  return asOwner(ids.firmA, async (tx) => {
    const doc = await tx.document.create({
      data: {
        businessId: ids.firmA,
        clientId: ids.client,
        engagementId,
        direction: 'CLIENT_TO_FIRM',
        fileName: file.name ?? 'Fake statement.pdf',
        contentType: file.contentType ?? 'application/pdf',
        sizeBytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        s3Key: key,
      },
    });
    // As the scanner would (a new document starts PENDING).
    if ((file.scan ?? 'CLEAN') === 'CLEAN')
      await tx.document.update({
        where: { id: doc.id },
        data: { scanStatus: 'CLEAN', scannedAt: new Date() },
      });
    return doc.id;
  });
}

const attach = async (statementDocumentId: string | null) =>
  exact(
    BookkeepingReconciliation,
    await call('patch', `/reconciliations/${recon}`, people.staffA, { statementDocumentId }),
  );

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner, TEST_CLIENT_OPTIONS);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake N12 ${key}`,
        },
      });
    }
    for (const key of ['firmA', 'firmB'] as const) {
      const slug = `n12-${key.toLowerCase()}-${run}`;
      ids[key] = (
        await tx.business.create({
          data: { slug, name: slug, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  const members = [
    [ids.firmA, people.ownerA.id, 'OWNER'],
    [ids.firmA, people.staffA.id, 'STAFF'],
    [ids.firmA, people.staff2A.id, 'STAFF'],
    [ids.firmB, people.ownerB.id, 'OWNER'],
  ] as const;
  for (const [businessId, userId, role] of members) {
    await runInScope(owner, { kind: 'business', businessId }, (tx) =>
      tx.membership.create({ data: { businessId, userId, role, status: 'ACTIVE' } }),
    );
  }
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    await tx.service.create({
      data: {
        businessId: ids.firmA,
        kind: 'BOOKKEEPING',
        name: `Fake bookkeeping ${run}`,
        status: 'ACTIVE',
      },
    });
    ids.client = (
      await tx.client.create({
        data: {
          businessId: ids.firmA,
          displayName: `Fake Statement Client ${run}`,
          assignedUserId: people.staffA.id,
        },
      })
    ).id;
  });
  await owner.$disconnect();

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
    .compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  const ws = exact(
    BookkeepingClientWorkspace,
    await call('post', '/clients', people.ownerA, { clientId: ids.client }),
    201,
  );
  engagementId = ws.engagementId;
  const period = exact(
    BookkeepingPeriod,
    await call('post', `/clients/${ws.id}/periods`, people.staffA, {
      periodStart: '2040-01-01',
      periodEnd: '2040-01-31',
      kind: 'MONTH',
    }),
    201,
  );
  await call('post', `/periods/${period.id}/start`, people.staffA, {});
  account = exact(
    BookkeepingAccount,
    await call('post', `/clients/${ws.id}/accounts`, people.staffA, {
      name: 'Fake operating checking',
      type: 'BANK',
      mask: '9876',
    }),
    201,
  ).id;
  // The ledger: the deposit (a day later than the statement), the rent, and a fee the statement
  // does not show. The supplies line on the statement is not in the ledger.
  await asOwner(ids.firmA, async (tx) => {
    const line = (date: string, payee: string, cents: number, direction: 'DEBIT' | 'CREDIT') =>
      tx.bookkeepingTransaction
        .create({
          data: {
            businessId: ids.firmA,
            engagementId,
            accountId: account,
            transactionDate: new Date(`${date}T00:00:00.000Z`),
            description: `Fake ${payee}`,
            payee,
            amountCents: cents,
            direction,
            source: 'MANUAL',
          },
          select: { id: true },
        })
        .then((t) => t.id);
    ledger.deposit = await line('2040-01-06', 'Fake Payroll Co', 300_000, 'CREDIT');
    ledger.rent = await line('2040-01-12', 'Fake Landlord', 50_000, 'DEBIT');
    ledger.fee = await line('2040-01-25', 'Fake Bank Fee', 2_500, 'DEBIT');
  });
  const statement = await mkDocument(await statementPdf(BANK_STATEMENT));
  recon = exact(
    BookkeepingReconciliation,
    await call('post', `/periods/${period.id}/reconciliations`, people.staffA, {
      accountId: account,
      statementStart: '2040-01-01',
      statementEnd: '2040-01-31',
      beginningBalanceCents: 0,
      endingBalanceCents: 0,
      statementDocumentId: statement,
    }),
    201,
  ).id;
});

afterAll(async () => {
  await app?.close();
});

describe('reading the statement', () => {
  it('proposes the dates, balances and lines against the ledger, and saves nothing', async () => {
    const before = exact(
      BookkeepingReconciliation,
      await call('get', `/reconciliations/${recon}`, people.staffA),
    );
    const r = exact(BookkeepingStatementRead, await read(recon));
    expect(r).toMatchObject({
      reconciliationId: recon,
      fileName: 'Fake statement.pdf',
      outcome: 'READ',
      pages: 1,
      statementStart: { value: '2040-01-01', source: { page: 1 } },
      statementEnd: { value: '2040-01-31' },
      beginningBalance: { cents: 1_000_000 },
      endingBalance: { cents: 1_234_567, source: { page: 1, text: 'Ending Balance $12,345.67' } },
      linesTruncated: false,
      linesCheck: { linesTotalCents: 234_567, expectedCents: 234_567, addsUp: true },
      fromLedger: true,
    });
    expect(r.lines.map((l) => [l.date, l.description, l.effectCents, l.transactionId])).toEqual([
      ['2040-01-05', 'Fake Deposit Payroll', 300_000, ledger.deposit],
      ['2040-01-12', 'Fake Rent Payment', -50_000, ledger.rent],
      ['2040-01-20', 'Fake Office Supplies', -15_433, null],
    ]);
    expect(r.ledgerOnly).toEqual([
      {
        transactionId: ledger.fee,
        date: '2040-01-25',
        description: 'Fake Bank Fee',
        effectCents: -2_500,
      },
    ]);
    // Nothing saved: the reconciliation is as it was.
    const after = exact(
      BookkeepingReconciliation,
      await call('get', `/reconciliations/${recon}`, people.staffA),
    );
    expect(after).toEqual(before);

    // The audit row: ids and counts, never the statement's text.
    const audit = await asOwner(ids.firmA, (tx) =>
      tx.auditLog.findMany({
        where: { entityId: recon, action: 'bookkeeping.reconciliation.statement_read' },
      }),
    );
    expect(audit.map((a) => a.metadata)).toEqual([
      { documentId: r.documentId, outcome: 'READ', pages: 1, lines: 3, matched: 2 },
    ]);
    expect(JSON.stringify(audit)).not.toContain('Fake Rent');
  });

  it("staff confirm with the reconciliation's own routes, and the next read shows it", async () => {
    const r = exact(BookkeepingStatementRead, await read(recon));
    exact(
      BookkeepingReconciliation,
      await call('patch', `/reconciliations/${recon}`, people.staffA, {
        statementStart: r.statementStart!.value,
        statementEnd: r.statementEnd!.value,
        beginningBalanceCents: r.beginningBalance!.cents,
        endingBalanceCents: r.endingBalance!.cents,
      }),
    );
    const matched = r.lines.flatMap((l) => (l.transactionId ? [l.transactionId] : []));
    const saved = exact(
      BookkeepingReconciliation,
      await call('post', `/reconciliations/${recon}/items`, people.staffA, {
        transactionIds: matched,
        cleared: true,
      }),
    );
    expect(saved).toMatchObject({
      beginningBalanceCents: 1_000_000,
      endingBalanceCents: 1_234_567,
      clearedBalanceCents: 1_250_000,
      clearedCount: 2,
      differenceCents: -15_433,
    });
    const again = exact(BookkeepingStatementRead, await read(recon));
    expect(again.lines.map((l) => l.cleared)).toEqual([true, true, false]);
  });

  it('says why there is no proposal: a scan, another file, an unscanned file, a damaged PDF', async () => {
    const outcomes: [Uint8Array, Parameters<typeof mkDocument>[1], string][] = [
      [await scannedPdf(), {}, 'SCANNED'],
      [
        new TextEncoder().encode('Fake notes, not a statement'),
        { contentType: 'text/plain', name: 'Fake notes.txt' },
        'NOT_PDF',
      ],
      [new TextEncoder().encode('Fake bytes labelled as a PDF'), {}, 'NOT_PDF'],
      [await statementPdf(BANK_STATEMENT), { scan: 'PENDING' }, 'NOT_CLEAN'],
      [new TextEncoder().encode('%PDF-1.7\nFake damaged file'), {}, 'UNREADABLE'],
    ];
    for (const [bytes, file, outcome] of outcomes) {
      await attach(await mkDocument(bytes, file));
      const r = exact(BookkeepingStatementRead, await read(recon));
      expect([r.outcome, r.lines, r.statementEnd]).toEqual([outcome, [], null]);
    }
    await attach(null);
    expectError(await read(recon), 409, 'RECON_STATE');
  });
});

describe('who may read', () => {
  it('staff on another client get 404, firm B gets 404, signed out 401, and the body must be empty', async () => {
    expectError(await read(recon, people.staff2A), 404, 'NOT_FOUND');
    expectError(await read(recon, people.ownerB, ids.firmB), 404, 'NOT_FOUND');
    expect(
      (await call('post', `/reconciliations/${recon}/statement/read`, undefined, {})).status,
    ).toBe(401);
    expect(
      (
        await call('post', `/reconciliations/${recon}/statement/read`, people.staffA, {
          save: true,
        })
      ).status,
    ).toBe(400);
    expect((await read(recon, people.ownerA)).status).toBe(409);
  });
});
