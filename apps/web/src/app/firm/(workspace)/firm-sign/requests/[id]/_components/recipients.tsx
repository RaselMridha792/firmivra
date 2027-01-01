import type { EsignRecipient, EsignRecipientRole, EsignRecipientStatus } from '@firmivra/types';
import { Badge, Card } from '@firmivra/ui';
import type { ReactNode } from 'react';
import { shortDate } from '../../../../../../../components/esign/format';
import { useFirmTimeZone } from '../../../../intake-forms/_components/expiry';

const KIND: Record<EsignRecipient['kind'], string> = {
  SIGNER: 'Signer',
  APPROVER: 'Approver',
  CC: 'Gets a copy',
};

const ROLE: Record<EsignRecipientRole, string> = {
  CLIENT: 'Client',
  SPOUSE: 'Spouse',
  BUSINESS_OWNER: 'Business owner',
  EMPLOYEE: 'Employee',
  PREPARER: 'Preparer',
  MANAGER: 'Manager',
  WITNESS: 'Witness',
  CUSTOM: 'Other',
};

const DELIVERY: Record<EsignRecipient['delivery'], string> = {
  EMAIL: 'By email',
  PORTAL: 'In the client portal',
  IN_PERSON: 'In person',
};

const STATUS: Record<
  EsignRecipientStatus,
  [string, 'info' | 'success' | 'warning' | 'danger' | 'neutral']
> = {
  WAITING: ['Waiting', 'neutral'],
  SENT: ['Sent', 'info'],
  DELIVERED: ['Delivered', 'info'],
  VIEWED: ['Viewed', 'info'],
  SIGNED: ['Signed', 'success'],
  APPROVED: ['Approved', 'success'],
  REJECTED: ['Rejected', 'danger'],
  DECLINED: ['Declined', 'danger'],
};

/** What the recipient last did, and when. */
function lastStep(r: EsignRecipient, zone?: string): string | null {
  const [label, at]: [string, string | null] =
    r.status === 'SIGNED' || r.status === 'APPROVED'
      ? [r.status === 'SIGNED' ? 'Signed' : 'Approved', r.signedAt]
      : r.status === 'DECLINED' || r.status === 'REJECTED'
        ? [r.status === 'DECLINED' ? 'Declined' : 'Rejected', r.declinedAt]
        : r.status === 'DELIVERED'
          ? ['Delivered', r.sentAt]
          : r.status === 'SENT'
            ? ['Sent', r.sentAt]
            : ['Viewed', r.viewedAt];
  return at ? `${label} ${shortDate(at, zone)}` : null;
}

/** Approvers first (they decide before anyone signs), then signing order. */
const order = (r: EsignRecipient) => (r.kind === 'APPROVER' ? 0 : r.routingOrder);

/** Each recipient in signing order, with where they are. `actions` adds a recipient's buttons. */
export function Recipients({
  recipients,
  ordered,
  needsApproval,
  actions,
}: {
  recipients: EsignRecipient[];
  /** Sequential routing: show each one's turn. */
  ordered: boolean;
  /** The request waits on its approvers: a waiting approver is the one to act. */
  needsApproval: boolean;
  actions?: (r: EsignRecipient) => ReactNode;
}) {
  const zone = useFirmTimeZone();
  const sorted = [...recipients].sort((a, b) => order(a) - order(b));
  return (
    <Card>
      <h2 className="mb-4 font-display text-2xl text-heading">Recipients</h2>
      <ul className="flex flex-col divide-y divide-border">
        {sorted.map((r) => {
          const [label, tone] =
            needsApproval && r.kind === 'APPROVER' && r.status === 'WAITING'
              ? (['Awaiting approval', 'warning'] as const)
              : STATUS[r.status];
          const step = lastStep(r, zone);
          return (
            <li key={r.id} data-testid="recipient" className="flex flex-col gap-2 py-3 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 font-semibold wrap-anywhere text-heading">
                  {ordered && r.kind === 'SIGNER' && `${r.routingOrder}. `}
                  {r.name}
                </span>
                <Badge tone={tone}>{label}</Badge>
              </div>
              <span className="text-sm break-words text-text">
                {KIND[r.kind]}
                {r.kind === 'SIGNER' && `, ${r.roleLabel ?? ROLE[r.role]}`}
                {' · '}
                {DELIVERY[r.delivery]}
                {r.email && ` · ${r.email}`}
              </span>
              {step && <span className="text-sm text-muted">{step}</span>}
              {r.reminderCount > 0 && (
                <span className="text-sm text-muted">
                  Reminded {r.reminderCount} {r.reminderCount === 1 ? 'time' : 'times'}, last{' '}
                  {shortDate(r.lastRemindedAt, zone)}
                </span>
              )}
              {r.declineReason && (
                <span className="text-sm break-words text-danger">Reason: {r.declineReason}</span>
              )}
              {actions?.(r)}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
