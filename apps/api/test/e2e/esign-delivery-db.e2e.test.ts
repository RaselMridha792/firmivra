// End-to-end over the real database: FS-014 per-recipient delivery (GET requests/:id/delivery)
// from the email outbox and the request's events, through the real guards and row-level
// security. Only the file store and the email sender are in memory. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type EsignDbWorld,
  esignDbWorld,
  linkToken,
  sentRequest,
  signerBrowser,
} from './esign-db.js';

let w: EsignDbWorld;
const base = '/api/v1/esign/requests';
type Row = {
  recipientId: string;
  delivery: string;
  emails: { purpose: string; status: string; attempts: number; sentAt: string | null }[];
  openedAt: string | null;
  viewedAt: string | null;
  canRetry: boolean;
};
const rows = (res: { body: unknown }) => (res.body as { recipients: Row[] }).recipients;

beforeAll(async () => {
  w = await esignDbWorld('fs-014-delivery-db');
});
afterAll(async () => {
  await w?.close();
});

describe('FS-014 Firm Sign delivery on PostgreSQL', () => {
  it('shows each email, offers a retry only when the last one failed, and records opening', async () => {
    const owner = w.a.people.owner;
    const d = await sentRequest(w, w.a, 'Fake delivery letter');
    const first = await w.call('get', `${base}/${d.id}/delivery`, owner);
    expect(first.status).toBe(200);
    const me = rows(first).find((r) => r.recipientId === d.signer)!;
    expect(me.delivery).toBe('EMAIL');
    expect(me.emails.map((e) => e.purpose)).toContain('esign.request');
    expect([me.openedAt, me.viewedAt, me.canRetry]).toEqual([null, null, false]);
    // Nothing that reaches a person: no address, link or token in the answer.
    expect(JSON.stringify(first.body)).not.toMatch(/@|token|https?:/i);

    // The outbox gave up on it: a retry is offered to staff who may act.
    await w.inFirm(w.a.id, (tx) =>
      tx.esignEmail.updateMany({
        where: { requestId: d.id, recipientId: d.signer },
        data: { status: 'FAILED', sentAt: null, attempts: 5 },
      }),
    );
    const failed = rows(await w.call('get', `${base}/${d.id}/delivery`, owner));
    const mine = failed.find((r) => r.recipientId === d.signer)!;
    expect(mine.canRetry).toBe(true);
    expect(mine.emails[0]).toMatchObject({ status: 'FAILED', attempts: 5 });

    // The signer opens the link and reads the document.
    const b = signerBrowser(w, w.a);
    expect((await b.open(await linkToken(w, w.a, d.id, d.signer))).status).toBe(200);
    const consent = await b.call('get', '/consent');
    const versionId = (consent.body as { versionId: string }).versionId;
    await b.call('post', '/consent', { versionId, agree: true });
    expect((await b.call('get', '/envelope')).status).toBe(200);
    const seen = rows(await w.call('get', `${base}/${d.id}/delivery`, owner));
    const now = seen.find((r) => r.recipientId === d.signer)!;
    expect(now.openedAt).not.toBeNull();
    expect(now.viewedAt).not.toBeNull();
    expect(Date.parse(now.openedAt!)).toBeLessThanOrEqual(Date.parse(now.viewedAt!));
  });

  it('is the firm’s own: another firm gets a 404, and its client gets none', async () => {
    const d = await sentRequest(w, w.a, 'Fake private delivery letter');
    const path = `${base}/${d.id}/delivery`;
    expect((await w.call('get', path, w.b.people.owner)).status).toBe(404);
    expect((await w.call('get', path, w.a.people.client)).status).toBeGreaterThanOrEqual(401);
  });
});
