'use client';

import type { TaxPlanDetail } from '@firmivra/types';
import { Textarea } from '@firmivra/ui';
import type { ReactNode } from 'react';
import { ChecklistFromTemplate } from '../../../../../components/checklist-from-template';
import { useMessageTemplate } from '../../../../../components/message-template';
import { type PlanChecklistKind, planChecklist } from './plan-checklists';

/**
 * Templates Review 3 M13: Use a Template on a plan. The checklist becomes an internal task linked
 * to this plan. A closed or archived plan takes no new task, so it offers none.
 */
export function PlanChecklists({
  plan,
  kinds,
  target,
  heading,
  onDone,
}: {
  plan: TaxPlanDetail;
  kinds: readonly [PlanChecklistKind, ...PlanChecklistKind[]];
  target: string;
  /** What the checklists are for, beside the button, where the screen does not say it. */
  heading?: string;
  onDone: () => Promise<unknown>;
}) {
  if (!plan.canTrack || plan.archived) return null;
  const [first, ...rest] = kinds;
  const picker = (
    <ChecklistFromTemplate
      client={{ id: plan.client.id, displayName: plan.client.name }}
      taxPlanId={plan.id}
      choices={[planChecklist(first, plan.name), ...rest.map((k) => planChecklist(k, plan.name))]}
      target={target}
      onDone={() => void onDone()}
    />
  );
  if (!heading) return picker;
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted">{heading}</span>
      {picker}
    </div>
  );
}

/**
 * Templates Review 3 M13: a message to the plan's client, which one of the firm's Portal Message
 * templates can fill. `blocked` holds the send while a field is unfilled or the text is too long.
 */
export function useClientWords({
  clientId,
  value,
  onChange,
  target,
  label,
  rows,
  limit,
}: {
  clientId: string | undefined;
  value: string;
  onChange: (text: string) => void;
  target: string;
  label: string;
  rows: number;
  limit: number;
}): {
  field: ReactNode;
  blocked: boolean;
  used: boolean;
  sent: { messageTemplateId?: string };
  reset: () => void;
} {
  const template = useMessageTemplate({
    clientId,
    text: value,
    target,
    maxLength: limit,
    onUse: (t) => onChange(value.trim() ? `${value.trimEnd()}\n\n${t.text}` : t.text),
  });
  const over = value.trim().length > limit;
  return {
    blocked: template.unfilled || over,
    used: template.used,
    sent: template.sent,
    reset: template.reset,
    field: (
      <div className="flex flex-col gap-3">
        {template.picker}
        <Textarea
          label={label}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        {over ? (
          <p role="alert" className="text-sm text-danger">
            Shorten it to {limit.toLocaleString('en-US')} characters or fewer.
          </p>
        ) : null}
      </div>
    ),
  };
}
