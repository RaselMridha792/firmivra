'use client';

import type { StaffSecurity } from '@firmivra/types';
import { Badge, Button } from '@firmivra/ui';

const LOOKS: Record<
  NonNullable<StaffSecurity['mfa']>,
  { label: string; tone: 'success' | 'warning' }
> = {
  ENABLED: { label: 'Enabled', tone: 'success' },
  DISABLED: { label: 'Not set up yet', tone: 'warning' },
  PENDING: { label: 'Not set up yet', tone: 'warning' },
};

/**
 * A member's two-factor sign-in, as the sign-in service answered. When it did not answer, the row
 * says so with Retry; a deactivated member is not asked about.
 */
export function MfaState({
  security: s,
  retry,
  busy,
}: {
  security: Pick<StaffSecurity, 'mfa' | 'status'>;
  retry: () => unknown;
  busy: boolean;
}) {
  if (s.mfa)
    return (
      <Badge tone={LOOKS[s.mfa].tone} dot>
        {LOOKS[s.mfa].label}
      </Badge>
    );
  if (s.status === 'DEACTIVATED') return <span className="text-sm text-muted">Not checked</span>;
  return (
    <span role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted">
      Could not check right now
      <Button
        variant="secondary"
        aria-label="Retry the two-factor check"
        disabled={busy}
        onClick={() => void retry()}
      >
        {busy ? 'Checking…' : 'Retry'}
      </Button>
    </span>
  );
}
