'use client';

import type {
  PayrollClientWorkspace,
  PayrollSyncProblem,
  PayrollSyncResult,
} from '@firmivra/types';
import { Badge, Button, Callout, Modal } from '@firmivra/ui';
import {
  ArrowsClockwise,
  Buildings,
  CheckCircle,
  Clock,
  FileText,
  Info,
  LinkBreak,
  Plugs,
  Spinner,
  UserCircle,
  Warning,
  WarningCircle,
} from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { OriginLink } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import {
  CardHead,
  PAYROLL_ERRORS,
  PAYROLL_KEY,
  card,
  linkBtn,
  outlined,
  periodText,
  quiet,
  stamp,
  subtle,
  syncBlockedReason,
} from './payroll-shared';
import { ProviderCompare } from './provider-compare';

type Notice = (text: string, tone: 'success' | 'error') => void;
type LastSync = NonNullable<PayrollSyncResult['lastSync']>;

const STATUS = {
  QUEUED: { label: 'Waiting to start', tone: 'info', icon: Clock },
  RUNNING: { label: 'Syncing now', tone: 'info', icon: Spinner },
  SUCCEEDED: { label: 'Completed', tone: 'success', icon: CheckCircle },
  PARTIAL: { label: 'Completed with open records', tone: 'warning', icon: WarningCircle },
  FAILED: { label: 'Failed', tone: 'danger', icon: Warning },
} as const;
const going = (s: LastSync | null | undefined) => s?.status === 'QUEUED' || s?.status === 'RUNNING';

/** What the last payroll sync brought; followed while it runs, then the client is read again. */
function useSyncResult(id: string) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...PAYROLL_KEY, 'sync-result', id],
    queryFn: () => api.payroll.syncResult(id),
    refetchInterval: ({ state }) => (going(state.data?.lastSync) ? 3_000 : false),
  });
  const running = going(query.data?.lastSync);
  const wasRunningRef = useRef(false);
  useEffect(() => {
    if (wasRunningRef.current && !running) void client.invalidateQueries({ queryKey: PAYROLL_KEY });
    wasRunningRef.current = running;
  }, [running, client]);
  return query;
}

const useManager = () => {
  const { role } = useFirm();
  return role === 'OWNER' || role === 'ADMIN';
};

/** Overview: one line that says what the last sync left open, and the way to it. */
export function SyncAttention({ id, onOpen }: { id: string; onOpen: () => void }) {
  const { data } = useSyncResult(id);
  const last = data?.lastSync;
  const open = last?.status === 'PARTIAL' ? last.failed : 0;
  return (
    <button
      type="button"
      className={`${linkBtn} w-fit text-left whitespace-normal`}
      onClick={onOpen}
      data-testid="sync-attention"
    >
      {open > 0 || last?.status === 'FAILED' ? (
        <WarningCircle aria-hidden weight="fill" className="size-4 shrink-0 text-warning" />
      ) : null}
      {open > 0
        ? `${open} ${open === 1 ? 'record needs' : 'records need'} attention`
        : last?.status === 'FAILED'
          ? 'The last sync failed: see why'
          : 'View sync results'}
    </button>
  );
}

/**
 * Payroll Review 3 F01/B03 and F09/B02/B03, the client's Provider Sync tab: what the last sync
 * brought and could not place, the comparison with the provider, and what never comes from it.
 */
export function ProviderSyncTab({ w, notice }: { w: PayrollClientWorkspace; notice: Notice }) {
  const provider = w.provider;
  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="tab-sync">
      {provider?.connectionId ? (
        <Connected w={w} provider={provider} connectionId={provider.connectionId} notice={notice} />
      ) : (
        <section className={card} aria-label="Last Sync" data-testid="last-sync">
          <CardHead icon={ArrowsClockwise} title="Last Sync" />
          <State
            icon={Plugs}
            title={provider ? `${provider.label} is not connected` : 'No payroll provider yet'}
            action={<ToIntegrations />}
          >
            {provider
              ? `Nothing can be synced or compared until ${provider.label} is connected in Integrations.`
              : 'Choose this client’s payroll provider in Settings, then connect it in Integrations.'}
          </State>
        </section>
      )}
      {provider?.key === 'quickbooks_payroll' ? <QuickBooksLimits name={provider.label} /> : null}
    </div>
  );
}

function State({
  icon: Glyph,
  title,
  children,
  action,
}: {
  icon: typeof Plugs;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      className="flex flex-col items-center gap-2 rounded-lg bg-canvas p-6 text-center"
      data-testid="sync-state"
    >
      <Glyph aria-hidden weight="fill" className="size-8 text-muted" />
      <h3 className="font-semibold text-heading">{title}</h3>
      <p className="max-w-prose text-sm text-text">{children}</p>
      {action}
    </div>
  );
}

