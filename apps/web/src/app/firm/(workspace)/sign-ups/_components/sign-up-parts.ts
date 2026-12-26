import type {
  AccountType,
  ClientSignupMode,
  EinStatus,
  SignUpCandidate,
  SignUpEvent,
  SignUpListStatus,
} from '@firmivra/types';

/** Every sign-ups query starts with this key. */
export const SIGN_UPS = ['client-sign-ups'] as const;

/** The sign-ups API's own codes, in the words the firm's staff see. */
export const SIGN_UP_ERRORS: Record<string, string> = {
  NOTHING_TO_RETRY: 'The approval email is not waiting for a retry. The request is now up to date.',
  NOT_PENDING: 'Someone at your firm already handled this sign-up. The list is now up to date.',
  DUPLICATE_EMAIL:
    'A client of your firm already uses this email. Review the existing client record first.',
  POTENTIAL_MATCH:
    'This sign-up may belong to a client your firm already has, so it stays waiting. Review the existing client record first.',
  CLIENT_NOT_LINKABLE:
    'This sign-up can no longer be linked to that client. Check the client list before approving.',
  NOT_FOUND: 'This sign-up is no longer here. It may belong to another firm or have been removed.',
  STALE_VERSION:
    'This changed since you opened it, and it is now up to date. Review it again before you decide.',
  IDEMPOTENCY_KEY_REUSED: 'This was already sent with other details. Close and start again.',
  NOT_A_CANDIDATE: 'That client record is not one this sign-up may belong to.',
  NO_SUCH_CONTACT:
    'The client record has no such contact. Call a contact that is already on the record.',
  CHECKS_REQUIRED:
    'Record the three checks for this client record first: the call reached them, their identity is verified, and they gave permission. Checks count for 24 hours.',
  CLASSIFICATION_REQUIRED:
    'The applicant was not sure of the account type. Choose the right one, then approve.',
  NO_PORTAL_LOGIN: 'This client record has no portal login to restore. Link the record instead.',
};

/** The tabs, in the design's order and words. */
export const TABS: { status: SignUpListStatus; label: string; noun: string }[] = [
  { status: 'PENDING_APPROVAL', label: 'Waiting for Approval', noun: 'waiting' },
  { status: 'APPROVED', label: 'Approved', noun: 'approved' },
  { status: 'DECLINED', label: 'Declined', noun: 'declined' },
];

/** The tab row: the request tabs, then Invitations (Clients Review Two, N8-09; no count). */
export const TAB_ROW: { status: SignUpListStatus | 'INVITATIONS'; label: string }[] = [
  ...TABS,
  { status: 'INVITATIONS', label: 'Invitations' },
];

/** "Oct 24, 2026", in the browser's zone. */
export const dayText = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** "Oct 24, 2026 at 10:42 AM", as the design's activity list writes it. */
export const momentText = (iso: string) =>
  `${dayText(iso)} at ${new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;

/** Each history step's line in the activity list. */
export const EVENT_TEXT: Record<SignUpEvent['kind'], string> = {
  SUBMITTED: 'Application submitted',
  EMAIL_VERIFIED: 'Email verified',
  PHONE_VERIFIED: 'Phone verified',
  CHECKS_RECORDED: 'Checks recorded',
  NOT_A_MATCH: 'Marked not a match',
  MATCH_OVERRIDDEN: 'Possible match overridden',
  KEPT_PENDING: 'Kept pending',
  LINKED: 'Linked to the existing record',
  ACCESS_RESTORED: 'Access restored to the existing login',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
};

/**
 * Clients Review 2 (FC-02): the Waiting tab's empty-state help says what the firm's approval mode
 * does with a verified sign-up (as Manage settings words it). Before the mode loads, the plain line.
 */
export function waitingHelp(mode: ClientSignupMode | undefined): string {
  if (mode === 'AUTOMATIC')
    return 'Automatic Approval is on: a sign-up with a verified email and phone that matches no client of your firm by email or phone is approved at once. A possible match waits here for your review. So does an applicant who is not sure of their account type.';
  if (mode === 'MANUAL')
    return 'Manual Review is on: when someone signs up on your client portal and verifies their email and phone, their request waits here for your review.';
  return 'When someone signs up on your client portal and verifies their email and phone, their request waits here.';
}

/** R04: the account type to confirm, and a Business sign-up's answer about its EIN. */
export const ACCOUNT_TYPE_CHOICES: { value: AccountType; label: string }[] = [
  { value: 'INDIVIDUAL', label: 'Individual' },
  { value: 'BUSINESS', label: 'Business' },
];
export const EIN_ANSWER: Record<EinStatus, string> = {
  HAS_EIN: 'Has an EIN',
  TO_BE_APPLIED_FOR: 'Still to apply for one',
  NOT_APPLICABLE: 'Does not need one',
};

/** Whether a candidate still holds the request back (as the API): an email match always does. */
export const stillOpen = (c: Pick<SignUpCandidate, 'resolution' | 'matchedOn'>) =>
  c.matchedOn.includes('email') ||
  (c.resolution !== 'NOT_A_MATCH' && c.resolution !== 'OVERRIDDEN');

const MATCHED_ON: Record<SignUpCandidate['matchedOn'][number], string> = {
  email: 'email',
  phone: 'phone number',
  contact_email: 'business contact email',
  contact_phone: 'business contact phone number',
};

/**
 * What a possible match shares with the sign-up, in words: "email and phone number".
 * Client Portal Review 3 R04: a Business client's contact person (responsible party) matches too.
 */
export const matchedOnText = (fields: SignUpCandidate['matchedOn']) =>
  fields.map((f) => MATCHED_ON[f]).join(' and ');
