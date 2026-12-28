'use client';

import type { IntegrationClientCompany, IntegrationConnectionDetail } from '@firmivra/types';
import { Badge, Card } from '@firmivra/ui';
import Link from 'next/link';
import { api } from '../../../../../../lib/api';
import { describeConnection } from '../../../../../../lib/connection-state';
import { useApiQuery } from '../../../../../../lib/query';
import { CardTitle, EmptyLine } from './manage-integration-shared';
import { integrationError, Notice } from './manage-shell';

/**
 * Integrations Review 3 (R06, P13): the companies an accounting provider is connected to. The
 * firm's own company is its connection here (one per environment); each client company is that
 * client's own connection, made and synced from the client's Bookkeeping, listed read-only with
 * the client's Bookkeeping to open. A sync updates its own company only.
 */
export function CompaniesPanel({ detail }: { detail: IntegrationConnectionDetail }) {
  const provider = detail.provider;
  const query = useApiQuery(['integrations', 'companies', provider.provider], () =>
    api.integrations.companies(provider.provider),
  );
  const data = query.data;
  const connected = !!data?.firm.some((c) => c.id === detail.id);
  return (
    <Card data-testid="provider-companies" className="p-5!">
      <CardTitle
        help={{
          topic: 'Companies',
          text: `The firm's own ${provider.name} company is this connection. Each client company is that client's own connection, made from the client's Bookkeeping. A sync updates only its own company: the firm's syncs never write into a client's books, and one client's never into another's.`,
        }}
      >
        Companies
      </CardTitle>
      {query.isError ? (
        <Notice tone="error" onRetry={() => void query.refetch()}>
          {integrationError(query.error)}
        </Notice>
      ) : !data ? (
        <EmptyLine>The companies show when they load.</EmptyLine>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <section aria-labelledby="firm-company-heading" className="min-w-0">
            <h3 id="firm-company-heading" className="font-semibold text-heading">
              Firm&apos;s own company
            </h3>
            {data.firm.length ? (
              <ul className="mt-2 divide-y divide-divider" data-testid="firm-companies">
                {data.firm.map((c) => (
                  <li key={c.id} className="py-2 text-sm">
                    <span className="block font-medium break-words text-heading">
                      {c.accountLabel ?? 'Company name not provided'}
                    </span>
                    <span className="block text-muted">
                      {c.environment === 'TEST' ? 'Test / Sandbox' : 'Live (Production)'}
                      {c.id === detail.id ? ' · This connection' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {connected ? (
              <p className="mt-2 text-sm text-text">
                Sync Now on this page updates the firm&apos;s own books only.
              </p>
            ) : (
              <EmptyLine>
                {`The firm's own company is not connected here, so its books do not sync. Connect ${provider.name} again from the Integrations page.`}
              </EmptyLine>
            )}
          </section>
          <section aria-labelledby="client-companies-heading" className="min-w-0">
            <h3 id="client-companies-heading" className="font-semibold text-heading">
              Client companies{data.canViewClients ? ` (${data.clientTotal})` : ''}
            </h3>
            {!data.canViewClients ? (
              <EmptyLine>
                Client companies are part of Bookkeeping, which you can&apos;t view. Ask an Owner or
                Admin for Bookkeeping access to see them.
              </EmptyLine>
            ) : data.clients.length === 0 ? (
              <EmptyLine>
                No client company is connected. A client connects its own company from that
                client&apos;s Bookkeeping.
              </EmptyLine>
            ) : (
              <ul className="mt-2 divide-y divide-divider" data-testid="client-companies">
                {data.clients.map((c) => (
                  <ClientCompany key={c.id} company={c} providerName={provider.name} />
                ))}
              </ul>
            )}
            {data.clientTotal > data.clients.length ? (
              <p className="mt-2 text-sm text-muted">
                Showing the first {data.clients.length} of {data.clientTotal}, A to Z by client.
              </p>
            ) : null}
            <p className="mt-2 text-sm text-text">
              Each client company syncs only into its own client&apos;s books, from that
              client&apos;s Bookkeeping.
            </p>
          </section>
        </div>
      )}
    </Card>
  );
}

function ClientCompany({
  company,
  providerName,
}: {
  company: IntegrationClientCompany;
  providerName: string;
}) {
  const state = describeConnection({
    provider: providerName,
    status: company.status,
    lastSuccessAt: company.lastSuccessfulSyncAt,
    lastAttemptAt: company.lastSyncAt,
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <span className="min-w-0">
        {company.bookkeepingClientId ? (
          <Link
            href={`/bookkeeping/clients/${company.bookkeepingClientId}`}
            className="block font-medium break-words text-action hover:underline"
          >
            {company.client.name}
            <span className="sr-only"> (open Bookkeeping)</span>
          </Link>
        ) : (
          <span className="block font-medium break-words text-heading">{company.client.name}</span>
        )}
        <span className="block break-words text-muted">
          {[company.companyName, company.companyIdMasked].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone={state.tone}>{state.label}</Badge>
        <span className="text-xs text-muted">{state.sync.label}</span>
      </span>
    </li>
  );
}
