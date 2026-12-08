'use client';

import { Button, Card } from '@firmivra/ui';
import { CalendarCheck } from 'lucide-react';
import { useState } from 'react';

const PERIOD = {
  label: 'Dec 1 – Dec 15, 2026',
  payDate: 'Dec 20, 2026',
  changes: 2,
  detail: '2 rate changes and 1 new hire are ready to send to the provider.',
};

/**
 * Review 3 (Pay-period Confirmation): the client confirms the prepared period in their portal.
 * "No Changes" keeps the figures as prepared; "Submit Changes" sends them to the provider.
 * In mock mode this is held in the page only; no payroll is processed.
 */
export function PayPeriodConfirmation() {
  const [choice, setChoice] = useState<'NO_CHANGES' | 'SUBMIT_CHANGES' | null>(null);
  return (
    <Card className="grid min-w-0 content-start gap-3 p-4!" data-testid="pay-period-confirmation">
      <header className="flex items-start gap-3">
        <CalendarCheck aria-hidden className="size-8 shrink-0 text-firm-text" />
        <div className="flex-1">
          <h2 className="font-display text-lg font-bold text-heading">Confirm this pay period</h2>
          <p className="text-sm text-muted">
            Period {PERIOD.label} · Pay date {PERIOD.payDate}
          </p>
        </div>
      </header>
      <p className="text-sm text-text">{PERIOD.detail}</p>
      {choice ? (
        <p className="text-sm font-medium text-success" role="status">
          {choice === 'NO_CHANGES'
            ? 'No changes confirmed. The prepared figures stay as they are.'
            : 'Changes submitted to your firm for this period.'}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          data-testid="period-no-changes"
          onClick={() => setChoice('NO_CHANGES')}
        >
          No Changes
        </Button>
        <Button data-testid="period-submit-changes" onClick={() => setChoice('SUBMIT_CHANGES')}>
          Submit Changes
        </Button>
      </div>
    </Card>
  );
}
