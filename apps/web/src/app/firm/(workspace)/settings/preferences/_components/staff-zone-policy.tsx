'use client';

import type { FirmSettingPolicyItem } from '@firmivra/types';
import { Button, Checkbox, Select, Skeleton } from '@firmivra/ui';
import { UserGear } from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { NOT_LOADED, Quiet, SettingsCard } from '../../_components/settings-parts';

export const SETTING_POLICIES = ['setting-policies'] as const;
const KEY = 'staff.time_zone';

const POLICY_ERRORS: Record<string, string> = {
  SAVE_CONFLICT: 'Someone changed this while you were editing. Reload the page and try again.',
  SETTING_LOCKED: 'Firmivra has set this for every firm, so it can’t change right now.',
};

/** "Locked to America/Chicago", from the firm's staff time zone policy (SA-SYS-F8). */
export interface StaffZoneLock {
  /** The firm's locked zone, or null while nothing is locked. */
  zone: string | null;
  /** Still loading, or it could not load (Owner and Admin only: Staff never read it). */
  pending: boolean;
}

/** The firm's lock on the staff time zone, for Add Staff and Edit Staff (Owner and Admin). */
export function useStaffZoneLock(): StaffZoneLock {
  const q = useApiQuery([...SETTING_POLICIES], () => api.settingPolicies.list());
  const item = q.data?.items.find((i) => i.key === KEY);
  const policy = item?.policy;
  return {
    zone: policy?.locked && typeof policy.value === 'string' ? policy.value : null,
    pending: q.isPending,
  };
}

/** The hint under a locked staff time zone. */
export const STAFF_ZONE_LOCKED_HINT =
  'Your firm has set this for everyone. An Owner or Admin can change it in Settings > System Preferences.';

/**
 * SA-SYS-F8 on Settings > System Preferences: the firm's value for each staff member's time zone,
 * and whether it is locked. Unlocked, it is the zone a member starts with; locked, nobody can
 * give a member another zone (the API refuses it too). Reset goes back to each member's own zone,
 * else the firm's time zone.
 */
export function StaffTimeZoneCard({ zones }: { zones: [string, string][] }) {
  const q = useApiQuery([...SETTING_POLICIES], () => api.settingPolicies.list());
  const item = q.data?.items.find((i) => i.key === KEY);
  // Kept here: a save bumps the version, which refills the form below.
  const [message, setMessage] = useState('');
  return (
    <SettingsCard
      title="Staff Time Zone"
      subtitle="The zone your staff see times in. Lock it to keep everyone on the same clock."
      icon={UserGear}
      testId="staff-time-zone"
    >
      {item ? (
        <StaffZoneForm
          key={item.policy?.version ?? 0}
          item={item}
          zones={zones}
          message={message}
          setMessage={setMessage}
        />
      ) : q.isPending ? (
        <Skeleton className="h-24" />
      ) : (
        <Quiet>{NOT_LOADED}</Quiet>
      )}
    </SettingsCard>
  );
}

function StaffZoneForm({
  item,
  zones,
  message,
  setMessage,
}: {
  item: FirmSettingPolicyItem;
  zones: [string, string][];
  message: string;
  setMessage: (text: string) => void;
}) {
  const policy = item.policy;
  const start = typeof policy?.value === 'string' ? policy.value : (zones[0]?.[0] ?? '');
  const [zone, setZone] = useState(start);
  const [locked, setLocked] = useState(policy?.locked ?? false);
  const save = useApiMutation(
    () =>
      api.settingPolicies.set({ key: KEY, value: zone, locked, version: policy?.version ?? null }),
    { invalidate: SETTING_POLICIES },
  );
  const reset = useApiMutation(
    () => api.settingPolicies.reset({ key: KEY, version: policy!.version }),
    { invalidate: SETTING_POLICIES },
  );
  const busy = save.isPending || reset.isPending;
  const error = save.error ?? reset.error;
  const list = zones.some(([z]) => z === zone)
    ? zones
    : [[zone, zone] as [string, string], ...zones];
  const changed = !policy || zone !== policy.value || locked !== policy.locked;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text" data-testid="staff-zone-state">
        {policy
          ? `${policy.locked ? 'Locked' : 'Set'} to ${String(policy.value)}${
              policy.updatedBy ? ` by ${policy.updatedBy}` : ''
            } · Version ${policy.version}`
          : 'Not set: each staff member uses their own zone, else the firm’s time zone.'}
      </p>
      <Select
        label="Staff time zone"
        options={list.map(([value, label]) => ({ value, label }))}
        value={zone}
        onChange={(e) => {
          setZone(e.target.value);
          setMessage('');
        }}
      />
      <Checkbox
        label="Lock it, so no staff member can use another zone"
        checked={locked}
        onChange={(e) => {
          setLocked(e.target.checked);
          setMessage('');
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(error, POLICY_ERRORS)}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          disabled={busy || !changed}
          onClick={() =>
            save.mutate(undefined, {
              onSuccess: () =>
                setMessage(locked ? 'Staff time zone locked.' : 'Staff time zone saved.'),
            })
          }
        >
          Save Staff Time Zone
        </Button>
        {policy ? (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              reset.mutate(undefined, { onSuccess: () => setMessage('Staff time zone reset.') })
            }
          >
            Reset
          </Button>
        ) : null}
      </div>
    </div>
  );
}
