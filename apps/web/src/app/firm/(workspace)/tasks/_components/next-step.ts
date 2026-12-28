import type { TaskDetail } from '@firmivra/types';

/** T-C12: "2 required checklist items are open", or undefined when Complete may be used. */
export function requiredOpenText(requiredOpen: number): string | undefined {
  if (requiredOpen <= 0) return undefined;
  return `${requiredOpen} required checklist item${requiredOpen === 1 ? ' is' : 's are'} open`;
}

/**
 * Tasks Review 3 R09: what a task needs next, shown at the top of its page: the blocker first
 * (the prerequisite to finish, with its link, or the reason it was marked Blocked) and how to
 * resolve it, then required checklist items, then an overdue date, else the next step of the work.
 */
export interface NextStep {
  kind: 'blocked' | 'attention' | 'next' | 'done' | 'closed';
  title: string;
  text: string;
  link?: { href: string; label: string };
}

export type NextStepShape = Pick<
  TaskDetail,
  | 'status'
  | 'progress'
  | 'archivedAt'
  | 'blocked'
  | 'dependsOn'
  | 'blockedReason'
  | 'checklist'
  | 'overdue'
  | 'dueOn'
  | 'dueTime'
  | 'allDay'
>;

/** `due` is the due date in words (dueText), for the steps that name it; null without a due date. */
export function nextStep(t: NextStepShape, due: string | null): NextStep {
  const dueNote = due ? `; due ${due}` : '';
  if (t.archivedAt)
    return {
      kind: 'closed',
      title: 'Archived',
      text: 'Restore it to work on it again; until then it stays out of the task lists.',
    };
  if (t.status === 'DONE')
    return {
      kind: 'done',
      title: 'Completed',
      text: 'Nothing left to do. Reopen it if more work is needed.',
    };
  if (t.status === 'CANCELLED')
    return { kind: 'closed', title: 'Cancelled', text: 'This task is no longer worked.' };
  if (t.dependsOn && t.dependsOn.status !== 'DONE')
    return {
      kind: 'blocked',
      title: `Blocked by ${t.dependsOn.title}`,
      text: `${t.dependsOn.title} must be completed first; until then this task cannot be started or completed. Complete that task, or remove the prerequisite under Edit, Depends on.`,
      link: { href: `/tasks/${t.dependsOn.id}`, label: `Open ${t.dependsOn.title}` },
    };
  if (t.progress === 'BLOCKED')
    return {
      kind: 'blocked',
      title: 'Blocked',
      text: `${t.blockedReason ? `${t.blockedReason}. ` : ''}When this is resolved, set the progress back to In Progress under Edit.`,
    };
  const required = requiredOpenText(t.checklist.requiredOpen);
  if (required)
    return {
      kind: 'attention',
      title: 'Next: finish the checklist',
      text: `${required}. Tick them under Checklist / Subtasks, then Complete.`,
    };
  if (t.overdue)
    return {
      kind: 'attention',
      title: 'Overdue',
      text: `It was due ${due}. Complete it, or change the due date under Edit.`,
    };
  if (t.progress === 'WAITING')
    return {
      kind: 'next',
      title: 'Waiting',
      text: `Waiting on someone else. Set it to In Progress when the work can go on${dueNote}.`,
    };
  if (t.progress === 'IN_PROGRESS')
    return {
      kind: 'next',
      title: 'Next: complete it',
      text: `Complete it when the work is done${dueNote}.`,
    };
  return {
    kind: 'next',
    title: 'Next: start the work',
    text: `Mark it In Progress when the work begins, and Complete when it is done${dueNote}.`,
  };
}
