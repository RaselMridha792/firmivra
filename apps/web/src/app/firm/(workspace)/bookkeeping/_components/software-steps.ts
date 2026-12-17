import type { BookkeepingClientWorkspace } from '@firmivra/types';

/**
 * Bookkeeping Review 3 (I01, Rasel Dec 12): a client's accounting software is usable in three
 * steps, each with its next action. (1) The provider is set up in Firmivra, as Integrations shows
 * it (Ready, Developer setup pending...). (2) This client's company is authorized; while step 1 is
 * not done it is never called "Authorized". (3) Ready to sync. Sync Now waits for all three, as
 * the API does (409 PROVIDER_SETUP_PENDING).
 */
export type SoftwareStep = {
  key: 'setup' | 'company' | 'sync';
  title: string;
  done: boolean;
  detail: string;
};

type Connection = BookkeepingClientWorkspace['connections'][number];
type Setup = BookkeepingClientWorkspace['providerSetup'][string];

const READINESS: Record<Setup['readiness'], string> = {
  READY: 'Ready',
  SETUP_PENDING: 'Developer setup pending',
  SUPPORTED_NOT_ENABLED: 'Supported, not enabled',
  UNAVAILABLE: 'Unavailable',
};
const WHO: Record<Setup['nextStep']['who'], string> = {
  FIRMIVRA: 'Firmivra',
  FIRM: 'Your firm',
  PROVIDER: 'The provider',
};

export function softwareSteps(
  c: Pick<Connection, 'provider' | 'label' | 'companyName' | 'status' | 'lastSuccessfulSyncAt'>,
  setup: Setup | undefined,
  dayText: (iso: string) => string,
): { steps: SoftwareStep[]; canSync: boolean; reason: string | null } {
  // A provider outside the Integrations catalog has no setup step of its own to wait for.
  const ready = !setup || setup.readiness === 'READY';
  const company = c.companyName ?? 'this client';
  const authorized = c.status === 'CONNECTED';
  const steps: SoftwareStep[] = [
    {
      key: 'setup',
      title: `${c.label} setup in Firmivra`,
      done: ready,
      detail: setup
        ? ready
          ? 'Ready'
          : `${READINESS[setup.readiness]}. Next: ${WHO[setup.nextStep.who]}: ${setup.nextStep.what}`
        : 'Ready',
    },
    {
      key: 'company',
      title: "This client's company authorized",
      done: ready && authorized,
      detail: !authorized
        ? `${company} is not authorized now. Next: reconnect it.`
        : ready
          ? `Authorized: ${company}`
          : `The connection to ${company} is on file, but it can't be used until ${c.label} setup in Firmivra is finished.`,
    },
    {
      key: 'sync',
      title: 'Ready to sync',
      done: ready && authorized,
      detail: c.lastSuccessfulSyncAt
        ? `Last successful sync ${dayText(c.lastSuccessfulSyncAt)}`
        : ready && authorized
          ? 'Not synced yet: Sync Now runs the first sync.'
          : 'Not synced yet. It can sync once the steps above are done.',
    },
  ];
  const blocking = steps.find((s) => !s.done);
  return {
    steps,
    canSync: !blocking,
    reason: blocking
      ? blocking.key === 'setup'
        ? `Sync Now waits for ${c.label} setup in Firmivra.`
        : "Sync Now waits for this client's company to be authorized."
      : null,
  };
}
