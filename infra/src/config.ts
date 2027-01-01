/**
 * Settings per environment: dev, and prod in the same AWS account (decided Oct 4) with its own
 * firmivra-prod-* stacks (docs/work/R1-cicd.md, "Prod go-live checklist (Oct 22)").
 */
export interface CustomDomain {
  /** Route 53 hosted zone created by hand in Step 5.4; it must be delegated (NS records). */
  zoneName: string;
  hostedZoneId: string;
  /** Host of each site inside the zone. */
  hosts: { admin: string; app: string; portal: string };
  /**
   * Host of the public website (home, pricing, legal pages), served by the same web app on any host
   * that is not one of `hosts`. Unset: no website distribution and no DNS records for it.
   */
  websiteHost?: string;
}

/**
 * Cognito's own emails (the password reset code) through our SES identity (DEVELOPER mode), from
 * the email stack. Plain names, no cross-stack reference: the auth stack never imports from the
 * email stack's template. Used only with customDomain (the email stack exists only then).
 */
export interface CognitoEmail {
  /** Sender: an address in the verified domain (the API's EMAIL_FROM). */
  from: string;
  /** The email stack's SES domain identity. */
  sesVerifiedDomain: string;
  /** The email stack's configuration set. */
  configurationSet: string;
}

export interface EnvConfig {
  envName: 'dev' | 'prod';
  account: string;
  region: string;
  /**
   * Custom domain for the three sites. Unset: each site uses its free CloudFront default domain
   * (*.cloudfront.net), with no certificate, no DNS records and no SES domain identity.
   * Set it to switch domains; no code changes (docs/SETUP-LOG.md, "Switching to dev.firmivra.com").
   */
  customDomain?: CustomDomain;
  /**
   * Delivered and bounced events of the emails we send, from SES to a queue the API reads
   * (stacks/email-events.ts). Needs customDomain (the email stack). Unset: no feed, and the API
   * has no EMAIL_EVENTS_QUEUE_URL.
   */
  emailEvents?: boolean;
  /** Cognito's reset code emails through SES; without customDomain Cognito's default sender. */
  cognitoEmail?: CognitoEmail;
  /**
   * The Secrets Manager secret with the API's Stripe keys (STRIPE_SECRET_KEY,
   * STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET), made by hand before the deploy that uses it
   * (docs/SETUP-LOG.md, "Stripe keys"). Unset: the API has no Stripe settings and payments answer
   * 503.
   */
  stripeSecretName?: string;
  /**
   * While the account's SES is in the sandbox, also let the API task role send from any verified
   * identity (not just this env's own), so a later verified address works without a redeploy.
   * Remove once SES production access is granted (docs/SETUP-LOG.md).
   */
  sesSandboxSendFromAnyIdentity?: boolean;
  /**
   * The API's SMS_MODE (default sns). `log` writes each text to the API log instead of sending it:
   * dev until the toll-free number is registered (Rasel, Nov 14), as US carriers block SMS from
   * an unregistered number, so Leads campaigns and message delivery can be tested end to end.
   */
  smsMode?: 'log' | 'sns';
  /**
   * `live`: a firm's email campaigns reach its clients. Unset: they stay on hold and reach only the
   * firm's own team, as on dev, whose firms and clients are made up.
   */
  campaignMail?: 'live';
  /**
   * The three distributions' *.cloudfront.net domains, filled in after the first app deploy.
   * Used for the documents bucket CORS while there is no custom domain. Unset: CORS allows
   * https://*.cloudfront.net until the domains are known.
   */
  cloudFrontHosts?: { admin: string; app: string; portal: string };
  /**
   * The repo uses GitHub's immutable OIDC subject (`repo:<owner>@<ownerId>/<repo>@<repoId>:...`),
   * so the deploy role trusts the numeric ids too: a renamed or re-created repo cannot deploy.
   */
  github: { owner: string; ownerId: number; repo: string; repoId: number };
  /**
   * The email stack writes the domain's DMARC record (`_dmarc.<zone>`). False where the zone
   * already has the domain owner's own record, which then stays the domain's policy: firmivra.com
   * keeps the one its company mail (Microsoft 365) uses, copied from GoDaddy (Rasel, Oct 24).
   */
  dmarcRecord: boolean;
  availabilityZones: string[];
  logRetentionDays: 14;
  db: {
    /** RDS instance class without the db. prefix, for example t3.micro. */
    instanceClass: string;
    allocatedStorageGiB: number;
    maxAllocatedStorageGiB: number;
    backupDays: number;
  };
  /** Fargate size per service (0.25 vCPU / 0.5 GB), on Spot in dev; tasks per service once an image is deployed. */
  task: {
    cpu: number;
    memoryMiB: number;
    spot: boolean;
    /** Tasks per service without auto scaling. */
    count: number;
    /**
     * Application Auto Scaling of the api and web services on their average CPU, between min and
     * max tasks. The services' count is then left to it (a deploy never resets it). Unset: `count`.
     */
    autoScaling?: { min: number; max: number; cpuPercent: number };
  };
  /**
   * The API task's memory: more than the others, as it checks uploads of up to 100 MB and Firm
   * Sign loads whole PDFs (Rasel, Oct 21). 1024 MiB is valid with 0.25 vCPU.
   */
  apiMemoryMiB: number;
  /**
   * The CI stack that owns the account's GitHub OIDC provider, the ECR Public pull-through cache
   * rule and the pull request role, each of which exists once per account: dev's. Another
   * environment's CI stack (prod) imports the provider and uses the same cache.
   */
  ownsAccountCi: boolean;
}

