// End-to-end over the real database: Firm Sign lifecycle: remind, void, replace and the
// expiry job (PrismaLifecycleRepository), r0_esign, through the real guards, row-level security and
// database rules. Only the file store and the email sender are in memory. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EsignLifecycleJob } from '../../src/esign/lifecycle/lifecycle.job.js';
import {
  attachFile,
  type EsignDbWorld,
  esignDbWorld,
  linkToken,
  sentRequest,
  signerBrowser,
} from './esign-db.js';

let w: EsignDbWorld;
const esign = '/api/v1/esign';
const base = `${esign}/requests`;
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;
const DAY_MS = 86_400_000;

beforeAll(async () => {
  w = await esignDbWorld('r13-lifecycle-db');
});
afterAll(async () => {
  await w?.close();
});

const request = (id: string) =>
  w.inFirm(w.a.id, (tx) =>
    tx.esignRequest.findUniqueOrThrow({ where: { id }, include: { recipients: true } }),
  );

describe('Firm Sign lifecycle on PostgreSQL', () => {
  it('reminds once an hour and voids', async () => {
    const d = await sentRequest(w, w.a, 'Fake letter to remind');
    const owner = w.a.people.owner;
    const reminded = await w.call('post', `${base}/${d.id}/remind`, owner, {});
    expect(reminded.status).toBe(200);
    const again = await w.call('post', `${base}/${d.id}/remind`, owner, {});
    expect([again.status, code(again)]).toEqual([409, 'REMIND_TOO_SOON']);
    let q = await request(d.id);
    const me = q.recipients.find((r) => r.id === d.signer)!;
    expect([me.reminderCount, me.lastRemindedAt]).toEqual([1, expect.any(Date)]);
    const links = await w.inFirm(w.a.id, (tx) =>
      tx.esignSigningLink.count({ where: { requestId: d.id, purpose: 'SIGN' } }),
    );
    expect(links).toBe(2);

    const voided = await w.call('post', `${base}/${d.id}/void`, owner, { reason: 'Fake reason' });
    expect(voided.status).toBe(200);
    q = await request(d.id);
    expect([q.status, q.voidReason, q.voidedByUserId]).toEqual(['VOIDED', 'Fake reason', owner.id]);
    // Closed: no reminder, and its recipients never change.
    expect((await w.call('post', `${base}/${d.id}/remind`, owner, {})).status).toBe(409);
  });

  it('replaces a sent request with a new draft and voids the old one', async () => {
    const d = await sentRequest(w, w.a, 'Fake letter to replace');
    const res = await w.call('post', `${base}/${d.id}/replace`, w.a.people.owner, {
      reason: 'Fake fix',
    });
    expect(res.status).toBe(201);
    const newId = (res.body as { id: string }).id;
    const [old, next] = [await request(d.id), await request(newId)];
    expect([old.status, old.replacedByRequestId]).toEqual(['VOIDED', newId]);
    expect([next.status, next.replacesRequestId, next.recipients.length]).toEqual([
      'DRAFT',
      d.id,
      1,
    ]);
    const fields = await w.inFirm(w.a.id, (tx) =>
      tx.esignField.findMany({ where: { requestId: newId } }),
    );
    expect(fields).toHaveLength(2);
  });

  it('a corrected signer starts over: nothing of the former person stays, others keep theirs', async () => {
    const owner = w.a.people.owner;
    const d = await sentRequest(w, w.a, 'Fake letter to correct', { outside: true });
    /** Opens the link, accepts the consent, reads the document and adopts a signature. */
    const begin = async (recipientId: string) => {
      const b = signerBrowser(w, w.a);
      expect((await b.open(await linkToken(w, w.a, d.id, recipientId))).status).toBe(200);
      const { versionId } = (await b.call('get', '/consent')).body as { versionId: string };
      await b.call('post', '/consent', { versionId, agree: true });
      const { fields } = (await b.call('get', '/envelope')).body as {
        fields: { id: string; type: string }[];
      };
      const signature = {
        printedName: 'Fake Former',
        method: 'TYPED',
        typedSignature: 'Fake Former',
      };
      const initials = { method: 'TYPED', text: 'FF' };
      expect((await b.call('post', '/adopt', { signature, initials })).status).toBe(200);
      return { b, fields };
    };
    const person = (id: string) =>
      w.inFirm(w.a.id, (tx) => tx.esignRecipient.findUniqueOrThrow({ where: { id } }));
    const files = () =>
      w.inFirm(w.a.id, (tx) => tx.esignAttachment.count({ where: { recipientId: d.outside } }));
    const correct = (body: object) =>
      w.call('post', `${base}/${d.id}/recipients/${d.outside}/correct`, owner, body);

    await begin(d.signer);
    const other = await person(d.signer);
    const former = await begin(d.outside);
    const attachment = former.fields.find((f) => f.type === 'ATTACHMENT')!.id;
    const key = await attachFile(w, w.a, former.b, attachment);

    // A phone number is not another person: their work stays (the old link still stops).
    expect((await correct({ phone: '+1 555 010 0199' })).status).toBe(200);
    let me = await person(d.outside);
    expect([me.status, me.printedName, await files()]).toEqual(['VIEWED', 'Fake Former', 1]);
    expect((await former.b.call('get', '/state')).status).toBe(404);
    const shown = async () => {
      const report = await w.call('get', `${base}/${d.id}/delivery`, owner);
      return (
        report.body as {
          recipients: { recipientId: string; openedAt: string | null; viewedAt: string | null }[];
        }
      ).recipients.find((r) => r.recipientId === d.outside)!;
    };
    expect(await shown()).toMatchObject({
      openedAt: expect.any(String),
      viewedAt: expect.any(String),
    });

    // The former person used up the reminders and the access code's tries.
    await w.inFirm(w.a.id, async (tx) => {
      await tx.esignRecipient.update({
        where: { id: d.outside },
        data: { reminderCount: 3, lastRemindedAt: new Date() },
      });
      await tx.esignVerificationCode.create({
        data: { businessId: w.a.id, recipientId: d.outside, kind: 'ACCESS', tries: 5 },
      });
    });
    const sentBefore = me.sentAt!;
    const fixed = await correct({ name: 'Fake Newcomer', email: 'fake-newcomer@esign.test' });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    me = await person(d.outside);
    expect(me).toMatchObject({
      ...{ name: 'Fake Newcomer', status: 'SENT', viewedAt: null, printedName: null },
      ...{ consentVersionId: null, consentedAt: null, adoptedAt: null },
      ...{ signatureMethod: null, signatureText: null, signaturePng: null },
      ...{ initialsMethod: null, initialsText: null, initialsPng: null },
      ...{ reminderCount: 0, lastRemindedAt: null },
    });
    expect(me.sentAt!.getTime()).toBeGreaterThan(sentBefore.getTime());
    const code = await w.inFirm(w.a.id, (tx) =>
      tx.esignVerificationCode.findFirstOrThrow({
        where: { recipientId: d.outside, kind: 'ACCESS' },
      }),
    );
    expect(code.tries).toBe(0);
    expect([await files(), w.store.objects.has(key)]).toEqual([0, false]);
    expect(await person(d.signer)).toEqual(other);
    // The timeline keeps what happened; the delivery shows none of it as the new person's.
    const events = await w.inFirm(w.a.id, (tx) =>
      tx.esignEvent.findMany({
        where: { requestId: d.id, recipientId: d.outside },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['CONSENTED', 'VIEWED', 'CORRECTED']),
    );
    expect(await shown()).toMatchObject({ openedAt: null, viewedAt: null });

    // The new person consents and reads for themselves.
    const next = signerBrowser(w, w.a);
    const opened = await next.open(await linkToken(w, w.a, d.id, d.outside));
    expect((opened.body as { step: string }).step).toBe('CONSENT');
  });

  it('the job expires an overdue request (and only in its own firm)', async () => {
    const d = await sentRequest(w, w.a, 'Fake letter to expire');
    const theirs = await sentRequest(w, w.b, 'Fake letter of firm B');
    const job = w.app.get(EsignLifecycleJob);
    const later = new Date(Date.now() + 400 * DAY_MS);
    const run = await job.run({ businessIds: [w.a.id], now: later });
    expect(run).toMatchObject({ skipped: false });
    expect((await request(d.id)).status).toBe('EXPIRED');
    const b = await w.inFirm(w.b.id, (tx) =>
      tx.esignRequest.findUniqueOrThrow({ where: { id: theirs.id } }),
    );
    expect(b.status).toBe('SENT');
  });
});
