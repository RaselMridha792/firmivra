'use client';

import { Toggle } from '@firmivra/ui';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { PAYROLL_ERRORS, PAYROLL_KEY } from './payroll-shared';

/**
 * Payroll Review 3 Flow-N7: "Auto-sync Completed Payrolls" for one payroll provider connection.
 * On, Firmivra pulls each completed payroll from the provider on a schedule; off (manual), staff
 * use Sync Completed Payroll. It is saved on the connection, so every client on it shares it.
 * Without a connector that syncs the provider, the setting is kept and nothing syncs: it says so.
 */
export function AutoSyncToggle({
  connectionId,
  provider,
  on,
  syncable,
  onNotice,
}: {
  connectionId: string;
  /** The provider's name ("Gusto"). */
  provider: string;
  on: boolean;
  syncable: boolean;
  onNotice: (text: string, tone: 'success' | 'error') => void;
}) {
  const save = useApiMutation(
    (autoSync: boolean) => api.payroll.setAutoSync(connectionId, { autoSync }),
    { invalidate: [...PAYROLL_KEY] },
  );
  return (
    <div
      data-testid="payroll-auto-sync"
      className="flex items-start justify-between gap-3 rounded-control border border-divider p-3"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-heading">Auto-sync Completed Payrolls</span>
        <span className="block text-xs text-muted">
          {on
            ? `On: Firmivra pulls each completed payroll from ${provider} on a schedule.`
            : 'Off (manual): staff sync completed payrolls with Sync Completed Payroll.'}
        </span>
        <span className="block text-xs text-muted">
          {syncable
            ? `Saved on the ${provider} connection, for every client on it.`
            : `Saved on the ${provider} connection. Firmivra can't sync ${provider} yet (no connector), so nothing syncs until it has one.`}
        </span>
      </span>
      <Toggle
        checked={on}
        disabled={save.isPending}
        label={`Auto-sync Completed Payrolls for ${provider}`}
        onChange={(next) =>
          save.mutate(next, {
            onSuccess: () =>
              onNotice(
                next
                  ? `Auto-sync Completed Payrolls is on for ${provider}.`
                  : `Auto-sync Completed Payrolls is off for ${provider}: sync by hand.`,
                'success',
              ),
            onError: (e) => onNotice(errorMessage(e, PAYROLL_ERRORS), 'error'),
          })
        }
      />
    </div>
  );
}
