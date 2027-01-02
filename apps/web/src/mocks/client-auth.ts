/**
 * Mock data and mock clients for the client portal sign-up and sign-in (Nahid, N02/N03) and the
 * firm's pending sign-ups (Fahad, F06), matching docs/api/client-auth.yaml. Synthetic data only.
 * The web kit's mock mode swaps `portalAuth(slug)` (src/lib/auth.ts) for
 * `createPortalAuthMock(slug)` and `api.clientSignUps` (src/lib/api.ts) for
 * `createClientSignUpsMock()`. They check input with the same schemas and throw the API's error
 * codes, so a screen built on them works unchanged against the real API.
 */
import { MOCK_WRONG_PASSWORD } from './mock-password';
import {
  ApiError,
  ApiRequestError,
  ApproveSignUpRequest,
  ApproveSignUpResponse,
  ChangeEmailRequest,
  ChangePhoneRequest,
  type ClientSignUp,
  ClientSignUpDetail,
  ClientSignUpList,
  type ClientSignUpsClient,
  ClientSignUpsQuery,
  ClientSignUpSettings,
  DeclineSignUpRequest,
  KeepSignUpPendingRequest,
  LinkSignUpRequest,
  OverrideSignUpMatchRequest,
  RecordSignUpChecksRequest,
  RestoreSignUpAccessRequest,
  type SignUpChecks,
  type SignUpEvent,
  SignUpNotAMatchRequest,
  UpdateClientSignUpSettingsRequest,
  DeclineSignUpResponse,
  ForgotPasswordRequest,
  LegalDocument,
  MeResponse,
  MfaRequest,
  MfaSetupRequest,
  parseInput,
  type PortalAuthClient,
  PortalInfo,
  ResendCodeRequest,
  SIGN_UP_WRONG_EMAIL_CODES,
  ResetPasswordRequest,
  SignInRequest,
  SignInResult,
  SignOutRequest,
  SignUpRequest,
  SignUpState,
  VerifyCodeRequest,
  type SignUpEmailDelivery,
} from '@firmivra/types';
import lvpLogoDark from './assets/lvp-logo-dark.png';
import { mockFormBranding } from './intake-forms';
import lvpLogoLight from './assets/lvp-logo-light.png';

// ---------- Fixtures (parsed on first use, so one that breaks the contract fails then) ----------
const LVP_ID = '00000000-0000-4000-a000-000000000101';
const lvp = { id: LVP_ID, slug: 'lvp', name: 'LVP Accounting & Taxes', status: 'ACTIVE' } as const;

const clientUser = {
  id: '00000000-0000-4000-a000-000000000201',
  email: 'john@example.com',
  name: 'John Doe',
  pool: 'CLIENT',
} as const;

const signUpItem = (n: number, fields: Partial<ClientSignUp>): ClientSignUp => ({
  clientAccountId: `00000000-0000-4000-a000-${String(300 + n).padStart(12, '0')}`,
  name: 'John Doe',
  email: 'john@example.com',
  phone: '+17705550123',
  accountType: 'INDIVIDUAL',
  status: 'PENDING_APPROVAL',
  signedUpAt: '2026-10-07T12:03:00.000Z',
  approvedAt: null,
  declinedAt: null,
  declineReason: null,
  match: null,
  client: null,
  classificationReview: false,
  version: 1,
  ...fields,
});
/** Who decided in the mock firm (a fake name). */
const MOCK_DECIDER = 'Fake Owner';
/** A phone's last 10 digits, as the API compares them. */
const tenDigits = (phone: string) => phone.replace(/\D/g, '').slice(-10);

/**
 * Client records the mock firm already has. A waiting sign-up with a record's email or phone
 * number is a potential match. Approve links a sign-up to one only if its email is the sign-up's
 * verified email (both lower-cased) and it has no primary portal login yet (`linkable`).
 */
interface MockClientRecord {
  clientId: string;
  clientNumber: string;
  displayName: string;
  email: string | null;
  phone?: string;
  hasPrimaryLogin: boolean;
  /** Archived records are restored first: never linkable. */
  archived?: boolean;
}
const JANE_CLIENT_ID = '00000000-0000-4000-a000-000000000402';
const SAM_CLIENT_ID = '00000000-0000-4000-a000-000000000403';
const CLIENT_RECORDS: readonly MockClientRecord[] = [
  // Added by staff before Jane signed up: linkable to Jane's sign-up.
  {
    clientId: JANE_CLIENT_ID,
    clientNumber: 'CL-10002',
    displayName: 'Jane Roe',
    email: 'Jane@Example.com',
    hasPrimaryLogin: false,
  },
  // Same email as Sam's sign-up, but it already has a portal login: never linkable, and Sam's
  // sign-up cannot be approved as a new client either (DUPLICATE_EMAIL).
  {
    clientId: SAM_CLIENT_ID,
    clientNumber: 'CL-10003',
    displayName: 'Sam Poe',
    email: 'sam@example.com',
    hasPrimaryLogin: true,
  },
  // Another email, but Lee's phone number: a potential match by phone.
  {
    clientId: '00000000-0000-4000-a000-000000000405',
    clientNumber: 'CL-10005',
    displayName: 'Lee Roe',
    email: 'lee.roe@example.com',
    phone: '(404) 555-0199',
    hasPrimaryLogin: false,
  },
];
const linkable = (signUp: { email: string }, record: MockClientRecord) =>
  !record.hasPrimaryLogin &&
  !record.archived &&
  record.email?.toLowerCase() === signUp.email.toLowerCase();

// Error bodies the screens must handle: `errors` in the fixtures below.
const error = (code: string, message: string) =>
  ApiError.parse({ error: { code, message, requestId: 'mock-request' } });

let fixtures: ReturnType<typeof buildFixtures> | undefined;

/** Every answer the mocks give. Built on first use: importing this file runs nothing. */
export function clientAuthFixtures() {
  return (fixtures ??= buildFixtures());
}

/** A bundled file as the absolute address the contract wants, on whatever site shows it. */
const assetUrl = (path: string) =>
  new URL(path, typeof window === 'undefined' ? 'http://localhost' : window.location.origin).href;

