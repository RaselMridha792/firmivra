import Stripe from 'stripe';

/**
 * What Firmivra asks of Stripe, as a narrow port: the real SDK behind `createStripeGateway`, an
 * in-memory one in `FakeStripeGateway` (tests, and STRIPE_MODE=fake). Inject it with
 * `@Inject(STRIPE_GATEWAY) stripe: StripeGateway | null`; null means no Stripe in this
 * environment (answer 503 PAYMENT_PROVIDER_UNAVAILABLE). Every method rejects when Stripe does not
 * answer or refuses; callers turn that into 503 and log only `stripeErrorName(error)`.
 */
export const STRIPE_GATEWAY = Symbol('STRIPE_GATEWAY');
/** The webhook signing secret (`whsec_`), or null when this environment has none. */
export const STRIPE_WEBHOOK_SECRET = Symbol('STRIPE_WEBHOOK_SECRET');

/** The Stripe API version every call uses. Change it only together with the code that reads answers. */
export const STRIPE_API_VERSION = '2026-09-30.endive';
/**
 * Each call to Stripe gives up after this long, with no retry by the SDK: calls that hold an
 * invoice's row (Pay Now, cancel) make at most three of them inside a transaction capped at 30 s.
 * A retry is the caller's: an account or refund create carries a key that repeats across the
 * client's retries; a Checkout Session's key is new each attempt, and one left behind by a failed
 * attempt is expired (see CheckoutService), never paid.
 */
export const STRIPE_TIMEOUT_MS = 8_000;

/** The fields of a connected account that Firmivra keeps (see `toOnboardingState`). */
export interface ConnectedAccount {
  id: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  requirements?: {
    currently_due?: string[] | null;
    past_due?: string[] | null;
    disabled_reason?: string | null;
  } | null;
  /**
   * Q23 (IP-041): Stripe's capabilities of the account. ACH is offered only while
   * `us_bank_account_ach_payments` is "active".
   */
  capabilities?: { us_bank_account_ach_payments?: string | null } | null;
}

export interface CreateAccountParams {
  businessId: string;
  /** Two-letter country of the firm. */
  country: string;
  /** The firm's contact email, prefilled on Stripe's form. */
  email: string | null;
}

export interface AccountLinkParams {
  accountId: string;
  returnUrl: string;
  refreshUrl: string;
}

export interface OnboardingLink {
  url: string;
  expiresAt: Date;
}

export interface CheckoutParams {
  /** The firm's connected account; the session runs on it (the Stripe-Account header). */
  accountId: string;
  invoiceId: string;
  paymentId: string;
  /** The line's name: the invoice number. */
  description: string;
  amountCents: number;
  /**
   * Q23 (IP-041): bank payments (ACH) are offered too: `us_bank_account` with instant bank
   * verification only (no microdeposits); a bank that can't verify instantly leaves card.
   */
  bankDebit: boolean;
  /**
   * Q22 (R1-4): the client's tip, a second line "Tip" (0: no tip line). The session's total is
   * `amountCents + tipCents`, all on the firm's own account with no application fee.
   */
  tipCents: number;
  currency: string;
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}

/** The fields of a Checkout Session Firmivra reads. */
export interface CheckoutSession {
  id: string;
  /** Null once the session is complete or expired. */
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  amountTotal: number;
  expiresAt: Date;
  /** Where it sends the client once paid: the portal's invoices, or an emailed link's page. */
  successUrl: string | null;
  /** Set once the client has paid or tried to (Stripe makes it then). */
  paymentIntentId: string | null;
}

export interface StripeRefund {
  id: string;
  amountCents: number;
  /** Stripe's status: pending, requires_action, succeeded, failed or canceled. */
  status: string;
  /** Unix seconds. */
  created: number;
  /** `metadata.refund_key`: the refund dialog's idempotency key. */
  refundKey: string | null;
}

export interface PaymentIntentInfo {
  /** `metadata.payment_id`: Firmivra's payment. */
  paymentId: string | null;
  /** Stripe's short code for why the last attempt failed. */
  failureCode: string | null;
  /** Q23: how the client paid: Stripe's payment method type (card, us_bank_account), or null. */
  methodType: string | null;
  /** Q23: the card's or bank account's last 4 digits, or null. */
  last4: string | null;
}

