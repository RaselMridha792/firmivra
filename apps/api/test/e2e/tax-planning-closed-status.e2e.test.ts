// End-to-end: Tax Planning Review 3 R09 and R10. A closed plan refuses every write (its figures,
// a custom figure, strategies, documents, requests, the workflow steps) and stays as it was, until
// Reopen with its reason, which is kept in the history. A plan's status is set against its record:
// a status with no finalized version, send or approval behind it, and a send the status missed,
// are named the same in the list and in the plan, each with the step that puts it right.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { TEST_CLIENT_OPTIONS, testDatabaseUrls } from '@firmivra/db/testing';
import { TaxPlanDetail, TaxPlanEventList, TaxPlanPage } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `t76b-${key}-${run}@t76b.test` });
const people = {
  ownerA: person('owner-a'),
  adminA: person('admin-a'),
  preparerA: person('preparer-a'),
  ownerB: person('owner-b'),
};
type Who = (typeof people)[keyof typeof people];
const { ownerA, adminA, preparerA, ownerB } = people;
const firms = {} as Record<'a' | 'b', string>;
let clientId = '';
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

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
async function call(
  method: Method,
  path: string,
  who: Who,
  body?: object,
  firm: 'a' | 'b' = 'a',
): Promise<Response> {
  const req = request(app.getHttpServer())
    [method](`/api/v1/business/tax-planning${path}`)
    .set('x-business-id', firms[firm])
    .set('x-forwarded-for', viewer())
    .set('authorization', `Bearer ${await tokenFor(who.email)}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
const mark = (what: string) => `${what} ${run} ${randomUUID().slice(0, 6)}`;

const plan = async (id: string, who: Who = ownerA) =>
  TaxPlanDetail.parse(ok(await call('get', `/plans/${id}`, who)));
const withEtag = async (id: string, body: object = {}) => ({
  ...body,
  etag: (await plan(id)).etag,
});
const step = async (id: string, path: string, body: object = {}, who: Who = ownerA) =>
  TaxPlanDetail.parse(ok(await call('post', `/plans/${id}/${path}`, who, body)));
const setStatus = async (id: string, status: string, who: Who = ownerA) =>
  call('post', `/plans/${id}/status`, who, await withEtag(id, { status }));
const listed = async (id: string, query = '') => {
  const page = TaxPlanPage.parse(ok(await call('get', `/plans?pageSize=100${query}`, ownerA)));
  return page.items.find((r) => r.id === id);
};
const events = async (id: string) =>
  TaxPlanEventList.parse(ok(await call('get', `/plans/${id}/events`, ownerA))).items;
const auditActions = async (entityId: string) =>
  (
    await inFirm('a', (tx) =>
      tx.auditLog.findMany({
        where: { entityId },
        select: { action: true },
        orderBy: { createdAt: 'asc' },
      }),
    )
  ).map((a) => a.action);

const figure = (key: string, amountCents: number, over: object = {}) => ({
  key,
  kind: 'PROJECTED',
  taxYear: 2026,
  amountCents,
  source: 'Client estimate',
  ...over,
});
/** A plan in progress: assigned, with a figure, a custom figure and one strategy. */
const workingPlan = async (name: string) => {
  const created = TaxPlanDetail.parse(
    ok(
      await call('post', '/plans', ownerA, {
        clientId,
        planYear: 2026,
        name: mark(name),
        filingStatus: 'SINGLE',
        assignedUserId: adminA.id,
      }),
      201,
    ),
  );
  ok(
    await call('post', `/plans/${created.id}/strategies`, ownerA, {
      kind: 'CUSTOM',
      name: mark('Strategy'),
      category: 'DEDUCTIONS',
    }),
    201,
  );
  ok(
    await call(
      'put',
      `/plans/${created.id}/inputs`,
      ownerA,
      await withEtag(created.id, {
        inputs: [
          figure('wages', 9_000_000),
          figure('custom_home_office', 120_000, { textValue: 'Home office costs (fake)' }),
        ],
      }),
    ),
  );
  return plan(created.id);
};
/** Finalized, signed off and sent for the client's review. */
const sentPlan = async (name: string) => {
  const p = await workingPlan(name);
  const finalized = await step(p.id, 'finalize', await withEtag(p.id));
  await step(
    p.id,
    'staff-approvals',
    await withEtag(p.id, { version: finalized.workflow.finalizedVersion }),
  );
  return step(p.id, 'send', { channel: 'PORTAL_MESSAGE' });
};
/** An older record: the status as an earlier release left it, set without its steps. */
const leftAt = (
  id: string,
  status: 'IMPLEMENTED' | 'IN_PROGRESS' | 'AWAITING_CLIENT' | 'READY_FOR_REVIEW',
) =>
  inFirm(
    'a',
    (tx) =>
      tx.$executeRaw`UPDATE tax_plans SET status = ${status}::"TaxPlanStatus" WHERE id = ${id}::uuid`,
  );

beforeAll(async () => {
  await asOwner({ kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people)) {
      await tx.user.create({
        data: {
          id: p.id,
          cognitoSub: p.id,
          pool: 'STAFF',
          email: p.email,
          name: `Fake T76b ${key}`,
        },
      });
    }
    for (const key of ['a', 'b'] as const) {
      const slug = `t76b-${key}-${run}`;
      firms[key] = (
        await tx.business.create({
          data: { slug, name: `Firm ${slug}`, status: 'ACTIVE' },
          select: { id: true },
        })
      ).id;
    }
  });
  for (const [firm, userId, role] of [
    ['a', ownerA.id, 'OWNER'],
    ['a', adminA.id, 'ADMIN'],
    ['a', preparerA.id, 'TAX_PREPARER'],
    ['b', ownerB.id, 'OWNER'],
  ] as const) {
    await inFirm(firm, (tx) =>
      tx.membership.create({ data: { businessId: firms[firm], userId, role, status: 'ACTIVE' } }),
    );
  }
  await inFirm('a', async (tx) => {
    const businessId = firms.a;
    await tx.businessSettings.create({ data: { businessId, timezone: 'America/New_York' } });
    const service = await tx.service.create({
      data: { businessId, kind: 'BOOKKEEPING', name: 'Bookkeeping' },
      select: { id: true },
    });
    clientId = (
      await tx.client.create({
        data: {
          businessId,
          displayName: 'Jamie Sample (fake)',
          email: `c1-${run}@client.test`,
          assignedUserId: preparerA.id,
        },
        select: { id: true },
      })
    ).id;
    const engagement = await tx.engagement.create({
      data: { businessId, clientId, serviceId: service.id, title: 'Bookkeeping (fake)' },
      select: { id: true },
    });
    documentId = (
      await tx.document.create({
        data: {
          businessId,
          clientId,
          engagementId: engagement.id,
          direction: 'CLIENT_TO_FIRM',
          fileName: 'Fake plan document.pdf',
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

describe('R09: a closed plan', () => {
  it('refuses every write and stays as it was', async () => {
    const p = await workingPlan('Closed plan');
    ok(await call('post', `/plans/${p.id}/documents`, ownerA, { documentId }), 201);
    const asked = await step(p.id, 'requests', {
      direction: 'FIRM_TO_CLIENT',
      kind: 'INFORMATION',
      body: 'Which state did you move to (fake)?',
    });
    const requestId = asked.workflow.requests[0]!.id;
    const strategyId = asked.strategies[0]!.id;
    ok(await setStatus(p.id, 'CLOSED'));

    const closed = await plan(p.id);
    expect(closed).toMatchObject({ status: 'CLOSED', canEdit: false, canTrack: false });
    expect(closed.workflow.actions).toEqual(['REOPEN', 'DUPLICATE']);
    expect(closed.workflow.conflict).toBeNull();
    const auditBefore = await auditActions(p.id);
    const etag = { etag: closed.etag };

    const refused: [string, Response][] = [
      [
        'the figures',
        await call('put', `/plans/${p.id}/inputs`, ownerA, {
          ...etag,
          inputs: [figure('wages', 1_000_000)],
        }),
      ],
      [
        'a custom figure',
        await call('put', `/plans/${p.id}/inputs`, ownerA, {
          ...etag,
          inputs: [
            figure('wages', 9_000_000),
            figure('custom_home_office', 990_000, { textValue: 'Home office costs (fake)' }),
            figure('custom_new_item', 5_000, { textValue: 'New item (fake)' }),
          ],
        }),
      ],
      ['the plan', await call('patch', `/plans/${p.id}`, ownerA, { ...etag, name: mark('New') })],
      [
        'the notes',
        await call('patch', `/plans/${p.id}`, ownerA, { ...etag, notes: 'Changed (fake)' }),
      ],
      [
        'a new strategy',
        await call('post', `/plans/${p.id}/strategies`, ownerA, {
          kind: 'CUSTOM',
          name: mark('Late strategy'),
          category: 'DEDUCTIONS',
        }),
      ],
      [
        'a strategy',
        await call('patch', `/plans/${p.id}/strategies/${strategyId}`, ownerA, {
          ...etag,
          status: 'IMPLEMENTED',
        }),
      ],
      [
        'the order',
        await call('put', `/plans/${p.id}/strategies/order`, ownerA, {
          ...etag,
          ids: [strategyId],
        }),
      ],
      ['the estimates', await call('post', `/plans/${p.id}/recalculate`, ownerA, {})],
      ['a document', await call('post', `/plans/${p.id}/documents`, ownerA, { documentId })],
      [
        'a document removed',
        await call('delete', `/plans/${p.id}/documents/${documentId}`, ownerA),
      ],
      [
        'the status',
        await call('post', `/plans/${p.id}/status`, ownerA, { ...etag, status: 'IN_PROGRESS' }),
      ],
      ['finalize', await call('post', `/plans/${p.id}/finalize`, ownerA, etag)],
      ['send', await call('post', `/plans/${p.id}/send`, ownerA, { channel: 'PORTAL_MESSAGE' })],
      [
        'internal review',
        await call('post', `/plans/${p.id}/review`, ownerA, { ...etag, reviewerUserId: adminA.id }),
      ],
      [
        'staff sign-off',
        await call('post', `/plans/${p.id}/staff-approvals`, ownerA, { ...etag, version: 1 }),
      ],
      [
        'a client approval',
        await call('post', `/plans/${p.id}/approvals`, ownerA, {
          ...etag,
          manualMethod: 'PHONE',
          approvedOn: '2026-01-05',
          note: 'By phone (fake)',
        }),
      ],
      [
        'a new request',
        await call('post', `/plans/${p.id}/requests`, ownerA, {
          direction: 'FIRM_TO_CLIENT',
          kind: 'INFORMATION',
          body: 'One more thing (fake)',
        }),
      ],
      [
        'a request answered',
        await call('patch', `/plans/${p.id}/requests/${requestId}`, ownerA, {
          status: 'ANSWERED',
          response: 'Texas (fake)',
        }),
      ],
      [
        'a request closed',
        await call('patch', `/plans/${p.id}/requests/${requestId}`, ownerA, { status: 'CLOSED' }),
      ],
      ['revise', await call('post', `/plans/${p.id}/revise`, ownerA, { ...etag, reason: 'x' })],
      [
        'a scenario',
        await call('post', '/calculator/scenarios', ownerA, {
          planId: p.id,
          calculation: {
            taxYear: 2026,
            filingStatus: 'SINGLE',
            baseline: { wagesCents: 9_000_000 },
            strategy: { retirementContributionCents: 500_000 },
          },
        }),
      ],
    ];
    for (const [what, res] of refused)
      expect([what, res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([
        what,
        409,
        'INVALID_STATUS',
      ]);

    // Nothing moved: the same plan, figure for figure, and no audit entry of a change.
    const after = await plan(p.id);
    expect(after.etag).toBe(closed.etag);
    expect(after.inputs).toEqual(closed.inputs);
    expect(after.strategies).toEqual(closed.strategies);
    expect(after.documents).toEqual(closed.documents);
    expect(after.workflow.requests).toEqual(closed.workflow.requests);
    expect(after).toMatchObject({ name: closed.name, notes: closed.notes, status: 'CLOSED' });
    const changes = (actions: string[]) => actions.filter((x) => x !== 'tax_plan.viewed');
    expect(changes(await auditActions(p.id))).toEqual(changes(auditBefore));
  });

  it('refuses a role without the permission and another firm, closed or not', async () => {
    const p = await workingPlan('Closed, other callers');
    ok(await setStatus(p.id, 'CLOSED'));
    const closed = await plan(p.id);
    const body = { etag: closed.etag, inputs: [figure('wages', 1)] };
    // The preparer reaches the client but has no Edit on plans; firm B has no such plan.
    expectError(await call('put', `/plans/${p.id}/inputs`, preparerA, body), 403, 'FORBIDDEN');
    expectError(await call('put', `/plans/${p.id}/inputs`, ownerB, body, 'b'), 404, 'NOT_FOUND');
    expectError(
      await call('post', `/plans/${p.id}/reopen`, preparerA, { etag: closed.etag, reason: 'x' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await call('post', `/plans/${p.id}/reopen`, ownerB, { etag: closed.etag, reason: 'x' }, 'b'),
      404,
      'NOT_FOUND',
    );
    expect((await plan(p.id)).etag).toBe(closed.etag);
  });

  it('reopens with a reason, kept in the history, and takes changes again', async () => {
    const p = await workingPlan('Reopened plan');
    ok(await setStatus(p.id, 'CLOSED'));
    expectError(
      await call('post', `/plans/${p.id}/reopen`, ownerA, await withEtag(p.id)),
      400,
      'VALIDATION_FAILED',
    );
    const reopened = await step(
      p.id,
      'reopen',
      await withEtag(p.id, { reason: 'The client came back (fake)' }),
    );
    expect(reopened).toMatchObject({ status: 'IN_PROGRESS', canEdit: true, canTrack: true });
    const history = await events(p.id);
    expect(history[0]).toMatchObject({
      kind: 'REOPEN',
      fromStatus: 'CLOSED',
      toStatus: 'IN_PROGRESS',
      reason: 'The client came back (fake)',
      actor: { userId: ownerA.id },
    });
    expect(history.some((e) => e.toStatus === 'CLOSED')).toBe(true);
    const actions = await auditActions(p.id);
    expect(actions).toContain('tax_plan.reopened');

    // Open again: the custom figure saves.
    ok(
      await call(
        'put',
        `/plans/${p.id}/inputs`,
        ownerA,
        await withEtag(p.id, {
          inputs: [
            figure('wages', 9_000_000),
            figure('custom_home_office', 240_000, { textValue: 'Home office costs (fake)' }),
          ],
        }),
      ),
    );
    const saved = await plan(p.id);
    expect(saved.inputs?.find((i) => i.key === 'custom_home_office')?.amountCents).toBe(240_000);
  });

  it('revises a finalized plan with a reason, kept in the history', async () => {
    const p = await workingPlan('Revised plan');
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    expect(finalized).toMatchObject({ status: 'FINALIZED', canEdit: false, canTrack: true });
    const frozen = await call(
      'put',
      `/plans/${p.id}/inputs`,
      ownerA,
      await withEtag(p.id, { inputs: [figure('wages', 1)] }),
    );
    expectError(frozen, 409, 'INVALID_STATUS');
    const revised = await step(p.id, 'revise', await withEtag(p.id, { reason: 'New job (fake)' }));
    expect(revised).toMatchObject({ status: 'IN_PROGRESS', canEdit: true });
    expect((await events(p.id))[0]).toMatchObject({
      kind: 'REVISE',
      fromStatus: 'FINALIZED',
      toStatus: 'IN_PROGRESS',
      reason: 'New job (fake)',
      version: 1,
    });
  });
});

describe('R10: the status and the record', () => {
  it('moves a sent plan to Awaiting Client Review, in the plan, the list and the history', async () => {
    const sent = await sentPlan('Sent plan');
    expect(sent.status).toBe('AWAITING_CLIENT');
    expect(sent.workflow).toMatchObject({
      conflict: null,
      waitingOnClient: true,
      finalizedVersion: 1,
      sentVersion: 2,
      staffApproved: true,
    });
    expect(sent.workflow.nextAction).toContain('Waiting for the client to review version 2');
    // It persists: read again, and found under its status in the list (never In Progress).
    const again = await plan(sent.id);
    expect(again.status).toBe('AWAITING_CLIENT');
    expect(await listed(sent.id, '&status=AWAITING_CLIENT')).toMatchObject({
      status: 'AWAITING_CLIENT',
      statusConflict: null,
      version: 2,
    });
    expect(await listed(sent.id, '&status=IN_PROGRESS')).toBeUndefined();
    expect((await events(sent.id))[0]).toMatchObject({
      kind: 'SEND',
      toStatus: 'AWAITING_CLIENT',
      version: 2,
    });
    expect(await auditActions(sent.id)).toContain('tax_plan.sent');
  });

  it('names an Implemented plan with nothing recorded, and offers only the way back', async () => {
    const p = await workingPlan('Older implemented plan');
    await leftAt(p.id, 'IMPLEMENTED');
    const old = await plan(p.id);
    expect(old.status).toBe('IMPLEMENTED');
    expect(old.workflow).toMatchObject({
      finalizedVersion: null,
      sentVersion: null,
      approvedVersion: null,
      delivered: null,
      waitingOnClient: false,
    });
    expect(old.workflow.conflict).toBe(
      'This plan shows Implemented, but it has no recorded finalized version, staff sign-off, send to the client or client approval.',
    );
    expect(old.workflow.nextAction).toBe(
      'Use Revise Plan (with the reason) to take it back to In Progress, then record each step.',
    );
    expect(old.workflow.actions).toEqual(['REVISE', 'CLOSE', 'DUPLICATE']);
    // The list says the same of it.
    expect(await listed(p.id)).toMatchObject({
      status: 'IMPLEMENTED',
      statusConflict: old.workflow.conflict,
    });
    // Delivery is refused as before: there is no approved version to deliver.
    expectError(
      await call('post', `/plans/${p.id}/send`, ownerA, {
        channel: 'PORTAL_MESSAGE',
        purpose: 'DELIVERY',
      }),
      409,
      'INVALID_STATUS',
    );

    // Revise, with its reason, takes it back to work; then each step is recorded in order.
    const revised = await step(
      p.id,
      'revise',
      await withEtag(p.id, { reason: 'Record the steps (fake)' }),
    );
    expect(revised).toMatchObject({ status: 'IN_PROGRESS', statusConflict: null });
    expect(revised.workflow.conflict).toBeNull();
    expect(revised.workflow.actions).toContain('FINALIZE');
    expect((await listed(p.id))?.statusConflict).toBeNull();
    const finalized = await step(p.id, 'finalize', await withEtag(p.id));
    await step(
      p.id,
      'staff-approvals',
      await withEtag(p.id, { version: finalized.workflow.finalizedVersion }),
    );
    const sent = await step(p.id, 'send', { channel: 'PORTAL_MESSAGE' });
    const approved = await step(
      p.id,
      'approvals',
      await withEtag(p.id, {
        manualMethod: 'PHONE',
        approvedOn: '2026-01-05',
        note: 'By phone (fake)',
      }),
    );
    expect(approved.status).toBe('CLIENT_APPROVED');
    expect(approved.workflow).toMatchObject({
      conflict: null,
      approvedVersion: sent.workflow.sentVersion,
    });
    expect(approved.workflow.actions).toContain('DELIVER');
  });

  it('names a Needs Review plan with no send and no request from the client', async () => {
    const p = await workingPlan('Older needs review plan');
    await leftAt(p.id, 'READY_FOR_REVIEW');
    const old = await plan(p.id);
    expect(old.status).toBe('READY_FOR_REVIEW');
    expect(old.workflow.conflict).toBe(
      'This plan shows Needs Review, but it has no recorded finalized version, staff sign-off or send to the client.',
    );
    expect(old.workflow.nextAction).toBe(
      'Use Start Revision to take it back to In Progress, then record each step.',
    );
    expect(old.workflow.actions).toEqual(['START_REVISION', 'CLOSE', 'DUPLICATE']);
    expect(await listed(p.id)).toMatchObject({
      status: 'READY_FOR_REVIEW',
      statusConflict: old.workflow.conflict,
    });
  });

  it('names an Awaiting plan that was never sent', async () => {
    const p = await workingPlan('Older awaiting plan');
    await step(p.id, 'finalize', await withEtag(p.id));
    await leftAt(p.id, 'AWAITING_CLIENT');
    const old = await plan(p.id);
    expect(old.workflow.conflict).toContain(
      'shows Awaiting Client Review, but it has no recorded staff sign-off or send to the client.',
    );
    expect(old.workflow).toMatchObject({ waitingOnClient: false, owner: { userId: adminA.id } });
    expect(old.workflow.actions).toEqual(['REVISE', 'CLOSE', 'DUPLICATE']);
  });

  it('names a sent plan left In Progress, and records it as sent', async () => {
    const sent = await sentPlan('Older sent plan');
    await leftAt(sent.id, 'IN_PROGRESS');
    const old = await plan(sent.id);
    expect(old.status).toBe('IN_PROGRESS');
    expect(old.workflow.conflict).toContain(
      'Version 2 was sent to the client for review, but this plan still shows In Progress.',
    );
    expect(old.workflow.actions[0]).toBe('CONFIRM_SENT');
    expect((await listed(sent.id))?.statusConflict).toBe(old.workflow.conflict);

    // Not for a role without Edit, nor another firm.
    expectError(await setStatus(sent.id, 'AWAITING_CLIENT', preparerA), 403, 'FORBIDDEN');
    expectError(
      await call(
        'post',
        `/plans/${sent.id}/status`,
        ownerB,
        { status: 'AWAITING_CLIENT', etag: old.etag },
        'b',
      ),
      404,
      'NOT_FOUND',
    );
    const fixed = TaxPlanDetail.parse(ok(await setStatus(sent.id, 'AWAITING_CLIENT')));
    expect(fixed.status).toBe('AWAITING_CLIENT');
    expect(fixed.workflow).toMatchObject({ conflict: null, waitingOnClient: true, sentVersion: 2 });
    expect(fixed.workflow.actions).toContain('RECORD_APPROVAL');
    expect((await events(sent.id))[0]).toMatchObject({
      kind: 'STATUS',
      fromStatus: 'IN_PROGRESS',
      toStatus: 'AWAITING_CLIENT',
      version: 2,
      actor: { userId: ownerA.id },
    });
    expect(await auditActions(sent.id)).toContain('tax_plan.status_changed');
    expect((await listed(sent.id, '&status=AWAITING_CLIENT'))?.statusConflict).toBeNull();
  });

  it('sets Awaiting Client Review by the status route only for a plan already sent, unchanged', async () => {
    // Never sent: the send is the way.
    const p = await workingPlan('Never sent');
    const never = await setStatus(p.id, 'AWAITING_CLIENT');
    expectError(never, 409, 'INVALID_STATUS');
    expect(JSON.stringify(never.body)).toContain('use Send to Client');

    // Sent, then revised: In Progress is right, with no conflict and no shortcut.
    const sent = await sentPlan('Sent and revised');
    const revised = await step(
      sent.id,
      'revise',
      await withEtag(sent.id, { reason: 'The client asked (fake)' }),
    );
    expect(revised.status).toBe('IN_PROGRESS');
    expect(revised.workflow.conflict).toBeNull();
    expect(revised.workflow.actions).not.toContain('CONFIRM_SENT');
    expectError(await setStatus(sent.id, 'AWAITING_CLIENT'), 409, 'INVALID_STATUS');

    // Sent, left In Progress, then changed: what was sent is no longer the plan.
    const changed = await sentPlan('Sent and changed');
    await leftAt(changed.id, 'IN_PROGRESS');
    ok(
      await call(
        'put',
        `/plans/${changed.id}/inputs`,
        ownerA,
        await withEtag(changed.id, { inputs: [figure('wages', 9_500_000)] }),
      ),
    );
    const stale = await setStatus(changed.id, 'AWAITING_CLIENT');
    expectError(stale, 409, 'INVALID_STATUS');
    expect(JSON.stringify(stale.body)).toContain('changed after version 2 was sent');
    expect((await plan(changed.id)).status).toBe('IN_PROGRESS');
  });
});
