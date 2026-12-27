'use client';

import { Toggle } from '@firmivra/ui';
import { useId } from 'react';
import { useFirm } from '../../../../../components/firm-context';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { PAYROLL_ERRORS, PAYROLL_KEY } from './payroll-shared';

/**
 * Payroll Review 3 Flow-N7: "Auto-sync Completed Payrolls" for one payroll provider connection.
 * On, Firmivra pulls each completed payroll from the provider on a schedule; off (manual), staff
 * use Sync Completed Payroll. It is saved on the connection, so every client on it shares it.
 * It says what is true now: nothing syncs without a connector, nothing is scheduled before the
 * first sync, and only an Owner or Admin can change it.
 */
export function AutoSyncToggle({
  connectionId,
  provider,
  on,
  scheduled,
  syncable,
  onNotice,
}: {
  connectionId: string;
  /** The provider's name ("Gusto"). */
  provider: string;
  on: boolean;
  /** A next sync is really scheduled (on, syncable, and after the first sync). */
  scheduled: boolean;
  syncable: boolean;
  onNotice: (text: string, tone: 'success' | 'error') => void;
}) {
  const { role } = useFirm();
  const manager = role === 'OWNER' || role === 'ADMIN';
  const reasonId = useId();
  const save = useApiMutation(
    (autoSync: boolean) => api.payroll.setAutoSync(connectionId, { autoSync }),
    { invalidate: [...PAYROLL_KEY] },
  );
  const state = !syncable
    ? `${on ? 'On' : 'Off (manual)'}: Firmivra can't sync ${provider} yet (no connector), so nothing syncs until it has one.`
    : !on
      ? 'Off (manual): staff sync completed payrolls with Sync Completed Payroll.'
      : scheduled
        ? `On: Firmivra pulls each completed payroll from ${provider} on a schedule.`
        : `On: waiting for the first sync from ${provider}. The schedule starts after it.`;
  return (
    <div
      data-testid="payroll-auto-sync"
      className="flex items-start justify-between gap-3 rounded-control border border-divider p-3"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-heading">Auto-sync Completed Payrolls</span>
        <span className="block text-xs text-muted">{state}</span>
        <span className="block text-xs text-muted">
          Saved on the {provider} connection, for every client on it.
        </span>
        {manager ? null : (
          <span id={reasonId} className="block text-xs text-muted">
            Only an Owner or Admin can change this.
          </span>
        )}
      </span>
      <Toggle
        checked={on}
        disabled={save.isPending || !manager}
        aria-describedby={manager ? undefined : reasonId}
        label={`Auto-sync Completed Payrolls for ${provider}`}
        onChange={(next) =>
          save.mutate(next, {
            onSuccess: () =>
              onNotice(
                next
                  ? `Auto-sync Completed Payrolls is on for ${provider}.`
                  : `Auto-sync Completed Payrolls is off for ${provider}${syncable ? ': sync by hand' : ''}.`,
                'success',
              ),
            onError: (e) => onNotice(errorMessage(e, PAYROLL_ERRORS), 'error'),
          })
        }
      />
    </div>
  );
}
