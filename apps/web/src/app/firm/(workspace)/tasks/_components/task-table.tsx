'use client';

import type { BulkTaskResult, TaskOverviewQuery, TaskProgress, TaskRow } from '@firmivra/types';
import {
  ActionMenu,
  Badge,
  BulkBar,
  Button,
  type Column,
  Input,
  Modal,
  Select,
  Table,
  Textarea,
  Toast,
} from '@firmivra/ui';
import {
  Archive,
  ArrowsClockwise,
  CalendarBlank,
  CheckCircle,
  Copy,
  DotsThreeVertical,
  Eye,
  Flag,
  PencilSimple,
  Prohibit,
  Repeat,
  Spinner,
  UserSwitch,
  FloppyDisk,
  ArrowCounterClockwise,
  ArrowSquareOut,
  type Icon,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useFirmZone } from '../../../../../lib/firm-zone';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { useMembers } from './task-data';
import {
  PRIORITY_LABEL,
  PROGRESS_LABEL,
  PriorityPill,
  StatusPill,
  TASKS_KEY,
  TASK_ERRORS,
  dueText,
  shortName,
} from './task-shared';
import { OriginLink, useOriginNavigate } from '../../../../../components/origin-link';
import { relatedLabel, relatedLinks, servicesTabTarget, taxReturnPath } from './new-task-href';
import { recordHref } from './related-record';
import { DuplicateDialog } from './duplicate-dialog';
import { usePendingAcknowledgements } from './task-collab';

type Dialog =
  | { kind: 'reassign' | 'due' | 'priority' | 'progress'; ids: string[] }
  | { kind: 'confirm'; action: 'CANCEL' | 'ARCHIVE'; ids: string[] }
  | { kind: 'template'; task: TaskRow }
  | { kind: 'duplicate'; id: string };

interface MenuItem {
  label: string;
  icon: Icon;
  onSelect: () => void;
  danger?: boolean;
  /** Greyed out, with the reason (T-C12). */
  disabled?: string;
}

import { requiredOpenText } from './next-step';
export { requiredOpenText };

/** What a table of tasks offers: sort, page, select, row menu and the bulk bar. */
/**
 * T-D04: the page of the record a task is about (its engagement's workspace, or T-C10 its tax
 * plan or deadline), if it has one. A task on a tax return opens that exact return, never through
 * its engagement (whose own record is its newest return).
 */
const relatedHref = (t: TaskRow): string | null =>
  t.taxReturn ? taxReturnPath(t.taxReturn.id) : (relatedLinks(t).find((l) => l.href)?.href ?? null);

/** T-D04: why a bulk action left a task as it was, in a few words. */
const SKIP_WORDS: Record<string, string> = {
  REQUIRED_ITEMS_OPEN: 'required checklist items are open',
  DEPENDENCY_OPEN: 'its prerequisite is not done',
  TASK_CLOSED: 'it is closed; reopen it first',
  NOT_FOUND: 'not found or not yours',
  SAVE_CONFLICT: 'someone changed it meanwhile',
  TYPE_ARCHIVED: 'its type is archived',
};

/**
 * T-D04: a bulk action's result for the toast: how many changed, and each skipped task by name
 * with the reason ("2 completed, 1 skipped: Collect W-2s (required checklist items are open).").
 */
export function bulkResultText(
  r: BulkTaskResult,
  verb: string,
  rows: readonly Pick<TaskRow, 'id' | 'title'>[],
): string {
  const done = `${r.updated} ${verb}`;
  if (r.skipped.length === 0) return `${done}.`;
  const named = r.skipped.map(
    (x) =>
      `${rows.find((t) => t.id === x.id)?.title ?? 'A task'} (${
        SKIP_WORDS[x.reason] ?? x.reason.toLowerCase().replaceAll('_', ' ')
      })`,
  );
  return `${done}, ${r.skipped.length} skipped: ${named.join('; ')}.`;
}

