// R13 step 8, lifecycle: remind, void, correct and replace on the in-memory ports
// (esign-fakes.ts) with R18's link tokens: who is reminded and how often, fresh links stored only
// as hashes, the voided emails without the reason, a corrected recipient's old links failing, the
// replacement's copied files and new ids, the optimistic lock, the audit (ids only) and the access
// rules. Synthetic data only.
import { createHash, randomUUID } from 'node:crypto';
import { HttpException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EsignField, EsignRequestStatus } from '@firmivra/types';
import { RandomLinkTokens } from '../../src/esign/engine/signer-security.js';
import { EsignLifecycleService } from '../../src/esign/lifecycle/lifecycle.service.js';
import type {
  EsignDocumentRecord,
  EsignRecipientRecord,
} from '../../src/esign/requests/esign.repository.js';
import {
  type EsignActor,
  EsignRequestsService,
} from '../../src/esign/requests/requests.service.js';
import type { NotifyMessage } from '../../src/notify/notify.types.js';
import {
  esignWorld,
  type EsignWorld,
  fakeHasher,
  FakeNotify,
  InMemoryLifecycleRepository,
  sentRecipient as recipient,
} from './esign-fakes.js';

const PORTAL = 'https://portal.example.test';
const APP = 'https://app.example.test';
const HOUR = 3_600_000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

let w: EsignWorld;
let notify: FakeNotify;
let lc: InMemoryLifecycleRepository;
let requests: EsignRequestsService;
let svc: EsignLifecycleService;
let owner: EsignActor;

beforeEach(() => {
  w = esignWorld();
  notify = new FakeNotify();
  lc = new InMemoryLifecycleRepository(w.repo);
  requests = new EsignRequestsService(w.repo, w.directory, w.modules, w.store, w.audit, fakeHasher);
  svc = new EsignLifecycleService(
    requests,
    w.repo,
    lc,
    w.directory,
    w.store,
    new RandomLinkTokens(),
    notify,
    w.audit,
    { PORTAL_BASE_URL: `${PORTAL}/`, APP_BASE_URL: APP },
  );
  owner = { userId: w.users.ownerA, role: 'OWNER' };
});
afterEach(() => vi.restoreAllMocks());

async function refused(work: Promise<unknown>): Promise<[number, string]> {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
    return [error.getStatus(), (error.getResponse() as { code: string }).code];
  }
  throw new Error('expected a refusal');
}

const outside = (extra: Partial<EsignRecipientRecord> = {}) =>
  recipient(w, {
    name: 'Fake outside',
    email: 'outside@example.test',
    link: { type: 'EXTERNAL' },
    ...extra,
  });

/**
 * A request for c1 (assigned to staff), sent 4 days ago with these recipients, a stored 1-page
 * file and a field per signer; `status` SENT unless given.
 */
