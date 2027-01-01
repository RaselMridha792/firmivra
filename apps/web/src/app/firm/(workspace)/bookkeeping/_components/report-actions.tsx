'use client';

import type { BookkeepingReportRow } from '@firmivra/types';
import { ActionMenu, type ActionMenuItem, Button, Input, Modal, Select } from '@firmivra/ui';
import {
  ArrowUUpLeft,
  CheckCircle,
  DotsThreeVertical,
  PaperPlaneTilt,
  PencilSimple,
  Play,
  UploadSimple,
  UserCheck,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { type Notice, useAct } from './use-act';
import { ReportFiguresDialog } from './report-figures-dialog';
import { ReportDraftDialog, canOpenDraft } from './report-draft-dialog';
import { CustomReportDialog, canEditCustom } from './custom-report-dialog';
import { BK_KEY, quiet, useFirmDayText } from './bookkeeping-shared';
import { ReviewerDialog, reviewText } from './review-routing-dialog';

/**
 * BK-RPT, Mark Report Complete from the client list: one of the client's approved reports, then
 * its delivery (the published report the client sees). Approval already waited for the period's
 * reconciliations; delivery waits for the close's approval too.
 */
export function CompleteReportDialog({
  bookkeepingClientId,
  engagementId,
  clientName,
  onClose,
  onNotice,
}: {
  bookkeepingClientId: string;
  engagementId: string;
  clientName: string;
  onClose: () => void;
  onNotice: Notice;
}) {
  const approved = useApiQuery([...BK_KEY, 'approved-reports', bookkeepingClientId], () =>
    api.bookkeeping.clientReports(bookkeepingClientId, { status: 'APPROVED', pageSize: 50 }),
  );
  const [pick, setPick] = useState('');
  const [chosen, setChosen] = useState<BookkeepingReportRow>();
  if (chosen)
    return (
      <DeliverDialog
        row={chosen}
        engagementId={engagementId}
        onClose={onClose}
        onNotice={onNotice}
      />
    );
  const items = approved.data?.items ?? [];
  return (
    <Modal
      open
      title="Mark Report Complete"
      subtitle={clientName}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!pick} onClick={() => setChosen(items.find((r) => r.id === pick))}>
            Continue
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="complete-report-dialog">
        <p className="text-sm text-text">
          Completing a report delivers it to the client and records who delivered it and when; the
          next report date then follows the client&apos;s cadence. Only an approved report can be
          completed, and a report of a period waits for the period&apos;s reconciliations and close.
        </p>
        {items.length === 0 ? (
          <p className={quiet}>
            {approved.isPending
              ? 'Loading…'
              : 'No approved report for this client yet. Send one for review and approve it in Reports first.'}
          </p>
        ) : (
          <Select
            label="Approved report"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            options={[
              { value: '', label: 'Choose…' },
              ...items.map((r) => ({ value: r.id, label: `${r.name} · ${r.periodLabel}` })),
            ]}
          />
        )}
      </div>
    </Modal>
  );
}

