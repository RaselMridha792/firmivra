'use client';

import type { BookkeepingClientRow, BookkeepingStatus } from '@firmivra/types';
import { BOOKKEEPING_PROVIDERS } from '@firmivra/types';
import {
  ActionMenu,
  type ActionMenuItem,
  Button,
  Input,
  Modal,
  Select,
  Textarea,
} from '@firmivra/ui';
import {
  Archive,
  CalendarPlus,
  ChatCircleDots,
  CurrencyCircleDollar,
  CheckCircle,
  Eye,
  FileText,
  FolderOpen,
  ListChecks,
  Pause,
  Phone,
  Play,
  Plugs,
  Repeat,
  UserSwitch,
  DotsThreeVertical,
  Warning,
} from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { BK_KEY, STATUS_LABEL, quiet, useFirmDateTime } from './bookkeeping-shared';
import { useOriginNavigate } from '../../../../../components/origin-link';
import { useServiceDocuments } from '../../../../../components/service-documents';
import { newTaskHref } from '../../tasks/_components/new-task-href';
import { describeConnection } from '../../../../../lib/connection-state';
import { ServiceBillingDialog } from '../../../../../components/service-billing-dialog';
import type { Scope } from '../../../../../lib/service-billing';
import { CompleteReportDialog } from './report-actions';
import { type Notice, useAct } from './use-act';

export { type Notice, useAct } from './use-act';

type Row = Pick<BookkeepingClientRow, 'id' | 'engagementId' | 'status' | 'paused' | 'software'> & {
  client: { id: string; displayName: string };
  assignedTo?: BookkeepingClientRow['assignedTo'];
  archived?: boolean;
};
type DialogName =
  | 'status'
  | 'assign'
  | 'pause'
  | 'archive'
  | 'restore'
  | 'connection'
  | 'log'
  | 'sync'
  | 'complete';

