import { z } from 'zod';

const optional = z.string().min(1).optional();

/** Every setting the API reads. The app refuses to start when this does not validate. */
export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Default is Cognito, so a missing value can never switch on local sign-in.
    AUTH_MODE: z.enum(['local', 'cognito']).default('cognito'),
    LOCAL_AUTH_SECRET: z.string().min(32).optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL_APP: z.string().min(1),
    API_PORT: z.coerce.number().int().positive().default(4000),
    APP_BASE_URL: z.url(),
    PORTAL_BASE_URL: z.url(),
    ADMIN_BASE_URL: z.url(),
    /** The public website, where it is served. Its pages may call the /public/ routes only. */
    WEBSITE_BASE_URL: z.url().optional(),
    /**
     * Portal sign-up's phone code (SMS fallback, Rasel Oct 8): `optional` (the default until SNS
     * SMS registration is approved) completes a sign-up once the email is verified and sends no
     * SMS; the phone number is still saved, unverified. `required`: email, then the SMS code.
     */
    SIGNUP_PHONE_VERIFICATION: z.enum(['optional', 'required']).default('optional'),
    /**
     * Settings > Locations' scheduled changes (locations/location-actions.job.ts): `on` runs the
     * job in this task (one task at a time, by lock), `off` never. Unset: on, except under the
     * test runner (tests start a run by hand).
     */
    LOCATION_JOBS: z.enum(['on', 'off']).optional(),
    /**
     * Tax Returns Review 2 (Messaging): whether a message's text may go in the client's
     * new-message email when the firm, the client's preference or the send asks for it. `off`
     * keeps every such email to the notice (and document links). Default on (Rasel, Nov 15).
     */
    MESSAGE_EMAIL_BODY: z.enum(['on', 'off']).default('on'),
    /**
     * Payroll Review 3 (F01/B03): Firmivra's own Intuit app. QuickBooks Payroll can be connected
     * only when both are set; without them it stays "Developer setup pending".
     */
    QUICKBOOKS_PAYROLL_CLIENT_ID: optional,
    QUICKBOOKS_PAYROLL_CLIENT_SECRET: optional,
    COGNITO_REGION: z.string().default('us-east-1'),
    COGNITO_STAFF_USER_POOL_ID: optional,
    COGNITO_STAFF_CLIENT_ID: optional,
    COGNITO_STAFF_CLIENT_SECRET: optional,
    COGNITO_CLIENTS_USER_POOL_ID: optional,
    COGNITO_CLIENTS_CLIENT_ID: optional,
    COGNITO_CLIENTS_CLIENT_SECRET: optional,
    COGNITO_ADMINS_USER_POOL_ID: optional,
    COGNITO_ADMINS_CLIENT_ID: optional,
    COGNITO_ADMINS_CLIENT_SECRET: optional,
  })
  .superRefine((env, ctx) => {
    if (env.AUTH_MODE === 'local') {
      // docs/AUTH-DESIGN.md: local sign-in never runs in a deployed environment.
      if (env.NODE_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['AUTH_MODE'],
          message: 'AUTH_MODE=local is only allowed when NODE_ENV is development or test',
        });
      }
      if (!env.LOCAL_AUTH_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['LOCAL_AUTH_SECRET'],
          message: 'required when AUTH_MODE=local',
        });
      }
      return;
    }
    for (const key of [
      'COGNITO_STAFF_USER_POOL_ID',
      'COGNITO_STAFF_CLIENT_ID',
      'COGNITO_STAFF_CLIENT_SECRET',
      'COGNITO_CLIENTS_USER_POOL_ID',
      'COGNITO_CLIENTS_CLIENT_ID',
      'COGNITO_CLIENTS_CLIENT_SECRET',
      'COGNITO_ADMINS_USER_POOL_ID',
      'COGNITO_ADMINS_CLIENT_ID',
      'COGNITO_ADMINS_CLIENT_SECRET',
    ] as const) {
      if (!env[key]) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'required when AUTH_MODE=cognito' });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

/**
 * In AWS the task gets the database as parts: host and port from RDS, the password from
 * Secrets Manager. TLS is verified against the RDS CA bundle (NODE_EXTRA_CA_CERTS in the image).
 */
function databaseUrlFromParts(env: Record<string, string | undefined>): string | undefined {
  const { DB_HOST, DB_PORT = '5432', DB_NAME, DB_APP_USER, DB_APP_PASSWORD } = env;
  if (!DB_HOST || !DB_NAME || !DB_APP_USER || !DB_APP_PASSWORD) return undefined;
  const user = encodeURIComponent(DB_APP_USER);
  const password = encodeURIComponent(DB_APP_PASSWORD);
  const sslmode = env['DB_SSLMODE'] ?? 'verify-full';
  return `postgresql://${user}:${password}@${DB_HOST}:${DB_PORT}/${DB_NAME}?sslmode=${sslmode}`;
}

export function loadEnv(raw: Record<string, string | undefined> = process.env): Env {
  // `KEY=` in .env arrives as an empty string; treat it as not set.
  const cleaned = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== ''));
  cleaned['DATABASE_URL_APP'] ??= databaseUrlFromParts(cleaned);
  const result = EnvSchema.safeParse(cleaned);
  if (!result.success) {
    throw new Error(`Invalid API environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