export interface StripeGateway {
  /** The firm's connected account (Accounts v2). The same idempotency key answers the same account again. */
  createAccount(params: CreateAccountParams, idempotencyKey: string): Promise<ConnectedAccount>;
  retrieveAccount(accountId: string): Promise<ConnectedAccount>;
  /** A one-time Account Link to Stripe's hosted onboarding (`account_onboarding`). */
  createAccountLink(params: AccountLinkParams): Promise<OnboardingLink>;
  /** Stripe Checkout (mode payment, one line) on the connected account. */
  createCheckoutSession(params: CheckoutParams, idempotencyKey: string): Promise<CheckoutSession>;
  retrieveCheckoutSession(accountId: string, sessionId: string): Promise<CheckoutSession>;
  retrievePaymentIntent(accountId: string, paymentIntentId: string): Promise<PaymentIntentInfo>;
  createRefund(
    accountId: string,
    params: { paymentIntentId: string; amountCents: number; refundKey: string },
    idempotencyKey: string,
  ): Promise<StripeRefund>;
  /** A charge's or a payment intent's refunds, oldest first. */
  listRefunds(
    accountId: string,
    by: { charge: string } | { paymentIntent: string },
  ): Promise<StripeRefund[]>;
  /** Ends an open session, so it can no longer be paid. */
  expireCheckoutSession(accountId: string, sessionId: string): Promise<CheckoutSession>;
  /** True for a live key: the webhook acts only on events of the same mode. */
  readonly livemode: boolean;
}

/** The SDK's error type and code (`StripeConnectionError`, `idempotency_key_in_use`), never its message. */
export function stripeErrorName(error: unknown): string {
  if (error instanceof Stripe.errors.StripeError) {
    return error.code ? `${error.type}:${error.code}` : error.type;
  }
  return error instanceof Error ? error.name : 'unknown';
}

/**
 * Stripe no longer has the session for us. Gone means: `resource_missing` (no such session),
 * `account_invalid`, a StripePermissionError (the connected account was disconnected) or a
 * StripeAuthenticationError (the platform key was refused). A timeout, a 5xx or a rate limit is
 * not gone (the session may still be paid).
 */
export function isStripeGone(error: unknown): boolean {
  const [type, code] = stripeErrorName(error).split(':');
  return (
    code === 'resource_missing' ||
    code === 'account_invalid' ||
    type === 'StripePermissionError' ||
    type === 'StripeAuthenticationError'
  );
}

const pick = (account: Stripe.Account): ConnectedAccount => ({
  id: account.id,
  charges_enabled: account.charges_enabled ?? false,
  payouts_enabled: account.payouts_enabled ?? false,
  details_submitted: account.details_submitted ?? false,
  requirements: account.requirements
    ? {
        currently_due: account.requirements.currently_due,
        past_due: account.requirements.past_due,
        disabled_reason: account.requirements.disabled_reason,
      }
    : null,
  capabilities: {
    us_bank_account_ach_payments: account.capabilities?.us_bank_account_ach_payments ?? null,
  },
});

const session = (s: Stripe.Checkout.Session): CheckoutSession => ({
  id: s.id,
  url: s.url ?? null,
  status: s.status === 'complete' ? 'complete' : s.status === 'expired' ? 'expired' : 'open',
  amountTotal: s.amount_total ?? 0,
  expiresAt: new Date(s.expires_at * 1000),
  successUrl: s.success_url ?? null,
  paymentIntentId:
    typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent?.id ?? null),
});

const refund = (r: Stripe.Refund): StripeRefund => ({
  id: r.id,
  amountCents: r.amount,
  status: r.status ?? 'pending',
  created: r.created,
  refundKey: r.metadata?.refund_key ?? null,
});

/**
 * Accounts v2 (`POST /v2/core/accounts`), which Stripe requires for new connected accounts: the
 * firm's own account with the full Stripe Dashboard (as a Standard account had), the merchant
 * configuration with card payments, and Stripe collecting its fees and covering losses.
 */
export function v2AccountParams({
  businessId,
  country,
  email,
}: CreateAccountParams): Stripe.V2.Core.AccountCreateParams {
  return {
    identity: { country },
    dashboard: 'full',
    ...(email ? { contact_email: email } : {}),
    defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
    configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
    metadata: { business_id: businessId },
  };
}

/** Stripe's hosted onboarding for a v2 account (`v2/core/account_links`). */
export function v2LinkParams({
  accountId,
  returnUrl,
  refreshUrl,
}: AccountLinkParams): Stripe.V2.Core.AccountLinkCreateParams {
  return {
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: { return_url: returnUrl, refresh_url: refreshUrl },
    },
  };
}

