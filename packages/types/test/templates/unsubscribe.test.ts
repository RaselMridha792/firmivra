// R3-R05: the public unsubscribe client checks the link before calling the API and confirms
// with a POST; the page never learns which client the link belongs to.
import { describe, expect, it } from 'vitest';
import {
  AnnouncementUnsubscribeInfo,
  AnnouncementUnsubscribeToken,
  createAnnouncementUnsubscribeClient,
} from '../../src/index.js';

const FIRM = '0199c0f0-0000-7000-8000-000000000001';
const TOKEN = `${FIRM}.1b4e28ba-2fa1-11d2-883f-0016d3cca4271b4e28ba-2fa1-11d2-883f-0016d3cca427`;

describe('announcement unsubscribe client', () => {
  it('accepts only a firm-id-prefixed token', () => {
    expect(AnnouncementUnsubscribeToken.safeParse(TOKEN).success).toBe(true);
    for (const bad of ['', 'abc', `${FIRM}.`, `not-a-firm.${'a'.repeat(20)}`, `${FIRM}.x/../y`]) {
      expect(AnnouncementUnsubscribeToken.safeParse(bad).success).toBe(false);
    }
  });

  it('opens with a GET and confirms with a POST', async () => {
    const calls: { path: string; method?: string }[] = [];
    const client = createAnnouncementUnsubscribeClient((async (
      schema: { parse: (v: unknown) => unknown },
      path: string,
      init?: { method?: string },
    ) => {
      calls.push({ path, method: init?.method });
      return schema.parse(
        init?.method === 'POST'
          ? { ok: true }
          : { expiresAt: '2027-01-27T00:00:00.000Z', firmSlug: 'lvp' },
      );
    }) as never);
    await expect(client.info(TOKEN)).resolves.toEqual({
      expiresAt: '2027-01-27T00:00:00.000Z',
      firmSlug: 'lvp',
    });
    await client.confirm(TOKEN);
    expect(calls).toEqual([
      { path: `/announcement-unsubscribe/${TOKEN}`, method: undefined },
      { path: `/announcement-unsubscribe/${TOKEN}/confirm`, method: 'POST' },
    ]);
    await expect(client.info('bad')).rejects.toThrow();
    expect(calls).toHaveLength(2);
  });

  it('never carries a client name or id in what the link says', () => {
    const parsed = AnnouncementUnsubscribeInfo.parse({
      expiresAt: '2027-01-27T00:00:00.000Z',
      firmSlug: 'lvp',
      clientName: 'Jordan Sample',
    });
    expect(parsed).toEqual({ expiresAt: '2027-01-27T00:00:00.000Z', firmSlug: 'lvp' });
  });
});
