'use client';

import type { LeadProfile } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { CalendarCheck, Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { clockText, dayText, shortName } from './profile-shared';
import { ACTIONS, FollowUpCard } from './tab-tasks';

// Octavia's Leads Review 3 (Red-N1): the lead's next action at the top of every tab, next to its
// status and assigned staff: what is next, when (with the firm's zone), whose it is and whether
// it is overdue; or "No follow-up scheduled" with Add Follow-Up, which opens the follow-up form
// and sends nothing. A closed lead (converted, lost or declined) runs no follow-ups, so it says
// "Lead closed" and offers no Add Follow-Up (the API refuses that save; Rasel's #1943 review).

const CLOSED: readonly LeadProfile['stage'][] = ['CONVERTED', 'DECLINED', 'LOST'];

/** The owner of the next step: the step's own (a sequence's), else the lead's. */
export function nextOwner(lead: LeadProfile): string | null {
  const next = lead.nextAction;
  if (!next) return null;
  const step = lead.followUps.find(
    (f) => !f.doneAt && f.type === next.type && f.dueAt === next.dueAt,
  );
  return step?.assignedTo?.name ?? lead.assignedTo?.name ?? null;
}

export function NextActionPanel({
  lead,
  timeZone,
}: {
  lead: LeadProfile | undefined;
  timeZone: string | undefined;
}) {
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string>();
  if (!lead) return null;
  const next = lead.nextAction;
  const owner = nextOwner(lead);
  const closed = CLOSED.includes(lead.stage);
  return (
    <section
      aria-label="Next action"
      data-testid="next-action-panel"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm ${
        next?.overdue ? 'border-danger bg-danger-soft' : 'border-divider bg-surface'
      }`}
    >
      <CalendarCheck aria-hidden weight="fill" className="size-4 shrink-0 text-action" />
      <span className="font-semibold text-heading">Next Action:</span>
      {closed ? (
        <span data-testid="next-action-closed" className="text-muted">
          Lead closed: no follow-ups run on it.
        </span>
      ) : next ? (
        <>
          <span data-testid="next-action-what" className="font-medium text-heading">
            {ACTIONS.find((a) => a.value === next.type)?.label ?? next.type}
          </span>
          <span
            data-testid="next-action-when"
            className={next.overdue ? 'font-medium text-danger' : 'text-text'}
          >
            {next.overdue ? 'Overdue: ' : ''}
            {dayText(next.dueAt, timeZone)} at {clockText(next.dueAt, timeZone)}
          </span>
          <span data-testid="next-action-owner" className="text-muted">
            Owner: {owner ? shortName(owner) : 'Unassigned'}
          </span>
        </>
      ) : (
        <>
          <span data-testid="next-action-none" className="text-muted">
            No follow-up scheduled
          </span>
          <Button
            variant="secondary"
            className="min-h-8 px-2.5 py-1"
            onClick={() => {
              setMessage(undefined);
              setAdding(true);
            }}
          >
            <Plus aria-hidden weight="bold" className="size-3.5" /> Add Follow-Up
          </Button>
        </>
      )}
      {adding ? (
        <Modal
          open
          title="Add Follow-Up"
          subtitle="Saving schedules the step for your team. Nothing is sent to the lead."
          onClose={() => setAdding(false)}
          footer={
            <Button variant="secondary" onClick={() => setAdding(false)}>
              Done
            </Button>
          }
        >
          <FollowUpCard key={lead.version} lead={lead} message={message} onMessage={setMessage} />
        </Modal>
      ) : null}
    </section>
  );
}
