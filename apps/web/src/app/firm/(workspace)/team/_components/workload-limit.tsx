'use client';

import { Toggle } from '@firmivra/ui';
import { limitNote } from './workload-limit-parts';

/**
 * Staff Review 3 R06: Workload Limit On/Off, beside Maximum Active Clients (Edit Staff and Create
 * Staff). Its own setting, apart from "Can receive new client assignments".
 */
export function WorkloadLimitSwitch({
  checked,
  disabled,
  error,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  error?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div data-testid="workload-limit" className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-medium text-text">Workload Limit</span>
      <div className="flex min-h-10 items-center gap-3">
        <Toggle label="Workload Limit" checked={checked} disabled={disabled} onChange={onChange} />
        <span data-testid="workload-limit-state" className="text-sm font-semibold text-heading">
          {checked ? 'On' : 'Off'}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <p data-testid="workload-limit-note" className="text-xs text-muted">
        {limitNote(checked)}
      </p>
    </div>
  );
}