function buildFixtures() {
  /** GET /api/v1/portal/lvp/info */
  const portalInfo = PortalInfo.parse({
    business: { slug: 'lvp', name: 'LVP Accounting & Taxes' },
    branding: {
      // The beta firm's logos (cropped from the dashboard design) and sidebar lines.
      logoUrl: assetUrl(lvpLogoDark.src),
      logoLightUrl: assetUrl(lvpLogoLight.src),
      sidebarSlogan: 'More Than Taxes. We Build Futures.',
      sidebarMotto: 'PEOPLE | PLANS | PROSPERITY',
      primaryColor: '#1F3A6B',
      accentColor: '#C9A227',
      // The LVP mockups' theme: navy sidebar and text, grey-blue secondary text, royal-blue buttons.
      sidebarColor: '#001F4B',
      textPrimaryColor: '#001F4B',
      textSecondaryColor: '#485677',
      buttonColor: '#006FF0',
      portalName: 'LVP Accounting & Taxes Client Portal',
      header: 'Your Documents. Your Information. All in One Place.',
      welcomeMessage: 'Secure. Convenient. Designed for You.',
      faviconUrl: assetUrl(lvpLogoLight.src),
      loginBackgroundUrl: assetUrl(lvpLogoLight.src),
      loginMessage: 'Welcome back. Your tax documents are ready when you are.',
    },
    signUpOpen: true,
    legal: {
      terms: { version: 2, publishedAt: '2026-10-01T09:00:00.000Z' },
      privacy: { version: 1, publishedAt: '2026-09-20T09:00:00.000Z' },
    },
    // Company Profile and the main office's hours (synthetic).
    contact: {
      phone: '(770) 555-0134',
      email: 'hello@lvp.example.test',
      addressLines: ['123 Main Street, Suite 100', 'Auburn, GA 30011'],
      hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opensAt: '09:00', closesAt: '18:00' })),
    },
    // Prelaunch-N1: the platform's support contact (the API's prelaunch placeholders).
    platformContact: { phone: '(404) 555-0100' },
  });
  /** GET /api/v1/portal/lvp/legal/terms */
  const termsDocument = LegalDocument.parse({
    kind: 'terms',
    version: 2,
    publishedAt: '2026-10-01T09:00:00.000Z',
    body: '# Terms of Service\n\nSample terms for the mock portal.',
  });
  /** GET /api/v1/portal/lvp/legal/privacy */
  const privacyDocument = LegalDocument.parse({
    kind: 'privacy',
    version: 1,
    publishedAt: '2026-09-20T09:00:00.000Z',
    body: '# Privacy Policy\n\nSample privacy policy for the mock portal.',
  });
  /** POST .../auth/sign-up, GET .../auth/sign-up on /sign-up/verify-email */
  const signUpVerifyEmail = SignUpState.parse({
    step: 'VERIFY_EMAIL',
    email: 'john@example.com',
    phoneMasked: '(770) ***-0123',
    resendAvailableAt: '2026-10-07T12:00:45.000Z',
  });
  /**
   * POST .../auth/sign-up/verify-email with SIGNUP_PHONE_VERIFICATION=required, GET
   * .../auth/sign-up on /sign-up/verify-phone
   */
  const signUpVerifyPhone = SignUpState.parse({
    ...signUpVerifyEmail,
    step: 'VERIFY_PHONE',
    resendAvailableAt: '2026-10-07T12:01:30.000Z',
  });
  /**
   * POST .../auth/sign-up/verify-phone, or verify-email with SIGNUP_PHONE_VERIFICATION=optional
   * (the API's default, the SMS fallback); GET .../auth/sign-up on /sign-up/done
   */
  const signUpDone = SignUpState.parse({
    ...signUpVerifyEmail,
    step: 'DONE',
    resendAvailableAt: null,
  });
  /** GET .../me for an approved client: open /{firm}/home. */
  const meActive = MeResponse.parse({
    user: clientUser,
    memberships: [],
    clientAccounts: [{ business: lvp, status: 'ACTIVE' }],
    platformAdmin: false,
  });
  /** GET .../me while the firm has not approved yet: the layout sends the client to /sign-up/done. */
  const mePending = MeResponse.parse({
    ...meActive,
    clientAccounts: [{ business: lvp, status: 'PENDING_APPROVAL' }],
  });
  /** POST .../auth/sign-in: MFA is optional for clients, so most sign in straight away. */
  const signInActive = SignInResult.parse({ status: 'SIGNED_IN', me: meActive });
  const signInPending = SignInResult.parse({ status: 'SIGNED_IN', me: mePending });
  const signInMfa = SignInResult.parse({
    status: 'MFA_REQUIRED',
    session: 'mock-mfa-session',
  });
  /** GET /api/v1/client-sign-ups */
  const pendingSignUps = ClientSignUpList.parse({
    items: [
      signUpItem(1, {}),
      signUpItem(2, {
        name: 'Jane Roe',
        email: 'jane@example.com',
        phone: '+14045550188',
        accountType: 'BUSINESS',
        signedUpAt: '2026-10-07T13:20:00.000Z',
        match: 'POTENTIAL_MATCH',
      }),
    ],
    total: 2,
    page: 1,
    limit: 10,
    counts: { PENDING_APPROVAL: 2, APPROVED: 0, DECLINED: 0 },
  });
  /** POST /api/v1/client-sign-ups/{id}/approve */
  const approvedSignUp = ApproveSignUpResponse.parse({
    clientAccountId: '00000000-0000-4000-a000-000000000301',
    clientId: '00000000-0000-4000-a000-000000000401',
    status: 'ACTIVE',
    approvedAt: '2026-10-07T15:00:00.000Z',
    version: 2,
    correlationId: '00000000-0000-4000-a000-000000000901',
  });
  /** POST /api/v1/client-sign-ups/{id}/decline */
  const declinedSignUp = DeclineSignUpResponse.parse({
    clientAccountId: '00000000-0000-4000-a000-000000000302',
    status: 'DECLINED',
    declinedAt: '2026-10-07T15:05:00.000Z',
    version: 2,
    correlationId: '00000000-0000-4000-a000-000000000902',
    notified: true,
  });
  const errors = {
    /** 400 on verify-email and verify-phone: stay on the page. */
    codeInvalid: error('CODE_INVALID', 'That code is not right or has expired'),
    /** 410 on any sign-up step: back to /{firm}/sign-up. */
    signUpExpired: error('SIGN_UP_EXPIRED', 'Your sign-up timed out. Please start again.'),
    /** 409 on sign-up: reload info and show the current Terms and Privacy. */
    termsOutdated: error(
      'TERMS_OUTDATED',
      'The Terms or Privacy policy changed. Please review them.',
    ),
    /** 403 on sign-up: the firm takes no sign-ups now. */
    signUpClosed: error('SIGN_UP_CLOSED', 'This firm is not taking new sign-ups right now'),
    /** 409 on change-email or change-phone after that step is verified. */
    alreadyVerified: error('ALREADY_VERIFIED', 'This is already verified'),
    /** 409 on a sign-up call out of order. */
    wrongStep: error('WRONG_STEP', 'Please follow the steps in order'),
    /** 401 on sign-in, also for an unknown email or a declined account. */
    invalidCredentials: error('INVALID_CREDENTIALS', 'Email or password is incorrect'),
    /** 429 on any rate-limited call. */
    rateLimited: error('RATE_LIMITED', 'Too many attempts. Please try again later.'),
    /** 409 on approve or decline when someone else already handled the sign-up. */
    notPending: error('NOT_PENDING', 'This sign-up was already handled'),
    /** 409 on approve with a client record that has another email or already has a login. */
    clientNotLinkable: error(
      'CLIENT_NOT_LINKABLE',
      'This client record cannot be linked to this sign-up',
    ),
    /** 409 on approve without clientId when a client of the firm already has the email. */
    duplicateEmail: error(
      'DUPLICATE_EMAIL',
      'A client of this firm already has this email. Link the sign-up to that record.',
    ),
    /** 409 on a write whose version is no longer the current one. */
    staleVersion: error('STALE_VERSION', 'This changed since you opened it. Read it again.'),
    /** 409 on approve without clientId when a client of the firm already has the phone. */
    potentialMatch: error(
      'POTENTIAL_MATCH',
      'This sign-up may belong to a client your firm already has. It stays waiting.',
    ),
  } as const;
  return {
    portalInfo,
    termsDocument,
    privacyDocument,
    signUpVerifyEmail,
    signUpVerifyPhone,
    signUpDone,
    meActive,
    mePending,
    signInActive,
    signInPending,
    signInMfa,
    pendingSignUps,
    approvedSignUp,
    declinedSignUp,
    errors,
  };
}

