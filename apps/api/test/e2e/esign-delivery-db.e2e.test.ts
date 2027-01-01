// End-to-end over the real database: FS-014 per-recipient delivery (GET requests/:id/delivery)
// from the email outbox and the request's events, through the real guards and row-level
// security. Only the file store and the email sender are in memory. Synthetic data only.
import request from 'supertest';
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
  emailOpenedAt: string | null;
  openedAt: string | null;
  viewedAt: string | null;
  canRetry: boolean;
};
const rows = (res: { body: unknown }) => (res.body as { recipients: Row[] }).recipients;
/** The open pixel in the last invitation or reminder to `to`, if it carried one. */
const pixelTo = (to: string) => {
  const sent = w.outbox.filter((m) => m.to === to && m.template.startsWith('esign.'));
  const data = sent.at(-1)?.data as { openPixel?: string } | undefined;
  return data?.openPixel;
};
const readReceipts = (on: boolean) =>
  w.inFirm(w.a.id, (tx) =>
    tx.messageSettings.upsert({
      where: { businessId: w.a.id },
      create: { businessId: w.a.id, readReceiptsEnabled: on },
      update: { readReceiptsEnabled: on },
    }),
  );
/** Loads the pixel as a mail app would (its path on the API, no cookie). */
const load = (pixel: string) =>
  request(w.app.getHttpServer()).get(new URL(pixel).pathname + new URL(pixel).search);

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
    // Viewing the document is never an email open.
    expect(now.emailOpenedAt).toBeNull();
  });

  it('records an email open from the pixel only while Read receipts is On', async () => {
    const owner = w.a.people.owner;
    const to = w.a.people.client.email;
    const report = async (id: string) =>
      (await w.call('get', `${base}/${id}/delivery`, owner)).body as {
        readReceipts: boolean;
        recipients: Row[];
      };

    // A firm that never saved its message settings: on.
    const first = await sentRequest(w, w.a, 'Fake letter before any setting');
    expect((await report(first.id)).readReceipts).toBe(true);
    expect(pixelTo(to)).toBeDefined();

    // Off: no pixel goes out, and the report says opens are not tracked.
    await readReceipts(false);
    const off = await sentRequest(w, w.a, 'Fake untracked letter');
    expect(pixelTo(to)).toBeUndefined();
    expect((await report(off.id)).readReceipts).toBe(false);

    // On: the invitation carries a pixel on the portal's host; loading it records one open.
    await readReceipts(true);
    const d = await sentRequest(w, w.a, 'Fake tracked letter');
    const pixel = pixelTo(to)!;
    expect(pixel).toMatch(new RegExp(`/api/v1/portal/${w.a.slug}/sign/opened/[0-9a-f-]{36}\\?s=`));
    // A wrong signature, or another firm's slug: the same image, nothing recorded.
    const bad = await load(pixel.replace(/s=.+$/, 's=AAAAAAAAAAAAAAAAAAAAAA'));
    expect([bad.status, bad.headers['content-type']]).toEqual([200, 'image/gif']);
    await load(pixel.replace(`/portal/${w.a.slug}/`, `/portal/${w.b.slug}/`));
    expect(
      (await report(d.id)).recipients.find((r) => r.recipientId === d.signer)!.emailOpenedAt,
    ).toBeNull();

    const ok = await load(pixel);
    expect([ok.status, ok.headers['cache-control']]).toEqual([200, 'no-store, private']);
    await load(pixel);
    const on = await report(d.id);
    const me = on.recipients.find((r) => r.recipientId === d.signer)!;
    expect(on.readReceipts).toBe(true);
    expect(me.emailOpenedAt).not.toBeNull();
    // An open is not a view.
    expect(me.viewedAt).toBeNull();
    const opens = await w.inFirm(w.a.id, (tx) =>
      tx.esignEvent.count({ where: { requestId: d.id, type: 'EMAIL_OPENED' } }),
    );
    expect(opens).toBe(1);

    // Turned Off after it went out: a later load records nothing.
    const later = await sentRequest(w, w.a, 'Fake letter opened after Off');
    const latePixel = pixelTo(to)!;
    await readReceipts(false);
    await load(latePixel);
    expect((await report(later.id)).recipients[0]!.emailOpenedAt).toBeNull();
  });

  it('is the firm’s own: another firm gets a 404, and its client gets none', async () => {
    const d = await sentRequest(w, w.a, 'Fake private delivery letter');
    const path = `${base}/${d.id}/delivery`;
    expect((await w.call('get', path, w.b.people.owner)).status).toBe(404);
    expect((await w.call('get', path, w.a.people.client)).status).toBeGreaterThanOrEqual(401);
  });
});
