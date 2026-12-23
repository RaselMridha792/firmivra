'use client';

import { Radio } from '@firmivra/ui';
import Link from 'next/link';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import {
  LEGAL_AGREEMENTS_HREF,
  serviceAgreementState,
  serviceAgreementWarning,
} from './service-agreement-state';

/**
 * Add / Edit Service > Client Agreement (Appointments Review 4, R10): clients sign the agreements
 * that apply when they submit this service's intake (the default), or the firm turns the
 * requirement off. Agreements are uploaded or written in Settings > Legal; this lists the ones
 * that apply and warns when signing is on with none published.
 */
export function ServiceAgreementSection({
  serviceId,
  off,
  onChange,
  disabled = false,
}: {
  serviceId: string | null;
  off: boolean;
  onChange: (off: boolean) => void;
  disabled?: boolean;
}) {
  const agreements = useApiQuery(['services-pricing', 'agreements'], () => api.agreements.list());
  const settings = useApiQuery(['services-pricing', 'intake-settings'], () =>
    api.intakeForms.settings(),
  );
  const state = serviceAgreementState({
    off,
    firmRequires: settings.data?.general.requireSignature ?? true,
    agreements: agreements.data?.items ?? [],
    serviceId,
  });
  const warning = agreements.data ? serviceAgreementWarning(state) : null;
  return (
    <div className="space-y-3" data-testid="service-agreement">
      <fieldset className="space-y-1 border-0 p-0" disabled={disabled}>
        <legend className="mb-1 text-sm font-medium text-text">
          When clients submit this service&apos;s intake
        </legend>
        <Radio
          name="agreementOff"
          label="Clients sign an agreement when they submit this service's intake"
          checked={!off}
          onChange={() => onChange(false)}
          data-testid="service-agreement-on"
        />
        <Radio
          name="agreementOff"
          label="Off: clients submit this service's intake without signing"
          checked={off}
          onChange={() => onChange(true)}
          data-testid="service-agreement-off"
        />
      </fieldset>
      {state.kind === 'off' ? (
        <p className="text-sm text-muted" data-testid="service-agreement-off-note">
          Clients submit this service&apos;s intake without signing.
        </p>
      ) : (
        <div className="space-y-2">
          {agreements.isPending ? (
            <p className="text-sm text-muted">Loading agreements…</p>
          ) : agreements.isError ? (
            <p className="text-sm text-muted" data-testid="service-agreement-unavailable">
              The agreements couldn&apos;t be loaded. Owners and Admins manage them in Settings &gt;
              Legal.
            </p>
          ) : state.kind === 'signed' ? (
            <div data-testid="service-agreement-list">
              <p className="text-sm text-text">Clients sign:</p>
              <ul className="list-disc space-y-1 pl-5 text-sm text-text">
                {state.agreements.map((a) => (
                  <li key={a.id}>
                    {a.current!.title} (version {a.current!.version})
                    <span className="text-muted">
                      {a.scope === 'ALL_INTAKES' ? ' · firm-wide' : ' · this service'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {warning ? (
            <p
              role="alert"
              className="rounded-lg border border-warning bg-warning-soft p-3 text-sm text-text"
              data-testid="service-agreement-warning"
            >
              {warning}
            </p>
          ) : null}
          <Link
            href={LEGAL_AGREEMENTS_HREF}
            className="inline-block text-sm font-medium text-link hover:underline"
            data-testid="service-agreement-legal-link"
          >
            Upload or write an agreement
          </Link>
        </div>
      )}
    </div>
  );
}
