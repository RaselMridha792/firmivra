// Clients Review 3 R01: SES's delivered and bounced events for the outbox's emails. The settings,
// reading one event, what the consumer does with each message, and the tags a firm's outbox email
// carries so its event finds the row. Synthetic ids only.
import type { SESv2Client } from '@aws-sdk/client-sesv2';
import { describe, expect, it, vi } from 'vitest';
import { loadEmailEventsConfig } from '../../src/notifications/email-events/config.js';
import {
  bounceCode,
  type EmailEvent,
  parseEmailEvent,
} from '../../src/notifications/email-events/email-event.js';
import { EmailEventsConsumer } from '../../src/notifications/email-events/email-events.consumer.js';
import type {
  EmailEventOutcome,
  EmailEventRecorder,
} from '../../src/notifications/email-events/email-events.service.js';
import { bounceWords } from '../../src/notifications/email-events/email-outcomes.js';
import { FIRMIVRA_BRANDING } from '../../src/notify/branding.js';
import { SendingNotifyService } from '../../src/notify/notify.service.js';
import type { NotifyMessage } from '../../src/notify/notify.types.js';
import type { QueueMessage, ScanQueue } from '../../src/storage/scan-queue/sqs-scan-queue.js';
import { EMAIL_TAG, type OutgoingEmail, SesEmailTransport } from '../../src/notify/transports.js';
import { FIRM_NAME, LINK_ORIGINS, SAMPLE_DATA } from './notify-fixtures.js';

const ACCOUNT = '123456789012';
const QUEUE_URL = `https://sqs.us-east-1.amazonaws.com/${ACCOUNT}/firmivra-dev-email-events`;
const FIRM = '0199d000-0000-7000-8000-00000000000a';
const ROW = '0199d000-0000-7000-8000-00000000000b';
const MESSAGE = '0100019aabcdef1-fake-000000';
const ADDRESS = 'robin@example.test';

/** An SES event as the queue gets it (raw delivery), with the recipient and subject in it. */
function sesEvent(
  type: 'Delivery' | 'Bounce' | 'Open' | 'Complaint',
  over: { tags?: Record<string, string[]>; account?: string; bounce?: object } = {},
): string {
  return JSON.stringify({
    eventType: type,
    mail: {
      timestamp: '2026-12-29T10:00:00.000Z',
      source: 'no-reply@dev.example.test',
      sendingAccountId: over.account ?? ACCOUNT,
      messageId: MESSAGE,
      destination: [ADDRESS],
      commonHeaders: { subject: 'Your form is waiting', to: [ADDRESS] },
      tags: over.tags ?? {
        'ses:configuration-set': ['firmivra-dev-email'],
        [EMAIL_TAG.business]: [FIRM],
        [EMAIL_TAG.delivery]: [ROW],
      },
    },
    ...(type === 'Delivery'
      ? {
          delivery: {
            timestamp: '2026-12-29T10:00:02.000Z',
            recipients: [ADDRESS],
            smtpResponse: '250 2.0.0 OK',
          },
        }
      : {}),
    ...(type === 'Complaint' ? { complaint: { timestamp: '2026-12-29T10:00:04.000Z' } } : {}),
    ...(type === 'Bounce'
      ? {
          bounce: {
            bounceType: 'Permanent',
            bounceSubType: 'General',
            timestamp: '2026-12-29T10:00:03.000Z',
            bouncedRecipients: [
              { emailAddress: ADDRESS, diagnosticCode: 'smtp; 550 no such user' },
            ],
            ...over.bounce,
          },
        }
      : {}),
  });
}

describe('email events settings', () => {
  it('reads nothing without a queue, and takes the region and account from its URL', () => {
    expect(loadEmailEventsConfig({ NODE_ENV: 'production' }).queue).toBeNull();
    expect(loadEmailEventsConfig({ EMAIL_EVENTS_QUEUE_URL: '' }).queue).toBeNull();
    expect(loadEmailEventsConfig({ EMAIL_EVENTS_QUEUE_URL: QUEUE_URL }).queue).toEqual({
      url: QUEUE_URL,
      region: 'us-east-1',
      account: ACCOUNT,
    });
    expect(() => loadEmailEventsConfig({ EMAIL_EVENTS_QUEUE_URL: 'http://localhost/q' })).toThrow(
      /EMAIL_EVENTS_QUEUE_URL/,
    );
  });
});

