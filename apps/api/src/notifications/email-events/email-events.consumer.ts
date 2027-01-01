import { setTimeout as delay } from 'node:timers/promises';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { awsErrorName } from '../../firm-applications/firm-keys.js';
import type { QueueMessage, ScanQueue } from '../../storage/scan-queue/sqs-scan-queue.js';
import { errorName } from '../notifier.js';
import { EMAIL_EVENTS_CONFIG, type EmailEventsConfig } from './config.js';
import { parseEmailEvent } from './email-event.js';
import { type EmailEventOutcome, EmailEventRecorder } from './email-events.service.js';

/** Nest token for the email events queue (tests replace it). */
export const EMAIL_EVENTS_QUEUE = Symbol('EMAIL_EVENTS_QUEUE');

/** What became of one message: the outcome, and whether it left the queue. */
export interface HandledEmailEvent {
  outcome: EmailEventOutcome | 'REJECTED' | 'ERROR';
  deleted: boolean;
}

/** The waits after a failed receive: 1 s, 2 s, 4 s, ... up to 60 s. */
export const EMAIL_EVENTS_BACKOFF = { firstMs: 1_000, maxMs: 60_000 } as const;

/** Only ids and codes reach the log; anything else in their place prints as `?`. */
const ID = /^[A-Za-z0-9-]{1,100}$/;
const safeId = (value: string | null | undefined) => (value && ID.test(value) ? value : '?');

/**
 * Clients Review 3 R01: reads SES's delivered and bounced events from the email events queue
 * (infra/src/stacks/email-events.ts) and puts each on its outbox row (EmailEventRecorder). One
 * message at a time, long polling; started at boot only when EMAIL_EVENTS_QUEUE_URL is set.
 * - not an event we act on (not JSON, another event type or account, no outbox tags): deleted;
 * - applied, or nothing to change (a repeat, an unknown row): deleted;
 * - a database error: kept, so the queue gives it again after its visibility timeout and, after
 *   five receives, moves it to the dead-letter queue (whose alarm the lead watches).
 * The log has message ids, firm and row UUIDs and the outcome only: never the body, an address or
 * the provider's text. Shutdown ends the long poll at once and lets the message in hand finish.
 */
@Injectable()
export class EmailEventsConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('EmailEvents');
  private readonly stopping = new AbortController();
  private running: Promise<void> | null = null;
  /** Tests shorten it. */
  backoff: { firstMs: number; maxMs: number } = EMAIL_EVENTS_BACKOFF;

  constructor(
    @Inject(EMAIL_EVENTS_CONFIG) private readonly config: EmailEventsConfig,
    @Inject(EMAIL_EVENTS_QUEUE) private readonly queue: ScanQueue,
    private readonly recorder: EmailEventRecorder,
  ) {}

  onApplicationBootstrap(): void {
    // No feed here (locally, in CI, or not built yet): outbox emails simply stay Sent.
    if (!this.config.queue) return;
    this.running = this.loop();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping.abort();
    await this.running;
  }

  private async loop(): Promise<void> {
    const { signal } = this.stopping;
    let failures = 0;
    while (!signal.aborted) {
      let messages: QueueMessage[];
      try {
        messages = await this.queue.receive(signal);
        failures = 0;
      } catch (error) {
        if (signal.aborted) break;
        const wait = Math.min(this.backoff.firstMs * 2 ** failures, this.backoff.maxMs);
        failures += 1;
        this.logger.warn(
          `Email events: receive failed (${awsErrorName(error)}); next try in ${wait} ms`,
        );
        await delay(wait, undefined, { signal }).catch(() => undefined);
        continue;
      }
      for (const m of messages) await this.handle(m);
    }
  }

  /** One message, start to end; never throws. Public for tests. */
  async handle(m: QueueMessage): Promise<HandledEmailEvent> {
    const messageId = safeId(m.messageId);
    const account = this.config.queue?.account;
    const parsed = account
      ? parseEmailEvent(m.body, account)
      : ({ ok: false, why: 'NOT_AN_EMAIL_EVENT' } as const);
    if (!parsed.ok) {
      this.logger.warn(`Email event message ${messageId}: ${parsed.why}; deleted`);
      return { outcome: 'REJECTED', deleted: await this.remove(m) };
    }
    const { event } = parsed;
    const what = `${event.kind} for delivery ${event.deliveryId} in firm ${event.businessId}`;
    let outcome: EmailEventOutcome;
    try {
      outcome = await this.recorder.apply(event);
    } catch (error) {
      this.logger.warn(
        `Email event ${what} (message ${messageId}) failed (${errorName(error)}); redelivered (receive ${m.receiveCount})`,
      );
      return { outcome: 'ERROR', deleted: false };
    }
    this.logger.log(`Email event ${what} -> ${outcome}${event.code ? ` (${event.code})` : ''}`);
    return { outcome, deleted: await this.remove(m) };
  }

  /** Deletes a handled message; a failed delete only means a harmless repeat. */
  private async remove(m: QueueMessage): Promise<boolean> {
    try {
      await this.queue.delete(m.receiptHandle);
      return true;
    } catch (error) {
      this.logger.warn(
        `Email events: message ${safeId(m.messageId)} not deleted (${awsErrorName(error)}); it comes back as a repeat`,
      );
      return false;
    }
  }
}