/** Delivery links the published report the client sees (the workspace's reports). */
function DeliverDialog({
  row,
  engagementId,
  onClose,
  onNotice,
}: {
  row: BookkeepingReportRow;
  engagementId: string | null;
  onClose: () => void;
  onNotice: Notice;
}) {
  const act = useAct(onNotice);
  const owner = useApiQuery([...BK_KEY, 'engagement', row.bookkeepingClientId], () =>
    engagementId ? Promise.resolve(null) : api.bookkeeping.getClient(row.bookkeepingClientId),
  );
  const eid = engagementId ?? owner.data?.engagementId ?? null;
  const published = useApiQuery([...BK_KEY, 'published', eid ?? 'none'], () =>
    eid ? api.workspaces.reports(eid, { status: 'PUBLISHED', limit: 50 }) : Promise.resolve(null),
  );
  const [pick, setPick] = useState('');
  const items = published.data?.items ?? [];
  return (
    <Modal
      open
      title="Deliver to the Client"
      subtitle={`${row.name} · ${row.periodLabel}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!pick}
            onClick={async () => {
              await act(
                () => api.bookkeeping.deliverReport(row.id, { engagementReportId: pick }),
                'Delivered.',
              );
              onClose();
            }}
          >
            Deliver
          </Button>
        </>
      }
    >
      <div data-testid="deliver-dialog">
        {items.length === 0 ? (
          <p className={quiet}>
            {published.isPending
              ? 'Loading…'
              : 'There is no published report for this client yet. Publish one in the client workspace first.'}
          </p>
        ) : (
          <Select
            label="Published report"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            options={[
              { value: '', label: 'Choose…' },
              ...items.map((r) => ({
                value: r.id,
                label: `${r.title}${r.periodLabel ? ` · ${r.periodLabel}` : ''}`,
              })),
            ]}
          />
        )}
      </div>
    </Modal>
  );
}

function NoteDialog({
  title,
  confirm,
  onConfirm,
  onClose,
}: {
  title: string;
  confirm: string;
  onConfirm: (note: string) => Promise<void>;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  return (
    <Modal
      open
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              // Flow-N4: a report goes back only with its reason.
              if (!note.trim()) {
                setMissing(true);
                return;
              }
              setBusy(true);
              await onConfirm(note.trim());
              onClose();
            }}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <Input
        label="Reason"
        required
        value={note}
        error={missing ? 'Say why the report goes back.' : undefined}
        hint="The preparer sees this on the report."
        onChange={(e) => {
          setNote(e.target.value);
          setMissing(false);
        }}
      />
    </Modal>
  );
}

/**
 * The moves of one report: start, choose the reviewer, send for review, send back, approve,
 * deliver. Approve and Send Back are for an Owner or Admin and the assigned reviewer (the API
 * decides; Review 3, Flow-N4).
 */
export function ReportMenu({
  row,
  engagementId,
  onNotice,
  canManage = true,
}: {
  row: BookkeepingReportRow;
  engagementId: string | null;
  onNotice: Notice;
  canManage?: boolean;
}) {
  const act = useAct(onNotice);
  const firmDay = useFirmDayText();
  const [dialog, setDialog] = useState<
    'back' | 'deliver' | 'figures' | 'draft' | 'reviewer' | 'custom'
  >();
  const beforeReview = row.status === 'NOT_STARTED' || row.status === 'IN_PROGRESS';
  const draft = canOpenDraft(row);
  // BK-RPT: every report shows its figures and versions.
  const items: ActionMenuItem[] = [
    // Review 3 (Flow-N1): a report in progress opens as a draft to check before review.
    ...(draft
      ? [{ label: 'Open Draft', icon: PencilSimple, onSelect: () => setDialog('draft') }]
      : []),
    // Review 3 (Flow-N11): a Custom report's title, sections, filters and notes.
    ...(canEditCustom(row)
      ? [{ label: 'Edit Custom Report', onSelect: () => setDialog('custom') }]
      : []),
    { label: 'Figures & Versions', onSelect: () => setDialog('figures') },
  ];
  if (row.status === 'NOT_STARTED')
    items.push({
      label: 'Start Report',
      icon: Play,
      onSelect: () => void act(() => api.bookkeeping.startReport(row.id), 'Report started.'),
    });
  if (beforeReview)
    items.push({
      label: 'Choose Reviewer',
      icon: UserCheck,
      onSelect: () => setDialog('reviewer'),
    });
  if (row.status === 'IN_PROGRESS')
    items.push({
      label: 'Send for Review',
      icon: PaperPlaneTilt,
      onSelect: () =>
        void act(
          () => api.bookkeeping.submitReport(row.id),
          (r) => (r.status === 'APPROVED' ? 'Approved: no review step.' : 'Sent for review.'),
        ),
    });
  if (canManage && (row.status === 'IN_REVIEW' || row.status === 'APPROVED'))
    items.push({ label: 'Send Back', icon: ArrowUUpLeft, onSelect: () => setDialog('back') });
  if (canManage && row.status === 'IN_REVIEW')
    items.push({
      label: 'Approve',
      icon: CheckCircle,
      onSelect: () => void act(() => api.bookkeeping.approveReport(row.id), 'Approved.'),
    });
  if (canManage && row.status === 'APPROVED')
    items.push({
      label: 'Deliver to Client',
      icon: UploadSimple,
      onSelect: () => setDialog('deliver'),
    });
  return (
    <>
      {row.status !== 'DELIVERED' ? (
        <span
          className="mr-2 hidden whitespace-nowrap text-xs text-muted md:inline"
          data-testid="report-reviewer"
        >
          {reviewText(row)}
        </span>
      ) : null}
      {row.status === 'DELIVERED' && row.deliveredAt ? (
        <span className="mr-2 text-xs text-muted">Delivered {firmDay(row.deliveredAt)}</span>
      ) : null}
      {draft ? (
        <button
          type="button"
          className="mr-2 inline-flex min-h-8 items-center gap-1 rounded-control border border-action bg-surface px-3 text-xs font-medium text-action hover:bg-accent-soft"
          onClick={() => setDialog('draft')}
        >
          <PencilSimple aria-hidden weight="fill" className="size-3.5" /> Open Draft
        </button>
      ) : null}
      <ActionMenu
        label={`Actions for ${row.name}`}
        trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-5" />}
        sections={[{ items }]}
        align="right"
      />
      {dialog === 'back' ? (
        <NoteDialog
          title="Send the report back"
          confirm="Send Back"
          onClose={() => setDialog(undefined)}
          onConfirm={async (note) =>
            void (await act(() => api.bookkeeping.sendReportBack(row.id, { note }), 'Sent back.'))
          }
        />
      ) : null}
      {dialog === 'reviewer' ? (
        <ReviewerDialog
          row={row}
          clientId={row.bookkeepingClientId}
          subtitle={`${row.name} · ${row.periodLabel}`}
          onClose={() => setDialog(undefined)}
          onSave={(body) =>
            act(() => api.bookkeeping.setReportReview(row.id, body), 'Reviewer saved.')
          }
        />
      ) : null}
      {dialog === 'draft' ? (
        <ReportDraftDialog row={row} onClose={() => setDialog(undefined)} onNotice={onNotice} />
      ) : null}
      {dialog === 'custom' ? (
        <CustomReportDialog row={row} onClose={() => setDialog(undefined)} onNotice={onNotice} />
      ) : null}
      {dialog === 'figures' ? (
        <ReportFiguresDialog row={row} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'deliver' ? (
        <DeliverDialog
          row={row}
          engagementId={engagementId}
          onClose={() => setDialog(undefined)}
          onNotice={onNotice}
        />
      ) : null}
    </>
  );
}