// ---------- Mock clients ----------
/** The code that works everywhere in the mocks (as in AUTH_MODE=local). */
export const MOCK_CODE = '000000';
/** Sign-in with this password answers INVALID_CREDENTIALS; any other password works. */
export { MOCK_WRONG_PASSWORD };
/** The account lock's rule, as the API's. */
const SIGN_IN_WRONG_TRIES = 5;
const SIGN_IN_LOCK_MS = 15 * 60_000;

/**
 * NEXT_PUBLIC_API_MOCK_SIGNUP_PHONE=required walks the SMS code step after verify-email, like the
 * API's SIGNUP_PHONE_VERIFICATION=required. Otherwise (the API's default, the SMS fallback)
 * verify-email ends the sign-up at DONE and no SMS code is due.
 */
const SIGNUP_PHONE_REQUIRED = process.env.NEXT_PUBLIC_API_MOCK_SIGNUP_PHONE === 'required';
const RESEND_GAP_MS = 45_000;
const pause = () => new Promise((resolve) => setTimeout(resolve, 250));
const fail = (status: number, body: { error: { code: string; message: string } }) =>
  new ApiRequestError(status, body.error.code, body.error.message);
const copy = <T>(value: T): T => structuredClone(value);
const masked = (phone: string) =>
  /^\+1\d{10}$/.test(phone)
    ? `(${phone.slice(2, 5)}) ***-${phone.slice(-4)}`
    : `${phone.slice(0, 3)} *** ${phone.slice(-4)}`;

export interface PortalAuthMockOptions {
  /** Start mid-way through a sign-up, so a page opened directly in mock mode has one. */
  signUpStep?: SignUpState['step'];
  /** Start signed in: an approved client, one waiting for approval, or nobody (default). */
  signedIn?: 'ACTIVE' | 'PENDING_APPROVAL';
  /** Every sign-in asks for the authenticator code (clients who turned MFA on). */
  mfa?: boolean;
  /** The firm takes no sign-ups: sign-up answers 403 SIGN_UP_CLOSED. */
  signUpClosed?: boolean;
  /**
   * The API's SIGNUP_PHONE_VERIFICATION: `optional` ends the sign-up at verify-email, `required`
   * goes on to the SMS code. Default: NEXT_PUBLIC_API_MOCK_SIGNUP_PHONE, else `optional`.
   */
  phoneVerification?: 'optional' | 'required';
}

/**
 * An in-memory `portalAuth(slug)`. Only the `lvp` portal exists (other slugs answer 404).
 * Walk a sign-up: signUp, then verifyEmail (and verifyPhone when the phone code is required, see
 * `phoneVerification`) with MOCK_CODE (any other code is CODE_INVALID); signing in afterwards
 * answers the pending account, as the API does. As in the
 * API, a changed email or phone gets its code only once the 45 s gap since the last code has
 * passed (until then the old code no longer works: press Resend), and a session has 10 code
 * requests. After SIGN_UP_WRONG_EMAIL_CODES wrong email codes the sign-up ends at CONTACT_FIRM
 * (its code, resend and change routes then answer WRONG_STEP), as in the API; `signUpStep:
 * 'CONTACT_FIRM'` starts there. Sign-in works with any password except MOCK_WRONG_PASSWORD, whose
 * 5th try locks that email for 15 minutes;
 * `signedIn` starts with a session.
 */