/**
 * A just-made account: nothing enabled or submitted yet. Its later state is read with the v1
 * accounts.retrieve and `account.updated`, which Stripe keeps for v2 accounts.
 */
export const newAccount = (id: string): ConnectedAccount => ({
  id,
  charges_enabled: false,
  payouts_enabled: false,
  details_submitted: false,
  requirements: null,
});

/** The real Stripe, with the platform's key, a pinned API version and an 8 s timeout. */
export function createStripeGateway(secretKey: string): StripeGateway {
  const stripe = new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    timeout: STRIPE_TIMEOUT_MS,
    maxNetworkRetries: 0,
    appInfo: { name: 'Firmivra' },
  });
  return {
    livemode: /^(sk|rk)_live_/.test(secretKey),
    createAccount: async (params, idempotencyKey) => {
      const account = await stripe.v2.core.accounts.create(v2AccountParams(params), {
        idempotencyKey,
      });
      return newAccount(account.id);
    },
    retrieveAccount: async (accountId) => pick(await stripe.accounts.retrieve(accountId)),
    createAccountLink: async (params) => {
      const link = await stripe.v2.core.accountLinks.create(v2LinkParams(params));
      return { url: link.url, expiresAt: new Date(link.expires_at) };
    },
    createCheckoutSession: async (p, idempotencyKey) => {
      const metadata = {
        invoice_id: p.invoiceId,
        payment_id: p.paymentId,
        tip_cents: String(p.tipCents),
      };
      const line = (name: string, cents: number) => ({
        quantity: 1,
        price_data: { currency: p.currency, unit_amount: cents, product_data: { name } },
      });
      return session(
        await stripe.checkout.sessions.create(
          {
            mode: 'payment',
            // Cards only until a bank debit's refund can wait for its settlement (R7 Open).
            // Q23 (IP-041): bank payments too where the firm takes them (instant verification).
            allowed_payment_method_types: p.bankDebit ? ['card', 'us_bank_account'] : ['card'],
            ...(p.bankDebit
              ? { payment_method_options: { us_bank_account: { verification_method: 'instant' } } }
              : {}),
            // Q22: the invoice part, then the tip on its own line (none without a tip).
            line_items: [
              line(p.description, p.amountCents),
              ...(p.tipCents > 0 ? [line('Tip', p.tipCents)] : []),
            ],
            client_reference_id: p.invoiceId,
            metadata,
            payment_intent_data: { metadata },
            expires_at: Math.floor(p.expiresAt.getTime() / 1000),
            success_url: p.successUrl,
            cancel_url: p.cancelUrl,
          },
          { stripeAccount: p.accountId, idempotencyKey },
        ),
      );
    },
    retrieveCheckoutSession: async (accountId, sessionId) =>
      session(await stripe.checkout.sessions.retrieve(sessionId, {}, { stripeAccount: accountId })),
    retrievePaymentIntent: async (accountId, paymentIntentId) => {
      const intent = await stripe.paymentIntents.retrieve(
        paymentIntentId,
        { expand: ['payment_method'] },
        { stripeAccount: accountId },
      );
      const error = intent.last_payment_error;
      const method = typeof intent.payment_method === 'object' ? intent.payment_method : null;
      return {
        paymentId: intent.metadata?.payment_id ?? null,
        failureCode: error?.code ?? error?.decline_code ?? null,
        methodType: method?.type ?? null,
        last4: method?.us_bank_account?.last4 ?? method?.card?.last4 ?? null,
      };
    },
    createRefund: async (accountId, p, idempotencyKey) =>
      refund(
        await stripe.refunds.create(
          {
            payment_intent: p.paymentIntentId,
            amount: p.amountCents,
            metadata: { refund_key: p.refundKey },
          },
          { stripeAccount: accountId, idempotencyKey },
        ),
      ),
    listRefunds: async (accountId, by) => {
      const params = 'charge' in by ? { charge: by.charge } : { payment_intent: by.paymentIntent };
      const page = await stripe.refunds.list(
        { ...params, limit: 100 },
        { stripeAccount: accountId },
      );
      return page.data.map(refund).sort((a, b) => a.created - b.created);
    },
    expireCheckoutSession: async (accountId, sessionId) =>
      session(await stripe.checkout.sessions.expire(sessionId, {}, { stripeAccount: accountId })),
  };
}