/** The way to Integrations for those who manage it; anyone else is told who can. */
function ToIntegrations({ connectionId }: { connectionId?: string }) {
  if (!useManager()) {
    return <p className="text-xs text-muted">An Owner or Admin manages this in Integrations.</p>;
  }
  return (
    <OriginLink
      href={connectionId ? `/integrations/${connectionId}` : '/integrations'}
      className={outlined}
    >
      <Plugs aria-hidden weight="fill" className="size-4" /> Open Integrations
    </OriginLink>
  );
}

function Connected({
  w,
  provider,
  connectionId,
  notice,
}: {
  w: PayrollClientWorkspace;
  provider: NonNullable<PayrollClientWorkspace['provider']>;
  connectionId: string;
  notice: Notice;
}) {
  const query = useSyncResult(w.id);
  const blocked =
    syncBlockedReason(provider) ??
    (w.status === 'ON_HOLD' ? 'This payroll service is on hold, so it is not synced.' : null);
  const sync = useApiMutation(() => api.payroll.sync(w.id), { invalidate: [...PAYROLL_KEY] });
  const start = () =>
    sync.mutate(undefined, {
      onSuccess: () => notice(`Sync started with ${provider.label}.`, 'success'),
      onError: (e) => notice(errorMessage(e, PAYROLL_ERRORS), 'error'),
    });
  const data = query.data;
  const last = data?.lastSync ?? null;
  const syncButton = (label: string) => (
    <Button
      onClick={start}
      disabled={!!blocked || sync.isPending || going(last)}
      data-testid="sync-again"
    >
      <ArrowsClockwise aria-hidden weight="bold" className="size-4" />
      {sync.isPending ? 'Starting sync…' : going(last) ? 'Sync running…' : label}
    </Button>
  );
  return (
    <>
      <section className={card} aria-label="Last Sync" data-testid="last-sync">
        <CardHead
          icon={ArrowsClockwise}
          title="Last Sync"
          aside={last ? syncButton(last.status === 'FAILED' ? 'Try Again' : 'Sync Again') : null}
        />
        {blocked ? (
          <p className="mb-3 text-sm text-text" data-testid="sync-tab-blocked">
            {blocked}
          </p>
        ) : null}
        {query.isPending ? (
          <p className={quiet} role="status">
            Loading the last sync…
          </p>
        ) : !data ? (
          <State
            icon={WarningCircle}
            title="The last sync could not be loaded"
            action={
              <Button variant="secondary" onClick={() => void query.refetch()}>
                Try Again
              </Button>
            }
          >
            {errorMessage(query.error, PAYROLL_ERRORS)}
          </State>
        ) : data.linkedToAnother ? (
          <State
            icon={LinkBreak}
            title="The connected company belongs to another client"
            action={<ToIntegrations />}
          >
            One {provider.label} connection is one company, and this one already belongs to another
            payroll client of your firm. Its workers and pay are never shown here. To sync{' '}
            {w.client.displayName}, connect its own company in Integrations.
          </State>
        ) : !data.linked ? (
          blocked ? null : (
            <State
              icon={Buildings}
              title={`No company is linked to ${w.client.displayName} yet`}
              action={syncButton('Link Company and Sync')}
            >
              The first sync links the connected {provider.label} company to this client, and only
              this client. Check in Integrations that it is {w.client.displayName}’s company before
              you start.
            </State>
          )
        ) : !last ? (
          <State icon={Clock} title="Nothing has been synced yet" action={syncButton('Sync Now')}>
            The connected {provider.label} company is linked to this client. Its workers and
            completed payrolls arrive with the first sync.
          </State>
        ) : (
          <Result
            key={last.runId}
            id={w.id}
            last={last}
            problems={data.problems}
            provider={provider.label}
            connectionId={connectionId}
            notice={notice}
          />
        )}
      </section>
      {provider.syncable && data && !data.linkedToAnother ? (
        <ProviderCompare id={w.id} provider={provider.label} />
      ) : null}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg bg-canvas p-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 text-sm font-semibold text-heading">{children}</dd>
    </div>
  );
}

