// End-to-end: R55, Leads Review Two (Octavia, Nov 8) R2 19, reusable follow-up sequences. Owner
// and Admin keep templates (unique live names; archived, never deleted); anyone who reaches a lead
// applies one with the steps previewed and edited first; they become the lead's follow-up steps
// with their owner and REMINDER or OUTREACH (nothing is sent); one open run per template; a stop,
// Not Qualified or Lost ends the run and keeps the steps. Synthetic data only.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createPrismaClient, runInScope } from '@firmivra/db';
import { testDatabaseUrls } from '@firmivra/db/testing';
import { LeadProfile, LeadSequenceTemplate, previewSequence } from '@firmivra/types';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { loadEnv } from '../../src/config/env.js';
import { NOTIFY_SERVICE, type NotifyMessage } from '../../src/notify/notify.types.js';

const fx = inject('fixtures');
const run = randomUUID().slice(0, 8);
const person = (key: string) => ({ id: randomUUID(), email: `r55sq-${key}-${run}@r55.test` });
const people = { ownerA: person('owner-a'), staffA: person('staff-a'), ownerB: person('owner-b') };
const ids = { firmA: '', firmB: '', tax: '' };
let app: INestApplication;
/** Every email or text the API hands to NotifyService (R2 19 checks: a sequence sends none). */
const outbox: NotifyMessage[] = [];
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
async function call(
  method: 'get' | 'post' | 'put' | 'patch',
  path: string,
  who: { email: string },
  body?: object,
  businessId = ids.firmA,
): Promise<Response> {
  const token = await tokenFor(who.email);
  const req = request(app.getHttpServer())
    [method](`/api/v1/business${path}`)
    .set('x-business-id', businessId)
    .set('authorization', `Bearer ${token}`);
  return body === undefined ? req : req.send(body);
}
const codeOf = (res: Response) => (res.body as { error?: { code: string } }).error?.code;
const expectError = (res: Response, status: number, code: string) =>
  expect([res.status, codeOf(res)], JSON.stringify(res.body)).toEqual([status, code]);
const ok = (res: Response, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as unknown;
};
let n = 0;
async function newLead(extra: object = {}) {
  n += 1;
  return LeadProfile.parse(
    ok(
      await call('post', '/leads', people.ownerA, {
        firstName: 'Sam',
        lastName: `Seq${n}x${run}`,
        email: `sam-${n}-${run}@example.test`,
        source: 'REFERRAL',
        serviceIds: [ids.tax],
        assignedUserId: people.staffA.id,
        ...extra,
      }),
      201,
    ),
  );
}
const template = (name: string) => ({
  name,
  description: 'Synthetic sequence',
  steps: [
    { offsetDays: 0, atTime: '10:00', actionType: 'CALL', mode: 'REMINDER', owner: 'LEAD_OWNER' },
    {
      offsetDays: 2,
      actionType: 'EMAIL',
      mode: 'OUTREACH',
      owner: 'APPLIER',
      note: 'Welcome email',
    },
  ],
});

