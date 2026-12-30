import type { ComplianceDeadline } from '@firmivra/types';
import type { ChecklistChoice } from '../../../../../components/checklist-from-template';
import { dayText } from './day-text';

type Deadline = Pick<ComplianceDeadline, 'name' | 'dueOn' | 'daysUntilDue' | 'assignedTo'>;

/** The longest title a task takes. */
const TITLE_LIMIT = 200;
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** M16: how close the deadline is, in the words a reminder and an escalation need. */
export const dueText = (d: Pick<Deadline, 'dueOn' | 'daysUntilDue'>): string =>
  d.daysUntilDue < 0
    ? `was due ${dayText(d.dueOn)} (${days(-d.daysUntilDue)} ago)`
    : `is due ${dayText(d.dueOn)}${d.daysUntilDue === 0 ? ' (today)' : ` (in ${days(d.daysUntilDue)})`}`;

/** M16: the deadline's own checklist, due on its date unless that day has passed. */
export const deadlineChecklist = (d: Deadline): ChecklistChoice => ({
  value: 'deadline',
  label: 'Deadline checklist',
  title: `Deadline checklist: ${d.name}`.slice(0, TITLE_LIMIT),
  details: `${d.name} ${dueText(d)}.`,
  ...(d.daysUntilDue >= 0 ? { dueOn: d.dueOn } : {}),
});

/** M16: the escalation, a task for one of the firm's managers that says where it stands. */
export const deadlineEscalation = (
  d: Deadline,
  managers: readonly { userId: string; name: string }[],
): ChecklistChoice => ({
  value: 'escalation',
  label: 'Escalation',
  title: `Escalation: ${d.name}`.slice(0, TITLE_LIMIT),
  details: `${d.name} ${dueText(d)}. ${d.assignedTo ? `Assigned to ${d.assignedTo.name}.` : 'Nobody is assigned to it.'}`,
  assignees: managers,
});

/** The deadline's own date in a template's words; any other field stays for staff to replace. */
export const withDueDate = (text: string, dueOn: string): string =>
  text.replaceAll('[Due Date]', dayText(dueOn));