export function createPortalAuthMock(
  firmSlug: string,
  options: PortalAuthMockOptions = {},
): PortalAuthClient {
  const { portalInfo, termsDocument, privacyDocument, meActive, mePending, errors } =
    clientAuthFixtures();
  const known = firmSlug.toLowerCase() === 'lvp';
  const phoneRequired =
    (options.phoneVerification ?? (SIGNUP_PHONE_REQUIRED ? 'required' : 'optional')) === 'required';
  type Walk = {
    step: SignUpState['step'];
    email: string;
    phone: string;
    /** When the last code went out. */
    resendAt: number;
    /** Whether the current step's code was sent to the current address. */
    codeSent: boolean;
    sends: number;
    /** Wrong email codes so far in this sign-up. */
    wrongEmailCodes: number;
  };
  /** Wrong passwords in a row, and the lock they made, by email. */
  const wrongTries = new Map<string, { count: number; until: number }>();
  let signUp: Walk | null = options.signUpStep
    ? {
        step: options.signUpStep,
        email: 'john@example.com',
        phone: '+17705550123',
        resendAt: 0,
        codeSent: true,
        sends: 1,
        wrongEmailCodes: 0,
      }
    : null;
  const SENDS_PER_SESSION = 10;
  /** A changed address gets its code now if the gap has passed; otherwise after Resend. */
  const changed = (s: Walk, fields: Partial<Walk>) => {
    if (s.sends >= SENDS_PER_SESSION) throw fail(429, errors.rateLimited);
    const now = Date.now();
    const sendNow = now >= s.resendAt + RESEND_GAP_MS;
    Object.assign(s, fields, {
      codeSent: sendNow,
      resendAt: sendNow ? now : s.resendAt,
      sends: s.sends + 1,
    });
  };
  let me: MeResponse | null =
    options.signedIn === 'ACTIVE' ? meActive : options.signedIn ? mePending : null;
  /** Accounts made by a finished sign-up in this mock: they sign in as pending. */
  const signedUp = new Set<string>();

  const firm = () => {
    if (!known) throw fail(404, error('NOT_FOUND', 'Not found'));
  };
  const state = (): SignUpState => {
    if (!signUp) throw fail(410, errors.signUpExpired);
    return {
      step: signUp.step,
      email: signUp.email,
      phoneMasked: masked(signUp.phone),
      // The mock firm is in Manual Review.
      approved: false,
      resendAvailableAt:
        signUp.step === 'DONE' || signUp.step === 'CONTACT_FIRM'
          ? null
          : new Date(signUp.resendAt + RESEND_GAP_MS).toISOString(),
    };
  };
  const at = (step: SignUpState['step']) => {
    const current = state().step;
    if (current !== step) throw fail(409, errors.wrongStep);
    return signUp as NonNullable<typeof signUp>;
  };
  const meFor = (email: string): MeResponse => {
    const base = signedUp.has(email) ? mePending : meActive;
    return { ...copy(base), user: { ...base.user, email } };
  };
  const signedInResult = (email: string): SignInResult => {
    me = meFor(email);
    return { status: 'SIGNED_IN', me: copy(me) };
  };

  return {
    info: async () => {
      await pause();
      firm();
      // Intake Review 2 23-g, as the API: the firm's Intake Form Settings switch, read now.
      return copy({
        ...portalInfo,
        branding: { ...portalInfo.branding, formBranding: mockFormBranding() },
      });
    },
    legal: async (kind) => {
      await pause();
      firm();
      return copy(kind === 'terms' ? termsDocument : privacyDocument);
    },
    /** Two synthetic locations for the sign-up form's office choice (PRT-1). */
    offices: async () => {
      await pause();
      firm();
      return {
        offices: [
          {
            id: '0199d000-0000-7000-8000-000000000001',
            name: 'Auburn Office',
            addressLines: ['123 Main St', 'Auburn, GA 30011'],
          },
          {
            id: '0199d000-0000-7000-8000-000000000002',
            name: 'Lawrenceville Office',
            addressLines: ['456 Pine Rd, Suite 200', 'Lawrenceville, GA 30046'],
          },
        ],
      };
    },

    signUp: async (body) => {
      await pause();
      firm();
      const input = parseInput(SignUpRequest, body);
      if (options.signUpClosed) throw fail(403, errors.signUpClosed);
      const { terms, privacy } = portalInfo.legal;
      if (
        input.accepted.termsVersion !== terms?.version ||
        input.accepted.privacyVersion !== privacy?.version
      ) {
        throw fail(409, errors.termsOutdated);
      }
      signUp = {
        step: 'VERIFY_EMAIL',
        email: input.email,
        phone: input.phone,
        resendAt: Date.now(),
        codeSent: true,
        sends: 1,
        wrongEmailCodes: 0,
      };
      return state();
    },
    signUpState: async () => {
      await pause();
      firm();
      return state();
    },
    verifyEmail: async (body) => {
      await pause();
      const { code } = parseInput(VerifyCodeRequest, body);
      const s = at('VERIFY_EMAIL');
      if (code !== MOCK_CODE || !s.codeSent) {
        // The last wrong code still answers CODE_INVALID; the sign-up then ends at CONTACT_FIRM.
        s.wrongEmailCodes += 1;
        if (s.wrongEmailCodes >= SIGN_UP_WRONG_EMAIL_CODES) s.step = 'CONTACT_FIRM';
        throw fail(400, errors.codeInvalid);
      }
      if (!phoneRequired) {
        // SMS fallback: the email completes the sign-up; the phone stays saved, unverified.
        s.step = 'DONE';
        signedUp.add(s.email);
        return state();
      }
      s.step = 'VERIFY_PHONE';
      // The SMS code goes out when the gap allows, as in the API.
      s.codeSent = Date.now() >= s.resendAt + RESEND_GAP_MS;
      if (s.codeSent) s.resendAt = Date.now();
      return state();
    },
    verifyPhone: async (body) => {
      await pause();
      const { code } = parseInput(VerifyCodeRequest, body);
      const s = at('VERIFY_PHONE');
      if (code !== MOCK_CODE || !s.codeSent) throw fail(400, errors.codeInvalid);
      s.step = 'DONE';
      signedUp.add(s.email);
      return state();
    },
    resendCode: async (body) => {
      await pause();
      const { channel } = parseInput(ResendCodeRequest, body);
      const s = state();
      const wanted = channel === 'email' ? 'VERIFY_EMAIL' : 'VERIFY_PHONE';
      if (s.step === 'CONTACT_FIRM') throw fail(409, errors.wrongStep);
      if (s.step === 'DONE' || (channel === 'email' && s.step === 'VERIFY_PHONE')) {
        throw fail(409, errors.alreadyVerified);
      }
      if (s.step !== wanted) throw fail(409, errors.wrongStep);
      if (signUp && signUp.sends >= SENDS_PER_SESSION) throw fail(429, errors.rateLimited);
      if (signUp && Date.now() < signUp.resendAt + RESEND_GAP_MS)
        throw fail(429, errors.rateLimited);
      if (signUp)
        Object.assign(signUp, { resendAt: Date.now(), codeSent: true, sends: signUp.sends + 1 });
      return state();
    },
    changeEmail: async (body) => {
      await pause();
      const { email } = parseInput(ChangeEmailRequest, body);
      if (state().step === 'CONTACT_FIRM') throw fail(409, errors.wrongStep);
      if (state().step !== 'VERIFY_EMAIL') throw fail(409, errors.alreadyVerified);
      if (signUp) changed(signUp, { email });
      return state();
    },
    changePhone: async (body) => {
      await pause();
      const { phone } = parseInput(ChangePhoneRequest, body);
      const step = state().step;
      if (step === 'CONTACT_FIRM') throw fail(409, errors.wrongStep);
      if (step === 'DONE') throw fail(409, errors.alreadyVerified);
      // Before the phone step a new number only changes the login; no SMS is due yet.
      if (signUp && step === 'VERIFY_PHONE') changed(signUp, { phone });
      else if (signUp) Object.assign(signUp, { phone, sends: signUp.sends + 1 });
      return state();
    },

    signIn: async (body) => {
      await pause();
      firm();
      const { email, password } = parseInput(SignInRequest, body);
      // As the API: an email is locked for 15 minutes from its 5th wrong password, whether or not
      // it has an account.
      const key = email.toLowerCase();
      const tries = wrongTries.get(key) ?? { count: 0, until: 0 };
      if (tries.until > Date.now()) {
        const { code, message } = errors.rateLimited.error;
        const seconds = Math.ceil((tries.until - Date.now()) / 1000);
        throw new ApiRequestError(429, code, message, undefined, seconds, undefined, {
          retryAt: new Date(tries.until).toISOString(),
        });
      }
      if (password === MOCK_WRONG_PASSWORD) {
        const count = (tries.until ? 0 : tries.count) + 1;
        const until = count >= SIGN_IN_WRONG_TRIES ? Date.now() + SIGN_IN_LOCK_MS : 0;
        wrongTries.set(key, { count, until });
        throw fail(401, errors.invalidCredentials);
      }
      wrongTries.delete(key);
      if (options.mfa) return { status: 'MFA_REQUIRED', session: `mock-mfa:${email}` };
      return signedInResult(email);
    },
    submitMfaCode: async (body) => {
      await pause();
      const { session, code } = parseInput(MfaRequest, body);
      if (code !== MOCK_CODE) throw fail(401, error('MFA_CODE_INVALID', 'That code is not right'));
      return signedInResult(session.replace(/^mock-mfa:/, '') || clientUser.email);
    },
    startMfaSetup: async (body) => {
      await pause();
      const { session } = parseInput(MfaSetupRequest, body);
      return {
        session,
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/LVP:john%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=LVP',
      };
    },
    refresh: async () => {
      await pause();
      if (!me) throw fail(401, error('UNAUTHENTICATED', 'Sign in required'));
      return { ok: true };
    },
    signOut: async (body = {}) => {
      await pause();
      parseInput(SignOutRequest, body);
      me = null;
      return { ok: true };
    },
    forgotPassword: async (body) => {
      await pause();
      parseInput(ForgotPasswordRequest, body);
      return { ok: true };
    },
    resetPassword: async (body) => {
      await pause();
      const { code } = parseInput(ResetPasswordRequest, body);
      if (code !== MOCK_CODE) {
        throw fail(400, error('RESET_CODE_INVALID', 'That code is not right or has expired'));
      }
      return { ok: true };
    },
    me: async () => {
      await pause();
      firm();
      if (!me) throw fail(401, error('UNAUTHENTICATED', 'Sign in required'));
      return copy(me);
    },
  };
}

