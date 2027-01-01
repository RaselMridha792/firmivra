'use client';

import { roleCan, type TaxReturnDetail, type TaxReturnStatus } from '@firmivra/types';
import { Badge, Button } from '@firmivra/ui';
import { ChatCircleDots } from '@phosphor-icons/react';
import { type ReactNode, useState } from 'react';
import { ClientMessageDialog } from '../../../../../../components/client-message-dialog';
import { useFirm } from '../../../../../../components/firm-context';
import { api } from '../../../../../../lib/api';
import { useApiQuery } from '../../../../../../lib/query';
import { returnValues } from '../../../intake-forms/_components/form-words';
import { checklistRequests } from '../../_components/checklist-filter';
import type { Notice } from '../../_components/return-actions';
import { Panel, textButton } from '../../_components/review-panels';
import { clientReturnName } from '../../_components/return-name';
import { TR_KEY, quiet } from '../../_components/tr-shared';

/** A return's status as the client's own Taxes page words it: never the firm's internal steps. */
const CLIENT_STATUS: Record<TaxReturnStatus, string> = {
  IN_PROGRESS: 'In Progress',
  FILED: 'Filed',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  COMPLETED: 'Completed',
};

/** Who may write to the client from a return, which an archived one never does. */
function useMayWrite(detail: TaxReturnDetail) {
  const { role } = useFirm();
  return !detail.archivedAt && !!role && roleCan(role, 'MESSAGES', 'CREATE');
}

type DialogProps = {
  detail: TaxReturnDetail;
  title: string;
  subject: string;
  target: string;
  testId: string;
  kind: Parameters<typeof ClientMessageDialog>[0]['kind'];
  sent: string;
  onNotice: Notice;
  onClose: () => void;
  children: (add: (line: string) => void) => ReactNode;
};

/** One message about this return: linked to it, and filled from its own year and type. */
function ReturnMessage({ detail, sent, onNotice, onClose, ...dialog }: DialogProps) {
  const title = clientReturnName(detail);
  return (
    <ClientMessageDialog
      {...dialog}
      client={{ id: detail.client.id, displayName: detail.client.name }}
      about={`${detail.taxYear} ${title}`}
      engagementId={detail.engagement?.id}
      related={{ type: 'tax_return', id: detail.id }}
      values={returnValues({ taxYear: detail.taxYear, title })}
      onClose={onClose}
      onSent={() => {
        onClose();
        onNotice(sent, 'success');
      }}
    />
  );
}

/**
 * Templates Review 3 M10: the missing-information request, from the return. It lists what this
 * return's document requests still wait for; the message is written from a template or by hand.
 */
export function MissingInformationCard({
  detail,
  onNotice,
}: {
  detail: TaxReturnDetail;
  onNotice: Notice;
}) {
  const [open, setOpen] = useState(false);
  const may = useMayWrite(detail);
  const q = useApiQuery([...TR_KEY, 'doc-requests', detail.client.id], () =>
    api.documents.requests(detail.client.id),
  );
  const needed = checklistRequests(q.data ?? [], detail).filter(
    (r) => r.status === 'REQUESTED' || r.status === 'REJECTED',
  );
  return (
    <Panel title="Missing Information" icon={ChatCircleDots} testId="missing-information">
      {q.isPending ? (
        <p className={quiet}>Loading…</p>
      ) : q.isError ? (
        <p role="alert" className={quiet}>
          Document requests are not available right now.
        </p>
      ) : needed.length > 0 ? (
        <ul className="flex flex-col divide-y divide-divider text-sm">
          {needed.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0 text-heading wrap-anywhere">{r.title}</span>
              <Badge tone={r.status === 'REJECTED' ? 'danger' : 'warning'}>
                {r.status === 'REJECTED' ? 'Replace Needed' : 'Requested'}
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className={quiet}>No requested document is still missing for this return.</p>
      )}
      <Button
        variant="secondary"
        className="self-start"
        disabled={!may}
        onClick={() => setOpen(true)}
      >
        Request Missing Information
      </Button>
      {open ? (
        <ReturnMessage
          detail={detail}
          title="Request Missing Information"
          subject={`Information needed for your ${detail.taxYear} ${clientReturnName(detail)}`}
          target="Return Missing Information"
          testId="return-missing"
          kind={['DOCUMENT_REQUEST', 'EMAIL', 'PORTAL_MESSAGE']}
          sent="Request sent to the client."
          onNotice={onNotice}
          onClose={() => setOpen(false)}
        >
          {(add) =>
            needed.length > 0 ? (
              <Button
                variant="secondary"
                className="self-start"
                onClick={() =>
                  add(['Still needed:', ...needed.map((r) => `• ${r.title}`)].join('\n'))
                }
              >
                Add What Is Still Needed
              </Button>
            ) : null
          }
        </ReturnMessage>
      ) : null}
    </Panel>
  );
}

/**
 * Templates Review 3 M10: tell the client where this return stands. Only when staff send it; the
 * status offered is the one the client's own Taxes page shows, never the internal step.
 */
export function StatusNotice({ detail, onNotice }: { detail: TaxReturnDetail; onNotice: Notice }) {
  const [open, setOpen] = useState(false);
  if (!useMayWrite(detail)) return null;
  const title = clientReturnName(detail);
  const status = CLIENT_STATUS[detail.status];
  return (
    <>
      <button type="button" className={textButton} onClick={() => setOpen(true)}>
        Send Status Notice
      </button>
      {open ? (
        <ReturnMessage
          detail={detail}
          title="Send Status Notice"
          subject={`Update on your ${detail.taxYear} ${title}`}
          target="Return Status Notice"
          testId="return-status-notice"
          kind={['EMAIL', 'PORTAL_MESSAGE']}
          sent="Status notice sent to the client."
          onNotice={onNotice}
          onClose={() => setOpen(false)}
        >
          {(add) => (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-text">
                The client’s Taxes page shows this return as <strong>{status}</strong>.
              </p>
              <Button
                variant="secondary"
                onClick={() => add(`Your ${detail.taxYear} ${title}: ${status}.`)}
              >
                Add This Status
              </Button>
            </div>
          )}
        </ReturnMessage>
      ) : null}
    </>
  );
}
