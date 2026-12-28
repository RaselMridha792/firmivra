import { ApiRequestError, PublicInquiry } from '@firmivra/types';

/** One plain message per field of a website form, keyed by the field's name in the request. */
export type InquiryErrors = Partial<Record<string, string>>;

const EMAIL_FIELDS = new Set(['email', 'accountEmail']);

/**
 * An optional field is a union with `undefined`: its real message is in the other branch, not
 * zod's "Invalid input".
 */
function messageOf(issue: {
  code: string;
  message: string;
  errors?: { message: string; code: string }[][];
}): string {
  if (issue.code !== 'invalid_union' || !issue.errors) return issue.message;
  for (const branch of issue.errors) {
    const real = branch.find((i) => !(i.code === 'invalid_type' && /undefined/.test(i.message)));
    if (real) return real.message;
  }
  return issue.message;
}

/** A sentence: the schema's messages have no full stop. */
const sentence = (message: string) => (/[.!?]$/.test(message) ? message : `${message}.`);

/**
 * Checks a website form (FIR-70 H08, H11, H12, H13) with the API's own rules (packages/types),
 * so the visitor sees the same answer before sending. Ok: the body to send. Not ok: the first
 * message for each field that failed.
 */
export function checkInquiry(
  body: PublicInquiry,
): { ok: true; body: PublicInquiry } | { ok: false; errors: InquiryErrors } {
  const result = PublicInquiry.safeParse(body);
  if (result.success) return { ok: true, body };
  const errors: InquiryErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0];
    if (typeof field !== 'string' || errors[field]) continue;
    if (EMAIL_FIELDS.has(field) && issue.code !== 'custom') {
      errors[field] = 'Enter a valid email address.';
    } else if (field === 'phone' && issue.code !== 'too_big') {
      errors[field] =
        'Enter the phone number with its area code (and country code outside the US).';
    } else {
      errors[field] = sentence(messageOf(issue));
    }
  }
  return { ok: false, errors };
}

/** The first field, in the form's order, that has a message. */
export function firstInvalid(order: readonly string[], errors: InquiryErrors): string | undefined {
  return order.find((field) => errors[field]);
}

/** What the form says when sending failed: too many attempts, or anything else. */
export function sendFailure(error: unknown, what: string): string {
  return error instanceof ApiRequestError && error.status === 429
    ? 'Too many requests. Please try again later.'
    : `Your ${what} could not be sent. Please try again.`;
}

/** "120 / 2,000": a message box's count, as the design shows it. */
export function characterCount(value: string, max: number): string {
  return `${value.length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`;
}
