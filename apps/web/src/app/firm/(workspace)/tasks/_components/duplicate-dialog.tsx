'use client';

import type { TaskDetail } from '@firmivra/types';
import { Button, Checkbox, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { beforeText } from './task-form-parts';
import { TASKS_KEY, TASK_ERRORS, timeText } from './task-shared';

/** A reminder rule in words: "1 day before, at 9:00 AM", "2 hours before". */
export function reminderText(r: TaskDetail['reminders'][number]): string {
  const when =
    r.unit && r.amount
      ? beforeText(r.amount, r.unit)
      : r.daysBefore === 0
        ? 'Same day'
        : `${r.daysBefore} day${r.daysBefore === 1 ? '' : 's'} before`;
  return `${when}${r.timeOfDay ? `, at ${timeText(r.timeOfDay)}` : ''}`;
}

const CHANNEL: Record<string, string> = { EMAIL: 'email', SMS: 'text message' };

/** How a reminder reaches people: in the app, by email, by text. */
function channelText(r: TaskDetail['reminders'][number]): string {
  const ways = [...(r.inApp ? ['in the app'] : []), ...r.channels.map((c) => CHANNEL[c] ?? c)];
  return ways.length ? ways.join(', ') : 'in the app';
}

/**
 * Tasks Review 3 R06: Duplicate Task asks first. The copy starts with its reminders off and hidden
 * from the client, whatever the source has; staff turn either on here, with a preview of who
 * would be reminded and when, and of what the client would see. The source is not changed.
 */
export function DuplicateDialog({
  taskId,
  onClose,
  onDuplicated,
  onFailed,
}: {
  taskId: string;
  onClose: () => void;
  onDuplicated: (copy: TaskDetail) => void;
  onFailed: (message: string) => void;
}) {
  const source = useApiQuery([...TASKS_KEY, 'task', taskId], () => api.taskWork.task(taskId));
  const t = source.data;
  const [keepReminders, setKeepReminders] = useState(false);
  const [keepClientVisible, setKeepClientVisible] = useState(false);
  // One key per dialog: a retry after a lost answer returns the copy the first save made.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const duplicate = useApiMutation(
    () =>
      api.taskWork.duplicate(taskId, {
        idempotencyKey,
        ...(keepReminders ? { keepReminders: true } : {}),
        ...(keepClientVisible ? { keepClientVisible: true } : {}),
      }),
    { invalidate: [...TASKS_KEY] },
  );
  const people = t
    ? [t.assignedTo?.name, ...t.additionalAssignees.map((a) => a.name)].filter(
        (n): n is string => !!n,
      )
    : [];
  const box = 'rounded-control border border-border bg-canvas p-3 text-sm';
  return (
    <Modal
      open
      title="Duplicate Task"
      subtitle={t ? `A new open copy of ${t.title}.` : 'Loading…'}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4 text-sm" data-testid="duplicate-dialog">
        <p className="text-text">
          The copy keeps the title, client, dates, type, priority, assignees and checklist. It
          starts with no reminders and hidden from the client; turn either on below. The original
          task is not changed, and its files are not copied.
        </p>
        {t ? (
          <>
            <div className="flex flex-col gap-2">
              <Checkbox
                label={`Copy the reminders (${t.reminders.length})`}
                checked={keepReminders}
                disabled={t.reminders.length === 0}
                onChange={(e) => setKeepReminders(e.target.checked)}
                data-testid="duplicate-keep-reminders"
              />
              {t.reminders.length === 0 ? (
                <p className="text-muted">The original task has no reminders.</p>
              ) : keepReminders ? (
                <div className={box} data-testid="duplicate-reminder-preview">
                  <p className="font-medium text-heading">
                    Goes to: {people.length ? people.join(', ') : 'the task’s assignee once set'}{' '}
                    (staff on the task, never the client)
                  </p>
                  <ul className="mt-1 list-disc pl-5 text-text">
                    {t.reminders.map((r, i) => (
                      <li key={`${r.id ?? i}`}>
                        {reminderText(r)}, {channelText(r)}
                      </li>
                    ))}
                  </ul>
                  {t.dueOn ? null : (
                    <p className="mt-1 text-muted">They start once the copy has a due date.</p>
                  )}
                </div>
              ) : null}
            </div>
            <div className="flex flex-col gap-2">
              <Checkbox
                label="Show the copy to the client"
                checked={keepClientVisible}
                disabled={!t.clientVisible}
                onChange={(e) => setKeepClientVisible(e.target.checked)}
                data-testid="duplicate-keep-visible"
              />
              {!t.clientVisible ? (
                <p className="text-muted">The original task is not visible to the client.</p>
              ) : keepClientVisible ? (
                <div className={box} data-testid="duplicate-client-preview">
                  <p className="font-medium text-heading">
                    {t.client.displayName} will see in their portal:
                  </p>
                  <p className="mt-1 text-text">
                    the title “{t.title} (Copy)”, your instructions, the due date, where it stands
                    and the checklist. Never internal notes, the assignee, priority or a blocked
                    reason; no files until you show them one by one.
                  </p>
                </div>
              ) : null}
            </div>
          </>
        ) : (
          <p className="text-muted">
            {source.isError ? 'This task is not available right now.' : 'Loading…'}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            data-testid="duplicate-confirm"
            disabled={!t || duplicate.isPending}
            onClick={() =>
              duplicate.mutate(undefined, {
                onSuccess: onDuplicated,
                onError: (e) => onFailed(errorMessage(e, TASK_ERRORS)),
              })
            }
          >
            Duplicate
          </Button>
        </div>
      </div>
    </Modal>
  );
}
