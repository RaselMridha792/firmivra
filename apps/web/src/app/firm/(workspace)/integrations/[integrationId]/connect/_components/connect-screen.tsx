'use client';

import {
  ConnectIntegrationRequest,
  IntegrationProviderKey,
  type IntegrationProviderDetail,
  type IntegrationSettings,
} from '@firmivra/types';
import { Badge, Button, Callout, Card, Checkbox, Input, Select, HelpTip } from '@firmivra/ui';
import {
  ArrowRight,
  ArrowSquareOut,
  CaretRight,
  CheckCircle,
  EnvelopeSimple,
  CalendarBlank,
  Users,
  Cloud,
  LockKey,
  Plugs,
  ShieldCheck,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { PageState } from '../../../../../../../components/page-state';
import { useFirm } from '../../../../../../../components/firm-context';
import { useMe } from '../../../../../../../components/signed-in';
import { api } from '../../../../../../../lib/api';
import { ORIGIN_PARAM, safeOrigin, withOrigin } from '../../../../../../../lib/origin';
import { errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { providerDisc } from '../../_components/manage-integration-shared';
import { SetupOption } from './setup-option';
import { nextStepLine, notYetLabel } from '../../../_components/readiness';
import { type SetupFacts, SetupReview } from '../../_components/setup-review';
import { formatDirection, formatFrequency } from '../../_components/manage-integration-shared';
import {
  defaultSettings,
  directionLabels,
  steps,
  cancelSetupDraft,
  saveSetupDraft,
  useSavedDraftAt,
  useSetupDraft,
  type WizardStep,
} from './setup-shared';

export function ConnectScreen({ providerKey, step }: { providerKey: string; step: WizardStep }) {
  const valid = IntegrationProviderKey.safeParse(providerKey);
  if (!valid.success)
    return (
      <Card title="Integration unavailable">
        <p className="text-sm text-muted">
          Choose a provider from the{' '}
          <Link href="/integrations/marketplace" className="text-link">
            marketplace
          </Link>
          .
        </p>
      </Card>
    );
  return <SetupQuery providerKey={valid.data} step={step} />;
}
const entityIcons = {
  email: EnvelopeSimple,
  calendar: CalendarBlank,
  contacts: Users,
  files: Cloud,
};
function EntityIcon({ entity }: { entity: string }) {
  const Icon = entityIcons[entity as keyof typeof entityIcons] ?? Plugs;
  return <Icon weight="fill" aria-hidden className="size-5 shrink-0 text-action" />;
}
function SetupQuery({ providerKey, step }: { providerKey: string; step: WizardStep }) {
  const query = useApiQuery(['integration-setup', providerKey], () =>
    api.integrations.provider(providerKey),
  );
  return (
    <div className="flex flex-col gap-4">
      {query.isPending || query.isError ? <PageState query={query}>{() => null}</PageState> : null}
      <SetupForm
        key={providerKey}
        providerKey={providerKey}
        step={step}
        detail={query.data}
        available={query.isSuccess}
        onRefresh={() => void query.refetch()}
      />
    </div>
  );
}
function SetupForm({
  providerKey,
  step,
  detail,
  available,
  onRefresh,
}: {
  providerKey: string;
  step: WizardStep;
  detail: IntegrationProviderDetail | undefined;
  available: boolean;
  onRefresh: () => void;
}) {
  const { me } = useMe();
  const { firm } = useFirm();
  const router = useRouter();
  const params = useSearchParams();
  const draftKey = `integration-setup:${firm.id}:${me.user.id}:${providerKey}`;
  const [draft, setDraft] = useSetupDraft(draftKey);
  // Integrations Review 3 (R03): only Save as Draft keeps choices; Cancel drops unsaved ones.
  const savedAt = useSavedDraftAt(draftKey);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [localError, setLocalError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const provider = detail?.provider;
  /** I-R2-07: set up inside Firmivra (Website Forms, API & Webhooks): no outside account. */
  const builtIn = provider?.authMethod === 'NONE';
  const settings = provider ? { ...defaultSettings(provider), ...draft.settings } : {};
  const environment = draft.environment ?? provider?.environments[0] ?? 'LIVE';
  const selected = settings.entities ?? [];
  const connection = detail?.connections.find(
    (item) => item.environment === environment && item.status === 'CONNECTED',
  );
  const duplicate =
    !!detail?.connections.some(
      (item) => item.environment === environment && item.status !== 'DISCONNECTED',
    ) && !provider?.multipleConnections;
  const connect = useApiMutation(
    (body: ConnectIntegrationRequest) => api.integrations.connect(providerKey, body),
    { invalidate: ['integration-setup', providerKey] },
  );
  const test = useApiMutation((id: string) => api.integrations.test(id));
  const busy = connect.isPending || leaving;
  const editable = available && !!detail?.canManage && !provider?.comingSoon && !busy && !duplicate;
  const blocked = !editable || !provider?.environments.length || !provider?.directions.length;
  const patch = (value: IntegrationSettings) =>
    setDraft({
      ...draft,
      environment,
      settings: { ...settings, ...value },
    });
  const base = `/integrations/${encodeURIComponent(providerKey)}/connect`;
  /** IN-F02: the list the member opened setup from; Cancel returns there as it was. */
  const from = safeOrigin(params.get(ORIGIN_PARAM));
  /** A step of setup, still carrying where Cancel returns to. */
  const stepHref = (path: string) => (from ? withOrigin(path, from) : path);
  const directions =
    provider?.directions.filter((direction) =>
      provider.entities
        .filter((entity) => selected.includes(entity.key))
        .every((entity) => entity.directions.includes(direction)),
    ) ?? [];
  const directionValid = !!settings.direction && directions.includes(settings.direction);
  const permissions =
    provider?.permissions.filter(
      (permission) => permission.entity === null || selected.includes(permission.entity),
    ) ?? [];
  // I-UA06: Connect first shows what will happen; Confirm connects once.
  const [reviewing, setReviewing] = useState(false);
  const reviewFacts: SetupFacts | null = provider
    ? {
        environment,
        destination: provider.name,
        objects: provider.entities.filter((e) => selected.includes(e.key)).map((e) => e.label),
        direction: settings.direction ? formatDirection(settings.direction) : 'Not chosen',
        schedule:
          settings.syncMode === 'AUTO'
            ? formatFrequency(settings.syncEveryMinutes ?? null)
            : 'Manual (Sync Now)',
        firstRun:
          provider.provider === 'custom_api'
            ? 'Connecting saves your choices. Events are not sent yet: only Send Test Event sends anything to your endpoint.'
            : `${builtIn ? 'Connecting saves your choices' : `After you ${provider.authMethod === 'API_KEY' ? 'enter the key' : 'authorize'}, Firmivra saves your choices`}${
                (draft.testAfterConnect ?? true) ? ' and runs a connection test (no data)' : ''
              }. No data moves yet: you review and start the first sync with Run First Sync${settings.syncMode === 'AUTO' ? ', and the schedule starts after it' : ''}.`,
      }
    : null;
  const review = () => {
    setLocalError('');
    if (!directionValid) {
      setLocalError('Choose supported sync settings before connecting.');
      return;
    }
    if (provider?.credentialFields.some((field) => !credentials[field.key]?.trim())) {
      setLocalError('Enter the required provider-issued credentials.');
      return;
    }
    setReviewing(true);
  };
  const start = async () => {
    setReviewing(false);
    setLocalError('');
    const body = ConnectIntegrationRequest.safeParse({
      environment,
      settings,
      testAfterConnect: draft.testAfterConnect ?? true,
      ...(provider?.authMethod === 'API_KEY' ? { credentials } : {}),
    });
    if (!body.success || !directionValid) {
      setLocalError('Choose supported sync settings before connecting.');
      return;
    }
    if (provider?.credentialFields.some((field) => !credentials[field.key]?.trim())) {
      setLocalError('Enter the required provider-issued credentials.');
      return;
    }
    try {
      const result = await connect.mutateAsync(body.data);
      setCredentials({});
      if (result.mode === 'REDIRECT') {
        const target = new URL(result.url, window.location.origin);
        if (
          target.protocol !== 'https:' &&
          !(target.origin === window.location.origin && target.protocol === 'http:')
        ) {
          setLocalError('The authorization address is unavailable. Please try again.');
          return;
        }
        setLeaving(true);
        window.location.assign(target.href);
      } else {
        router.push(stepHref(`${base}/complete`));
        onRefresh();
      }
    } catch {
      /* The mutation error is shown below; non-secret preferences stay in the draft. */
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {reviewFacts ? (
        <SetupReview
          open={reviewing}
          title={`Review before connecting ${provider?.name ?? ''}`.trim()}
          facts={reviewFacts}
          confirmLabel={builtIn ? 'Confirm and create' : 'Confirm and connect'}
          busy={busy}
          onBack={() => setReviewing(false)}
          onConfirm={() => void start()}
        />
      ) : null}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-sm text-muted">
        <Link href="/integrations" className="text-link">
          Integrations
        </Link>
        <CaretRight aria-hidden weight="bold" className="size-3.5" />
        <Link href="/integrations/marketplace" className="text-link">
          Add Integration
        </Link>
        <CaretRight aria-hidden weight="bold" className="size-3.5" />
        <span className="text-heading">{provider?.name ?? 'Integration setup'}</span>
      </nav>
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-5">
          <span
            className={`flex size-16 shrink-0 items-center justify-center rounded-full text-3xl font-bold ${provider ? providerDisc(provider.category) : 'bg-disabled text-muted'}`}
          >
            {provider?.name.charAt(0) ?? <Plugs aria-hidden weight="fill" className="size-8" />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <h1 className="flex items-center gap-2 text-3xl font-bold text-heading">
                  {provider?.name ?? 'Connect Integration'}
                </h1>
                <HelpTip topic="Setting up an integration">
                  You choose the environment, the records it may access and the sync direction
                  before you connect, and review each choice in the steps that follow.
                </HelpTip>
              </div>
              <Badge tone={connection ? 'success' : 'neutral'} dot>
                {connection ? 'Connected' : 'Not Connected'}
              </Badge>
              {savedAt && !connection ? (
                <span data-testid="setup-draft-label">
                  <Badge tone="warning">Draft</Badge>
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-base text-text">
              {provider?.description ?? 'Provider details are unavailable.'}
            </p>
          </div>
        </div>
        {provider?.learnMoreUrl && /^https:\/\//i.test(provider.learnMoreUrl) ? (
          <a
            href={provider.learnMoreUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border px-4 py-2 text-sm font-medium text-link hover:bg-accent-soft"
          >
            Learn More <ArrowSquareOut weight="fill" className="size-4" />
          </a>
        ) : null}
      </Card>
      {!detail?.canManage && available ? (
        <Callout icon={ShieldCheck} title="Read-only access" surface="warning">
          Ask your firm's owner for permission to connect integrations.
        </Callout>
      ) : null}
      {provider?.comingSoon ? (
        <Callout icon={ShieldCheck} title="Connection unavailable" surface="warning">
          {provider.readiness
            ? `${notYetLabel(provider)}. ${nextStepLine(provider)}`
            : 'This provider is not available to connect yet.'}
        </Callout>
      ) : null}
      {params.get('result') === 'failed' ? (
        <Callout icon={ShieldCheck} title="Authorization did not finish" surface="warning">
          Your preferences are saved in this tab. Review them and try authorization again.
        </Callout>
      ) : null}
      {duplicate ? (
        <Callout
          icon={ShieldCheck}
          title="An existing connection needs to be managed"
          surface="info"
          action={
            <Link
              className="text-link"
              href={`/integrations/${detail?.connections.find((item) => item.environment === environment && item.status !== 'DISCONNECTED')?.id}`}
            >
              Manage connection
            </Link>
          }
        >
          This provider allows one connection per environment. Your existing connection is
          preserved.
        </Callout>
      ) : null}
      <div className="grid min-w-0 gap-4 lg:grid-cols-5">
        <nav aria-label="Connection setup steps" className="lg:col-span-1">
          <ol className="grid gap-1 sm:grid-cols-2 lg:grid-cols-1">
            {steps.map((item, index) => (
              <li key={item.id} className="relative">
                {index < steps.length - 1 ? (
                  <span
                    aria-hidden
                    className="absolute top-12 -bottom-1 left-7.5 hidden w-px bg-border lg:block"
                  />
                ) : null}
                <Link
                  href={stepHref(`${base}${item.suffix}`)}
                  aria-current={step === item.id ? 'step' : undefined}
                  className={`relative flex gap-3 rounded-control p-3 hover:bg-accent-soft ${step === item.id ? 'bg-accent-soft' : ''}`}
                >
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center rounded-full border font-semibold ${step === item.id ? 'border-action bg-action text-on-action' : 'border-border bg-surface text-heading'}`}
                  >
                    {index + 1}
                  </span>
                  <span>
                    <span className="block font-semibold text-heading">{item.label}</span>
                    <span className="text-sm text-muted">
                      {item.id === 'connect' && builtIn
                        ? 'Create the connection here'
                        : item.description}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <Card data-testid="setup-connect">
            <SectionTitle
              number={1}
              title={
                builtIn
                  ? `Set Up ${provider?.name ?? 'the Integration'}`
                  : `Connect Your ${provider?.name ?? 'Integration'} Account`
              }
              subtitle={connectCopy(provider)}
            />
            {provider ? <ProviderFacts provider={provider} /> : null}
            {provider?.provider === 'custom_api' ? <ApiAndWebhooksNote /> : null}
            <div className="grid gap-4 xl:grid-cols-5">
              <div className="flex min-w-0 flex-col gap-4 xl:col-span-3">
                {provider?.authMethod === 'API_KEY'
                  ? provider.credentialFields.map((field) => (
                      <Input
                        key={field.key}
                        label={field.label}
                        type="password"
                        autoComplete="off"
                        disabled={!editable}
                        value={credentials[field.key] ?? ''}
                        onChange={(e) =>
                          setCredentials({ ...credentials, [field.key]: e.target.value })
                        }
                      />
                    ))
                  : null}
                <Button disabled={blocked} onClick={review}>
                  <LockKey weight="fill" className="size-5" />
                  {busy
                    ? 'Connecting…'
                    : provider?.authMethod === 'OAUTH2'
                      ? `Sign in with ${provider.name}`
                      : provider?.authMethod === 'PROVIDER_LINK'
                        ? 'Authorize with provider'
                        : 'Connect integration'}
                </Button>
                <div className="flex gap-3 rounded-control bg-folder-surface p-4">
                  <LockKey
                    aria-hidden
                    weight="fill"
                    className="mt-0.5 size-6 shrink-0 text-heading"
                  />
                  {/* I-R2-07: a built-in setup has no outside account to authorize. */}
                  {builtIn ? (
                    <div>
                      <h3 className="font-semibold text-heading">Built into Firmivra</h3>
                      <p className="text-sm text-text">
                        There is no outside account to sign in to, and no password or key is asked
                        for here.
                      </p>
                    </div>
                  ) : (
                    <div>
                      <h3 className="font-semibold text-heading">Secure Authorization</h3>
                      <p className="text-sm text-text">
                        Authorization is handled securely by your provider. Your provider password
                        is never collected here.
                      </p>
                    </div>
                  )}
                </div>
              </div>
              <div className="rounded-control bg-folder-surface p-4 xl:col-span-2">
                <h3 className="mb-3 font-semibold text-heading">What this integration includes:</h3>
                <ul className="flex flex-col gap-3">
                  {provider?.entities.map((item) => (
                    <li key={item.key} className="flex gap-2 text-sm text-text">
                      <CheckCircle weight="fill" className="size-5 shrink-0 text-success" />
                      {item.description || item.label}
                    </li>
                  ))}
                  {provider?.options
                    .filter((option) => option.type === 'TOGGLE')
                    .map((option) => (
                      <li key={option.key} className="flex gap-2 text-sm text-text">
                        <CheckCircle weight="fill" className="size-5 shrink-0 text-success" />
                        {option.label}
                      </li>
                    ))}
                </ul>
                {!provider?.entities.length ? (
                  <p className="text-sm text-muted">No supported data has been listed.</p>
                ) : null}
              </div>
            </div>
          </Card>
          <Card data-testid="setup-configure">
            <SectionTitle
              number={2}
              title="Configure Sync Preferences"
              subtitle="Choose what you want to sync and how it should work."
            />
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,0.9fr)] [&_select]:text-sm">
              <div className="rounded-control border border-border p-3">
                <h3 className="mb-2 text-sm font-semibold text-heading">Data to Sync</h3>
                {provider?.entities.map((item) => (
                  <div
                    key={item.key}
                    className="grid grid-cols-[1.25rem_1.5rem_minmax(0,1fr)] items-start gap-2 py-1.5"
                  >
                    <Checkbox
                      label={item.label}
                      checked={selected.includes(item.key)}
                      disabled={!editable}
                      className="mt-0.5 min-h-0! [&>span]:sr-only"
                      onChange={(e) =>
                        patch({
                          entities: e.target.checked
                            ? [...selected, item.key]
                            : selected.filter((key) => key !== item.key),
                        })
                      }
                    />
                    <EntityIcon entity={item.key} />
                    <span aria-hidden className="min-w-0">
                      <span className="block text-sm font-medium text-heading">{item.label}</span>
                      <span className="block text-xs text-text">{item.description}</span>
                    </span>
                  </div>
                ))}
                {!provider?.entities.length ? (
                  <p className="text-sm text-muted">No sync objects available.</p>
                ) : null}
              </div>
              <div className="flex flex-col gap-3 rounded-control border border-border p-3 [&_div:has(>div>select)]:grid [&_div:has(>div>select)]:grid-cols-[6.5rem_minmax(0,1fr)] [&_div:has(>div>select)]:items-center [&_div:has(>div>select)]:gap-x-3 [&_div:has(>div>select)>label]:font-normal [&_div:has(>div>select)>p]:col-start-2">
                <h3 className="text-sm font-semibold text-heading">Sync Settings</h3>
                <Select
                  label="Sync Frequency"
                  disabled={!editable}
                  value={
                    settings.syncMode === 'MANUAL'
                      ? 'manual'
                      : String(settings.syncEveryMinutes ?? '')
                  }
                  options={[
                    { value: 'manual', label: 'Manual only' },
                    ...(provider?.frequencies.map((minutes) => ({
                      value: String(minutes),
                      label:
                        minutes < 60
                          ? `Every ${minutes} minutes`
                          : `Every ${minutes / 60} ${minutes === 60 ? 'hour' : 'hours'}`,
                    })) ?? []),
                  ]}
                  onChange={(e) =>
                    patch(
                      e.target.value === 'manual'
                        ? { syncMode: 'MANUAL', syncEveryMinutes: null }
                        : { syncMode: 'AUTO', syncEveryMinutes: Number(e.target.value) },
                    )
                  }
                />
                <Select
                  label="Sync Direction"
                  disabled={!editable}
                  value={settings.direction ?? ''}
                  options={[
                    { value: '', label: 'Choose a supported direction' },
                    ...directions.map((value) => ({ value, label: directionLabels[value] })),
                  ]}
                  onChange={(e) => {
                    const value = directions.find((direction) => direction === e.target.value);
                    if (value) patch({ direction: value });
                  }}
                />
                <p className="text-xs text-muted">
                  Supported:{' '}
                  {directions.map((item) => directionLabels[item]).join(', ') ||
                    'No compatible direction'}
                  .
                </p>
                {!directionValid && provider ? (
                  <p role="alert" className="text-sm text-danger">
                    Choose a direction supported by all selected data.
                  </p>
                ) : null}
                {provider?.options
                  .filter((option) => option.type === 'TOGGLE' || option.key === 'defaultCalendar')
                  .map((option) => (
                    <SetupOption
                      key={option.key}
                      option={option}
                      value={settings.options?.[option.key]}
                      disabled={!editable}
                      connected={!!connection}
                      onChange={(value) =>
                        patch({ options: { ...settings.options, [option.key]: value } })
                      }
                    />
                  ))}
              </div>
              <div className="flex flex-col gap-3 rounded-control border border-border p-3 [&_label:has(>input[type=checkbox])]:min-h-8 [&_label:has(>input[type=checkbox])]:text-sm">
                <h3 className="text-sm font-semibold text-heading">Account & Folder Options</h3>
                {provider?.options
                  .filter((option) => option.type !== 'TOGGLE' && option.key !== 'defaultCalendar')
                  .map((option) => (
                    <SetupOption
                      key={option.key}
                      option={option}
                      value={settings.options?.[option.key]}
                      disabled={!editable}
                      connected={!!connection}
                      onChange={(value) =>
                        patch({ options: { ...settings.options, [option.key]: value } })
                      }
                    />
                  ))}
                {!provider?.options.length ? (
                  <p className="text-sm text-muted">No additional options available.</p>
                ) : null}
              </div>
            </div>
          </Card>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card data-testid="setup-permissions">
              <SectionTitle
                number={3}
                title="Permissions"
                subtitle="Review the permissions requested for your enabled features."
                help={{
                  topic: 'Permissions step',
                  text: 'Only the permissions the ticked objects need are asked for. The provider shows the same list when you approve; turning an object off drops its permissions.',
                }}
              />
              <div className="rounded-control bg-folder-surface p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-heading">
                  <ShieldCheck aria-hidden weight="fill" className="size-5" />
                  Required Permissions
                </h3>
                <p className="mb-3 pl-7 text-sm text-text">
                  {firm.name} will request the following permissions:
                </p>
                <ul className="flex flex-col gap-2">
                  {permissions.map((item) => (
                    <li key={item.key} className="flex gap-2 text-sm text-text">
                      <CheckCircle weight="fill" className="size-4 shrink-0 text-success" />
                      {item.label}
                      {!item.required ? ' (optional)' : ''}
                    </li>
                  ))}
                </ul>
                {!permissions.length ? (
                  <p className="text-sm text-muted">
                    No permissions requested for the selected data.
                  </p>
                ) : null}
              </div>
            </Card>
            <Card data-testid="setup-complete">
              <SectionTitle
                number={4}
                title="Complete Setup"
                subtitle={completeCopy(provider)}
                help={{
                  topic: 'Complete setup',
                  text: 'Confirming saves your choices and, when ticked, runs a connection test that syncs no data. Change any choice later under Sync Settings.',
                }}
              />
              <Checkbox
                label="Run a connection test after connecting"
                disabled={!editable}
                checked={draft.testAfterConnect ?? true}
                onChange={(e) =>
                  setDraft({ ...draft, settings, environment, testAfterConnect: e.target.checked })
                }
              />
              <p className="mb-4 text-xs text-muted">
                Checks that the connection answers. No data is synced by the test.
              </p>
              {connection ? (
                <div className="mb-4 flex flex-col gap-3">
                  <p role="status" className="text-sm text-success">
                    Your account is connected
                    {connection.accountLabel ? `: ${connection.accountLabel}` : '.'}
                  </p>
                  <Button
                    variant="secondary"
                    disabled={!detail?.canManage || test.isPending}
                    onClick={() => test.mutate(connection.id)}
                  >
                    {test.isPending ? 'Testing…' : 'Run connection test'}
                  </Button>
                  {test.isSuccess ? (
                    <p role="status" className="text-sm text-text">
                      Connection test: {test.data.summary}
                    </p>
                  ) : null}
                  <Link className="text-sm text-link" href={`/integrations/${connection.id}`}>
                    Manage Integration →
                  </Link>
                </div>
              ) : (
                <p className="mb-4 text-sm text-muted">
                  {builtIn
                    ? 'Create the connection to complete setup.'
                    : 'Authorize your account to complete setup.'}
                </p>
              )}
              {localError || connect.isError || test.isError ? (
                <p role="alert" className="mb-4 text-sm text-danger">
                  {localError ||
                    errorMessage(connect.error ?? test.error, {
                      NOT_SUPPORTED:
                        'These settings are not supported. Review your choices and retry.',
                      CREDENTIALS_REJECTED:
                        'Your provider could not accept those credentials. Check them and retry.',
                      ALREADY_CONNECTED:
                        'This integration is already connected. Refresh and manage the existing connection.',
                      COMING_SOON: 'This provider is not available to connect yet.',
                    })}
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <Button
                  variant="secondary"
                  data-testid="setup-cancel"
                  onClick={() => {
                    cancelSetupDraft(draftKey);
                    setLocalError('');
                    connect.reset();
                    router.push(from ?? '/integrations/marketplace');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="outline"
                  className="sm:col-span-2"
                  data-testid="setup-save-draft"
                  disabled={!editable}
                  onClick={() => {
                    saveSetupDraft(draftKey);
                    router.push(from ?? '/integrations/marketplace');
                  }}
                >
                  Save as Draft
                </Button>
                <Button disabled={blocked || !directionValid} onClick={review}>
                  {busy ? 'Connecting…' : 'Connect & Continue'}
                  <ArrowRight weight="fill" className="size-4" />
                </Button>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
function SectionTitle({
  number,
  title,
  subtitle,
  help,
}: {
  number: number;
  title: string;
  subtitle: string;
  /** I-UA01: a Help icon that says what the step needs and does. */
  help?: { topic: string; text: string };
}) {
  return (
    <div className="mb-4 flex gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-action font-semibold text-on-action">
        {number}
      </span>
      <div>
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-bold text-heading">{title}</h2>
          {help ? <HelpTip topic={help.topic}>{help.text}</HelpTip> : null}
        </div>
        <p className="text-sm text-text">{subtitle}</p>
      </div>
    </div>
  );
}

type ProviderDefinition = NonNullable<Parameters<typeof connectCopy>[0]>;

/** IN-Y11: what connecting does, in this provider's own terms (no generic redirect wording). */
function connectCopy(
  p:
    | {
        provider: string;
        name: string;
        authMethod: string;
        environments: string[];
        directions: string[];
        frequencies: number[];
        entities: { directions: string[] }[];
      }
    | undefined,
): string {
  if (!p) return 'Connect this integration to your firm.';
  if (p.provider === 'website_forms')
    return 'Built in: nothing to connect. Every published intake form has a share link and a website button for your site; open Intake Forms and choose Share & Publish on a form.';
  if (p.provider === 'custom_api')
    return 'Built in: for your own systems. Connecting creates the connection here; its endpoint, events and secret are set on the API & Webhooks setup, not on this page.';
  switch (p.authMethod) {
    case 'OAUTH2':
      return `You sign in to ${p.name} on its own page and approve access, then come back here.`;
    case 'API_KEY':
      return `Enter the key ${p.name} gives you. It is stored encrypted and never shown again.`;
    case 'PROVIDER_LINK':
      return `${p.name} opens its own page to approve the link, then you come back here.`;
    default:
      return `Connecting turns ${p.name} on for your firm; nothing goes outside Firmivra.`;
  }
}

/**
 * I-R2-07: what completing setup really does. Connecting saves the choices and, when asked, runs a
 * connection test (no data); the first sync runs only from Run First Sync (R05).
 */
function completeCopy(p: { provider: string; authMethod: string } | undefined): string {
  if (p?.provider === 'custom_api')
    return 'Connecting saves your choices. Events are not sent yet: only Send Test Event on the API & Webhooks setup sends anything to your endpoint.';
  const saved =
    p?.authMethod === 'NONE'
      ? 'Connecting saves your choices'
      : 'After you authorize, Firmivra saves your choices';
  // Integrations Review 3 (R05): connecting moves no data; the first sync is started on purpose.
  return `${saved} and can run a connection test. No data moves until you review and start the first sync with Run First Sync; any schedule starts after it.`;
}

const API_FACTS: readonly (readonly [string, string])[] = [
  ['Endpoint', 'Your own HTTPS address. For now it receives the test event only.'],
  [
    'Events',
    'The Firmivra events you choose. Not active yet: your choice is saved, but they are not sent.',
  ],
  [
    'Signing secret',
    'Firmivra signs each event so your system can check it came from Firmivra. It is shown once, when it is made.',
  ],
  ['First send', 'Nothing is sent until you choose Send Test Event on the setup.'],
];

/** I-R2-07: what API & Webhooks needs, before anything is created. */
function ApiAndWebhooksNote() {
  return (
    <div data-testid="api-webhooks-note" className="mb-4 rounded-control bg-subtle p-4 text-sm">
      <h3 className="mb-2 font-semibold text-heading">How API &amp; Webhooks works</h3>
      <dl className="grid gap-2">
        {API_FACTS.map(([term, text]) => (
          <div key={term}>
            <dt className="font-medium text-heading">{term}</dt>
            <dd className="text-text">{text}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-muted">
        Create the connection here, then set these on its API &amp; Webhooks setup.
      </p>
    </div>
  );
}

const SIGN_IN: Record<string, string> = {
  OAUTH2: "The provider's sign-in page",
  API_KEY: 'An API key from the provider',
  PROVIDER_LINK: "The provider's own link",
  NONE: 'Built in (no outside account)',
};
const DIRECTION: Record<string, string> = {
  IMPORT: 'Into Firmivra',
  EXPORT: 'Out of Firmivra',
  TWO_WAY: 'Both ways',
};
const every = (minutes: number) =>
  minutes >= 1_440 ? 'Daily' : minutes >= 60 ? `Every ${minutes / 60} h` : `Every ${minutes} min`;

/** IN-Y12: the registry's facts, read-only, before anything is connected. */
function ProviderFacts({ provider }: { provider: ProviderDefinition }) {
  const served = provider.directions.filter((d) =>
    provider.entities.some((e) => e.directions.includes(d)),
  );
  const facts: [string, string][] = [
    ['Sign-in', SIGN_IN[provider.authMethod] ?? provider.authMethod],
    [
      'Sync direction',
      // I-R2-07: only the ways some object really syncs.
      served.length ? served.map((d) => DIRECTION[d] ?? d).join(', ') : 'No sync',
    ],
    [
      'How often',
      provider.frequencies.length ? provider.frequencies.map(every).join(', ') : 'On demand',
    ],
    [
      'Test environment',
      provider.environments.includes('TEST') ? 'Available (Test Mode)' : 'Not offered',
    ],
  ];
  return (
    <dl
      data-testid="provider-facts"
      className="mb-4 grid gap-x-6 gap-y-2 rounded-control bg-subtle p-4 text-sm sm:grid-cols-2"
    >
      {facts.map(([term, value]) => (
        <div key={term} className="flex min-w-0 flex-col">
          <dt className="text-xs font-semibold text-muted">{term}</dt>
          <dd className="text-heading">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