beforeAll(async () => {
  const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
  await runInScope(owner, { kind: 'platform' }, async (tx) => {
    for (const [key, p] of Object.entries(people))
      await tx.user.create({
        data: { id: p.id, cognitoSub: p.id, pool: 'STAFF', email: p.email, name: `Fake ${key}` },
      });
    ids.firmA = (
      await tx.business.create({ data: { slug: `r55sq-a-${run}`, name: 'A', status: 'ACTIVE' } })
    ).id;
    ids.firmB = (
      await tx.business.create({ data: { slug: `r55sq-b-${run}`, name: 'B', status: 'ACTIVE' } })
    ).id;
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
    for (const [p, role] of [
      [people.ownerA, 'OWNER'],
      [people.staffA, 'STAFF'],
    ] as const) {
      await tx.membership.create({
        data: { businessId: ids.firmA, userId: p.id, role, status: 'ACTIVE' },
      });
    }
    ids.tax = (
      await tx.service.create({
        data: { businessId: ids.firmA, kind: 'ANNUAL_TAX', name: `Tax ${run}` },
      })
    ).id;
  });
  await runInScope(owner, { kind: 'business', businessId: ids.firmB }, (tx) =>
    tx.membership.create({
      data: { businessId: ids.firmB, userId: people.ownerB.id, role: 'OWNER', status: 'ACTIVE' },
    }),
  );
  await owner.$disconnect();
  const env = loadEnv({
    ...process.env,
    NODE_ENV: 'test',
    AUTH_MODE: 'local',
    LOG_LEVEL: 'silent',
    DATABASE_URL_APP: fx.appUrl,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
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

describe('Leads R2 19: follow-up sequences', () => {
  let welcome: LeadSequenceTemplate;

  it('Owner keeps templates: a live name once, steps replaced on edit, archived not deleted; Staff read only', async () => {
    welcome = LeadSequenceTemplate.parse(
      ok(await call('post', '/lead-sequences', people.ownerA, template(`Welcome ${run}`)), 201),
    );
    expect(welcome.steps.map((s) => [s.offsetDays, s.atTime, s.mode])).toEqual([
      [0, '10:00', 'REMINDER'],
      [2, null, 'OUTREACH'],
    ]);
    expectError(
      await call(
        'post',
        '/lead-sequences',
        people.ownerA,
        template(`welcome ${run}`.toUpperCase()),
      ),
      409,
      'NAME_TAKEN',
    );
    expectError(
      await call('post', '/lead-sequences', people.staffA, template(`Staff ${run}`)),
      403,
      'FORBIDDEN',
    );
    const list = ok(await call('get', '/lead-sequences', people.staffA)) as {
      items: { id: string }[];
    };
    expect(list.items.map((t) => t.id)).toContain(welcome.id);
    const old = LeadSequenceTemplate.parse(
      ok(await call('post', '/lead-sequences', people.ownerA, template(`Old ${run}`)), 201),
    );
    const edited = LeadSequenceTemplate.parse(
      ok(
        await call('put', `/lead-sequences/${old.id}`, people.ownerA, {
          ...template(`Old ${run}`),
          steps: [template('x').steps[0]],
        }),
      ),
    );
    expect(edited.steps).toHaveLength(1);
    ok(await call('post', `/lead-sequences/${old.id}/archive`, people.ownerA));
    const after = ok(await call('get', '/lead-sequences', people.ownerA)) as {
      items: { id: string }[];
    };
    expect(after.items.map((t) => t.id)).not.toContain(old.id);
    // Firm B sees none of them.
    const b = ok(await call('get', '/lead-sequences', people.ownerB, undefined, ids.firmB)) as {
      items: unknown[];
    };
    expect(b.items).toEqual([]);
  });

  it('applies a sequence with the edited steps, once; stopping keeps the steps', async () => {
    const lead = await newLead();
    const steps = previewSequence(welcome, {
      startOn: '2030-04-01',
      leadOwnerId: people.staffA.id,
      applierId: people.ownerA.id,
    });
    steps[1]!.note = 'Edited before applying';
    const applied = LeadProfile.parse(
      ok(
        await call('post', `/leads/${lead.id}/sequences`, people.staffA, {
          templateId: welcome.id,
          steps,
        }),
      ),
    );
    const fromRun = applied.followUps.filter((f) => f.sequence === welcome.name);
    expect(fromRun.map((f) => [f.type, f.mode, f.assignedTo?.userId, f.notes])).toEqual([
      ['CALL', 'REMINDER', people.staffA.id, null],
      ['EMAIL', 'OUTREACH', people.ownerA.id, 'Edited before applying'],
    ]);
    expect(applied.nextAction?.type).toBe('CALL');
    expect(applied.sequences?.[0]).toMatchObject({ templateId: welcome.id, stoppedAt: null });
    expectError(
      await call('post', `/leads/${lead.id}/sequences`, people.ownerA, {
        templateId: welcome.id,
        steps,
      }),
      409,
      'SEQUENCE_ALREADY_APPLIED',
    );
    expectError(
      await call(
        'post',
        `/leads/${lead.id}/sequences`,
        people.ownerB,
        { templateId: welcome.id, steps },
        ids.firmB,
      ),
      404,
      'NOT_FOUND',
    );
    const runId = applied.sequences![0]!.id;
    const stopped = LeadProfile.parse(
      ok(await call('post', `/leads/${lead.id}/sequences/${runId}/stop`, people.ownerA)),
    );
    expect(stopped.sequences?.[0]).toMatchObject({ stopReason: 'Stopped' });
    expect(stopped.followUps.filter((f) => f.sequence === welcome.name)).toHaveLength(2);
    // Stopped, it can run again.
    ok(
      await call('post', `/leads/${lead.id}/sequences`, people.ownerA, {
        templateId: welcome.id,
        steps,
      }),
    );
  });

  it('Not Qualified stops the running sequences and keeps their steps', async () => {
    const lead = await newLead();
    const steps = previewSequence(welcome, {
      startOn: '2030-05-01',
      leadOwnerId: people.staffA.id,
      applierId: people.ownerA.id,
    });
    ok(
      await call('post', `/leads/${lead.id}/sequences`, people.ownerA, {
        templateId: welcome.id,
        steps,
      }),
    );
    const declined = LeadProfile.parse(
      ok(await call('patch', `/leads/${lead.id}`, people.ownerA, { stage: 'DECLINED' })),
    );
    expect(declined.sequences?.[0]).toMatchObject({ stopReason: 'Not Qualified' });
    expect(declined.followUps.filter((f) => f.sequence === welcome.name)).toHaveLength(2);
    expectError(
      await call('post', `/leads/${lead.id}/sequences`, people.ownerA, {
        templateId: welcome.id,
        steps,
      }),
      409,
      'LEAD_CLOSED',
    );
  });

  it('R2 19 checks: applying a sequence with an outreach step sends nothing; converting stops it and keeps its steps', async () => {
    const lead = await newLead({ phone: '(555) 019-7700' });
    const steps = previewSequence(welcome, {
      startOn: '2030-06-01',
      leadOwnerId: people.staffA.id,
      applierId: people.ownerA.id,
    });
    expect(steps.map((s) => [s.actionType, s.mode])).toEqual([
      ['CALL', 'REMINDER'],
      ['EMAIL', 'OUTREACH'],
    ]);
    outbox.length = 0;
    const applied = LeadProfile.parse(
      ok(
        await call('post', `/leads/${lead.id}/sequences`, people.ownerA, {
          templateId: welcome.id,
          steps,
        }),
      ),
    );
    expect(applied.followUps.filter((f) => f.sequence === welcome.name)).toHaveLength(2);
    // Nothing went out: no email or text handed over, none queued for the lead, none logged on it.
    expect(outbox).toEqual([]);
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
    const queued = await runInScope(owner, { kind: 'business', businessId: ids.firmA }, (tx) =>
      tx.outboundMessageRecipient.count({ where: { businessId: ids.firmA, leadId: lead.id } }),
    );
    await owner.$disconnect();
    expect(queued).toBe(0);
    const kinds = applied.recentActivity.map((a) => a.kind);
    expect(kinds).not.toContain('EMAIL_SENT');
    expect(kinds).not.toContain('SMS_SENT');

    ok(
      await call('post', `/leads/${lead.id}/convert-to-client`, people.ownerA, {
        idempotencyKey: randomUUID(),
        accountType: 'INDIVIDUAL',
        fullName: 'Sam Sequence',
        email: lead.email,
        phone: '+15550197700',
        serviceIds: [ids.tax],
        primaryStaffUserId: people.staffA.id,
      }),
    );
    const converted = LeadProfile.parse(
      ok(await call('get', `/leads/${lead.id}/profile`, people.ownerA)),
    );
    expect(converted.stage).toBe('CONVERTED');
    expect(converted.sequences?.[0]).toMatchObject({
      templateId: welcome.id,
      stopReason: 'Converted',
    });
    expect(converted.sequences?.[0]?.stoppedAt).not.toBeNull();
    expect(converted.followUps.filter((f) => f.sequence === welcome.name)).toHaveLength(2);
    // The conversion's own invitation only: still no message from the sequence.
    expect(outbox.map((m) => m.template)).toEqual(['client.portal-invitation']);
  });
  it('Add New Lead (R2 19): the previewed and edited steps are saved with the lead in one request; nothing is sent', async () => {
    const steps = previewSequence(welcome, {
      startOn: '2030-07-01',
      leadOwnerId: null,
      applierId: people.ownerA.id,
    });
    // Changed for this lead only: the call moves a day later.
    steps[0]!.dueAt = '2030-07-02T15:00:00.000Z';
    outbox.length = 0;
    const lead = await newLead({ sequence: { templateId: welcome.id, steps } });
    const made = lead.followUps.filter((f) => f.sequence === welcome.name);
    expect(made.map((f) => [f.type, f.mode, f.dueAt, f.assignedTo?.userId])).toEqual([
      // A step with no owner goes to the lead's owner; "Whoever applies it" stays with the applier.
      ['CALL', 'REMINDER', '2030-07-02T15:00:00.000Z', people.staffA.id],
      ['EMAIL', 'OUTREACH', steps[1]!.dueAt, people.ownerA.id],
    ]);
    expect(lead.sequences?.[0]).toMatchObject({ templateId: welcome.id, stoppedAt: null });
    expect(lead.nextAction).toMatchObject({ type: 'CALL', dueAt: '2030-07-02T15:00:00.000Z' });
    expect(outbox).toEqual([]);

    // A step left out is not saved.
    const one = await newLead({ sequence: { templateId: welcome.id, steps: [steps[1]!] } });
    expect(one.followUps.filter((f) => f.sequence === welcome.name)).toHaveLength(1);
  });

  it('Add New Lead (R2 19): a bad sequence saves no lead at all', async () => {
    const steps = previewSequence(welcome, {
      startOn: '2030-07-01',
      leadOwnerId: null,
      applierId: people.ownerA.id,
    });
    const email = `nolead-${run}@example.test`;
    const body = {
      firstName: 'No',
      lastName: `Lead${run}`,
      email,
      source: 'REFERRAL',
      serviceIds: [ids.tax],
    };
    // Another firm's template, an owner outside the firm, a closed lead, no steps.
    const other = LeadSequenceTemplate.parse(
      ok(
        await call('post', '/lead-sequences', people.ownerB, template(`B ${run}`), ids.firmB),
        201,
      ),
    );
    expectError(
      await call('post', '/leads', people.ownerA, {
        ...body,
        sequence: { templateId: other.id, steps },
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', '/leads', people.ownerA, {
        ...body,
        sequence: {
          templateId: welcome.id,
          steps: steps.map((s) => ({ ...s, assignedUserId: people.ownerB.id })),
        },
      }),
      404,
      'NOT_FOUND',
    );
    expectError(
      await call('post', '/leads', people.ownerA, {
        ...body,
        stage: 'LOST',
        sequence: { templateId: welcome.id, steps },
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await call('post', '/leads', people.ownerA, {
        ...body,
        sequence: { templateId: welcome.id, steps: [] },
      }),
      400,
      'VALIDATION_FAILED',
    );
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
    const saved = await runInScope(owner, { kind: 'business', businessId: ids.firmA }, (tx) =>
      tx.lead.count({ where: { businessId: ids.firmA, email } }),
    );
    await owner.$disconnect();
    expect(saved).toBe(0);
  });
  it('Red-N2: the conversion receipt says what moved, what was not selected, and why follow-ups stay', async () => {
    const lead = await newLead({
      phone: '(555) 019-7711',
      followUps: [{ type: 'CALL', dueAt: '2030-08-01T15:00:00.000Z', notes: null }],
    });
    const note = await call('post', `/leads/${lead.id}/notes`, people.ownerA, {
      text: 'Synthetic note',
    });
    expect(note.status, JSON.stringify(note.body)).toBeLessThan(300);
    // Not converted yet: no receipt.
    expectError(await call('get', `/leads/${lead.id}/conversion`, people.ownerA), 404, 'NOT_FOUND');
    const result = ok(
      await call('post', `/leads/${lead.id}/convert-to-client`, people.ownerA, {
        idempotencyKey: randomUUID(),
        accountType: 'INDIVIDUAL',
        fullName: 'Sam Receipt',
        email: lead.email,
        phone: '+15550197711',
        serviceIds: [ids.tax],
        primaryStaffUserId: people.staffA.id,
        carryOver: { notes: false },
        sendPortalInvite: false,
      }),
    ) as {
      clientId: string;
      receipt: { category: string; outcome: string; count: number | null }[];
    };
    const byCategory = (items: typeof result.receipt) =>
      Object.fromEntries(items.map((i) => [i.category, [i.outcome, i.count]]));
    expect(byCategory(result.receipt)).toMatchObject({
      contactInfo: ['MOVED', null],
      notes: ['NOT_SELECTED', null],
      tasks: ['NOTHING', 0],
      followUps: ['NOT_MOVED', 1],
    });
    // Read back the same after a reload, by the assigned Staff member too; never by another firm.
    for (const who of [people.ownerA, people.staffA]) {
      const receipt = ok(await call('get', `/leads/${lead.id}/conversion`, who)) as {
        clientId: string;
        clientName: string;
        clientNumber: string;
        leadNumber: string;
        items: typeof result.receipt;
      };
      expect(receipt).toMatchObject({
        clientId: result.clientId,
        clientName: 'Sam Receipt',
        leadNumber: lead.number,
      });
      expect(receipt.clientNumber).toMatch(/^CL-\d+$/);
      expect(receipt.items).toEqual(result.receipt);
    }
    expectError(
      await call('get', `/leads/${lead.id}/conversion`, people.ownerB, undefined, ids.firmB),
      404,
      'NOT_FOUND',
    );
  });
  it("Red-N2: a stored receipt that doesn't parse, or none, is rebuilt and says Not recorded where it can't know", async () => {
    const lead = await newLead({ phone: '(555) 019-7722' });
    const result = ok(
      await call('post', `/leads/${lead.id}/convert-to-client`, people.ownerA, {
        idempotencyKey: randomUUID(),
        accountType: 'INDIVIDUAL',
        fullName: 'Sam Older',
        email: lead.email,
        phone: '+15550197722',
        serviceIds: [ids.tax],
        primaryStaffUserId: people.staffA.id,
        sendPortalInvite: false,
      }),
    ) as { clientId: string };
    expect(result.clientId).toBeTruthy();
    const owner = createPrismaClient(testDatabaseUrls('test_api').owner);
    const items = async () =>
      (
        ok(await call('get', `/leads/${lead.id}/conversion`, people.ownerA)) as {
          items: { category: string; outcome: string; count: number | null }[];
        }
      ).items;
    const byCategory = (list: Awaited<ReturnType<typeof items>>) =>
      Object.fromEntries(list.map((i) => [i.category, [i.outcome, i.count]]));
    // Rasel's #1943 review: a broken stored receipt never goes out as it is.
    for (const receipt of [[{ category: 'notes', outcome: 'EVERYTHING' }], undefined]) {
      await runInScope(owner, { kind: 'business', businessId: ids.firmA }, async (tx) => {
        const act = await tx.leadActivity.findFirstOrThrow({
          where: { businessId: ids.firmA, leadId: lead.id, kind: 'CONVERTED' },
          select: { id: true, metadata: true },
        });
        const meta = act.metadata as { result: Record<string, unknown> };
        await tx.leadActivity.update({
          where: { id: act.id },
          data: { metadata: { ...meta, result: { ...meta.result, receipt } } as object },
        });
      });
      expect(byCategory(await items())).toEqual({
        contactInfo: ['NOT_RECORDED', null],
        attribution: ['NOT_RECORDED', null],
        notes: ['NOT_RECORDED', null],
        communications: ['NOT_RECORDED', null],
        appointments: ['NOT_RECORDED', null],
        tasks: ['NOT_RECORDED', null],
        documents: ['NOT_RECORDED', null],
        intakeForms: ['NOT_RECORDED', null],
        tags: ['NOT_RECORDED', null],
        followUps: ['NOT_RECORDED', null],
      });
    }
    await owner.$disconnect();
  });
});
