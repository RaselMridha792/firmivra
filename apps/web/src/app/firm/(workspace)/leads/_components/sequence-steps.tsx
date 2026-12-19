'use client';

import { type ApplyLeadSequenceRequest, LEAD_STEP_MODE_LABELS } from '@firmivra/types';
import { Badge, Button, Input } from '@firmivra/ui';
import { localParts, toInstant } from '../../calendar/_components/time';
import { STEP_ACTIONS } from '../../templates/lead-sequences/_components/lead-sequences-screen';
import { zoneName } from '../[id]/_components/profile-shared';

export type SequenceSteps = ApplyLeadSequenceRequest['steps'];
type Step = SequenceSteps[number];

/**
 * "2026-11-20T09:00" in the firm's time zone from an ISO time, for a datetime-local field (Leads
 * time zone, DECISIONS Nov 16), and back.
 */
function localInput(iso: string, timeZone: string) {
  const { date, time } = localParts(iso, timeZone);
  return `${date}T${time}`;
}
const fromLocalInput = (value: string, timeZone: string) => {
  const [date = '', time = ''] = value.split('T');
  return toInstant(date, time.slice(0, 5), timeZone);
};

/**
 * Leads R2 19: a sequence's steps before they are saved, each with its action, internal reminder
 * or outreach the owner sends, owner, and date and time in the firm's zone, to change or leave out
 * for this lead only. Used by Apply Sequence on the lead and by Add New Lead.
 */
export function SequenceStepList({
  steps,
  onChange,
  timeZone,
  ownerOf,
}: {
  steps: SequenceSteps;
  onChange: (next: SequenceSteps) => void;
  timeZone: string;
  ownerOf: (step: Step) => string;
}) {
  const patch = (i: number, next: Partial<Step>) =>
    onChange(steps.map((s, j) => (j === i ? { ...s, ...next } : s)));
  return (
    <ol className="flex flex-col gap-2" aria-label="Steps to add" data-testid="sequence-preview">
      {steps.map((s, i) => (
        <li
          key={i}
          className="grid min-w-0 gap-2 rounded-control border border-border p-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          data-testid="sequence-step"
        >
          <span className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-heading">
                {STEP_ACTIONS.find((a) => a.value === s.actionType)?.label ?? s.actionType}
              </span>
              <Badge tone={s.mode === 'OUTREACH' ? 'warning' : 'info'}>
                {LEAD_STEP_MODE_LABELS[s.mode]}
              </Badge>
            </span>
            <span className="text-muted" data-testid="sequence-step-owner">
              Owner: {ownerOf(s)}
            </span>
          </span>
          <Input
            label={`Step ${i + 1} date and time (${zoneName(timeZone)})`}
            type="datetime-local"
            value={localInput(s.dueAt, timeZone)}
            onChange={(e) =>
              e.target.value && patch(i, { dueAt: fromLocalInput(e.target.value, timeZone) })
            }
          />
          <Button
            variant="ghost"
            aria-label={`Leave out step ${i + 1}`}
            onClick={() => onChange(steps.filter((_, j) => j !== i))}
          >
            Leave out
          </Button>
        </li>
      ))}
    </ol>
  );
}