async function sentRequest(
  recipients: EsignRecipientRecord[] = [recipient(w)],
  status: EsignRequestStatus = 'SENT',
) {
  const { id } = await requests.create(w.a, owner, {
    title: 'Engagement letter 2025',
    source: 'CLIENT_RECORD',
    clientId: w.ids.c1,
    engagementId: w.ids.e1,
  });
  const documentId = randomUUID();
  const key = w.store.keyFor(w.a, id, `source/${documentId}`);
  await w.store.put(w.a, key, new TextEncoder().encode('pdf:1'), 'application/pdf');
  const file: EsignDocumentRecord = {
    id: documentId,
    position: 0,
    fileName: 'letter.pdf',
    contentType: 'application/pdf',
    sizeBytes: 5,
    pageCount: 1,
    pageSizes: [{ width: 612, height: 792 }],
    sourceDocumentId: null,
    scanStatus: 'CLEAN',
    createdAt: new Date(),
    s3Key: key,
    sha256: '0'.repeat(64),
  };
  const sentAt = new Date(Date.now() - 4 * 86_400_000);
  const fields = recipients
    .filter((r) => r.kind === 'SIGNER')
    .map((r): EsignField => ({
      id: randomUUID(),
      recipientId: r.id,
      type: 'SIGNATURE',
      pageIndex: 0,
      ...{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
      required: true,
      label: null,
      mergeKey: null,
      options: [],
      groupKey: null,
      value: null,
      filled: r.status === 'SIGNED',
    }));
  w.repo.seed(w.a, id, (row) => {
    Object.assign(row.record, { status, sentAt, expiresAt: new Date(+sentAt + 30 * 86_400_000) });
    if (status === 'DRAFT' || status === 'NEEDS_APPROVAL') row.record.sentAt = null;
    row.parts.documents = [file];
    row.parts.pagePlan = [{ documentId, page: 0, rotation: 0 }];
    row.parts.recipients = recipients;
    row.parts.fields = fields;
  });
  w.repo.timelines.of(w.a).set(id, []);
  return { id, documentId, key };
}

const linkOf = (m: NotifyMessage) => (m.data as { link: string }).link;
const tokenOf = (m: NotifyMessage) => linkOf(m).slice(linkOf(m).indexOf('#t=') + 3);

describe('remind', () => {
  it('emails every signer whose turn it is a fresh link, stored only as its hash', async () => {
    const first = recipient(w);
    const portal = recipient(w, {
      delivery: 'PORTAL',
      name: 'Fake portal',
      email: 'p@client.test',
    });
    const kiosk = recipient(w, { delivery: 'IN_PERSON', name: 'Fake kiosk' });
    const later = recipient(w, { status: 'WAITING', sentAt: null, routingOrder: 2 });
    const signed = recipient(w, { status: 'SIGNED', name: 'Fake signed' });
    const cc = recipient(w, { kind: 'CC', name: 'Fake cc' });
    const { id } = await sentRequest([first, portal, kiosk, later, signed, cc]);
    const before = (await w.repo.findRequest(w.a, id))!.lastActivityAt;

    const detail = await svc.remind(w.a, owner, id);

    expect(notify.sent.map((m) => [m.template, m.to])).toEqual([
      ['esign.reminder', 'primary@client.test'],
      ['esign.reminder', 'p@client.test'],
    ]);
    expect(linkOf(notify.sent[0]!).startsWith(`${PORTAL}/fake-firm-a/sign#t=`)).toBe(true);
    expect(linkOf(notify.sent[1]!)).toBe(`${PORTAL}/fake-firm-a/signatures`);
    expect(notify.sent[0]!.data).toMatchObject({
      name: 'Fake primary',
      title: 'Engagement letter 2025',
    });
    const token = tokenOf(notify.sent[0]!);
    expect([...lc.links.of(w.a).keys()]).toEqual([sha(token)]);
    expect(lc.findLink(w.a, sha(token))).toBe(first.id);
    const reminded = detail.recipients.filter((r) => r.reminderCount === 1).map((r) => r.id);
    expect(reminded).toEqual([first.id, portal.id]);
    expect(Date.parse(detail.lastActivityAt)).toBeGreaterThan(+before);
    const events = await w.repo.events(w.a, id);
    expect(events.map((e) => [e.type, e.actorKind, e.actorName, e.recipient?.id])).toEqual([
      ['REMINDER_SENT', 'STAFF', 'owner-a', first.id],
      ['REMINDER_SENT', 'STAFF', 'owner-a', portal.id],
    ]);
    const emailIds = [...w.repo.outbox.of(w.a).keys()];
    expect([...w.repo.outbox.of(w.a).values()].map((e) => e.status)).toEqual(['SENT', 'SENT']);
    expect(w.audit.entries.at(-1)).toEqual({
      action: 'esign.request_reminded',
      entity: { type: 'esign_request', id },
      metadata: { clientId: w.ids.c1, recipientIds: [first.id, portal.id], emailIds },
    });
    const kept = JSON.stringify([w.audit.entries, events, [...w.repo.outbox.of(w.a).values()]]);
    expect(kept).not.toContain(token);
    expect(kept).not.toContain('primary@client.test');
  });

  it('reminds one signer; refuses a finished one, one not yet in turn and an unknown id', async () => {
    const a = recipient(w);
    const b = recipient(w, { name: 'Fake b', email: 'b@client.test' });
    const signed = recipient(w, { status: 'SIGNED' });
    const waiting = recipient(w, { status: 'WAITING', sentAt: null, routingOrder: 2 });
    const { id } = await sentRequest([a, b, signed, waiting]);
    await svc.remind(w.a, owner, id, b.id);
    expect(notify.sent.map((m) => m.to)).toEqual(['b@client.test']);
    expect(await refused(svc.remind(w.a, owner, id, signed.id))).toEqual([409, 'RECIPIENT_DONE']);
    expect(await refused(svc.remind(w.a, owner, id, waiting.id))).toEqual([409, 'INVALID_STATE']);
    expect(await refused(svc.remind(w.a, owner, id, randomUUID()))).toEqual([404, 'NOT_FOUND']);
  });

  it('answers REMIND_TOO_SOON within an hour of the last reminder to them, not after', async () => {
    const a = recipient(w, { lastRemindedAt: new Date(Date.now() - HOUR + 60_000) });
    const { id } = await sentRequest([a]);
    expect(await refused(svc.remind(w.a, owner, id))).toEqual([409, 'REMIND_TOO_SOON']);
    expect(notify.sent).toHaveLength(0);
    w.repo.seed(
      w.a,
      id,
      (row) => (row.parts.recipients[0]!.lastRemindedAt = new Date(Date.now() - HOUR)),
    );
    expect((await svc.remind(w.a, owner, id)).recipients[0]!.reminderCount).toBe(1);
    expect(await refused(svc.remind(w.a, owner, id))).toEqual([409, 'REMIND_TOO_SOON']);
  });

  it('is REQUEST_CLOSED once closed and INVALID_STATE before it is sent', async () => {
    for (const status of ['COMPLETED', 'DECLINED', 'EXPIRED', 'VOIDED'] as const) {
      const { id } = await sentRequest([recipient(w)], status);
      expect(await refused(svc.remind(w.a, owner, id))).toEqual([409, 'REQUEST_CLOSED']);
    }
    for (const status of ['DRAFT', 'NEEDS_APPROVAL'] as const) {
      const { id } = await sentRequest([recipient(w, { status: 'WAITING' })], status);
      expect(await refused(svc.remind(w.a, owner, id))).toEqual([409, 'INVALID_STATE']);
    }
  });

  it('reminds once on a double-click: the second finds it changed (409 INVALID_STATE)', async () => {
    const { id } = await sentRequest();
    const results = await Promise.allSettled([
      svc.remind(w.a, owner, id),
      svc.remind(w.a, owner, id),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(await refused(Promise.reject(lost.reason))).toEqual([409, 'INVALID_STATE']);
    expect([notify.sent.length, w.repo.outbox.of(w.a).size, lc.links.of(w.a).size]).toEqual([
      1, 1, 1,
    ]);
  });
});

describe('void', () => {
  it('voids with the reason for staff only; tells each signer who was sent it, without it', async () => {
    const sent = recipient(w);
    const done = recipient(w, { status: 'SIGNED', name: 'Fake signed', email: 's@client.test' });
    const waiting = recipient(w, { status: 'WAITING', sentAt: null, email: 'w@client.test' });
    const { id } = await sentRequest([sent, done, waiting]);
    lc.links.of(w.a).set('old-hash', { requestId: id, recipientId: sent.id, tokenVersion: 0 });
    const reason = 'Fake reason: wrong tax year';

    const detail = await svc.void(w.a, owner, id, reason);

    expect([detail.status, detail.voidReason, detail.voidedBy]).toEqual([
      'VOIDED',
      reason,
      { userId: w.users.ownerA, name: 'owner-a' },
    ]);
    expect(detail.voidedAt).not.toBeNull();
    expect(detail.allowedActions).toEqual(['DOWNLOAD']);
    expect(notify.sent.map((m) => [m.template, m.to, m.data])).toEqual([
      [
        'esign.voided',
        'primary@client.test',
        { name: 'Fake primary', title: 'Engagement letter 2025' },
      ],
    ]);
    const events = await w.repo.events(w.a, id);
    expect(events.map((e) => [e.type, e.reason, e.actorName])).toEqual([
      ['VOIDED', reason, 'owner-a'],
    ]);
    expect(lc.findLink(w.a, 'old-hash')).toBeNull();
    const audit = w.audit.entries.at(-1)!;
    expect(audit.action).toBe('esign.request_voided');
    expect(JSON.stringify([audit, [...w.repo.outbox.of(w.a).values()]])).not.toContain(
      'Fake reason',
    );
  });

  it('voids a NEEDS_APPROVAL request (no signer was told); refuses a DRAFT and a closed one', async () => {
    const { id } = await sentRequest(
      [recipient(w, { status: 'WAITING', sentAt: null })],
      'NEEDS_APPROVAL',
    );
    expect((await svc.void(w.a, owner, id, 'Fake reason')).status).toBe('VOIDED');
    expect(notify.sent).toHaveLength(0);
    expect(await refused(svc.void(w.a, owner, id, 'Fake reason'))).toEqual([409, 'REQUEST_CLOSED']);
    const draft = await sentRequest([recipient(w, { status: 'WAITING' })], 'DRAFT');
    expect(await refused(svc.void(w.a, owner, draft.id, 'Fake reason'))).toEqual([
      409,
      'INVALID_STATE',
    ]);
  });

  it('stays voided when an email fails: FAILED in the outbox, ids only in the log', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    notify.fail = true;
    const { id } = await sentRequest();
    expect((await svc.void(w.a, owner, id, 'Fake reason')).status).toBe('VOIDED');
    const [emailId, email] = [...w.repo.outbox.of(w.a).entries()][0]!;
    expect(email).toMatchObject({
      template: 'esign.voided',
      status: 'FAILED',
      error: 'NotifyDeliveryError',
    });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain(emailId);
    expect(logged).not.toContain('primary@client.test');
  });
});

describe('correct a recipient', () => {
  it('fixes an external signer in turn: old links fail, a new invitation goes to the new address', async () => {
    const x = outside();
    const { id } = await sentRequest([x]);
    w.repo.seed(w.a, id, (row) => (row.record.emailSubject = 'Your engagement letter'));
    lc.links.of(w.a).set('old-hash', { requestId: id, recipientId: x.id, tokenVersion: 0 });
    const body = { name: 'Fake fixed', email: 'fixed@example.test' };

    const detail = await svc.correct(w.a, owner, id, x.id, body);

    expect(detail.recipients[0]).toMatchObject({
      name: 'Fake fixed',
      email: 'fixed@example.test',
      status: 'SENT',
    });
    expect(lc.findLink(w.a, 'old-hash')).toBeNull();
    const [message] = notify.sent;
    expect([message?.template, message?.to]).toEqual(['esign.request', 'fixed@example.test']);
    expect(message?.data).toMatchObject({
      name: 'Fake fixed',
      senderName: 'owner-a',
      subject: 'Your engagement letter',
    });
    expect(lc.findLink(w.a, sha(tokenOf(message!)))).toBe(x.id);
    const events = await w.repo.events(w.a, id);
    expect(events.map((e) => [e.type, e.recipient])).toEqual([
      ['CORRECTED', { id: x.id, name: 'Fake fixed' }],
    ]);
    const audit = w.audit.entries.at(-1)!;
    expect(audit).toMatchObject({
      action: 'esign.recipient_corrected',
      metadata: { recipientId: x.id, changed: ['name', 'email'] },
    });
    expect(JSON.stringify(audit)).not.toContain('fixed@example.test');
  });

  it('another name or email starts over and drops their files; a phone number does not', async () => {
    const at = new Date();
    const other = outside({ name: 'Fake other', status: 'VIEWED', viewedAt: at });
    const x = outside({ status: 'VIEWED', viewedAt: at });
    const { id } = await sentRequest([x, other]);
    const key = w.store.keyFor(w.a, id, 'attachments/fake-file');
    await w.store.put(w.a, key, new TextEncoder().encode('fake'), 'application/pdf');
    lc.signerFiles.of(w.a).set(x.id, [key]);
    const people = async () =>
      (await w.repo.parts(w.a, id)).recipients.map((r) => [r.status, r.viewedAt]);

    // The same name and email sent again with a phone number: the same person.
    await svc.correct(w.a, owner, id, x.id, { name: x.name, email: x.email!, phone: null });
    expect(await people()).toEqual([
      ['VIEWED', at],
      ['VIEWED', at],
    ]);
    expect(await w.store.read(w.a, key)).not.toBeNull();
    expect(w.audit.entries.at(-1)!.metadata).toMatchObject({ startedOver: false, filesRemoved: 0 });

    await svc.correct(w.a, owner, id, x.id, { email: 'fixed@example.test' });
    expect(await people()).toEqual([
      ['SENT', null],
      ['VIEWED', at],
    ]);
    expect(await w.store.read(w.a, key)).toBeNull();
    expect(w.audit.entries.at(-1)!.metadata).toMatchObject({ startedOver: true, filesRemoved: 1 });
  });

  it('sends nothing to one not yet in turn, but their earlier links still stop', async () => {
    const first = recipient(w);
    const x = outside({ status: 'WAITING', sentAt: null, routingOrder: 2 });
    const { id } = await sentRequest([first, x]);
    lc.links.of(w.a).set('old-hash', { requestId: id, recipientId: x.id, tokenVersion: 0 });
    await svc.correct(w.a, owner, id, x.id, { phone: null });
    expect(notify.sent).toHaveLength(0);
    expect(lc.findLink(w.a, 'old-hash')).toBeNull();
  });

  it('refuses a finished recipient, a client login, an unknown one and a closed request', async () => {
    const signed = outside({ status: 'SIGNED' });
    const login = recipient(w);
    const { id } = await sentRequest([signed, login]);
    const fix = { name: 'Fake fixed' };
    expect(await refused(svc.correct(w.a, owner, id, signed.id, fix))).toEqual([
      409,
      'RECIPIENT_DONE',
    ]);
    expect(await refused(svc.correct(w.a, owner, id, login.id, fix))).toEqual([
      409,
      'INVALID_STATE',
    ]);
    expect(await refused(svc.correct(w.a, owner, id, randomUUID(), fix))).toEqual([
      404,
      'NOT_FOUND',
    ]);
    const closed = await sentRequest([outside()], 'DECLINED');
    const rid = (await w.repo.parts(w.a, closed.id)).recipients[0]!.id;
    expect(await refused(svc.correct(w.a, owner, closed.id, rid, fix))).toEqual([
      409,
      'REQUEST_CLOSED',
    ]);
  });
});

describe('replace', () => {
  it('voids it and answers a new DRAFT copied with new ids, files and settings', async () => {
    const coded = outside({ authMethod: 'ACCESS_CODE', accessCodeHash: 'f'.repeat(64) });
    const signed = recipient(w, { status: 'SIGNED', signedAt: new Date(), reminderCount: 2 });
    const { id, documentId, key } = await sentRequest([signed, coded]);
    w.repo.seed(w.a, id, (row) => (row.record.internalNote = 'Fake note'));
    const staff: EsignActor = { userId: w.users.staffA, role: 'STAFF' };

    const created = await svc.replace(w.a, staff, id, 'Fake reason');

    const old = (await w.repo.findRequest(w.a, id))!;
    expect([old.status, old.voidReason, old.replacedByRequestId]).toEqual([
      'VOIDED',
      'Fake reason',
      created.id,
    ]);
    expect(created).toMatchObject({
      status: 'DRAFT',
      title: 'Engagement letter 2025',
      sender: { userId: w.users.staffA, name: 'staff-a' },
      client: { id: w.ids.c1 },
      engagement: { id: w.ids.e1 },
      internalNote: 'Fake note',
      replacesRequestId: id,
      sentAt: null,
      expiresAt: null,
      originalSha256: null,
    });
    expect(created.id).not.toBe(id);
    const [doc] = created.documents;
    expect(doc!.id).not.toBe(documentId);
    expect(created.pagePlan).toEqual([{ documentId: doc!.id, page: 0, rotation: 0 }]);
    const copy = (await w.repo.parts(w.a, created.id)).documents[0]!.s3Key;
    expect(copy).toBe(w.store.keyFor(w.a, created.id, `source/${doc!.id}`));
    expect(Buffer.from((await w.store.read(w.a, copy))!).toString()).toBe('pdf:1');
    expect(await w.store.read(w.a, key)).not.toBeNull();
    expect(
      created.recipients.map((r) => [r.name, r.status, r.reminderCount, r.hasAccessCode]),
    ).toEqual([
      ['Fake primary', 'WAITING', 0, false],
      ['Fake outside', 'WAITING', 0, false],
    ]);
    const newIds = new Set(created.recipients.map((r) => r.id));
    expect(newIds.has(signed.id) || newIds.has(coded.id)).toBe(false);
    expect(created.fields.every((f) => !f.filled && newIds.has(f.recipientId!))).toBe(true);
    expect((await w.repo.events(w.a, id)).map((e) => [e.type, e.reason])).toEqual([
      ['REPLACED', 'Fake reason'],
    ]);
    expect((await w.repo.events(w.a, created.id)).map((e) => e.type)).toEqual(['CREATED']);
    expect(notify.sent.map((m) => [m.template, m.to])).toEqual([
      ['esign.voided', 'outside@example.test'],
    ]);
    expect(w.audit.entries.at(-1)).toMatchObject({
      action: 'esign.request_replaced',
      entity: { id },
      metadata: { clientId: w.ids.c1, replacedByRequestId: created.id },
    });
  });

  it('reads a merge value again when the new draft is sent', async () => {
    const { id } = await sentRequest();
    w.repo.seed(w.a, id, (row) => {
      const own = { ...row.parts.fields[0]!, recipientId: null, type: 'TEXT' as const };
      row.parts.fields.push(
        { ...own, id: randomUUID(), mergeKey: 'CLIENT_FULL_NAME', value: 'Fake old name' },
        { ...own, id: randomUUID(), value: 'Fake typed value' },
      );
    });
    const created = await svc.replace(w.a, owner, id, 'Fake reason');
    expect(created.fields.map((f) => f.value)).toEqual([null, null, 'Fake typed value']);
  });

  it('removes the copied files when the write loses (409 INVALID_STATE), changing nothing', async () => {
    const { id } = await sentRequest();
    const objects = w.store.objects.size;
    vi.spyOn(lc, 'replace').mockResolvedValueOnce(null);
    expect(await refused(svc.replace(w.a, owner, id, 'Fake reason'))).toEqual([
      409,
      'INVALID_STATE',
    ]);
    expect(w.store.objects.size).toBe(objects);
    expect((await w.repo.findRequest(w.a, id))!.status).toBe('SENT');
    expect(notify.sent).toHaveLength(0);
  });
});

describe('who may', () => {
  it('is a write: 404 across firms, for unassigned Staff and an approver; 403 for a Viewer', async () => {
    const approver = recipient(w, {
      kind: 'APPROVER',
      role: 'MANAGER',
      status: 'APPROVED',
      link: { type: 'STAFF', userId: w.users.managerA },
    });
    const x = outside();
    const { id } = await sentRequest([x, approver]);
    const cases: [string, EsignActor, number][] = [
      [w.b, { userId: w.users.ownerB, role: 'OWNER' }, 404],
      [w.a, { userId: w.users.staffA2, role: 'STAFF' }, 404],
      [w.a, { userId: w.users.managerA, role: 'MANAGER' }, 404],
      [w.a, { userId: w.users.staffA, role: 'VIEWER' }, 403],
    ];
    for (const [firm, actor, status] of cases) {
      for (const work of [
        svc.remind(firm, actor, id),
        svc.void(firm, actor, id, 'Fake reason'),
        svc.correct(firm, actor, id, x.id, { name: 'Fake fixed' }),
        svc.replace(firm, actor, id, 'Fake reason'),
      ]) {
        expect((await refused(work))[0]).toBe(status);
      }
    }
    expect(notify.sent).toHaveLength(0);
    const staff: EsignActor = { userId: w.users.staffA, role: 'STAFF' };
    expect((await svc.remind(w.a, staff, id)).status).toBe('SENT');
  });
});