function Shell({
  title,
  subtitle,
  confirm,
  disabled,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  confirm: string;
  disabled?: boolean;
  onConfirm: () => Promise<boolean | void>;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      title={title}
      {...(subtitle ? { subtitle } : {})}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || disabled}
            onClick={async () => {
              setBusy(true);
              const ok = await onConfirm();
              setBusy(false);
              if (ok !== false) onClose();
            }}
          >
            {confirm}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

function StatusDialog({
  row,
  onClose,
  onNotice,
}: {
  row: Row;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [status, setStatus] = useState<BookkeepingStatus | 'AUTOMATIC'>(row.status);
  const [reason, setReason] = useState('');
  return (
    <Shell
      title="Update Bookkeeping Status"
      subtitle={row.client.displayName}
      confirm="Update Status"
      onClose={onClose}
      onConfirm={async () => {
        await act(
          () =>
            api.bookkeeping.setStatus(row.id, {
              status,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            }),
          'Status updated.',
        );
      }}
    >
      <div className="flex flex-col gap-3" data-testid="status-dialog">
        <Select
          label="Status"
          value={status}
          onChange={(e) => setStatus(e.target.value as BookkeepingStatus | 'AUTOMATIC')}
          options={[
            { value: 'AUTOMATIC', label: 'Automatic (follow the rules)' },
            ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Input
          label="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Shell>
  );
}

function AssignDialog({
  row,
  onClose,
  onNotice,
}: {
  row: Row;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const team = useApiQuery([...BK_KEY, 'team'], () => api.team.list());
  // BK-D06: the dialog starts on the current assignee, so Assign never unassigns by accident,
  // and offers only active members.
  const current = row.assignedTo ?? null;
  const [who, setWho] = useState(current?.userId ?? '');
  const active = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  const name = active.find((m) => m.user.id === who)?.user.name;
  const unchanged = who === (current?.userId ?? '');
  return (
    <Shell
      title="Assign / Reassign Staff"
      subtitle={row.client.displayName}
      confirm={who ? 'Assign' : 'Unassign'}
      disabled={unchanged || team.isPending || team.isError}
      onClose={onClose}
      onConfirm={async () => {
        if (unchanged || team.isError) return;
        await act(
          () => api.bookkeeping.assign(row.id, { assignedUserId: who || null }),
          who ? `Assigned to ${name ?? 'the chosen member'}.` : 'Unassigned.',
        );
      }}
    >
      <p className="text-sm text-text" data-testid="assigned-now">
        Now: {current ? current.name : 'Unassigned'}
      </p>
      {team.isError ? (
        <p role="alert" className="text-sm text-danger">
          The team could not be loaded, so the assignment cannot change now.
        </p>
      ) : null}
      <Select
        label="Assigned to"
        value={who}
        disabled={team.isPending || team.isError}
        onChange={(e) => setWho(e.target.value)}
        options={[
          { value: '', label: 'Unassigned' },
          ...(current && !active.some((m) => m.user.id === current.userId)
            ? [{ value: current.userId, label: current.name }]
            : []),
          ...active.map((m) => ({ value: m.user.id, label: m.user.name })),
        ]}
      />
    </Shell>
  );
}

function ReasonDialog({
  title,
  confirm,
  row,
  required,
  work,
  done,
  onClose,
  onNotice,
}: {
  title: string;
  confirm: string;
  row: Row;
  required: boolean;
  work: (reason: string) => Promise<unknown>;
  done: string;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [reason, setReason] = useState('');
  return (
    <Shell
      title={title}
      subtitle={row.client.displayName}
      confirm={confirm}
      disabled={required && !reason.trim()}
      onClose={onClose}
      onConfirm={async () => {
        await act(() => work(reason.trim()), done);
      }}
    >
      <Textarea
        label={required ? 'Reason' : 'Reason (optional)'}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
    </Shell>
  );
}

export function ConnectDialog({
  clientId,
  name,
  onClose,
  onNotice,
}: {
  clientId: string;
  name: string;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const conns = useApiQuery([...BK_KEY, 'connections', clientId], () =>
    api.bookkeeping.connections(clientId),
  );
  const [provider, setProvider] = useState('quickbooks');
  const [company, setCompany] = useState('');
  const [companyName, setCompanyName] = useState('');
  return (
    <Modal
      open
      title="Manage Accounting Connection"
      subtitle={name}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button
            disabled={!company.trim()}
            onClick={async () => {
              await act(
                () =>
                  api.bookkeeping.connect(clientId, {
                    provider,
                    providerCompany: company.trim(),
                    ...(companyName.trim() ? { companyName: companyName.trim() } : {}),
                  }),
                'Connected.',
              );
              setCompany('');
            }}
          >
            Connect
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="connection-dialog">
        {conns.data?.items.length === 0 ? (
          <p className={quiet}>No accounting software is connected.</p>
        ) : null}
        <ul>
          {(conns.data?.items ?? []).map((k) => (
            <li
              key={k.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-2 text-sm first:border-t-0"
            >
              <span className="min-w-0">
                <span className="block font-medium text-heading">{k.label}</span>
                <span className="block text-xs text-muted">
                  {k.companyName ?? k.providerCompanyId} ·{' '}
                  {
                    describeConnection({
                      provider: k.label,
                      status: k.status,
                      lastSuccessAt: k.lastSuccessfulSyncAt,
                      lastAttemptAt: k.lastSyncAt,
                      errorCode: k.lastErrorCode,
                    }).label
                  }
                </span>
              </span>
              {k.status === 'DISCONNECTED' ? (
                <button
                  type="button"
                  className="text-sm font-medium text-link"
                  onClick={() =>
                    void act(() => api.bookkeeping.reconnect(k.id), 'Reconnected.').then(() =>
                      conns.refetch(),
                    )
                  }
                >
                  Reconnect
                </button>
              ) : (
                <button
                  type="button"
                  className="text-sm font-medium text-danger"
                  onClick={() =>
                    void act(() => api.bookkeeping.disconnect(k.id), 'Disconnected.').then(() =>
                      conns.refetch(),
                    )
                  }
                >
                  Disconnect
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="grid gap-3 border-t border-divider pt-3 sm:grid-cols-2">
          <Select
            label="Software"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            options={Object.entries(BOOKKEEPING_PROVIDERS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <Input label="Company ID" value={company} onChange={(e) => setCompany(e.target.value)} />
          <div className="sm:col-span-2">
            <Input
              label="Company name (optional)"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}

function LogDialog({
  row,
  onClose,
  onNotice,
}: {
  row: Row;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const [kind, setKind] = useState<'NOTE' | 'CONTACT' | 'OTHER'>('CONTACT');
  const [summary, setSummary] = useState('');
  return (
    <Shell
      title="Log Activity"
      subtitle={row.client.displayName}
      confirm="Log Activity"
      disabled={!summary.trim()}
      onClose={onClose}
      onConfirm={async () => {
        await act(
          () => api.bookkeeping.logActivity(row.id, { kind, summary: summary.trim() }),
          'Activity logged.',
        );
      }}
    >
      <div className="flex flex-col gap-3">
        <Select
          label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
          options={[
            { value: 'CONTACT', label: 'Contact' },
            { value: 'NOTE', label: 'Note' },
            { value: 'OTHER', label: 'Other' },
          ]}
        />
        <Input label="What happened" value={summary} onChange={(e) => setSummary(e.target.value)} />
      </div>
    </Shell>
  );
}

function SyncDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const at = useFirmDateTime(); // C05: the firm's time zone
  const conns = useApiQuery([...BK_KEY, 'connections', row.id], () =>
    api.bookkeeping.connections(row.id),
  );
  const first = conns.data?.items[0];
  const runs = useApiQuery([...BK_KEY, 'sync-runs', first?.id ?? 'none'], () =>
    first ? api.bookkeeping.syncRuns(first.id, { page: 1, pageSize: 10 }) : Promise.resolve(null),
  );
  return (
    <Modal
      open
      title="Sync Details"
      subtitle={row.client.displayName}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div data-testid="sync-dialog">
        {conns.data && !first ? (
          <p className={quiet}>No accounting software is connected.</p>
        ) : null}
        {first ? (
          <p className="mb-2 text-sm text-heading">
            {first.label} · last successful sync{' '}
            {first.lastSuccessfulSyncAt ? at(first.lastSuccessfulSyncAt) : 'never'}
            {first.lastErrorCode ? ` · ${first.lastErrorCode}` : ''}
          </p>
        ) : null}
        {runs.data && runs.data.items.length === 0 ? <p className={quiet}>No syncs yet.</p> : null}
        <ul>
          {(runs.data?.items ?? []).map((r) => (
            <li
              key={r.id}
              className="flex justify-between gap-2 border-t border-divider py-1.5 text-sm first:border-t-0"
            >
              <span className="text-heading">
                {r.trigger.toLowerCase()} · {r.outcome.toLowerCase()}
              </span>
              <span className="text-muted">{at(r.startedAt)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

/** The actions of one bookkeeping client (the design's Actions dropdown). Only what the contract supports is offered. */
export function ClientMenu({
  row,
  onNotice,
  canManage = true,
  triggerLabel,
}: {
  row: Row;
  onNotice: Notice;
  canManage?: boolean;
  triggerLabel?: string;
}) {
  const router = useRouter();
  const toOrigin = useOriginNavigate();
  const docs = useServiceDocuments();
  const act = useAct(onNotice);
  const [dialog, setDialog] = useState<DialogName>();
  // Review 2 (cross-service): the service and its billing pause in one place.
  const [serviceBilling, setServiceBilling] = useState<Scope>();
  // SH1: a page outside the workspace gets Back to this exact place.
  const go = (href: string) => () =>
    href.startsWith('/payroll') || href.startsWith('/bookkeeping')
      ? router.push(href)
      : toOrigin(href);
  const connected = !!row.software;
  const items: ActionMenuItem[] = [
    {
      label: 'View Bookkeeping Profile',
      icon: Eye,
      onSelect: go(`/bookkeeping/clients/${row.id}`),
    },
    ...(connected
      ? [
          {
            label: 'Sync Now',
            icon: Repeat,
            onSelect: () => void act(() => api.bookkeeping.sync(row.id), 'Sync requested.'),
          },
          { label: 'View Sync Details', icon: ListChecks, onSelect: () => setDialog('sync') },
          {
            label: 'View Synced Reports',
            icon: FileText,
            onSelect: go(`/bookkeeping/clients/${row.id}?tab=reports`),
          },
        ]
      : []),
    {
      // SH3: the request opens here, for this client's bookkeeping.
      label: 'Request Documents',
      icon: FileText,
      onSelect: () =>
        docs.open('request', {
          clientId: row.client.id,
          clientName: row.client.displayName,
          engagementId: row.engagementId,
          service: 'Bookkeeping',
        }),
    },
    { label: 'View Terms', icon: FileText, onSelect: go(`/bookkeeping/clients/${row.id}/terms`) },
    {
      label: 'View Documents',
      icon: FolderOpen,
      onSelect: go(`/documents?clientId=${row.client.id}`),
    },
    {
      label: 'Create Task',
      icon: CheckCircle,
      onSelect: go(newTaskHref({ clientId: row.client.id, engagementId: row.engagementId })),
    },
    { label: 'Log Activity', icon: Phone, onSelect: () => setDialog('log') },
    {
      label: 'Send Message',
      icon: ChatCircleDots,
      onSelect: go(`/messages?clientId=${row.client.id}&service=Bookkeeping`),
    },
    {
      // SH6: the form opens on this client and their bookkeeping service.
      label: 'Schedule Appointment',
      icon: CalendarPlus,
      onSelect: go(`/calendar/new?clientId=${row.client.id}&engagementId=${row.engagementId}`),
    },
  ];
  const manage: ActionMenuItem[] = canManage
    ? [
        { label: 'Update Bookkeeping Status', icon: Warning, onSelect: () => setDialog('status') },
        { label: 'Assign/Reassign Staff', icon: UserSwitch, onSelect: () => setDialog('assign') },
        // BK-RPT: record an approved report delivered (the next report date follows the cadence).
        {
          label: 'Mark Report Complete',
          icon: CheckCircle,
          onSelect: () => setDialog('complete'),
        },
        {
          label: 'Manage Accounting Connection',
          icon: Plugs,
          onSelect: () => setDialog('connection'),
        },
        {
          label: row.paused ? 'Resume Bookkeeping Service' : 'Pause Bookkeeping Service',
          icon: row.paused ? Play : Pause,
          onSelect: () => setServiceBilling('service'),
        },
        // SH10 and Review 2: billing pauses on its own, beside the service, in the same dialog.
        {
          label: 'Pause or Resume Billing',
          icon: CurrencyCircleDollar,
          onSelect: () => setServiceBilling('billing'),
        },
        // Review 3 (L02): Archive and Restore are mutually exclusive; only Owner can do either.
        row.archived
          ? {
              label: 'Restore Bookkeeping Client',
              icon: Play,
              onSelect: () => setDialog('restore'),
            }
          : {
              label: 'Archive Bookkeeping Client',
              icon: Archive,
              danger: true,
              onSelect: () => setDialog('archive'),
            },
      ]
    : [];
  const close = () => setDialog(undefined);
  return (
    <>
      <ActionMenu
        label={`Actions for ${row.client.displayName}`}
        trigger={
          triggerLabel ? (
            <span className="px-1 text-sm font-medium">{triggerLabel}</span>
          ) : (
            <DotsThreeVertical aria-hidden weight="bold" className="size-5" />
          )
        }
        sections={[{ items }, ...(manage.length ? [{ items: manage }] : [])]}
        align="right"
      />
      {dialog === 'status' ? <StatusDialog row={row} onClose={close} onNotice={onNotice} /> : null}
      {dialog === 'assign' ? <AssignDialog row={row} onClose={close} onNotice={onNotice} /> : null}
      {dialog === 'connection' ? (
        <ConnectDialog
          clientId={row.id}
          name={row.client.displayName}
          onClose={close}
          onNotice={onNotice}
        />
      ) : null}
      {dialog === 'log' ? <LogDialog row={row} onClose={close} onNotice={onNotice} /> : null}
      {serviceBilling ? (
        <ServiceBillingDialog
          service="Bookkeeping"
          clientName={row.client.displayName}
          engagementId={row.engagementId}
          servicePaused={row.paused}
          initialScope={serviceBilling}
          pauseService={(reason) => api.bookkeeping.pause(row.id, { reason })}
          resumeService={() => api.bookkeeping.resume(row.id)}
          onClose={() => setServiceBilling(undefined)}
          onDone={(text, tone) => {
            setServiceBilling(undefined);
            onNotice(text, tone);
          }}
        />
      ) : null}
      {dialog === 'sync' ? <SyncDialog row={row} onClose={close} /> : null}
      {dialog === 'complete' ? (
        <CompleteReportDialog
          bookkeepingClientId={row.id}
          engagementId={row.engagementId}
          clientName={row.client.displayName}
          onClose={close}
          onNotice={onNotice}
        />
      ) : null}
      {dialog === 'pause' ? (
        <ReasonDialog
          title="Pause Bookkeeping Service"
          confirm="Pause"
          row={row}
          required
          work={(reason) => api.bookkeeping.pause(row.id, { reason })}
          done="Paused."
          onClose={close}
          onNotice={onNotice}
        />
      ) : null}
      {dialog === 'archive' ? (
        <ReasonDialog
          title="Archive Bookkeeping Client"
          confirm="Archive"
          row={row}
          required={false}
          work={(reason) => api.bookkeeping.archive(row.id, reason ? { reason } : {})}
          done="Archived."
          onClose={close}
          onNotice={onNotice}
        />
      ) : null}
      {dialog === 'restore' ? (
        <ReasonDialog
          title="Restore Bookkeeping Client"
          confirm="Restore"
          row={row}
          required={false}
          work={() => api.bookkeeping.restore(row.id)}
          done="Restored."
          onClose={close}
          onNotice={onNotice}
        />
      ) : null}
    </>
  );
}
