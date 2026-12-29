import { z } from 'zod';

/**
 * Templates Review 3 M02: the firm's own words for the email an action sends (a portal
 * invitation, an approved or declined sign-up), taken from an Email template and edited by the
 * person who sends it. It replaces only the wording: the secure link, its button and how long it
 * works always come from Firmivra. Without it the standard email goes out.
 */
export const ActionMessage = z.strictObject({
  /** The active template the words came from; its use is recorded. */
  templateId: z.uuid(),
  subject: z
    .string()
    .trim()
    .min(1, 'Enter a subject')
    .max(200)
    .regex(/^[^\p{Cc}]*$/u, 'Use one line for the subject'),
  text: z.string().trim().min(1, 'Enter the message').max(4000),
});
export type ActionMessage = z.infer<typeof ActionMessage>;