/** dev.firmivra.com, used once GoDaddy delegates the zone to Route 53. */
export const DEV_FIRMIVRA_COM: CustomDomain = {
  zoneName: 'dev.firmivra.com',
  hostedZoneId: 'Z09182951RY8TUAZ5WCXR',
  hosts: {
    admin: 'admin.dev.firmivra.com',
    app: 'app.dev.firmivra.com',
    portal: 'portal.dev.firmivra.com',
  },
  // The website preview for Octavia's review (Rasel, Dec 28). Prod has none until she approves it.
  websiteHost: 'dev.firmivra.com',
};

const dev: EnvConfig = {
  envName: 'dev',
  account: '778127141557',
  region: 'us-east-1',
  // dev.firmivra.com delegated to Route 53 at GoDaddy on Oct 5. Back to *.cloudfront.net: undefined.
  customDomain: DEV_FIRMIVRA_COM,
  // No registered toll-free number yet: texts go to the API log (Rasel, Nov 14).
  smsMode: 'log',
  // The email stack's names (EmailStack: no-reply@<zone>, the zone, firmivra-dev-email).
  // Cognito's own emails (reset codes) stay on Cognito's default sender on dev until SES has
  // production access (lead and Rasel, Nov 14): while SES is in the sandbox it would deliver only
  // to verified addresses, and Octavia's Review 2 retest (to Nov 17) needs her reset emails. Then:
  //   cognitoEmail: { from: 'no-reply@dev.firmivra.com', sesVerifiedDomain: 'dev.firmivra.com',
  //     configurationSet: 'firmivra-dev-email' },
  // Dev only (Rasel, Dec 28).
  emailEvents: true,
  stripeSecretName: 'firmivra/dev/stripe',
  sesSandboxSendFromAnyIdentity: true,
  github: { owner: 'RaselMridha792', ownerId: 149437621, repo: 'firmivra', repoId: 1404534844 },
  // AZ ids use1-az1 and use1-az2 (CloudFront VPC origins are not offered in every zone).
  availabilityZones: ['us-east-1a', 'us-east-1b'],
  logRetentionDays: 14,
  // db.t4g.micro is not offered for PostgreSQL in this account (Oct 5); t3.micro is the same size class.
  db: {
    instanceClass: 't3.micro',
    allocatedStorageGiB: 20,
    maxAllocatedStorageGiB: 50,
    // 35 days, the RDS maximum: the Data & Backups page promises a 35-day recovery window (Rasel,
    // Oct 21).
    backupDays: 35,
  },
  // Two tasks per service (lead, Nov 18): Octavia reviews on dev, so a deploy or a Spot
  // interruption must never leave a site with no healthy task. With minHealthyPercent 100 the
  // rollout starts the new tasks before it stops the old ones. API connections at the peak
  // (2 tasks, doubled in a rollout, x API_DB_POOL_SIZE) stay inside t3.micro's (checkConnections).
  task: { cpu: 256, memoryMiB: 512, spot: true, count: 2 },
  apiMemoryMiB: 1024,
  ownsAccountCi: true,
  dmarcRecord: true,
};

/**
 * firmivra.com, prod's zone: made on Rasel's yes on Oct 24 with every GoDaddy record copied, and
 * delegated to Route 53 at GoDaddy the same day (docs/work/R1-cicd.md, "Prod log").
 */
