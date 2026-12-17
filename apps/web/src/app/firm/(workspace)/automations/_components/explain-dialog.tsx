'use client';

import type { AutomationExplanation, AutomationRuleRow } from '@firmivra/types';
import { Button, Modal, Select } from '@firmivra/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { AUTOMATIONS_KEY, AUTOMATION_ERRORS } from './automations-shared';

// Automations Review 3 R28: "Why didn't this rule run?" for one client. The answer is the engine's
// own decision (the API reads the same events, conditions and runs the engine does), in words, with
// the run to open when there is one. A read: nothing runs or changes.

const HEADLINE: Record<AutomationExplanation['outcome'], string> = {
  RAN: 'It ran',
  ACTION_FAILED: 'An action failed',
  SKIPPED: 'It was skipped',
  IN_PROGRESS: 'It is running',
  RULE_NOT_ACTIVE: 'The rule is not active',
  FIRM_PAUSED: 'Automations are paused',
  WAITING_FOR_EVENT: 'Waiting for the event',
  CONDITIONS_NOT_MET: 'Conditions didn’t match',
  DUE_NEXT_CHECK: 'It matches: due at the next check',
};

export function ExplainDialog({
  row,
  onClose,
}: {
  row: Pick<AutomationRuleRow, 'id' | 'name'>;
  onClose: () => void;
}) {
  const [clientId, setClientId] = useState('');
  const clients = useApiQuery(['clients', 'automation-explain'], () =>
    api.clients.list({ limit: 100 }),
  );
  // Asked only once a client is chosen.
  const answer = useQuery({
    queryKey: [...AUTOMATIONS_KEY, 'explain', row.id, clientId],
    queryFn: () => api.automations.explain(row.id, { clientId }),
    enabled: Boolean(clientId),
  });
  const a = answer.data;

  return (
    <Modal
      open
      title="Why Didn’t It Run?"
      subtitle={`Check “${row.name}” for one client.`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3" data-testid="explain-dialog">
        <Select
          label="Client *"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          options={[
            { value: '', label: clients.isPending ? 'Loading…' : 'Choose a client' },
            ...(clients.data?.items ?? []).map((c) => ({ value: c.id, label: c.displayName })),
          ]}
        />
        {clientId && answer.isPending ? <p className="text-sm text-muted">Checking…</p> : null}
        {answer.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(answer.error, AUTOMATION_ERRORS)}
          </p>
        ) : null}
        {a ? (
          <section aria-live="polite" data-testid="explain-answer" className="flex flex-col gap-2">
            <h3
              className="font-display text-base font-bold text-heading"
              data-testid="explain-outcome"
            >
              {HEADLINE[a.outcome]}
            </h3>
            <p className="text-sm text-text">{a.message}</p>
            {a.failedConditions.length > 0 ? (
              <ul className="list-disc pl-5 text-sm text-text" data-testid="explain-conditions">
                {a.failedConditions.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : null}
            <p className="text-xs text-muted">Trigger: {a.trigger}</p>
            {a.runId ? (
              <Link
                href={`/automations/logs?run=${a.runId}`}
                className="text-sm font-medium text-action hover:underline"
                data-testid="explain-run-link"
              >
                Open the run in the log
              </Link>
            ) : null}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
