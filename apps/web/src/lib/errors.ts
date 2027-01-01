import { ApiRequestError } from '@firmivra/types';

/**
 * Short English text for every error code the API sends, in one place for every screen.
 * A screen with its own codes passes them as overrides:
 *   errorMessage(error, { DUPLICATE_NAME: 'A status with this name already exists.' })
 * Never show `error.message` from the API directly: these texts are the ones users see.
 */
/**
 * The browser could not read a chosen file (a cloud placeholder not on this computer, a file moved
 * or changed since it was chosen). lib/upload.ts's own code, never the API's (TP-F06).
 */
export const FILE_UNREADABLE =
  'This file could not be read. If it is in OneDrive or another cloud folder, save a copy on this computer and choose it again.';

const MESSAGES: Record<string, string> = {
  // Sign-in, sessions and invites
  INVALID_CREDENTIALS: 'Email or password is incorrect.',
  MFA_CODE_INVALID: 'That code is not right. Try the newest code from your authenticator app.',
  CHALLENGE_EXPIRED: 'Sign-in timed out. Please sign in again.',
  UNAUTHENTICATED: 'Please sign in again.',
  RESET_CODE_INVALID: 'That code is not right or has expired.',
  PASSWORD_REJECTED: 'Choose a different password.',
  INVITE_INVALID: 'This invitation link is not valid. Ask for a new invite.',
  INVITE_EXPIRED: 'This invitation has expired. Ask for a new invite.',
  ALREADY_MEMBER: 'This person is already on the team.',
  // Client Portal Review 3 R15: a turned-off portal login, after the right password.
  PORTAL_TURNED_OFF:
    'Your client portal account is turned off. Your records are kept. To turn it back on, contact your firm.',
  // A staff member whose Access Start Date is still to come (the day, when sent: startDay).
  ACCESS_NOT_STARTED:
    "Your access to this firm has not started yet. Ask the firm's Owner or Admin for your start date.",
  // R15: the verified email change.
  EMAIL_TAKEN: 'Another login already uses this email. Choose a different email.',
  SAME_EMAIL: 'This is already your sign-in email.',
  CODE_WAIT: 'A code was just sent. Wait a minute before asking for another one.',
  CODE_INVALID: 'That code is not right or has expired.',
  EMAIL_CHANGE_FAILED:
    'We could not change your sign-in email. Nothing was changed. Try again later.',
  // Access
  FORBIDDEN: "You don't have permission to do this.",
  BUSINESS_INACTIVE: 'This firm is not active right now. Contact Firmivra support.',
  BUSINESS_SETUP_REQUIRED: 'Your firm needs to finish setup first.',
  BUSINESS_REQUIRED: 'Choose a firm first.',
  NOT_FOUND: "We couldn't find that. It may have been removed.",
  // Assignees (Intake Review 2 USABILITY-03; a screen may say it its own way)
  CLIENT_NOT_ASSIGNED: "This staff member isn't assigned to this client.",
  NOT_A_MEMBER: "That person isn't an active member of your firm.",
  INVALID_STATUS: "This can't be done in its current status.",
  // Firm Sign in-person signing: every firm call while this device is handed to a signer.
  KIOSK_LOCKED: 'An in-person signing is open. Enter your password to return.',
  // Input and conflicts
  VALIDATION_FAILED: 'Some details need fixing. Check the highlighted fields.',
  BAD_REQUEST: 'Something in this request is not right. Check it and try again.',
  UNPROCESSABLE: "This can't be done right now. Check the details and try again.",
  CONFLICT: 'This was changed somewhere else. Reload and try again.',
  // R03: a form still called "Untitled Intake Form"
  FORM_UNTITLED:
    'Give this form its own name first. Clients never see a form called "Untitled Intake Form".',
  // Limits and failures
  RATE_LIMITED: 'Too many attempts. Wait a few minutes and try again.',
  ORIGIN_NOT_ALLOWED: 'Something went wrong. Reload the page and try again.',
  UNSUPPORTED_MEDIA_TYPE: 'Something went wrong. Reload the page and try again.',
  INTERNAL_ERROR: 'Something went wrong on our side. Try again in a moment.',
  FILE_UNREADABLE,
  NOT_IMPLEMENTED: "This isn't available yet.",
};

const NETWORK = "We can't reach Firmivra. Check your connection and try again.";
const UNKNOWN = 'Something went wrong. Try again in a moment.';

/** ACCESS_NOT_STARTED with its day: "Your access to this firm starts on January 11, 2027." */
function startDay(error: ApiRequestError): string | undefined {
  if (error.code !== 'ACCESS_NOT_STARTED') return undefined;
  const day = (error.rawDetails as { startsOn?: unknown } | undefined)?.startsOn;
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const long = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  return `Your access to this firm starts on ${long.format(new Date(`${day}T00:00:00Z`))}.`;
}

export function errorMessage(error: unknown, overrides: Record<string, string> = {}): string {
  if (error instanceof ApiRequestError) {
    const text = overrides[error.code] ?? startDay(error) ?? MESSAGES[error.code];
    if (text) return text;
    if (error.status === 429) return MESSAGES['RATE_LIMITED'] ?? UNKNOWN;
    if (error.status >= 500) return MESSAGES['INTERNAL_ERROR'] ?? UNKNOWN;
    return UNKNOWN;
  }
  // fetch rejects with a TypeError when the network or the server is unreachable.
  if (error instanceof TypeError) return NETWORK;
  return UNKNOWN;
}

/** The API error code, or undefined for network and other errors. */
export const errorCode = (error: unknown): string | undefined =>
  error instanceof ApiRequestError ? error.code : undefined;
