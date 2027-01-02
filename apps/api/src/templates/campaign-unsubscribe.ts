import { createHmac, timingSafeEqual } from 'node:crypto';
import { deriveKey, poolSecrets } from '../auth/sealed.js';
import type { Env } from '../config/env.js';

/** HKDF label for the unsubscribe link of a campaign email: a token opens only here. */
const LABEL = 'fv-campaign-unsubscribe-v1';
const TOKEN = /^([0-9a-f-]{36})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})([0-9a-f]{64})$/i;

function signature(env: Env, businessId: string, recipientId: string): string {
  const secret = poolSecrets(env).CLIENT;
  if (!secret) throw new Error('No secret for the unsubscribe links');
  return createHmac('sha256', deriveKey(secret, 'CLIENT', LABEL))
    .update(`${businessId}.${recipientId}`)
    .digest('hex');
}

/**
 * The no-login unsubscribe token of one campaign email, in the shape of an announcement's:
 * `{firm id}.{recipient row}{signature}`. It is signed, not stored, and does not expire.
 */
export function campaignUnsubscribeToken(
  env: Env,
  businessId: string,
  recipientId: string,
): string {
  return `${businessId}.${recipientId}${signature(env, businessId, recipientId)}`;
}

/** The recipient row a campaign email's token names, or null when it is not one we signed. */
export function readCampaignToken(
  env: Env,
  token: string,
): { businessId: string; recipientId: string } | null {
  const m = TOKEN.exec(token.toLowerCase());
  if (!m) return null;
  const [, businessId, recipientId, given] = m as unknown as [string, string, string, string];
  const expected = Buffer.from(signature(env, businessId, recipientId), 'hex');
  return timingSafeEqual(Buffer.from(given, 'hex'), expected) ? { businessId, recipientId } : null;
}
