import { z } from 'zod';
import { AdapterError } from '../../integrations/provider-adapter.js';
import type { ProviderHttp } from '../../integrations/safe-http.js';

// Intuit's OAuth 2.0 and its Workforce GraphQL API, as its documentation gives them:
// https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0
// https://developer.intuit.com/app/developer/payroll-time/docs/learn/learn-about-scopes
// The addresses are fixed here, never taken from settings: a client secret goes to Intuit only.
// Nothing Intuit answers is ever put in an error or a log; a failure is one of our own codes.
const AUTHORIZE_URL = 'https://appcenter.intuit.com/connect/oauth2';
const TOKEN_URL = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE_URL = 'https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
const GRAPHQL_URL = 'https://qb.api.intuit.com/graphql';

/** An access token this close to its end is renewed first, so it does not expire on the way. */
const RENEW_BEFORE_MS = 2 * 60_000;

/** What a connection's secret holds (one JSON string in the secret store). */
const IntuitTokens = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  /** Epoch ms. */
  expiresAt: z.number(),
  /** The QuickBooks company (Intuit's "realm") the tokens are for; set once it has been read. */
  companyId: z.string().nullable(),
});
export type IntuitTokens = z.infer<typeof IntuitTokens>;

export function parseTokens(secret: string | null): IntuitTokens {
  let value: unknown = null;
  try {
    value = JSON.parse(secret ?? 'null');
  } catch {
    // Not ours: treated as no tokens at all.
  }
  const tokens = IntuitTokens.safeParse(value).data;
  if (!tokens) throw new AdapterError('authorization_expired');
  return tokens;
}

const TokenAnswer = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});

const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export class IntuitClient {
  constructor(
    private readonly http: ProviderHttp,
    private readonly app: { clientId: string; clientSecret: string },
  ) {}

  authorizeUrl(input: { redirectUri: string; state: string; scopes: string[] }): string {
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: this.app.clientId,
      response_type: 'code',
      scope: input.scopes.join(' '),
      redirect_uri: input.redirectUri,
      state: input.state,
    }).toString();
    return url.toString();
  }

  exchangeCode(code: string, redirectUri: string): Promise<IntuitTokens> {
    return this.tokens({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }, null);
  }

  /** New tokens when the access token is about to end; null while it is still good. */
  async renewed(tokens: IntuitTokens, force = false): Promise<IntuitTokens | null> {
    if (!force && tokens.expiresAt - Date.now() > RENEW_BEFORE_MS) return null;
    return this.tokens(
      { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
      tokens.companyId,
    );
  }

  private authorization() {
    const { clientId, clientSecret } = this.app;
    return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  }

  private async tokens(
    form: Record<string, string>,
    companyId: string | null,
  ): Promise<IntuitTokens> {
    const { status, body } = await this.send(
      TOKEN_URL,
      {
        accept: 'application/json',
        authorization: this.authorization(),
        'content-type': 'application/x-www-form-urlencoded',
      },
      new URLSearchParams(form).toString(),
    );
    const answer = json(body);
    // OAuth's own word for a grant that has ended or was taken back: the firm signs in again.
    // Any other refusal (Firmivra's own app credentials, say) is not the firm's to fix.
    if ((answer as { error?: unknown } | null)?.error === 'invalid_grant')
      throw new AdapterError('authorization_expired');
    const parsed = status === 200 ? TokenAnswer.safeParse(answer).data : undefined;
    if (!parsed) throw new AdapterError('sync_failed');
    return {
      accessToken: parsed.access_token,
      refreshToken: parsed.refresh_token,
      expiresAt: Date.now() + parsed.expires_in * 1000,
      companyId,
    };
  }

  /** Ends the app's access to the company. */
  async revoke(tokens: IntuitTokens): Promise<void> {
    const { status } = await this.send(
      REVOKE_URL,
      {
        accept: 'application/json',
        authorization: this.authorization(),
        'content-type': 'application/json',
      },
      JSON.stringify({ token: tokens.refreshToken }),
    );
    if (status !== 200) throw new AdapterError('sync_failed');
  }

  /**
   * One GraphQL query. An answer with errors is refused even when it carries some data: a payroll
   * with a field missing must never be read as a complete one.
   */
  async query(
    accessToken: string,
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<unknown> {
    const { status, body } = await this.send(
      GRAPHQL_URL,
      { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      JSON.stringify({ query, variables }),
    );
    if (status === 401) throw new AdapterError('authorization_expired');
    if (status === 403) throw new AdapterError('permission_missing');
    const answer = json(body) as { data?: unknown; errors?: unknown } | null;
    const errors = Array.isArray(answer?.errors) ? answer.errors : [];
    // The codes of https://developer.intuit.com/app/developer/payroll-time/docs/develop/payroll-errors
    const codes = JSON.stringify(
      errors.map((e) => (e as { extensions?: unknown } | null)?.extensions ?? null),
    );
    if (codes.includes('"AUTHENTICATION_ERROR"')) throw new AdapterError('authorization_expired');
    if (/"(AUTHORIZATION_ERROR|PERMISSION_DENIED)"/.test(codes))
      throw new AdapterError('permission_missing');
    if (codes.includes('"SERVICE_UNAVAILABLE"')) throw new AdapterError('provider_outage');
    if (status !== 200 || errors.length > 0 || !answer?.data) throw new AdapterError('sync_failed');
    return answer.data;
  }

  private async send(url: string, headers: Record<string, string>, body: string) {
    const out = await this.http.exchange(url, headers, body);
    if (out.status === null || out.status >= 500) throw new AdapterError('provider_outage');
    if (out.status === 429) throw new AdapterError('rate_limited');
    return { status: out.status, body: out.body };
  }
}