function Result({
  id,
  last,
  problems,
  provider,
  connectionId,
  notice,
}: {
  id: string;
  last: LastSync;
  problems: PayrollSyncProblem[];
  provider: string;
  connectionId: string;
  notice: Notice;
}) {
  const [matching, setMatching] = useState<PayrollSyncProblem | null>(null);
  // Matched since this sync: it stays on the sync's list until the next one takes it in.
  const [matched, setMatched] = useState<ReadonlySet<string>>(() => new Set());
  const running = going(last);
  const look = STATUS[last.status];
  // Workers first: a payroll waits for the workers it pays.
  const ordered = [...problems].sort((a, b) => Number(a.kind === 'RUN') - Number(b.kind === 'RUN'));
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" data-testid="sync-facts">
        <Fact label="Status">
          <span role="status" data-testid="sync-status">
            <Badge tone={look.tone} icon={look.icon}>
              {look.label}
            </Badge>
          </span>
        </Fact>
        <Fact label={running ? 'Asked for' : last.status === 'FAILED' ? 'Tried' : 'Synced'}>
          {stamp(last.at)}
        </Fact>
        <Fact label="Started">
          {last.manual ? 'By hand, by your team' : 'Automatically, on the schedule'}
        </Fact>
        <Fact label="Records read">{running ? 'Not known yet' : last.records}</Fact>
        <Fact label="Could not be placed">{running ? 'Not known yet' : last.failed}</Fact>
      </dl>
      {last.status === 'FAILED' ? (
        <div role="alert" data-testid="sync-failed">
          <Callout
            size="compact"
            icon={Warning}
            surface="warning"
            tone="red"
            title={last.message ?? 'The sync failed'}
          >
            <span>
              {provider} was not fully read, so anything new there may be missing here. Try again.
              If it fails again, the connection needs a look in Integrations.
            </span>
            <span className="mt-1">
              <ToIntegrations connectionId={connectionId} />
            </span>
          </Callout>
        </div>
      ) : null}
      {running ? (
        <p className={quiet}>
          {provider} is being read. This page updates by itself when the sync finishes.
        </p>
      ) : ordered.length ? (
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-heading">Needs Your Attention</h3>
          <p className="mb-3 text-sm text-text">
            Everything else from this sync is saved. These records were left out, and nothing in
            Firmivra was overwritten.
            {last.failed > ordered.length
              ? ` Showing the first ${ordered.length} of ${last.failed}.`
              : ''}
          </p>
          {matched.size ? (
            <p
              role="status"
              className="mb-3 rounded-lg bg-success-soft p-3 text-sm text-success"
              data-testid="matched-note"
            >
              {matched.size === 1 ? '1 worker is' : `${matched.size} workers are`} matched. Sync
              again to bring in their details and the payrolls that waited for them.
            </p>
          ) : null}
          <ul className="flex flex-col gap-3" data-testid="sync-problems">
            {ordered.map((p) => (
              <Problem
                key={`${p.kind}-${p.providerId}`}
                p={p}
                provider={provider}
                matched={matched.has(p.providerId)}
                onMatch={() => setMatching(p)}
              />
            ))}
          </ul>
        </div>
      ) : last.status === 'PARTIAL' ? (
        <p className={quiet}>
          Some records could not be placed. Sync again to see what is still open.
        </p>
      ) : last.status === 'SUCCEEDED' ? (
        <p className={quiet} data-testid="sync-clean">
          {last.records === 0
            ? `${provider} had nothing new for this client.`
            : 'Every record was placed. Nothing needs your attention.'}
        </p>
      ) : null}
      {matching?.worker ? (
        <MatchDialog
          id={id}
          worker={matching.worker}
          providerId={matching.providerId}
          provider={provider}
          onClose={() => setMatching(null)}
          onDone={(name) => {
            setMatched((had) => new Set(had).add(matching.providerId));
            setMatching(null);
            notice(`${name} is matched with ${provider}.`, 'success');
          }}
        />
      ) : null}
    </div>
  );
}

function Problem({
  p,
  provider,
  matched,
  onMatch,
}: {
  p: PayrollSyncProblem;
  provider: string;
  matched: boolean;
  onMatch: () => void;
}) {
  const worker = p.kind === 'WORKER';
  const Glyph = worker ? UserCircle : FileText;
  const name = worker
    ? (p.worker?.displayName ?? 'Worker not in Firmivra')
    : p.run
      ? `Payroll for ${periodText(p.run.periodStart, p.run.periodEnd)}`
      : 'Payroll not in Firmivra';
  return (
    <li
      className="flex flex-wrap items-start gap-3 rounded-lg border border-divider p-3"
      data-testid="sync-problem"
    >
      <Glyph
        aria-hidden
        weight="fill"
        className={`size-6 shrink-0 ${matched ? 'text-success' : 'text-warning'}`}
      />
      <div className="min-w-0 flex-1 basis-60 text-sm">
        <p className="font-semibold text-heading">{name}</p>
        <p className="text-xs wrap-anywhere text-muted">
          {provider} {worker ? 'worker' : 'payroll'} ID {p.providerId}
        </p>
        <p className="mt-1 text-text">{p.message}</p>
      </div>
      {matched ? (
        <Badge tone="success" icon={CheckCircle}>
          Matched
        </Badge>
      ) : worker && p.canMatch && p.worker ? (
        <button
          type="button"
          className={outlined}
          onClick={onMatch}
          aria-label={`Match Worker ${p.worker.displayName}`}
        >
          Match Worker
        </button>
      ) : p.run ? (
        <Link
          href={`/payroll/runs/${p.run.id}`}
          className={subtle}
          aria-label={`Open run ${periodText(p.run.periodStart, p.run.periodEnd)}`}
        >
          Open Run
        </Link>
      ) : null}
    </li>
  );
}