export const FIRMIVRA_COM: CustomDomain = {
  zoneName: 'firmivra.com',
  hostedZoneId: 'Z06906951XI9J0KSHI8TO',
  hosts: { admin: 'admin.firmivra.com', app: 'app.firmivra.com', portal: 'portal.firmivra.com' },
};

/** Prod (Rasel, Oct 23): the proposals in the prod checklist's step 5, with auto scaling. */
const prod: EnvConfig = {
  envName: 'prod',
  account: dev.account,
  region: dev.region,
  customDomain: FIRMIVRA_COM,
  cognitoEmail: {
    from: 'no-reply@firmivra.com',
    sesVerifiedDomain: 'firmivra.com',
    configurationSet: 'firmivra-prod-email',
  },
  // Made by hand with the live keys before the first app deploy (checklist step 12).
  stripeSecretName: 'firmivra/prod/stripe',
  // Delivered and bounced results, and no more email to an address that bounced or complained.
  emailEvents: true,
  campaignMail: 'live',
  // Prod sends only from its own identity; SES production access comes first (step 1).
  sesSandboxSendFromAnyIdentity: false,
  github: dev.github,
  availabilityZones: dev.availabilityZones,
  logRetentionDays: 14,
  db: {
    instanceClass: 't3.small',
    allocatedStorageGiB: 20,
    maxAllocatedStorageGiB: 100,
    // Single-AZ: the data stack fixes multiAz false (Multi-AZ doubles the database cost).
    // What Settings > Data & Backups tells every firm.
    backupDays: 35,
  },
  // 0.5 vCPU / 1 GB on plain Fargate (no Spot): 2 tasks per service always, up to 6 when the
  // average CPU stays over 55%.
  task: {
    cpu: 512,
    memoryMiB: 1024,
    spot: false,
    count: 2,
    autoScaling: { min: 2, max: 6, cpuPercent: 55 },
  },
  apiMemoryMiB: 1024,
  ownsAccountCi: false,
  // firmivra.com keeps its own DMARC record (company mail), copied from GoDaddy.
  dmarcRecord: false,
};

/**
 * Connections one API task can open: pg's default pool of 10 (packages/db createDatabase sets no
 * maximum, and the API makes one database per process). The web tasks never connect.
 */
export const API_DB_POOL_SIZE = 10;

/**
 * About how many connections RDS for PostgreSQL allows per instance class:
 * LEAST(DBInstanceClassMemory / 9531392, 5000), rounded down for the memory RDS keeps for itself
 * (check with `SHOW max_connections` after the first deploy).
 */
export const DB_MAX_CONNECTIONS: Record<string, number> = { 't3.micro': 80, 't3.small': 170 };

/** Kept free for the migrate task, one-off tasks, a psql session and RDS's reserved slots. */
export const DB_CONNECTION_HEADROOM = 30;

/**
 * The most connections the API tasks can hold at once: every task at the scaling maximum, twice
 * over, because a rolling deploy starts the new tasks before it stops the old ones
 * (maxHealthyPercent 200).
 */
export function apiConnectionPeak(config: EnvConfig): number {
  const tasks = config.task.autoScaling?.max ?? config.task.count;
  return tasks * 2 * API_DB_POOL_SIZE;
}

/** Refuses settings whose API tasks could use up the database's connections. */
function checkConnections(config: EnvConfig): EnvConfig {
  const limit = DB_MAX_CONNECTIONS[config.db.instanceClass];
  if (limit === undefined) {
    throw new Error(`Add db.${config.db.instanceClass}'s connection limit to DB_MAX_CONNECTIONS.`);
  }
  const peak = apiConnectionPeak(config);
  if (peak + DB_CONNECTION_HEADROOM > limit) {
    throw new Error(
      `${config.envName}: up to ${peak} API connections plus ${DB_CONNECTION_HEADROOM} kept free ` +
        `exceed db.${config.db.instanceClass}'s about ${limit}. Lower the task maximum or use a ` +
        'larger instance class.',
    );
  }
  return config;
}

/** The settings of `envName`. */
export function configFor(envName: unknown, overrides: Partial<EnvConfig> = {}): EnvConfig {
  if (envName === 'dev') return checkConnections({ ...dev, ...overrides });
  if (envName === 'prod') return checkConnections({ ...prod, ...overrides });
  throw new Error(`Unknown environment "${String(envName)}". Use -c env=dev or -c env=prod.`);
}

/** firmivra-dev-<name> */
export const resourceName = (config: EnvConfig, name: string) =>
  `firmivra-${config.envName}-${name}`;
