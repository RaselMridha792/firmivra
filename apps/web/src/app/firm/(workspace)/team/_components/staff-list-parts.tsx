import {
  FIRM_ROLE_LABELS,
  type MembershipRole,
  staffInviteExpired,
  type StaffListItem,
} from '@firmivra/types';
import { Button } from '@firmivra/ui';
import { invitationLabel } from './send-invitation';
import { useFirmTimeZone } from '../[id]/_components/firm-time';

/** The design's role chips: one tint per role (Administrator amber, Staff blue, Manager purple). */
const ROLE_CHIPS: Record<MembershipRole, string> = {
  OWNER: 'bg-warning-soft text-warning',
  ADMIN: 'bg-warning-soft text-warning',
  MANAGER: 'bg-purple-soft text-purple',
  STAFF: 'bg-info-soft text-link',
  BOOKKEEPER: 'bg-info-soft text-link',
  TAX_PREPARER: 'bg-info-soft text-link',
  CLIENT_SUPPORT: 'bg-info-soft text-link',
  BUSINESS_CONSULTANT: 'bg-info-soft text-link',
  READ_ONLY: 'bg-disabled text-text',
};

/** The design's status chips with their dot; DEACTIVATED reads "Inactive" (R42 contract). */
const STATUS_CHIPS: Record<StaffListItem['status'], { label: string; chip: string; dot: string }> =
  {
    ACTIVE: { label: 'Active', chip: 'bg-success-soft text-success', dot: 'bg-success' },
    INVITED: { label: 'Invited', chip: 'bg-warning-soft text-warning', dot: 'bg-gold' },
    LOCKED: { label: 'Locked', chip: 'bg-danger-soft text-danger', dot: 'bg-danger' },
    DEACTIVATED: { label: 'Inactive', chip: 'bg-disabled text-text', dot: 'bg-muted' },
  };

const chip = 'inline-flex items-center rounded-md px-2.5 py-0.5 font-medium whitespace-nowrap';

export function RoleChip({ role }: { role: MembershipRole }) {
  return (
    <span
      data-testid="staff-role"
      className={`${chip} justify-center xl:min-w-28 ${ROLE_CHIPS[role]}`}
    >
      {FIRM_ROLE_LABELS[role]}
    </span>
  );
}

/**
 * Staff Review 3, R01: someone not yet joined reads "Invitation not sent" (grey, nothing went
 * out) or "Invitation sent" (amber), never one "Invited" for both.
 */
export function StatusChip({
  status,
  invite,
}: {
  status: StaffListItem['status'];
  invite?: StaffListItem['invite'];
}) {
  const notSent = status === 'INVITED' && !invite?.sentAt;
  const look = notSent
    ? { ...STATUS_CHIPS.INVITED, chip: 'bg-disabled text-text', dot: 'bg-muted' }
    : STATUS_CHIPS[status];
  return (
    <span data-testid="staff-status" className={`${chip} gap-2 ${look.chip}`}>
      <span aria-hidden className={`size-2.5 rounded-full ${look.dot}`} />
      {invitationLabel({ status, invite }, look.label)}
    </span>
  );
}

/** Beside "Pending" or "Invitation sent": the emailed link has ended, and a new one is needed. */
export function ExpiredMark({
  member,
  now,
  className = '',
}: {
  member: Pick<StaffListItem, 'status' | 'invite'>;
  now: number;
  className?: string;
}) {
  if (member.status !== 'INVITED' || !staffInviteExpired(member.invite, now)) return null;
  return (
    <span
      data-testid="invite-expired"
      className={`${chip} bg-danger-soft text-danger ${className}`}
    >
      Expired
    </span>
  );
}

const day = (d: Date, timeZone?: string) =>
  d.toLocaleDateString('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' });
const time = (d: Date, timeZone?: string) =>
  d.toLocaleTimeString('en-US', { timeZone, hour: 'numeric', minute: '2-digit' });

/**
 * Last Login as the design writes it: "Today 9:12 AM" or "Sep 28, 2026 4:15 PM". Someone not yet
 * joined shows their invite instead ("Invited Sep 25, 2026", or "Invite expired Oct 2, 2026" with
 * Resend, `onResend`, for someone who may send it again). One line from the xl width up; below it
 * the text may wrap, so the directory's table fits a laptop (R05).
 */
export function LastLogin({
  member,
  now,
  onResend,
}: {
  member: StaffListItem;
  now: number;
  onResend?: (() => void) | undefined;
}) {
  // SM38: the firm's time zone, the header's, never the browser's.
  const timeZone = useFirmTimeZone();
  if (member.status === 'INVITED') {
    const invite = member.invite;
    // R01: a link nobody was emailed has not expired for anyone; it was never sent.
    if (staffInviteExpired(invite, now))
      return (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-danger">
            Invite expired{' '}
            <span className="whitespace-nowrap">{day(new Date(invite.expiresAt), timeZone)}</span>
          </span>
          {onResend ? (
            <Button
              variant="outline"
              aria-label={`Resend the invitation to ${member.name}`}
              onClick={onResend}
            >
              Resend
            </Button>
          ) : null}
        </span>
      );
    return (
      <span className="xl:whitespace-nowrap">
        {/* SM21: "Invited" only once the email went out. */}
        {invite?.sentAt
          ? `Invited ${day(new Date(invite.sentAt), timeZone)}`
          : 'Account created · invitation not sent'}
      </span>
    );
  }
  if (!member.lastLoginAt) return <span className="xl:whitespace-nowrap text-muted">Never</span>;
  const at = new Date(member.lastLoginAt);
  const today = day(at, timeZone) === day(new Date(now), timeZone);
  return (
    <span className="xl:whitespace-nowrap">{`${today ? 'Today' : day(at, timeZone)} ${time(at, timeZone)}`}</span>
  );
}