describe('parseEmailEvent', () => {
  it('reads a delivery and a bounce: ids, time and the bounce code, never the address', () => {
    const delivered = parseEmailEvent(sesEvent('Delivery'), ACCOUNT);
    expect(delivered).toEqual({
      ok: true,
      event: {
        kind: 'DELIVERY',
        messageId: MESSAGE,
        businessId: FIRM,
        deliveryId: ROW,
        at: new Date('2026-12-29T10:00:02.000Z'),
        code: null,
      },
    });
    const bounced = parseEmailEvent(sesEvent('Bounce'), ACCOUNT);
    expect(bounced).toMatchObject({
      ok: true,
      event: { kind: 'BOUNCE', code: 'BOUNCE_PERMANENT', at: new Date('2026-12-29T10:00:03.000Z') },
    });
    expect(JSON.stringify([delivered, bounced])).not.toContain('robin');
    expect(JSON.stringify([delivered, bounced])).not.toContain('550');
  });

  it('reads a campaign email’s events by its own tag, a spam report too', () => {
    const tags = { [EMAIL_TAG.business]: [FIRM], [EMAIL_TAG.campaign]: [ROW] };
    expect(parseEmailEvent(sesEvent('Delivery', { tags }), ACCOUNT)).toMatchObject({
      ok: true,
      event: { kind: 'DELIVERY', businessId: FIRM, deliveryId: ROW, campaign: true },
    });
    expect(parseEmailEvent(sesEvent('Complaint', { tags }), ACCOUNT)).toMatchObject({
      ok: true,
      event: {
        kind: 'COMPLAINT',
        campaign: true,
        at: new Date('2026-12-29T10:00:04.000Z'),
        code: null,
      },
    });
  });

  it('turns SES bounce types into three codes', () => {
    expect(bounceCode('Permanent', 'General')).toBe('BOUNCE_PERMANENT');
    expect(bounceCode('Permanent', 'NoEmail')).toBe('BOUNCE_PERMANENT');
    expect(bounceCode('Permanent', 'Suppressed')).toBe('SUPPRESSED');
    expect(bounceCode('Permanent', 'OnAccountSuppressionList')).toBe('SUPPRESSED');
    expect(bounceCode('Transient', 'MailboxFull')).toBe('BOUNCE_TRANSIENT');
    expect(bounceCode('Undetermined', undefined)).toBe('BOUNCE_TRANSIENT');
    expect(bounceWords('SUPPRESSED')).toContain('earlier bounces');
    expect(bounceWords(null)).toBe('the email was returned');
  });

  it('refuses what is not a tagged delivery or bounce of this account', () => {
    const why = (body: string) => {
      const r = parseEmailEvent(body, ACCOUNT);
      return r.ok ? 'ok' : r.why;
    };
    expect(why('not json')).toBe('NOT_JSON');
    expect(why(JSON.stringify({ Type: 'Notification' }))).toBe('NOT_AN_EMAIL_EVENT');
    expect(why(sesEvent('Open'))).toBe('OTHER_EVENT_TYPE');
    expect(why(sesEvent('Delivery', { account: '999999999999' }))).toBe('OTHER_ACCOUNT');
    // An email sent without our tags (a Cognito email, a staff test email) has no row.
    expect(why(sesEvent('Delivery', { tags: { 'ses:configuration-set': ['x'] } }))).toBe(
      'NO_OUTBOX_TAGS',
    );
    expect(
      why(
        sesEvent('Delivery', {
          tags: { [EMAIL_TAG.business]: ['x'], [EMAIL_TAG.delivery]: [ROW] },
        }),
      ),
    ).toBe('NO_OUTBOX_TAGS');
    expect(
      why(
        sesEvent('Delivery', {
          tags: { [EMAIL_TAG.business]: [FIRM, FIRM], [EMAIL_TAG.delivery]: [ROW] },
        }),
      ),
    ).toBe('NO_OUTBOX_TAGS');
    expect(why(sesEvent('Bounce', { bounce: { timestamp: 'later' } }))).toBe('BAD_TIME');
  });
});