/** Match Worker, after saying who is matched with whom and what the next sync changes. */
function MatchDialog({
  id,
  worker,
  providerId,
  provider,
  onClose,
  onDone,
}: {
  id: string;
  worker: { id: string; displayName: string };
  providerId: string;
  provider: string;
  onClose: () => void;
  onDone: (name: string) => void;
}) {
  const match = useApiMutation(() => api.payroll.matchWorker(id, worker.id, { providerId }), {
    invalidate: [...PAYROLL_KEY],
  });
  return (
    <Modal
      open
      title="Match Worker"
      subtitle={`${worker.displayName} and ${provider} worker ID ${providerId}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={match.isPending}>
            Cancel
          </Button>
          <Button
            data-testid="confirm-match"
            disabled={match.isPending}
            onClick={() => match.mutate(undefined, { onSuccess: () => onDone(worker.displayName) })}
          >
            {match.isPending ? 'Matching…' : 'Yes, Same Person'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm text-text" data-testid="match-dialog">
        <p>
          Two people can share a name. Open worker ID{' '}
          <span className="font-semibold wrap-anywhere text-heading">{providerId}</span> in{' '}
          {provider} and check that it is the same person before you confirm.
        </p>
        <ul className="list-disc pl-5">
          <li>
            From the next sync, their name, status, job title and start date come from {provider}{' '}
            and replace what is here.
          </li>
          <li>Their worker type, pay rate, department and location stay as your team set them.</li>
          <li>Nothing changes in {provider}.</li>
        </ul>
        {match.isError ? (
          <p role="alert" className="text-danger">
            {errorMessage(match.error, {
              ...PAYROLL_ERRORS,
              DUPLICATE: `Another worker is already matched with this ${provider} worker.`,
            })}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** What QuickBooks Payroll does not share, said where staff would look for it. */
export const QUICKBOOKS_LIMIT = {
  contractors:
    'QuickBooks Payroll does not share contractors with Firmivra. Add them here yourself.',
  filings: 'QuickBooks Payroll does not share tax filings with Firmivra. Check them in QuickBooks.',
  yearEnd:
    'QuickBooks Payroll does not share W-2, W-3 or 1099 forms with Firmivra. Download them in QuickBooks and add them with Add Report. To check the year’s totals, use Compare with Provider on the Provider Sync tab.',
} as const;

export function ProviderLimitNote({
  provider,
  about,
}: {
  provider: string | undefined;
  about: keyof typeof QUICKBOOKS_LIMIT;
}) {
  if (provider !== 'quickbooks_payroll') return null;
  return (
    <div className="mb-3" data-testid="provider-limit">
      <Callout size="compact" icon={Info} surface="plain">
        <span>{QUICKBOOKS_LIMIT[about]}</span>
      </Callout>
    </div>
  );
}

function QuickBooksLimits({ name }: { name: string }) {
  const rows = [
    ['Contractors', 'Add them on the Employees tab.'],
    ['Tax forms (W-2, W-3, 1099)', 'Download them in QuickBooks and add them on the Reports tab.'],
    ['Tax filings and payments', 'Check them in QuickBooks.'],
    ['Onboarding progress', 'QuickBooks shows how far a new hire is. Firmivra does not guess it.'],
    ['Pay rates and departments', 'They stay as your team enters them on the Employees tab.'],
  ] as const;
  return (
    <section className={card} aria-label={`Not shared by ${name}`} data-testid="provider-limits">
      <CardHead icon={Info} title={`What Does Not Come from ${name}`} />
      <p className="mb-3 text-sm text-text">
        Firmivra reads this company’s employees and its approved payrolls. It never runs payroll or
        changes anything in QuickBooks. These stay in QuickBooks or with your team:
      </p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        {rows.map(([what, where]) => (
          <div key={what} className="rounded-lg bg-canvas p-3">
            <dt className="font-semibold text-heading">{what}</dt>
            <dd className="mt-1 text-text">{where}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
