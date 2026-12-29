import { z } from 'zod';
import { Email } from '../auth/schemas.js';
import { Phone } from '../client-auth/schemas.js';
import { stored } from '../website-inquiries/stored-text.js';

/**
 * The public website's Schedule Demo (FIR-70 H07): a signed-out visitor asks for available demo
 * times. The API keeps it as a Super Admin Leads & CRM demo request (status PENDING) on the
 * visitor's sales contact, found by email or added. A request for times, never a booking.
 */
export const DemoTimeOfDay = z.enum(['MORNING', 'AFTERNOON', 'EVENING']);
export type DemoTimeOfDay = z.infer<typeof DemoTimeOfDay>;

/** The time zones the design offers, in its order. */
export const DEMO_TIME_ZONES = [
  'UTC',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
] as const;
export const DemoTimeZone = z.enum(DEMO_TIME_ZONES);
export type DemoTimeZone = z.infer<typeof DemoTimeZone>;

export const PublicDemoRequest = z.strictObject({
  timeOfDay: DemoTimeOfDay,
  timeZone: DemoTimeZone,
  name: stored(120, 'one', 'Enter your name'),
  email: Email,
  /** Optional; empty is none. */
  phone: z
    .string()
    .trim()
    .transform((v) => (v === '' ? undefined : v))
    .pipe(z.union([z.undefined(), Phone]))
    .optional(),
  /** A field people never see: bots fill it. Filled, the request is answered but not kept. */
  website: z.string().max(200).optional(),
});
export type PublicDemoRequest = z.input<typeof PublicDemoRequest>;

/** The same answer whether the request was kept or dropped (a filled honeypot). */
export const PublicDemoRequestResponse = z.object({ ok: z.literal(true) });
export type PublicDemoRequestResponse = z.infer<typeof PublicDemoRequestResponse>;
