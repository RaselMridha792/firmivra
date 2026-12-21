'use client';

import type { BookkeepingClientWorkspace } from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import { CheckCircle, Signature, WarningCircle } from '@phosphor-icons/react';
import { OriginLink } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { BK_KEY, card, dayText, linkBtn, quiet, useFirmDateTime } from './bookkeeping-shared';
import { SIGNED_VIA, deliverySteps, signatureState } from './service-agreement';
import { TERMS_STATUS } from './terms-parts';

/**
 * Bookkeeping Review 3 (Flow-N5/N6): the client's service agreement on the workspace. Bookkeeping
 * does not build it: the agreements come from Services & Pricing (this service's, then the
 * firm-wide one) with the client's signature, and the delivery follows the Terms' agreement
 * (prepared, sent, viewed, signed). The Terms' Engagement Documents tab is where it changes.
 */
export function ServiceAgreementCard({ w }: { w: BookkeepingClientWorkspace }) {
  const firmTime = useFirmDateTime();
  const q = useApiQuery([...BK_KEY, 'client', w.id, 'agreement'], () =>
    api.bookkeepingTerms.agreement(w.id),
  );
  const documentsHref = `/bookkeeping/clients/${w.id}/terms?tab=documents`;
  const data = q.data;
  const delivery = data?.delivery ? deliverySteps(data.delivery) : undefined;

  return (
    <section className={card} aria-label="Service agreement" data-testid="service-agreement">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-lg font-bold text-heading">
          <Signature aria-hidden weight="fill" className="size-5 text-action" /> Service Agreement
        </h2>
        <OriginLink href={documentsHref} className={linkBtn}>
          Engagement Documents
        </OriginLink>
      </div>
      {q.isError ? (
        <p role="alert" className={quiet}>
          We could not load the service agreement. Try again in a moment.
        </p>
      ) : !data ? (
        <p className={quiet}>Loading…</p>
      ) : (
        <div className="grid min-w-0 gap-4 md:grid-cols-2">
          <div className="min-w-0" data-testid="agreement-signatures">
            <h3 className="mb-2 text-sm font-semibold text-heading">
              Signed agreements (Services &amp; Pricing)
            </h3>
            {data.agreements.length === 0 ? (
              <p className={quiet}>
                The firm has no intake agreement for this service in Services &amp; Pricing.
              </p>
            ) : (
              <ul className="flex flex-col">
                {data.agreements.map((a) => {
                  const state = signatureState(a);
                  return (
                    <li
                      key={a.agreementId}
                      className="flex flex-col gap-1 border-t border-divider py-2 text-sm first:border-t-0 first:pt-0"
                      data-testid="agreement-row"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 font-medium text-heading wrap-anywhere">
                          {a.title}
                        </span>
                        <Badge tone={state.tone}>{state.label}</Badge>
                      </span>
                      <span className="text-xs text-muted">
                        {a.scope === 'SERVICE' ? 'This service' : 'Firm-wide'} · version{' '}
                        {a.currentVersion}
                        {a.effectiveDate ? ` · effective ${dayText(a.effectiveDate)}` : ''}
                        {a.archived ? ' · archived' : ''}
                      </span>
                      {a.signed ? (
                        <span className="text-xs text-muted" data-testid="agreement-signed-by">
                          {a.signed.signerName} · {firmTime(a.signed.signedAt)} ·{' '}
                          {SIGNED_VIA[a.signed.via]}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="min-w-0" data-testid="agreement-delivery">
            <h3 className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-heading">
              Agreement delivery
              {data.delivery ? (
                <>
                  <span className="font-normal text-muted">
                    Terms version {data.delivery.termsVersion}
                  </span>
                  <Badge tone={TERMS_STATUS[data.delivery.termsStatus].tone}>
                    {TERMS_STATUS[data.delivery.termsStatus].label}
                  </Badge>
                </>
              ) : null}
            </h3>
            {!data.delivery || !delivery ? (
              <p className={quiet}>
                No Terms yet, so no agreement has gone to the client. Start them from Terms.
              </p>
            ) : (
              <>
                <ol className="flex flex-col gap-2">
                  {delivery.steps.map((step, i) => (
                    <li
                      key={step.key}
                      className="flex gap-2 text-xs"
                      data-testid={`delivery-step-${step.key}`}
                    >
                      <span
                        aria-hidden
                        className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full font-semibold ${step.done ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'}`}
                      >
                        {step.done ? <CheckCircle weight="fill" className="size-4" /> : i + 1}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold text-heading">
                          {step.title}
                          <span className="sr-only">{step.done ? ': done' : ': not yet'}</span>
                        </span>
                        <span className="block text-muted">
                          {step.done ? (step.at ? firmTime(step.at) : 'Done') : 'Not yet'}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
                {delivery.problem ? (
                  <p
                    className="mt-2 flex items-center gap-1 text-xs font-medium text-danger"
                    data-testid="delivery-problem"
                  >
                    <WarningCircle aria-hidden weight="fill" className="size-4" />
                    {delivery.problem}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
