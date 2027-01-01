'use client';

import type { AdvisoryPlanDetail } from '@firmivra/types';
import { Badge } from '@firmivra/ui';
import { ChatText } from '@phosphor-icons/react';
import { SectionHead, card, dayText } from './ba-shared';

/** Business Advisory Review 3 BA-13: what the client asked to change, each on its exact version. */
export function ChangeRequests({ plan }: { plan: AdvisoryPlanDetail }) {
  if (plan.changeRequests.length === 0) return null;
  return (
    <section
      id="change-requests"
      className={card}
      aria-label="Changes the client asked for"
      data-testid="plan-change-requests"
    >
      <SectionHead
        icon={ChatText}
        title="Changes the Client Asked For"
        subtitle="A request is answered when you send the client a revision."
      />
      <ul className="flex flex-col divide-y divide-divider">
        {plan.changeRequests.map((r) => (
          <li key={r.id} className="flex flex-col gap-1 py-2 text-sm" data-testid="change-request">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-heading">Version {r.versionNo}</span>
              <Badge tone={r.status === 'OPEN' ? 'danger' : 'success'}>
                {r.status === 'OPEN' ? 'Open' : 'Answered'}
              </Badge>
              <span className="text-muted">
                {r.requestedBy ?? 'The client'} · {dayText(r.requestedAt)}
                {r.resolvedAt
                  ? ` · answered ${dayText(r.resolvedAt)}${r.resolvedBy ? ` by ${r.resolvedBy.name}` : ''}`
                  : ''}
              </span>
            </span>
            <p className="whitespace-pre-wrap text-text">{r.comment}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
