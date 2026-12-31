import { z } from 'zod';

/**
 * Clients Review 3 R01: the queue SES's delivered and bounced events arrive on
 * (infra/src/stacks/email-events.ts, dev only for now). In AWS the API task gets
 * EMAIL_EVENTS_QUEUE_URL from the app stack. Unset (locally, in CI, and wherever the feed is not
 * built) nothing is read and an outbox email stays Sent: no error, no warning.
 */
const QUEUE_URL = /^https:\/\/sqs\.([a-z0-9-]+)\.amazonaws\.com\/(\d{12})\/([A-Za-z0-9_-]{1,80})$/;

const Schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).optional(),
  EMAIL_EVENTS_QUEUE_URL: z.string().regex(QUEUE_URL, 'an SQS queue URL').optional(),
});

export interface EmailEventsConfig {
  nodeEnv: 'development' | 'test' | 'production' | undefined;
  /** The queue, with the region and the account an event must name; null: nothing is read. */
  queue: { url: string; region: string; account: string } | null;
}

/** Nest token for the email events settings (tests replace it). */
export const EMAIL_EVENTS_CONFIG = Symbol('EMAIL_EVENTS_CONFIG');

export function loadEmailEventsConfig(
  raw: Record<string, string | undefined> = process.env,
): EmailEventsConfig {
  // `KEY=` in .env arrives as an empty string; treat it as not set.
  const cleaned = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ''));
  const result = Schema.safeParse(cleaned);
  if (!result.success) {
    throw new Error(`Invalid email events settings:\n${z.prettifyError(result.error)}`);
  }
  const env = result.data;
  const url = env.EMAIL_EVENTS_QUEUE_URL;
  const [, region, account] = (url && QUEUE_URL.exec(url)) || [];
  return {
    nodeEnv: env.NODE_ENV,
    queue: url && region && account ? { url, region, account } : null,
  };
}