describe('EmailEventsConsumer', () => {
  function setup(answer: EmailEventOutcome | Error, configured = true) {
    const deleted: string[] = [];
    const queue: ScanQueue = {
      receive: () => Promise.resolve([]),
      delete: (handle) => (deleted.push(handle), Promise.resolve()),
      retryAfter: () => Promise.resolve(),
    };
    const applied: EmailEvent[] = [];
    const recorder = {
      apply: (e: EmailEvent) => (
        applied.push(e),
        answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
      ),
    } as unknown as EmailEventRecorder;
    const consumer = new EmailEventsConsumer(
      {
        nodeEnv: 'test',
        queue: configured ? { url: QUEUE_URL, region: 'us-east-1', account: ACCOUNT } : null,
      },
      queue,
      recorder,
    );
    const logs: string[] = [];
    const logger = (consumer as unknown as { logger: { log: unknown; warn: unknown } }).logger;
    logger.log = (m: string) => logs.push(m);
    logger.warn = (m: string) => logs.push(m);
    return { consumer, deleted, applied, logs };
  }
  const message = (body: string): QueueMessage => ({
    messageId: 'm-1',
    receiptHandle: 'h-1',
    body,
    receiveCount: 1,
  });

  it('applies an event, then deletes it; the log has ids and the outcome only', async () => {
    const { consumer, deleted, applied, logs } = setup('BOUNCED');
    await expect(consumer.handle(message(sesEvent('Bounce')))).resolves.toEqual({
      outcome: 'BOUNCED',
      deleted: true,
    });
    expect(applied).toHaveLength(1);
    expect(deleted).toEqual(['h-1']);
    expect(logs.join('\n')).toContain(`BOUNCE for delivery ${ROW} in firm ${FIRM} -> BOUNCED`);
    expect(logs.join('\n')).not.toContain('robin');
  });

  it('deletes a repeat or an unknown row (nothing to change) and anything it cannot read', async () => {
    const repeat = setup('IGNORED');
    await expect(repeat.consumer.handle(message(sesEvent('Delivery')))).resolves.toEqual({
      outcome: 'IGNORED',
      deleted: true,
    });
    const junk = setup('DELIVERED');
    await expect(junk.consumer.handle(message('{"hello":1}'))).resolves.toEqual({
      outcome: 'REJECTED',
      deleted: true,
    });
    expect(junk.applied).toHaveLength(0);
  });

  it('keeps the message when the database fails, so the queue gives it again', async () => {
    const { consumer, deleted, logs } = setup(new Error('Connection lost'));
    await expect(consumer.handle(message(sesEvent('Delivery')))).resolves.toEqual({
      outcome: 'ERROR',
      deleted: false,
    });
    expect(deleted).toEqual([]);
    expect(logs.join('\n')).toContain('redelivered');
  });

  it('stays off without a queue: no poll, no error', async () => {
    const { consumer } = setup('DELIVERED', false);
    const receive = vi.spyOn((consumer as unknown as { queue: ScanQueue }).queue, 'receive');
    consumer.onApplicationBootstrap();
    await consumer.beforeApplicationShutdown();
    expect(receive).not.toHaveBeenCalled();
  });
});

describe('outbox email tags', () => {
  it("a firm's outbox email carries the firm's and the row's ids, other emails none", async () => {
    const mails: OutgoingEmail[] = [];
    const notify = new SendingNotifyService({
      preferences: { allows: () => Promise.resolve(true) },
      branding: {
        load: () => Promise.resolve({ ...FIRMIVRA_BRANDING, name: FIRM_NAME, isFirm: true }),
      },
      email: {
        from: { name: 'Firmivra', address: 'no-reply@dev.example.test' },
        transport: { send: (m) => (mails.push(m), Promise.resolve('0100-fake')) },
      },
      sms: null,
      linkOrigins: LINK_ORIGINS,
      logger: { log: vi.fn(), warn: vi.fn() },
    });
    const invoice: NotifyMessage<'invoice.sent'> = {
      template: 'invoice.sent',
      to: ADDRESS,
      businessId: FIRM,
      data: SAMPLE_DATA['invoice.sent'],
    };
    await notify.send({ ...invoice, deliveryId: ROW });
    await notify.send(invoice);
    expect(mails[0]!.tags).toEqual([
      { name: EMAIL_TAG.business, value: FIRM },
      { name: EMAIL_TAG.delivery, value: ROW },
    ]);
    expect(mails[1]!.tags).toBeUndefined();
  });

  it('SES gets them as email tags', async () => {
    const sent: unknown[] = [];
    const ses = {
      send: (command: { input: unknown }) => (
        sent.push(command.input),
        Promise.resolve({ MessageId: '0100-fake' })
      ),
    } as unknown as Pick<SESv2Client, 'send'>;
    const transport = new SesEmailTransport(ses);
    await transport.send({
      from: { name: 'Sample Tax', address: 'no-reply@dev.example.test' },
      to: ADDRESS,
      replyTo: null,
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
      tags: [{ name: EMAIL_TAG.delivery, value: ROW }],
    });
    await transport.send({
      from: { name: 'Sample Tax', address: 'no-reply@dev.example.test' },
      to: ADDRESS,
      replyTo: null,
      subject: 'Hello',
      text: 'Hello',
      html: '<p>Hello</p>',
    });
    expect(sent[0]).toMatchObject({ EmailTags: [{ Name: EMAIL_TAG.delivery, Value: ROW }] });
    expect(sent[1]).not.toHaveProperty('EmailTags');
  });
});