/**
 * An in-memory `api.clientSignUps` with the API's rules: approve and decline only pending
 * sign-ups (409 NOT_PENDING), unknown ids 404, and `role: 'STAFF'` gets 403 FORBIDDEN.
 * Jane Roe's sign-up has an `existingClient`: approve with its `clientId` links to it, and
 * approve without one is 409 DUPLICATE_EMAIL. Any other record is 409 CLIENT_NOT_LINKABLE (for
 * example Sam Poe's, which already has a login, so Sam's sign-up cannot be approved), and an
 * unknown `clientId` 404. John Doe's sign-up approves as a new client. Pages of two, so a screen
 * can try `nextCursor`.
 */
export function createClientSignUpsMock(
  options: { role?: 'OWNER' | 'ADMIN' | 'STAFF' } = {},
): ClientSignUpsClient {
  const { pendingSignUps, errors } = clientAuthFixtures();
  let rows: ClientSignUp[] = [
    ...pendingSignUps.items,
    signUpItem(3, {
      name: 'Sam Poe',
      email: 'sam@example.com',
      phone: '+17705550144',
      signedUpAt: '2026-10-07T14:40:00.000Z',
    }),
    signUpItem(5, {
      name: 'Lee Roe',
      email: 'lee@example.com',
      phone: '+14045550199',
      signedUpAt: '2026-10-06T21:15:00.000Z',
      // R04: Lee wasn't sure of the account type, so approving asks for it.
      classificationReview: true,
    }),
    signUpItem(4, {
      name: 'Alex Moe',
      email: 'alex@example.com',
      phone: '+17705550155',
      status: 'DECLINED',
      signedUpAt: '2026-10-05T16:00:00.000Z',
      declinedAt: '2026-10-06T10:00:00.000Z',
      declineReason: 'Not a client of ours',
    }),
    signUpItem(6, {
      name: 'Kim Doe',
      email: 'kim@example.com',
      phone: '+17705550166',
      status: 'APPROVED',
      signedUpAt: '2026-10-04T15:30:00.000Z',
      approvedAt: '2026-10-04T18:00:00.000Z',
      client: {
        clientId: '00000000-0000-4000-a000-000000000406',
        clientNumber: 'CL-10006',
        displayName: 'Kim Doe',
      },
    }),
  ].map(copy);
  const records = CLIENT_RECORDS.map(copy);
  let nextClient = 500;
  let policy = ClientSignUpSettings.parse({ mode: 'MANUAL', version: 1, changedAt: null });
  /** Each key's first outcome, so a retry returns it (the API's idempotency). */
  const outcomes = new Map<string, unknown>();
  // Q44 D2.13: one approved request whose approval email did not go out (Retry Email to try).
  const deliveries = new Map<string, SignUpEmailDelivery>([
    [
      signUpItem(4, {}).clientAccountId,
      {
        email: 'APPROVAL',
        status: 'FAILED',
        at: new Date(Date.now() - 3_600_000).toISOString(),
        attempts: 1,
      },
    ],
  ]);
  // Resolve Existing Account (D2): resolutions and checks per request and record, and the
  // review's own steps for the history.
  const pair = (accountId: string, clientId: string) => `${accountId}:${clientId}`;
  const resolutions = new Map<string, 'NOT_A_MATCH' | 'VERIFIED' | 'OVERRIDDEN'>();
  const recordedChecks = new Map<string, SignUpChecks>();
  const steps = new Map<string, SignUpEvent[]>();
  const step = (
    accountId: string,
    kind: SignUpEvent['kind'],
    note: string | null = null,
    evidence: string | null = null,
  ) =>
    steps.set(accountId, [
      ...(steps.get(accountId) ?? []),
      { kind, at: new Date().toISOString(), actorName: MOCK_DECIDER, note, evidence },
    ]);
  /** R04: what the Business sign-ups say about their business. */
  const businesses = new Map<string, NonNullable<ClientSignUpDetail['business']>>([
    [
      // Jane Roe, the Business sign-up.
      signUpItem(2, {}).clientAccountId,
      {
        name: 'Roe Garden Supply LLC',
        addressLine1: '456 Sample Rd',
        addressLine2: 'Suite 2',
        city: 'Lawrenceville',
        state: 'GA',
        postalCode: '30046',
        einStatus: 'TO_BE_APPLIED_FOR',
      },
    ],
  ]);
  const freshChecks = (accountId: string, clientId: string) => {
    const c = recordedChecks.get(pair(accountId, clientId));
    return c && Date.parse(c.expiresAt) > Date.now() ? c : null;
  };
  const allows = (c: SignUpChecks | null, action: 'LINK' | 'RESTORE_ACCESS') =>
    !!c &&
    c.callOutcome === 'REACHED' &&
    c.identityResult === 'VERIFIED' &&
    (c.permissionScope === 'BOTH' ||
      c.permissionScope === (action === 'LINK' ? 'LINK_RECORD' : 'RESTORE_ACCESS'));
  const decidedBy = new Map<string, string>([[signUpItem(4, {}).clientAccountId, MOCK_DECIDER]]);
  decidedBy.set(signUpItem(6, {}).clientAccountId, MOCK_DECIDER);
  const allowed = () => {
    if (options.role === 'STAFF') {
      throw fail(403, error('FORBIDDEN', 'This action is not permitted'));
    }
  };
  const pending = (id: string) => {
    const row = rows.find((r) => r.clientAccountId === id);
    if (!row) throw fail(404, error('NOT_FOUND', 'Not found'));
    if (row.status !== 'PENDING_APPROVAL') throw fail(409, errors.notPending);
    return row;
  };
  const current = (row: ClientSignUp, version: number) => {
    if (row.version !== version) throw fail(409, errors.staleVersion);
  };
  /** The firm's records a sign-up may belong to, as the API matches them. */
  const candidatesOf = (row: ClientSignUp) =>
    records
      .map((r) => ({
        record: r,
        matchedOn: [
          ...(r.email?.toLowerCase() === row.email.toLowerCase() ? (['email'] as const) : []),
          ...(r.phone && tenDigits(r.phone) === tenDigits(row.phone) ? (['phone'] as const) : []),
        ],
      }))
      .filter((c) => c.matchedOn.length > 0)
      .map((c) => ({
        ...c,
        resolution: resolutions.get(pair(row.clientAccountId, c.record.clientId)) ?? 'OPEN',
      }));
  /** As the API: an email match always holds a request back, a phone match until resolved. */
  const holding = (row: ClientSignUp) =>
    candidatesOf(row).filter(
      (c) =>
        c.matchedOn.includes('email') ||
        (c.resolution !== 'NOT_A_MATCH' && c.resolution !== 'OVERRIDDEN'),
    );
  const withMatch = (row: ClientSignUp): ClientSignUp => ({
    ...copy(row),
    match:
      row.status === 'PENDING_APPROVAL'
        ? holding(row).length
          ? 'POTENTIAL_MATCH'
          : 'NO_MATCH'
        : null,
  });
  const candidateOf = (row: ClientSignUp, clientId: string) => {
    const c = candidatesOf(row).find((x) => x.record.clientId === clientId);
    if (!c) throw fail(409, error('NOT_A_CANDIDATE', 'Not one this sign-up may belong to'));
    return c;
  };
  /** The firm's calendar day (New York in the mock), as the API reads `from` and `to`. */
  const firmDay = (iso: string) =>
    new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

  const client: ClientSignUpsClient = {
    list: async (query = {}) => {
      await pause();
      allowed();
      const q = parseInput(ClientSignUpsQuery, query);
      const term = q.search?.trim().toLowerCase();
      const inTab = rows.map(withMatch).filter((r) => r.status === q.status);
      const matching = inTab
        .filter(
          (r) =>
            !term || r.name.toLowerCase().includes(term) || r.email.toLowerCase().includes(term),
        )
        .filter((r) => !q.from || firmDay(r.signedUpAt) >= q.from)
        .filter((r) => !q.to || firmDay(r.signedUpAt) <= q.to)
        .filter((r) => q.status !== 'PENDING_APPROVAL' || !q.match || r.match === q.match)
        .sort((a, b) =>
          q.sort === 'oldest'
            ? a.signedUpAt.localeCompare(b.signedUpAt)
            : b.signedUpAt.localeCompare(a.signedUpAt),
        );
      const count = (status: ClientSignUp['status']) =>
        rows.filter((r) => r.status === status).length;
      const start = (q.page - 1) * q.limit;
      return {
        items: matching.slice(start, start + q.limit),
        total: matching.length,
        page: q.page,
        limit: q.limit,
        counts: {
          PENDING_APPROVAL: count('PENDING_APPROVAL'),
          APPROVED: count('APPROVED'),
          DECLINED: count('DECLINED'),
        },
      };
    },
    get: async (clientAccountId) => {
      await pause();
      allowed();
      const row = rows.find((r) => r.clientAccountId === clientAccountId);
      if (!row) throw fail(404, error('NOT_FOUND', 'Not found'));
      const at = (minutes: number) =>
        new Date(new Date(row.signedUpAt).getTime() + minutes * 60_000).toISOString();
      const by = decidedBy.get(row.clientAccountId) ?? null;
      const waiting = row.status === 'PENDING_APPROVAL';
      const open = waiting ? holding(row) : [];
      const resolvable =
        open.length > 0 &&
        !open.some((c) => c.matchedOn.includes('email')) &&
        open.every((c) => c.resolution === 'OPEN');
      const delivery = deliveries.get(row.clientAccountId) ?? null;
      return ClientSignUpDetail.parse({
        ...withMatch(row),
        automatic: false,
        business: businesses.get(row.clientAccountId) ?? null,
        emailDelivery: delivery,
        allowedActions: waiting
          ? [
              ...(open.length ? [] : ['APPROVE']),
              'DECLINE',
              'KEEP_PENDING',
              ...(resolvable ? ['NOT_A_MATCH', 'OVERRIDE_MATCH', 'APPROVE_SEPARATE'] : []),
            ]
          : delivery?.status === 'FAILED' && delivery.email === 'APPROVAL'
            ? ['RETRY_EMAIL']
            : [],
        history: [
          { kind: 'SUBMITTED', at: row.signedUpAt, actorName: null },
          { kind: 'EMAIL_VERIFIED', at: at(1), actorName: null },
          { kind: 'PHONE_VERIFIED', at: at(2), actorName: null },
          ...(steps.get(row.clientAccountId) ?? []),
          ...(row.approvedAt ? [{ kind: 'APPROVED', at: row.approvedAt, actorName: by }] : []),
          ...(row.declinedAt ? [{ kind: 'DECLINED', at: row.declinedAt, actorName: by }] : []),
        ],
        candidates: waiting
          ? candidatesOf(row).map((c) => {
              const checks = freshChecks(row.clientAccountId, c.record.clientId);
              const login = c.record.hasPrimaryLogin;
              return {
                clientId: c.record.clientId,
                clientNumber: c.record.clientNumber,
                displayName: c.record.displayName,
                matchedOn: c.matchedOn,
                resolution: c.resolution,
                hasPortalLogin: login,
                checks,
                actions: [
                  ...(login && allows(checks, 'RESTORE_ACCESS') ? ['RESTORE_ACCESS'] : []),
                  ...(!login && !c.record.archived && allows(checks, 'LINK') ? ['LINK'] : []),
                ],
                // Clients Review 3 R23: Owner and Admin (the only roles here) see them in full.
                existing: {
                  email: c.record.email,
                  phone: c.record.phone ?? null,
                  contactEmail: null,
                  contactPhone: null,
                  masked: false,
                },
              };
            })
          : [],
      });
    },
    settings: async () => {
      await pause();
      allowed();
      return copy(policy);
    },
    updateSettings: async (body) => {
      await pause();
      allowed();
      const { mode, version, idempotencyKey } = parseInput(UpdateClientSignUpSettingsRequest, body);
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as ClientSignUpSettings);
      if (policy.version !== version) throw fail(409, errors.staleVersion);
      if (policy.mode !== mode) {
        policy = { mode, version: version + 1, changedAt: new Date().toISOString() };
      }
      outcomes.set(idempotencyKey, policy);
      return copy(policy);
    },
    approve: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { clientId, accountType, separateReason, version, idempotencyKey } = parseInput(
        ApproveSignUpRequest,
        body,
      );
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['approve']>>);
      const row = pending(clientAccountId);
      current(row, version);
      if (row.classificationReview && !clientId && !accountType) {
        throw fail(409, error('CLASSIFICATION_REQUIRED', 'Confirm the account type to approve'));
      }
      // Clients Review 3 R02, as the API: the open phone matches become Not a Match, then approve.
      if (separateReason) {
        const open = holding(row);
        if (open.some((c) => c.matchedOn.includes('email'))) throw fail(409, errors.duplicateEmail);
        const phone = open.filter((c) => c.resolution === 'OPEN');
        if (!phone.length) throw fail(409, error('NOT_A_CANDIDATE', 'Nothing to resolve'));
        for (const c of phone)
          resolutions.set(pair(row.clientAccountId, c.record.clientId), 'NOT_A_MATCH');
        step(row.clientAccountId, 'NOT_A_MATCH', separateReason);
      }
      if (clientId) {
        const record = records.find((r) => r.clientId === clientId);
        if (!record) throw fail(404, error('NOT_FOUND', 'Not found'));
        if (!linkable(row, record)) throw fail(409, errors.clientNotLinkable);
        record.hasPrimaryLogin = true;
      } else if (records.some((r) => r.email?.toLowerCase() === row.email.toLowerCase())) {
        throw fail(409, errors.duplicateEmail);
      } else if (holding(row).length) {
        throw fail(409, errors.potentialMatch);
      }
      const approvedAt = new Date().toISOString();
      const id = clientId ?? `00000000-0000-4000-a000-${String(nextClient).padStart(12, '0')}`;
      const client = {
        clientId: id,
        clientNumber: `CL-${10000 + nextClient++}`,
        displayName: row.name,
      };
      rows = rows.map((r) =>
        r === row
          ? {
              ...r,
              status: 'APPROVED',
              approvedAt,
              client,
              accountType: (clientId ? undefined : accountType) ?? r.accountType,
              classificationReview: false,
              version: version + 1,
            }
          : r,
      );
      decidedBy.set(row.clientAccountId, MOCK_DECIDER);
      const done = {
        clientAccountId: row.clientAccountId,
        clientId: id,
        status: 'ACTIVE' as const,
        approvedAt,
        version: version + 1,
        correlationId: crypto.randomUUID(),
      };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    decline: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { reason, notify, version, idempotencyKey } = parseInput(DeclineSignUpRequest, body);
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['decline']>>);
      const row = pending(clientAccountId);
      current(row, version);
      const declinedAt = new Date().toISOString();
      rows = rows.map((r) =>
        r === row
          ? {
              ...r,
              status: 'DECLINED',
              declinedAt,
              declineReason: reason ?? null,
              version: version + 1,
            }
          : r,
      );
      decidedBy.set(row.clientAccountId, MOCK_DECIDER);
      const done = {
        clientAccountId: row.clientAccountId,
        status: 'DECLINED' as const,
        declinedAt,
        version: version + 1,
        correlationId: crypto.randomUUID(),
        notified: notify,
      };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    recordChecks: async (clientAccountId, body) => {
      await pause();
      allowed();
      const b = parseInput(RecordSignUpChecksRequest, body);
      const row = pending(clientAccountId);
      const c = candidateOf(row, b.candidateClientId);
      if (
        (b.contactRef === 'CLIENT_PHONE' && !c.record.phone) ||
        (b.contactRef === 'CLIENT_EMAIL' && !c.record.email)
      ) {
        throw fail(409, error('NO_SUCH_CONTACT', 'The record has no such contact'));
      }
      const now = new Date();
      recordedChecks.set(pair(row.clientAccountId, c.record.clientId), {
        id: crypto.randomUUID(),
        candidateClientId: c.record.clientId,
        contactRef: b.contactRef,
        callOutcome: b.callOutcome,
        identityResult: b.identityResult,
        permissionScope: b.permissionScope,
        recordedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + 24 * 3_600_000).toISOString(),
        actorName: MOCK_DECIDER,
      });
      step(row.clientAccountId, 'CHECKS_RECORDED');
      return client.get(clientAccountId);
    },
    link: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { candidateClientId, version, idempotencyKey } = parseInput(LinkSignUpRequest, body);
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['link']>>);
      const row = pending(clientAccountId);
      current(row, version);
      const c = candidateOf(row, candidateClientId);
      if (!allows(freshChecks(row.clientAccountId, candidateClientId), 'LINK')) {
        throw fail(409, error('CHECKS_REQUIRED', 'Record the three checks first'));
      }
      if (c.record.hasPrimaryLogin || c.record.archived) throw fail(409, errors.clientNotLinkable);
      c.record.hasPrimaryLogin = true;
      resolutions.set(pair(row.clientAccountId, candidateClientId), 'VERIFIED');
      const approvedAt = new Date().toISOString();
      const client = {
        clientId: c.record.clientId,
        clientNumber: c.record.clientNumber,
        displayName: c.record.displayName,
      };
      rows = rows.map((r) =>
        r === row ? { ...r, status: 'APPROVED', approvedAt, client, version: version + 1 } : r,
      );
      decidedBy.set(row.clientAccountId, MOCK_DECIDER);
      step(row.clientAccountId, 'LINKED');
      const done = {
        clientAccountId: row.clientAccountId,
        clientId: c.record.clientId,
        status: 'ACTIVE' as const,
        approvedAt,
        version: version + 1,
        correlationId: crypto.randomUUID(),
      };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    restoreAccess: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { candidateClientId, version, idempotencyKey } = parseInput(
        RestoreSignUpAccessRequest,
        body,
      );
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['restoreAccess']>>);
      const row = pending(clientAccountId);
      current(row, version);
      const c = candidateOf(row, candidateClientId);
      if (!allows(freshChecks(row.clientAccountId, candidateClientId), 'RESTORE_ACCESS')) {
        throw fail(409, error('CHECKS_REQUIRED', 'Record the three checks first'));
      }
      if (!c.record.hasPrimaryLogin) {
        throw fail(409, error('NO_PORTAL_LOGIN', 'The record has no portal login'));
      }
      resolutions.set(pair(row.clientAccountId, candidateClientId), 'VERIFIED');
      const declinedAt = new Date().toISOString();
      rows = rows.map((r) =>
        r === row
          ? {
              ...r,
              status: 'DECLINED',
              declinedAt,
              declineReason: 'access restored',
              version: version + 1,
            }
          : r,
      );
      decidedBy.set(row.clientAccountId, MOCK_DECIDER);
      step(row.clientAccountId, 'ACCESS_RESTORED');
      const done = {
        clientAccountId: row.clientAccountId,
        status: 'DECLINED' as const,
        declinedAt,
        clientId: candidateClientId,
        version: version + 1,
        correlationId: crypto.randomUUID(),
      };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    notAMatch: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { reason, version, idempotencyKey } = parseInput(SignUpNotAMatchRequest, body);
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['notAMatch']>>);
      const row = pending(clientAccountId);
      current(row, version);
      const open = holding(row);
      if (open.some((c) => c.matchedOn.includes('email'))) throw fail(409, errors.duplicateEmail);
      const phone = open.filter((c) => c.resolution === 'OPEN');
      if (!phone.length) throw fail(409, error('NOT_A_CANDIDATE', 'Nothing to resolve'));
      for (const c of phone)
        resolutions.set(pair(row.clientAccountId, c.record.clientId), 'NOT_A_MATCH');
      rows = rows.map((r) => (r === row ? { ...r, version: version + 1 } : r));
      step(row.clientAccountId, 'NOT_A_MATCH', reason);
      const done = {
        clientAccountId: row.clientAccountId,
        resolved: phone.length,
        version: version + 1,
        correlationId: crypto.randomUUID(),
      };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    // R04: recorded with who, when, the reason and what was checked; Approve is then possible.
    overrideMatch: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { reason, evidence, version, idempotencyKey } = parseInput(
        OverrideSignUpMatchRequest,
        body,
      );
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['overrideMatch']>>);
      const row = pending(clientAccountId);
      current(row, version);
      const open = holding(row);
      if (open.some((c) => c.matchedOn.includes('email'))) throw fail(409, errors.duplicateEmail);
      const phone = open.filter((c) => c.resolution === 'OPEN');
      if (!phone.length) throw fail(409, error('NOT_A_CANDIDATE', 'Nothing to resolve'));
      for (const c of phone)
        resolutions.set(pair(row.clientAccountId, c.record.clientId), 'OVERRIDDEN');
      rows = rows.map((r) => (r === row ? { ...r, version: version + 1 } : r));
      step(row.clientAccountId, 'MATCH_OVERRIDDEN', reason, evidence);
      const done = {
        clientAccountId: row.clientAccountId,
        overridden: phone.length,
        version: version + 1,
        correlationId: crypto.randomUUID(),
      };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    keepPending: async (clientAccountId, body) => {
      await pause();
      allowed();
      const { note, idempotencyKey } = parseInput(KeepSignUpPendingRequest, body);
      const prior = outcomes.get(idempotencyKey);
      if (prior) return copy(prior as Awaited<ReturnType<ClientSignUpsClient['keepPending']>>);
      const row = pending(clientAccountId);
      step(row.clientAccountId, 'KEPT_PENDING', note ?? null);
      const done = { clientAccountId: row.clientAccountId, correlationId: crypto.randomUUID() };
      outcomes.set(idempotencyKey, done);
      return copy(done);
    },
    /** Q44 D2.13: the mock's mail is always up, so a retry goes out. */
    retryEmail: async (clientAccountId) => {
      await pause();
      allowed();
      const delivery = deliveries.get(clientAccountId);
      if (delivery?.status !== 'FAILED' || delivery.email !== 'APPROVAL')
        throw fail(409, error('NOTHING_TO_RETRY', 'The approval email is not waiting for a retry'));
      deliveries.set(clientAccountId, {
        email: 'APPROVAL',
        status: 'SENT',
        at: new Date().toISOString(),
        attempts: delivery.attempts + 1,
      });
      return client.get(clientAccountId);
    },
  };
  return client;
}