export function TaskTable({
  query,
  onQuery,
  caption,
  emptyText,
  hideBulk,
  compact,
  inlineStatus,
  newTaskHref = '/tasks/new',
}: {
  query: TaskOverviewQuery;
  onQuery: (change: Partial<TaskOverviewQuery>) => void;
  caption: string;
  emptyText?: string;
  hideBulk?: boolean;
  /** A service workspace's short list (SH4): title, due date, status and the same menu. */
  compact?: boolean;
  /** The status as a dropdown on each open or completed task (SH4). */
  inlineStatus?: boolean;
  /** Where Add Task goes: a service workspace passes its client, service and period. */
  newTaskHref?: string;
}) {
  const zone = useFirmZone();
  const router = useRouter();
  const toOrigin = useOriginNavigate();
  // From a service workspace, a task's own pages get Back to the workspace (SH1).
  const go = (href: string) => (compact ? toOrigin(href) : router.push(href));
  const queries = useQueryClient();
  /**
   * Tasks Review 3 R02: View Related Record opens the record itself; a service with no workspace
   * first looks up the client's services (cached with the Services tab) for its own record.
   */
  const openRelated = async (t: TaskRow) => {
    const href = relatedHref(t)!;
    const at = servicesTabTarget(href);
    if (!at) return go(href);
    const services = await queries
      .fetchQuery({
        queryKey: ['clients', at.clientId, 'services'],
        queryFn: () => api.clients.services(at.clientId),
      })
      .catch(() => undefined);
    go(recordHref(href, services));
  };
  const list = useApiQuery([...TASKS_KEY, 'overview', query], () => api.taskWork.overview(query));
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const rows = list.data?.items ?? [];
  const options = { invalidate: [...TASKS_KEY] };
  const done = (text: string) => () => setMessage({ text, tone: 'success' });
  const fail = (e: unknown) => setMessage({ text: errorMessage(e, TASK_ERRORS), tone: 'error' });
  const complete = useApiMutation((id: string) => api.taskWork.complete(id), options);
  const reopen = useApiMutation((id: string) => api.taskWork.reopen(id), options);
  const restore = useApiMutation((id: string) => api.taskWork.restore(id), options);
  const progress = useApiMutation(
    (v: { id: string; progress: TaskProgress; blockedReason?: string }) =>
      api.taskWork.setProgress(v.id, {
        progress: v.progress,
        ...(v.blockedReason ? { blockedReason: v.blockedReason } : {}),
      }),
    options,
  );
  // TX-F13: Blocked asks why first (the reason shows on the task).
  const [blocking, setBlocking] = useState<TaskRow | null>(null);
  const [reason, setReason] = useState('');
  /** The inline status: a stage of an open task, Completed, or a completed task reopened. */
  const setStatus = (t: TaskRow, value: string) => {
    if (value === 'DONE') {
      complete.mutate(t.id, { onSuccess: done(`${t.title} completed.`), onError: fail });
    } else if (value === 'REOPEN') {
      reopen.mutate(t.id, { onSuccess: done(`${t.title} reopened.`), onError: fail });
    } else if (value === 'BLOCKED') {
      setReason('');
      setBlocking(t);
    } else {
      progress.mutate(
        { id: t.id, progress: value as TaskProgress },
        {
          onSuccess: done(`${t.title}: ${PROGRESS_LABEL[value as TaskProgress]}.`),
          onError: fail,
        },
      );
    }
  };
  const statusCell = (t: TaskRow) =>
    inlineStatus && !t.readOnly && t.status !== 'CANCELLED' ? (
      <select
        aria-label={`Status of ${t.title}`}
        value={t.status === 'DONE' ? 'DONE' : t.progress}
        disabled={complete.isPending || reopen.isPending || progress.isPending}
        onChange={(e) => setStatus(t, e.target.value)}
        className="min-h-8 rounded-control border border-border bg-surface px-2 text-xs text-text"
      >
        {t.status === 'DONE' ? (
          <>
            <option value="DONE">Completed</option>
            <option value="REOPEN">Reopen</option>
          </>
        ) : (
          <>
            {Object.entries(PROGRESS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            <option value="DONE">Completed</option>
          </>
        )}
      </select>
    ) : (
      <StatusPill task={t} />
    );
  const bulk = useApiMutation(
    (body: Parameters<typeof api.taskWork.bulk>[0]) => api.taskWork.bulk(body),
    options,
  );
  const page = Number(query.page ?? 1);
  const size = Number(query.pageSize ?? 10);
  const sort = { id: query.sort ?? 'due', descending: query.direction === 'desc' };

  const pendingAcks = usePendingAcknowledgements();
  const columns: Column<TaskRow>[] = [
    {
      id: 'title',
      label: 'Task Name',
      sortable: true,
      cell: (t) => (
        <div className="flex max-w-72 items-center gap-2">
          <Link
            href={`/tasks/${t.id}`}
            data-testid="task-link"
            title={t.title}
            className="block max-w-56 truncate font-medium text-heading hover:underline"
          >
            {t.title}
          </Link>
          {/* Q36 T-C01: the signed-in member still has to acknowledge this assignment. */}
          {pendingAcks.has(t.id) ? (
            <span data-testid="ack-badge">
              <Badge tone="warning">Acknowledge</Badge>
            </span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'client',
      label: 'Client',
      sortable: true,
      cell: (t) => <span className="text-link">{t.client.displayName}</span>,
    },
    {
      id: 'related',
      label: 'Related To',
      // T-C10: the record or the custom note, never the Service in its place.
      cell: (t) => relatedLabel(t),
    },
    {
      id: 'due',
      label: 'Due Date',
      sortable: true,
      cell: (t) => (
        <span
          data-overdue={t.overdue || undefined}
          aria-label={t.overdue ? `${dueText(t, zone)} (overdue)` : undefined}
          className={t.overdue ? 'font-semibold text-danger' : ''}
        >
          {dueText(t, zone)}
        </span>
      ),
    },
    {
      id: 'priority',
      label: 'Priority',
      sortable: true,
      cell: (t) => <PriorityPill priority={t.priority} />,
    },
    { id: 'status', label: 'Status', sortable: true, cell: statusCell },
    {
      id: 'assigned',
      label: 'Assigned To',
      cell: (t) =>
        t.assignedTo ? (
          <span className="whitespace-nowrap">
            {shortName(t.assignedTo.name)}
            {t.additionalAssigneeCount > 0 ? (
              <span className="text-muted"> +{t.additionalAssigneeCount}</span>
            ) : null}
          </span>
        ) : (
          '—'
        ),
    },
  ];

  const menu = (t: TaskRow): MenuItem[] => {
    const open = t.status === 'OPEN';
    // T-C13: an archived task offers only View and Restore.
    if (t.archivedAt)
      return [
        { label: 'View', icon: Eye, onSelect: () => go(`/tasks/${t.id}`) },
        {
          label: 'Restore',
          icon: ArrowCounterClockwise,
          onSelect: () =>
            restore.mutate(t.id, { onSuccess: done(`${t.title} restored.`), onError: fail }),
        },
      ];
    if (t.readOnly) return [{ label: 'View', icon: Eye, onSelect: () => go(`/tasks/${t.id}`) }];
    return [
      { label: 'View', icon: Eye, onSelect: () => go(`/tasks/${t.id}`) },
      // T-D04: the record the task is about, as the task page's Related To opens it.
      ...(relatedHref(t)
        ? [
            {
              label: 'View Related Record',
              icon: ArrowSquareOut,
              onSelect: () => void openRelated(t),
            },
          ]
        : []),
      { label: 'Edit', icon: PencilSimple, onSelect: () => go(`/tasks/${t.id}/edit`) },
      ...(open
        ? [
            {
              label: 'Mark as In Progress',
              icon: Spinner,
              onSelect: () =>
                progress.mutate(
                  { id: t.id, progress: 'IN_PROGRESS' },
                  { onSuccess: done('Marked in progress.'), onError: fail },
                ),
            },
            {
              label: 'Mark Complete',
              icon: CheckCircle,
              disabled: requiredOpenText(t.checklist.requiredOpen),
              onSelect: () =>
                complete.mutate(t.id, { onSuccess: done(`${t.title} completed.`), onError: fail }),
            },
            {
              label: 'Reassign',
              icon: UserSwitch,
              onSelect: () => setDialog({ kind: 'reassign', ids: [t.id] }),
            },
            {
              label: 'Change Due Date',
              icon: CalendarBlank,
              onSelect: () => setDialog({ kind: 'due', ids: [t.id] }),
            },
            {
              label: 'Change Priority',
              icon: Flag,
              onSelect: () => setDialog({ kind: 'priority', ids: [t.id] }),
            },
          ]
        : [
            {
              label: 'Reopen',
              icon: ArrowCounterClockwise,
              onSelect: () =>
                reopen.mutate(t.id, { onSuccess: done(`${t.title} reopened.`), onError: fail }),
            },
          ]),
      {
        label: 'Duplicate',
        icon: Copy,
        // R06: asks first; the copy's reminders and client visibility start off.
        onSelect: () => setDialog({ kind: 'duplicate', id: t.id }),
      },
      {
        label: 'Convert to Recurring',
        icon: Repeat,
        // Review 2 (TX-F15): the setup opens straight away, and Back keeps the way here.
        onSelect: () => go(`/tasks/${t.id}?convert=recurring`),
      },
      {
        label: 'Save as Template',
        icon: FloppyDisk,
        onSelect: () => setDialog({ kind: 'template', task: t }),
      },
      ...(open
        ? [
            {
              label: 'Cancel Task',
              icon: Prohibit,
              danger: true,
              onSelect: () => setDialog({ kind: 'confirm', action: 'CANCEL', ids: [t.id] }),
            },
          ]
        : []),
      {
        label: 'Archive Task',
        icon: Archive,
        danger: true,
        onSelect: () => setDialog({ kind: 'confirm', action: 'ARCHIVE', ids: [t.id] }),
      },
    ];
  };

  const rowMenu = (t: TaskRow) => (
    <ActionMenu
      label={`Actions for ${t.title}`}
      trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-4" />}
      sections={[{ items: menu(t) }]}
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {!hideBulk && selected.length > 0 ? (
        <BulkBar
          count={selected.length}
          noun="tasks"
          actions={[
            {
              label: 'Reassign',
              icon: UserSwitch,
              onClick: () => setDialog({ kind: 'reassign', ids: selected }),
            },
            {
              label: 'Status',
              icon: ArrowsClockwise,
              onClick: () => setDialog({ kind: 'progress', ids: selected }),
            },
            {
              label: 'Due Date',
              icon: CalendarBlank,
              onClick: () => setDialog({ kind: 'due', ids: selected }),
            },
            {
              label: 'Priority',
              icon: Flag,
              onClick: () => setDialog({ kind: 'priority', ids: selected }),
            },
            {
              label: 'Complete',
              icon: CheckCircle,
              onClick: () =>
                bulk.mutate(
                  { action: 'COMPLETE', ids: selected },
                  {
                    onSuccess: (r) => {
                      setSelected([]);
                      setMessage({
                        text: bulkResultText(r, 'completed', rows),
                        tone: 'success',
                      });
                    },
                    onError: fail,
                  },
                ),
            },
            {
              label: 'Cancel',
              icon: Prohibit,
              danger: true,
              onClick: () => setDialog({ kind: 'confirm', action: 'CANCEL', ids: selected }),
            },
            {
              label: 'Archive',
              icon: Archive,
              danger: true,
              onClick: () => setDialog({ kind: 'confirm', action: 'ARCHIVE', ids: selected }),
            },
          ]}
        />
      ) : null}
      {compact ? (
        <div data-testid="task-list">
          {rows.length === 0 ? (
            <p className="text-sm text-muted">
              {list.isError
                ? 'Tasks are not available right now.'
                : list.isPending
                  ? 'Loading…'
                  : (emptyText ?? 'No tasks yet.')}
            </p>
          ) : (
            <ul className="flex flex-col" aria-label={caption}>
              {rows.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-wrap items-center gap-2 border-t border-divider py-2 text-sm first:border-t-0"
                >
                  <OriginLink
                    href={`/tasks/${t.id}`}
                    className="min-w-0 flex-1 truncate text-link hover:underline"
                  >
                    {t.title}
                  </OriginLink>
                  <span
                    className={`shrink-0 text-xs ${t.overdue ? 'font-semibold text-danger' : 'text-muted'}`}
                  >
                    {dueText(t, zone)}
                  </span>
                  {statusCell(t)}
                  {rowMenu(t)}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div data-testid="task-table" className="relative">
          <Table
            rows={rows}
            columns={columns}
            rowKey={(t) => t.id}
            caption={caption}
            dense
            // T-C08: Actions stay on screen while the columns scroll sideways.
            stickyActions
            // One line per task in 12 px, as task/source/task.jpg draws the table (R1 firm audit).
            tableClassName="[&_th]:!text-xs [&_td]:!text-xs [&_td]:whitespace-nowrap"
            noun="tasks"
            pageSize={size}
            loading={list.isPending}
            emptyTitle={list.isError ? 'Tasks are not available' : 'No tasks'}
            emptyText={
              list.isError
                ? 'We could not load the tasks. Try again in a moment.'
                : (emptyText ?? 'Tasks that match will appear here.')
            }
            emptyAction={
              <Link
                href={newTaskHref}
                className="inline-flex min-h-11 items-center rounded-control bg-action px-4 text-sm font-medium text-on-action"
              >
                Add Task
              </Link>
            }
            {...(hideBulk ? {} : { selection: { selected, onChange: setSelected } })}
            rowActions={rowMenu}
            server={{
              page: list.data?.page ?? 1,
              total: list.data?.total ?? 0,
              hasNext: (list.data?.page ?? 1) * size < (list.data?.total ?? 0),
              hasPrevious: (list.data?.page ?? 1) > 1,
              onNext: () => onQuery({ page: page + 1 }),
              onPrevious: () => onQuery({ page: Math.max(1, page - 1) }),
              onPage: (page) => onQuery({ page }),
              sort,
              onSort: (next) =>
                onQuery({
                  sort: next.id as TaskOverviewQuery['sort'],
                  direction: next.descending ? 'desc' : 'asc',
                  page: 1,
                }),
            }}
          />
        </div>
      )}
      {dialog &&
      dialog.kind !== 'template' &&
      dialog.kind !== 'confirm' &&
      dialog.kind !== 'duplicate' ? (
        <ChangeDialog
          kind={dialog.kind}
          ids={dialog.ids}
          rows={rows}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setSelected([]);
            setMessage({ text, tone: 'success' });
          }}
        />
      ) : null}
      {dialog?.kind === 'confirm' ? (
        <Modal
          open
          title={dialog.action === 'CANCEL' ? 'Cancel these tasks?' : 'Archive these tasks?'}
          subtitle={
            dialog.action === 'CANCEL'
              ? 'A cancelled task stays in the history.'
              : 'Archived tasks leave the lists and can be restored.'
          }
          onClose={() => setDialog(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialog(null)}>
                Keep
              </Button>
              <Button
                disabled={bulk.isPending}
                onClick={() =>
                  bulk.mutate(
                    { action: dialog.action, ids: dialog.ids, confirm: true },
                    {
                      onSuccess: (r) => {
                        setDialog(null);
                        setSelected([]);
                        setMessage({
                          text: bulkResultText(
                            r,
                            dialog.action === 'CANCEL' ? 'cancelled' : 'archived',
                            rows,
                          ),
                          tone: 'success',
                        });
                      },
                      onError: fail,
                    },
                  )
                }
              >
                {dialog.action === 'CANCEL' ? 'Cancel Tasks' : 'Archive Tasks'}
              </Button>
            </>
          }
        >
          <p className="text-sm text-text">{dialog.ids.length} task(s).</p>
        </Modal>
      ) : null}
      {dialog?.kind === 'duplicate' ? (
        <DuplicateDialog
          taskId={dialog.id}
          onClose={() => setDialog(null)}
          onDuplicated={(copy) => go(`/tasks/${copy.id}/edit`)}
          onFailed={(text) => {
            setDialog(null);
            setMessage({ text, tone: 'error' });
          }}
        />
      ) : null}
      {dialog?.kind === 'template' ? (
        <TemplateDialog
          task={dialog.task}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setMessage({ text, tone: 'success' });
          }}
        />
      ) : null}
      <Modal
        open={blocking !== null}
        title="Why is this task blocked?"
        onClose={() => setBlocking(null)}
        footer={
          <>
            <Button variant="outline" onClick={() => setBlocking(null)}>
              Cancel
            </Button>
            <Button
              disabled={!reason.trim() || progress.isPending}
              onClick={() => {
                const t = blocking;
                if (!t) return;
                progress.mutate(
                  { id: t.id, progress: 'BLOCKED', blockedReason: reason.trim() },
                  {
                    onSuccess: () => {
                      setBlocking(null);
                      done(`${t.title}: Blocked.`)();
                    },
                    onError: fail,
                  },
                );
              }}
            >
              Mark Blocked
            </Button>
          </>
        }
      >
        <Textarea
          label="Reason *"
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          hint="Shown on the task, so the next person knows what it waits for."
        />
      </Modal>
    </div>
  );
}

/** Reassign, due date, priority and status for one task or the selected ones (the bulk call). */
function ChangeDialog({
  kind,
  ids,
  rows,
  onClose,
  onDone,
}: {
  kind: 'reassign' | 'due' | 'priority' | 'progress';
  ids: string[];
  rows: readonly TaskRow[];
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const { members } = useMembers();
  const [who, setWho] = useState('');
  const [date, setDate] = useState('');
  const [priority, setPriority] = useState<'HIGH' | 'MEDIUM' | 'LOW'>('MEDIUM');
  const [stage, setStage] = useState<keyof typeof PROGRESS_LABEL>('IN_PROGRESS');
  const bulk = useApiMutation(
    () => {
      if (kind === 'reassign')
        return api.taskWork.bulk({ action: 'REASSIGN', ids, assignedUserId: who || null });
      if (kind === 'due') return api.taskWork.bulk({ action: 'SET_DUE_DATE', ids, dueOn: date });
      if (kind === 'priority') return api.taskWork.bulk({ action: 'SET_PRIORITY', ids, priority });
      return api.taskWork.bulk({ action: 'SET_PROGRESS', ids, progress: stage });
    },
    { invalidate: [...TASKS_KEY] },
  );
  const title = {
    reassign: 'Reassign',
    due: 'Change Due Date',
    priority: 'Change Priority',
    progress: 'Change Status',
  }[kind];
  return (
    <Modal
      open
      title={title}
      subtitle={`${ids.length} task(s)`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={bulk.isPending || (kind === 'due' && !date)}
            onClick={() =>
              bulk.mutate(undefined, {
                onSuccess: (r) => onDone(bulkResultText(r, 'updated', rows)),
              })
            }
          >
            Apply
          </Button>
        </>
      }
    >
      {kind === 'reassign' ? (
        <Select
          label="Assign to"
          value={who}
          onChange={(e) => setWho(e.target.value)}
          options={[
            { value: '', label: 'Unassigned' },
            ...members.map((m) => ({ value: m.userId, label: m.name })),
          ]}
        />
      ) : null}
      {kind === 'due' ? (
        <Input
          label="New due date"
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      ) : null}
      {kind === 'priority' ? (
        <Select
          label="Priority"
          value={priority}
          onChange={(e) => setPriority(e.target.value as typeof priority)}
          options={Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label }))}
        />
      ) : null}
      {kind === 'progress' ? (
        <Select
          label="Status"
          value={stage}
          onChange={(e) => setStage(e.target.value as typeof stage)}
          options={Object.entries(PROGRESS_LABEL).map(([value, label]) => ({ value, label }))}
        />
      ) : null}
      {bulk.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(bulk.error, TASK_ERRORS)}
        </p>
      ) : null}
    </Modal>
  );
}

function TemplateDialog({
  task,
  onClose,
  onDone,
}: {
  task: TaskRow;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [name, setName] = useState(task.title);
  const save = useApiMutation(() => api.taskWork.saveAsTemplate(task.id, { name: name.trim() }), {
    invalidate: [...TASKS_KEY],
  });
  return (
    <Modal
      open
      title="Save as Template"
      subtitle="A template keeps the type, priority, checklist and reminders, not the client."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!name.trim() || save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: () => onDone('Template saved.') })}
          >
            Save Template
          </Button>
        </>
      }
    >
      <Input
        label="Template name"
        value={name}
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
      />
      {save.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(save.error, TASK_ERRORS)}
        </p>
      ) : null}
    </Modal>
  );
}
