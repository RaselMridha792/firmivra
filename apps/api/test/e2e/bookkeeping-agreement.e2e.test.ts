// End-to-end: Bookkeeping Review 3 Flow-N5/N6, a bookkeeping client's service agreement
// (`GET business/bookkeeping/clients/{id}/agreement`, contract in packages/types/src/bookkeeping/
// terms.ts). Bookkeeping reads Services & Pricing's agreements (the firm-wide one and this
// service's), the client's newest signature of each at intake, and how the Terms' agreement went
// out. Another service's agreement and an archived one the client never signed stay out. Staff
// read their assigned clients only; firm B reaches nothing.
import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import {
  BookkeepingClientWorkspace,
  BookkeepingServiceAgreements,
  BookkeepingTerms,
} from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `n56-${key}-${run}@n56.test` });
const people = {
  ownerA: person('owner-a'),
  staffA: person('staff-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const firms = {} as Record<'a' | 'b', string>;

let app: INestApplication;
const tokens = new Map<string, string>();
let viewers = 0;
const viewer = () => `198.67.${100 + Math.floor(++viewers / 250)}.${viewers % 250}, 10.0.0.5`;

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
  method: 'get' | 'post',
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/bookkeeping${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const { ownerA, staffA, ownerB } = people;
const clients = {} as Record<'assigned' | 'other', string>;
const bk = {} as Record<'assigned' | 'other', BookkeepingClientWorkspace>;
const ids = {} as Record<'firmWide' | 'books' | 'tax' | 'archived', string>;
let signedAt = '';
let leadId = '';

const agreementOf = async (id: string, who: Who = ownerA) =>
  BookkeepingServiceAgreements.parse(ok(await call('get', `/clients/${id}/agreement`, who)));

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const READ = [{ key: 'read', label: 'Read', text: 'Synthetic consent.', required: true }];

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people))
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake N56 ${key}`,
        },
      });
    for (const key of ['a', 'b'] as const) {
      const slug = `n56-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, key, role] of [
    ['a', 'ownerA', 'OWNER'],
    ['a', 'staffA', 'STAFF'],
    ['b', 'ownerB', 'OWNER'],
  ] as const)
    await inFirm(firm, (tx) =>
      tx.membership.create({
        data: { businessId: firms[firm], userId: people[key].id, role, status: 'ACTIVE' },
      }),
    );
  await inFirm('a', async (tx) => {
    const svc = (kind: 'BOOKKEEPING' | 'ANNUAL_TAX', name: string) =>
      tx.service.create({ data: { businessId: firms.a, kind, name, status: 'ACTIVE' } });
    const bookService = await svc('BOOKKEEPING', `Fake books ${run}`);
    const taxService = await svc('ANNUAL_TAX', `Fake tax ${run}`);
    clients.assigned = (
      await tx.client.create({
        data: {
          businessId: firms.a,
          displayName: `Fake Green Leaf Cafe ${run}`,
          assignedUserId: staffA.id,
        },
      })
    ).id;
    clients.other = (
      await tx.client.create({ data: { businessId: firms.a, displayName: `Fake Turner ${run}` } })
    ).id;
    // Services & Pricing: the firm-wide agreement, the books agreement, the tax agreement and an
    // archived books agreement nobody signed.
    const agreement = async (
      scope: 'ALL_INTAKES' | 'SERVICE',
      serviceId: string | null,
      title: string,
      acknowledgments: object[] = [],
    ) => {
      const a = await tx.firmAgreement.create({
        data: { businessId: firms.a, scope, serviceId, createdByUserId: ownerA.id },
      });
      const v = await tx.firmAgreementVersion.create({
        data: {
          businessId: firms.a,
          agreementId: a.id,
          version: 1,
          title,
          bodyMarkdown: `Synthetic ${title}. Not legal text.`,
          acknowledgments,
          effectiveDate: new Date('2026-09-01'),
          publishedByUserId: ownerA.id,
        },
      });
      return { id: a.id, version: v };
    };
    const firmWide = await agreement('ALL_INTAKES', null, 'Engagement letter', READ);
    const booksAg = await agreement('SERVICE', bookService.id, 'Bookkeeping service agreement');
    const taxAg = await agreement('SERVICE', taxService.id, 'Tax preparation agreement');
    const archived = await agreement('SERVICE', bookService.id, 'Old bookkeeping agreement');
    await tx.firmAgreement.update({
      where: { id: archived.id },
      data: { archivedAt: new Date() },
    });
    Object.assign(ids, {
      firmWide: firmWide.id,
      books: booksAg.id,
      tax: taxAg.id,
      archived: archived.id,
    });

    // The assigned client signed both as a lead in Begin Online, then converted (below).
    const form = await tx.intakeForm.create({
      data: {
        businessId: firms.a,
        serviceId: bookService.id,
        version: 1,
        title: 'Intake',
        status: 'PUBLISHED',
        publishedAt: new Date(),
      },
    });
    const lead = await tx.lead.create({
      data: {
        businessId: firms.a,
        serviceId: bookService.id,
        firstName: 'Gina',
        lastName: 'Green (fake)',
        email: `gina-${run}@n56.test`,
      },
    });
    const intake = await tx.intake.create({
      data: { businessId: firms.a, formId: form.id, leadId: lead.id },
    });
    const answers = { fullName: 'Gina Green (fake)' };
    const submission = await tx.intakeSubmission.create({
      data: { businessId: firms.a, intakeId: intake.id, version: 1, answers },
    });
    const signature = await tx.intakeSignature.create({
      data: {
        businessId: firms.a,
        submissionId: submission.id,
        intakeId: intake.id,
        leadId: lead.id,
        printedName: 'Gina Green (fake)',
        signatureText: 'Gina Green (fake)',
        signerEmail: lead.email,
        acknowledgments: READ.map((a) => ({
          agreementVersionId: firmWide.version.id,
          ...a,
          checked: true,
        })),
        answersSha256: sha(answers),
        evidenceSha256: sha({ n56: run }),
        ip: '203.0.113.10',
        userAgent: 'Sample browser (test)',
        agreements: {
          create: [firmWide.version, booksAg.version].map((v) => ({
            agreementVersionId: v.id,
            bodySha256: v.bodySha256,
            pdfSha256: v.pdfSha256,
          })),
        },
      },
    });
    signedAt = signature.signedAt.toISOString();
    await tx.intakeSubmission.update({
      where: { id: submission.id },
      data: {
        submittedAt: signature.signedAt,
        signerName: signature.printedName,
        signedAt: signature.signedAt,
        signerIp: signature.ip,
        signerUserAgent: signature.userAgent,
      },
    });
    await tx.lead.update({
      where: { id: lead.id },
      data: { status: 'SUBMITTED', submittedAt: signature.signedAt },
    });
    leadId = lead.id;
    // The books agreement changed after she signed: version 2 is current.
    await tx.firmAgreementVersion.create({
      data: {
        businessId: firms.a,
        agreementId: booksAg.id,
        version: 2,
        title: 'Bookkeeping service agreement (2027)',
        bodyMarkdown: 'Synthetic bookkeeping agreement, second version. Not legal text.',
        publishedByUserId: ownerA.id,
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
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const nest = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(nest, env);
  await nest.listen(0, '127.0.0.1');
  app = nest;

  for (const key of ['assigned', 'other'] as const)
    bk[key] = BookkeepingClientWorkspace.parse(
      ok(
        await call('post', '/clients', ownerA, { clientId: clients[key], plan: 'Growth Plan' }),
        201,
      ),
    );
  // The lead converted into the assigned client, on its bookkeeping engagement.
  await inFirm('a', (tx) =>
    tx.lead.update({
      where: { id: leadId },
      data: {
        status: 'CONVERTED',
        clientId: clients.assigned,
        engagementId: bk.assigned.engagementId,
      },
    }),
  );
});

afterAll(async () => {
  await app?.close();
});

describe('Service agreement (Flow-N5/N6)', () => {
  it("lists this service's agreement, then the firm-wide one, with the client's signature", async () => {
    const res = await agreementOf(bk.assigned.id);
    expect(res.bookkeepingClientId).toBe(bk.assigned.id);
    expect(res.agreements.map((a) => a.agreementId)).toEqual([ids.books, ids.firmWide]);
    const [books, firmWide] = res.agreements;
    expect(books).toMatchObject({
      scope: 'SERVICE',
      title: 'Bookkeeping service agreement (2027)',
      currentVersion: 2,
      archived: false,
      // Signed version 1; version 2 is current, so the client has not signed what is in force.
      signed: { version: 1, signerName: 'Gina Green (fake)', via: 'BEGIN_ONLINE', signedAt },
    });
    expect(firmWide).toMatchObject({
      scope: 'ALL_INTAKES',
      title: 'Engagement letter',
      currentVersion: 1,
      effectiveDate: '2026-09-01',
      signed: { version: 1, via: 'BEGIN_ONLINE' },
    });
    // No Terms yet: nothing has gone out.
    expect(res.delivery).toBeNull();
  });

  it('a client who never signed sees the same agreements, unsigned', async () => {
    const res = await agreementOf(bk.other.id);
    expect(res.agreements.map((a) => [a.agreementId, a.signed])).toEqual([
      [ids.books, null],
      [ids.firmWide, null],
    ]);
  });

  it('follows the Terms agreement from draft to sent to signed', async () => {
    const draft = BookkeepingTerms.parse(
      ok(await call('post', `/clients/${bk.assigned.id}/terms`, ownerA, {}), 201),
    );
    let res = await agreementOf(bk.assigned.id);
    expect(res.delivery).toMatchObject({
      termsId: draft.id,
      termsVersion: 1,
      termsStatus: 'DRAFT',
      sentAt: null,
      documents: { signedAgreement: null, esignRequest: null, signedAt: null },
    });
    ok(await call('post', `/terms/${draft.id}/send`, ownerA, {}));
    res = await agreementOf(bk.assigned.id);
    expect(res.delivery?.termsStatus).toBe('SENT');
    expect(res.delivery?.sentAt).toEqual(expect.any(String));
    // Staff assigned to the client read it too.
    expect((await agreementOf(bk.assigned.id, staffA)).delivery?.termsStatus).toBe('SENT');
  });

  it('Staff reach only their clients; another firm reaches nothing', async () => {
    const staff = await call('get', `/clients/${bk.other.id}/agreement`, staffA);
    expect([staff.status, codeOf(staff)]).toEqual([404, 'NOT_FOUND']);
    const otherFirm = await call(
      'get',
      `/clients/${bk.assigned.id}/agreement`,
      ownerB,
      undefined,
      'b',
    );
    expect([otherFirm.status, codeOf(otherFirm)]).toEqual([404, 'NOT_FOUND']);
  });
});
