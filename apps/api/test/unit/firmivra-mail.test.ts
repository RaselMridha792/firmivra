// R55, Leads Review Two row 14: Firmivra Mail's adapter (communications/firmivra-mail.ts). Live
// sends to anyone; holding sends only to the firm's own team or an exact listed address, and holds
// the rest; a domain in the list is ignored. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { DeliveryError } from '../../src/communications/communications-provider.js';
import {
  campaignMailMode,
  FirmivraMailProvider,
  HELD_ON_DEV,
  testRecipients,
  textOf,
} from '../../src/communications/firmivra-mail.js';
import { EMAIL_TAG, type OutgoingEmail } from '../../src/notify/transports.js';

const firm = '11111111-1111-4111-8111-111111111111';
const team = 'owner@firm.test';

/** A firm whose only ACTIVE member logs in as `team`. */
const database = {
  forBusiness: () => ({
    membership: {
      findFirst: ({ where }: { where: { user: { email: { equals: string } } } }) =>
        Promise.resolve(where.user.email.equals === team ? { userId: 'u' } : null),
      findMany: () => Promise.resolve([{ user: { email: 'Owner@Firm.test' } }]),
    },
  }),
} as unknown as ConstructorParameters<typeof FirmivraMailProvider>[0];

const provider = (mode: 'live' | 'hold', list: string[] = []) => {
  const sent: OutgoingEmail[] = [];
  const p = new FirmivraMailProvider(
    database,
    {
      transport: { send: (m) => (sent.push(m), Promise.resolve()) },
      from: { name: 'Firmivra', address: 'campaigns@firmivra.test' },
    },
    mode,
    new Set(list),
  );
  return { p, sent };
};
const message = (to: string) => ({
  channel: 'EMAIL' as const,
  connectionId: '22222222-2222-4222-8222-222222222222',
  businessId: firm,
  to,
  fromName: 'Sample Firm',
  replyTo: null,
  subject: 'Hi',
  body: '<p>Hello &amp; welcome</p><p>Two</p>',
  reference: 'r',
});

describe('Firmivra Mail', () => {
  it('live: sends to anyone, from the firm’s name on the platform address', async () => {
    const { p, sent } = provider('live');
    await expect(p.send(message('client@gmail.com'))).resolves.toMatchObject({
      messageId: expect.stringMatching(/^firmivra-mail-/),
    });
    expect(sent[0]).toMatchObject({
      to: 'client@gmail.com',
      from: { name: 'Sample Firm', address: 'campaigns@firmivra.test' },
      text: 'Hello & welcome\nTwo',
    });
  });

  it('holding: the team and listed addresses go; a gmail client is held and never sent', async () => {
    const { p, sent } = provider('hold', ['tester@example.test']);
    await p.send(message('OWNER@firm.test'));
    await p.send(message('tester@example.test'));
    const held = await p.send(message('client@gmail.com')).catch((e: unknown) => e);
    expect(held).toBeInstanceOf(DeliveryError);
    expect(held).toMatchObject({ code: HELD_ON_DEV, retry: false });
    expect(sent.map((m) => m.to)).toEqual(['OWNER@firm.test', 'tester@example.test']);
  });

  it('Leads Review 3, Original 14: counts who sending would hold, by the same rule', async () => {
    const audience = ['owner@FIRM.test', 'tester@example.test', 'client@gmail.com', 'b@x.test'];
    await expect(
      provider('hold', ['tester@example.test']).p.heldCount(firm, audience),
    ).resolves.toBe(2);
    await expect(provider('hold').p.heldCount(firm, ['client@gmail.com'])).resolves.toBe(1);
    await expect(provider('hold').p.heldCount(firm, [])).resolves.toBe(0);
    await expect(provider('live').p.heldCount(firm, audience)).resolves.toBe(0);
  });

  it('reads the switch and the list: only "live" sends to all; domains are ignored', () => {
    expect(campaignMailMode({})).toBe('hold');
    expect(campaignMailMode({ COMMUNICATIONS_MAIL: 'LIVE' })).toBe('hold');
    expect(campaignMailMode({ COMMUNICATIONS_MAIL: 'live' })).toBe('live');
    expect([
      ...testRecipients({
        COMMUNICATIONS_TEST_RECIPIENTS: ' A@Example.test, @gmail.com, gmail.com, bad, b@x.test ',
      }),
    ]).toEqual(['a@example.test', 'b@x.test']);
  });

  it('a plain-text copy of the HTML, its links in full', () => {
    expect(textOf('<h1>Title</h1><p>A&nbsp;b &lt;c&gt;</p><br>end')).toBe('Title\nA b <c>\n\nend');
    expect(textOf('<p><a href="https://x.test/u?a=1&amp;b=2">Stop</a></p>')).toBe(
      'Stop (https://x.test/u?a=1&b=2)',
    );
    expect(textOf('<a href="https://x.test">https://x.test</a>')).toBe('https://x.test');
  });

  it('carries the preview line, the files, the unsubscribe header and the recipient’s tags', async () => {
    const { p, sent } = provider('live');
    const row = '33333333-3333-4333-8333-333333333333';
    const attachments = [
      { fileName: 'guide.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') },
    ];
    await p.send({
      ...message('client@gmail.com'),
      previewText: 'Short <hello>',
      unsubscribeUrl: 'https://portal.test/firm/unsubscribe#token=t',
      attachments,
      reference: row,
    });
    expect(sent[0]).toMatchObject({
      attachments,
      headers: [
        { name: 'List-Unsubscribe', value: '<https://portal.test/firm/unsubscribe#token=t>' },
      ],
      tags: [
        { name: EMAIL_TAG.business, value: firm },
        { name: EMAIL_TAG.campaign, value: row },
      ],
    });
    expect(sent[0]!.html).toContain('>Short &lt;hello&gt;</div><p>Hello');
    expect(sent[0]!.text).not.toContain('Short');
    // A test send has no recipient row, so no tags.
    await p.send(message('client@gmail.com'));
    expect(sent[1]!.tags).toBeUndefined();
    expect(sent[1]!.headers).toBeUndefined();
  });
});
