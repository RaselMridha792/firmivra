'use client';

import type { ComplianceDeadline, DeadlineSource, DeadlineType } from '@firmivra/types';
import { COMPLIANCE_STATES } from '@firmivra/types';
import {
  Badge,
  Button,
  Checkbox,
  Input,
  Modal,
  Radio,
  Textarea,
  Toast,
  Toggle,
} from '@firmivra/ui';
import {
  ArrowLeft,
  Bank,
  CalendarPlus,
  CheckCircle,
  MinusCircle,
  Plus,
  X,
  XCircle,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { ORIGIN_PARAM, safeOrigin, withOrigin } from '../../../../../lib/origin';
import { RequireRole } from '../../../../../components/require-role';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { useClients, useMembers, useSettings } from './compliance-data';
import {
  COMPLIANCE_ERRORS,
  COMPLIANCE_KEY,
  Label,
  PRIORITY_LABEL,
  STATUS_LABEL,
  SOURCE_LABEL,
  Section,
  Selectbox,
  TYPE_LABEL,
  TYPE_OPTIONS,
  dayText,
  quiet,
  subtle,
  timeText,
} from './compliance-shared';
import {
  MODE_LABEL,
  type ReminderDraft,
  RemindersEditor,
  draftsToReminders,
  remindersToDrafts,
} from './deadline-dialogs';
import { ComplianceHelp } from './compliance-help';
import { SaveTemplateDialog, type TemplateSource } from './save-template-dialog';
import { focusFirstError } from './focus-first-error';
import { DeadlineChangePreviewDialog, datesChange } from './change-preview';
import { DeadlineAttachments } from './deadline-attachments';
import {
  OUTCOME_LABEL,
  OUTCOME_TONE,
  type TaskResultRow,
  taskResultText,
  unmovedRow,
} from './linked-task-results';

const ENTITY_TYPES = [
  'Sole Proprietor',
  'Single-Member LLC',
  'LLC (Multi-Member)',
  'S Corporation',
  'C Corporation',
  'Partnership',
  'Nonprofit',
];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
// CD-F08 (Octavia, Oct 28): a specific month, a fiscal year's end and a custom period as well as
// the year and its quarters. The period is the deadline's own text (up to 60 characters).
const PERIODS = [
  'Annual',
  'Q1 (Jan – Mar)',
  'Q2 (Apr – Jun)',
  'Q3 (Jul – Sep)',
  'Q4 (Oct – Dec)',
  'Monthly',
  ...MONTHS.map((m) => `Month of ${m}`),
  ...MONTHS.map((m) => `Fiscal year ending ${m}`),
];
const CUSTOM_PERIOD = '__custom__';
/** Tax years from five ahead back to 2000 (amended and prior-year work). */
const TAX_YEARS = Array.from({ length: new Date().getFullYear() + 5 - 2000 + 1 }, (_, i) =>
  String(new Date().getFullYear() + 5 - i),
);
const JURISDICTIONS = [
  { value: '', label: 'Select jurisdiction' },
  { value: 'FEDERAL', label: 'Federal' },
  { value: 'STATE', label: 'State' },
  { value: 'LOCAL', label: 'Local' },
  { value: 'INTERNAL', label: 'Internal' },
];
const STATUSES = ['UPCOMING', 'IN_PROGRESS', 'WAITING_ON_CLIENT'] as const;

interface Pick {
  id: string;
  label: string;
}
interface Form {
  name: string;
  type: DeadlineType;
  source: DeadlineSource;
  description: string;
  clientId: string;
  entityType: string;
  taxYear: string;
  filingPeriod: string;
  engagementId: string;
  relatedForm: string;
  agency: string;
  jurisdiction: string;
  state: string;
  dueOn: string;
  dueTime: string;
  statutoryDueOn: string;
  overrideReason: string;
  paymentDueOn: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  status: (typeof STATUSES)[number];
  remindersOn: boolean;
  /** D04: the firm's default reminders, which the deadline then follows. */
  defaultReminders: boolean;
  reminders: ReminderDraft[];
  createTask: boolean;
  taskTemplateId: string;
  assignOn: boolean;
  assignedUserId: string;
  recurring: boolean;
  clientVisible: boolean;
  internalNotes: string;
  clientNotes: string;
  tasks: Pick[];
  documents: Pick[];
  links: Pick[];
}

const blank = (): Form => ({
  name: '',
  type: 'TAX_FILING',
  source: 'FIRM',
  description: '',
  clientId: '',
  entityType: '',
  taxYear: String(new Date().getFullYear()),
  filingPeriod: '',
  engagementId: '',
  relatedForm: '',
  agency: '',
  jurisdiction: '',
  state: '',
  dueOn: '',
  dueTime: '',
  statutoryDueOn: '',
  overrideReason: '',
  paymentDueOn: '',
  priority: 'MEDIUM',
  status: 'UPCOMING',
  remindersOn: true,
  defaultReminders: true,
  reminders: [],
  createTask: false,
  taskTemplateId: '',
  assignOn: false,
  assignedUserId: '',
  recurring: false,
  clientVisible: false,
  internalNotes: '',
  clientNotes: '',
  tasks: [],
  documents: [],
  links: [],
});

const fromDeadline = (d: ComplianceDeadline): Form => ({
  name: d.name,
  type: d.type,
  source: d.source,
  description: d.description ?? '',
  clientId: d.client.id,
  entityType: d.entityType ?? '',
  taxYear: d.taxYear ? String(d.taxYear) : '',
  filingPeriod: d.filingPeriod ?? '',
  engagementId: d.engagementId ?? '',
  relatedForm: d.relatedForm ?? '',
  agency: d.agency ?? '',
  jurisdiction: d.jurisdiction ?? '',
  state: d.state ?? '',
  dueOn: d.dueOn,
  dueTime: d.dueTime ?? '',
  statutoryDueOn: d.statutoryDueOn ?? '',
  // D05: a reason belongs to one move of the date, so an edit starts without one.
  overrideReason: '',
  paymentDueOn: d.paymentDueOn ?? '',
  priority: d.priority,
  status: (STATUSES as readonly string[]).includes(d.status)
    ? (d.status as Form['status'])
    : 'UPCOMING',
  remindersOn: d.remindersInherited || d.reminders.length > 0,
  defaultReminders: d.remindersInherited,
  reminders: remindersToDrafts(d.reminders),
  createTask: d.createTask,
  taskTemplateId: d.taskTemplateId ?? '',
  assignOn: d.assignedTo !== null,
  assignedUserId: d.assignedTo?.userId ?? '',
  recurring: false,
  clientVisible: d.clientVisible,
  internalNotes: d.internalNotes ?? '',
  clientNotes: d.clientNotes ?? '',
  tasks: d.tasks.map((t) => ({ id: t.id, label: t.title })),
  documents: d.documents.map((x) => ({ id: x.documentId, label: x.fileName })),
  links: d.relatedDeadlines.map((r) => ({ id: r.id, label: r.name })),
});

/** /compliance/new and /compliance/[id]/edit. */
export function DeadlineFormScreen({ id }: { id?: string }) {
  // A new deadline loads nothing: null, as a query may not answer undefined.
  const deadline = useApiQuery([...COMPLIANCE_KEY, 'deadline', id ?? 'new'], async () =>
    id ? api.compliance.getDeadline(id) : null,
  );
  if (id && !deadline.data) {
    return (
      <div className="flex min-w-0 flex-col gap-4" data-testid="deadline-form-loading">
        <Link
          href="/compliance"
          className="flex w-fit items-center gap-2 text-sm font-medium text-link"
        >
          <ArrowLeft aria-hidden weight="bold" className="size-4" /> Back to Compliance &amp;
          Deadlines
        </Link>
        <p className={quiet}>
          {deadline.isError ? 'This deadline is not available right now.' : 'Loading…'}
        </p>
      </div>
    );
  }
  // The form starts again from the deadline after a Reopen (closed to open), never after a save:
  // a save goes on to the deadline's page.
  const open = !deadline.data || (STATUSES as readonly string[]).includes(deadline.data.status);
  return (
    <DeadlineForm key={`${id ?? 'new'}-${open}`} id={id} initial={deadline.data ?? undefined} />
  );
}

function Related({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function Chips({
  items,
  onRemove,
  empty,
}: {
  items: Pick[];
  onRemove: (id: string) => void;
  empty: string;
}) {
  if (items.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((x) => (
        <li
          key={x.id}
          className="flex max-w-full items-center gap-2 rounded-lg border border-divider bg-canvas px-3 py-1.5 text-sm text-heading"
        >
          <span className="truncate">{x.label}</span>
          <button
            type="button"
            aria-label={`Remove ${x.label}`}
            onClick={() => onRemove(x.id)}
            className="text-muted hover:text-danger"
          >
            <X aria-hidden weight="bold" className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A small "+ Link Task" row: pick from the list, then add. */
function Adder({
  label,
  options,
  disabled,
  onAdd,
}: {
  label: string;
  options: Pick[];
  disabled?: boolean;
  onAdd: (item: Pick) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  if (!open) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-sm font-medium text-link disabled:text-muted"
      >
        <Plus aria-hidden weight="bold" className="size-4" /> {label}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Selectbox
        label={label}
        value={value}
        onChange={(v) => {
          setValue('');
          const item = options.find((o) => o.id === v);
          if (item) onAdd(item);
          setOpen(false);
        }}
        options={[
          { value: '', label: options.length ? 'Choose…' : 'Nothing to add' },
          ...options.map((o) => ({ value: o.id, label: o.label })),
        ]}
      />
    </div>
  );
}

function DeadlineForm({
  id,
  initial,
}: {
  id: string | undefined;
  initial: ComplianceDeadline | undefined;
}) {
  const router = useRouter();
  // CD-F07 (Octavia, Oct 28): a closed deadline shows as it is (Completed, Not Applicable,
  // Cancelled), read-only, with Reopen first; nothing about it changes by opening Edit.
  const closed = !!initial && !(STATUSES as readonly string[]).includes(initial.status);
  const reopen = useApiMutation(() => api.compliance.reopenDeadline(id ?? ''), {
    invalidate: [...COMPLIANCE_KEY],
  });
  // CD-F05 (Octavia, Oct 28): Cancel returns to the list it was opened from (its view, range and
  // filters), saving nothing.
  const origin = safeOrigin(useSearchParams().get(ORIGIN_PARAM));
  const [f, setF] = useState<Form>(() => (initial ? fromDeadline(initial) : blank()));
  // CD-F08: a saved period that is not one of the choices is a custom one, kept as written.
  const [customPeriod, setCustomPeriod] = useState(
    () => !!initial?.filingPeriod && !PERIODS.includes(initial.filingPeriod),
  );
  const [saved] = useState<Form | undefined>(() => (initial ? fromDeadline(initial) : undefined));
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [message, setMessage] = useState<{ text: string; tone: 'success' | 'error' }>();
  const [asTemplate, setAsTemplate] = useState(false);
  const [previewing, setPreviewing] = useState<'open' | 'again' | 'recurring' | null>(null);
  const [taskPrompt, setTaskPrompt] = useState<{
    after: 'open' | 'again' | 'recurring';
    selectedTaskIds: Set<string>;
  } | null>(null);
  // Compliance R07 (Review Two): after the deadline saves, each chosen task's own result, shown
  // before leaving the form, so one failed task is never reported as done.
  // Compliance Review 3, R07: the API moves each chosen task on its own and answers per task
  // (moved, already due then, or kept with why); tasks not chosen are listed as kept, and Retry
  // Failed sends only the tasks that failed.
  const [taskResults, setTaskResults] = useState<{
    deadline: ComplianceDeadline;
    after: 'open' | 'again' | 'recurring';
    dueOn: string;
    rows: TaskResultRow[];
    retrying: boolean;
    error?: string;
  } | null>(null);
  const [round, setRound] = useState(0);
  const { clients } = useClients();
  const { members } = useMembers();
  const settings = useSettings();
  const templates = useApiQuery([...COMPLIANCE_KEY, 'task-templates'], () =>
    api.taskWork.templates({ status: 'active' }),
  );
  const engagements = useApiQuery([...COMPLIANCE_KEY, 'engagements', f.clientId], async () =>
    f.clientId ? api.engagements.listForClient(f.clientId) : [],
  );
  const clientTasks = useApiQuery([...COMPLIANCE_KEY, 'client-tasks', f.clientId], async () =>
    f.clientId
      ? api.taskWork.overview({ view: 'all', status: 'OPEN', clientId: f.clientId, pageSize: 50 })
      : { items: [] },
  );
  const clientDocs = useApiQuery([...COMPLIANCE_KEY, 'client-docs', f.clientId], async () =>
    f.clientId ? api.documents.list(f.clientId) : { items: [] },
  );
  const clientDeadlines = useApiQuery(
    [...COMPLIANCE_KEY, 'client-deadlines', f.clientId],
    async () =>
      f.clientId
        ? api.compliance.deadlines({ clientId: f.clientId, pageSize: 100 })
        : { items: [] },
  );
  const set = (change: Partial<Form>) => setF((cur) => ({ ...cur, ...change }));

  // D04: the reminders the deadline will have, the firm's default while it follows it.
  const defaults = settings.data?.defaultReminders ?? [];
  const followsDefault = f.remindersOn && f.defaultReminders;
  const remindersNow = () =>
    !followsDefault
      ? f.remindersOn
        ? draftsToReminders(f.reminders)
        : []
      : initial?.remindersInherited
        ? initial.reminders
        : defaults;

  // The statutory date a save leaves, as the API works it out: on an edit it is the one on file,
  // or, for a government or imported deadline without one, the due date it is moved from.
  const dateMoved = !initial || f.dueOn !== initial.dueOn;
  const statutoryOn = !initial
    ? f.statutoryDueOn
    : (initial.statutoryDueOn ??
      (dateMoved && (f.source === 'GOVERNMENT' || f.source === 'IMPORTED') ? initial.dueOn : ''));
  // The API takes a reason only with a move away from the statutory date.
  const overrideNeeded =
    dateMoved && statutoryOn !== '' && f.dueOn !== '' && f.dueOn !== statutoryOn;
  // R07: a task removed from the deadline in this same edit is not offered the new date.
  const linkedTasks = (initial?.tasks ?? []).filter((t) => f.tasks.some((x) => x.id === t.id));

  const taken = (list: Pick[]) => new Set(list.map((x) => x.id));
  const taskChoices = (clientTasks.data?.items ?? [])
    .filter((t) => !taken(f.tasks).has(t.id))
    .map((t) => ({ id: t.id, label: t.title }));
  const docChoices = (clientDocs.data?.items ?? [])
    .filter((d) => !taken(f.documents).has(d.id))
    .map((d) => ({ id: d.id, label: d.fileName }));
  const linkChoices = (clientDeadlines.data?.items ?? [])
    .filter((d) => d.id !== id && !taken(f.links).has(d.id))
    .map((d) => ({ id: d.id, label: `${d.name} · ${dayText(d.dueOn)}` }));

  const options = { invalidate: [...COMPLIANCE_KEY] };
  const save = useApiMutation(async () => {
    const reminders = remindersNow();
    const blankToNull = (v: string) => (v.trim() === '' ? null : v.trim());
    let d: ComplianceDeadline;
    if (id) {
      d = await api.compliance.updateDeadline(id, {
        name: f.name.trim(),
        type: f.type,
        source: f.source,
        description: blankToNull(f.description),
        internalNotes: blankToNull(f.internalNotes),
        clientNotes: blankToNull(f.clientNotes),
        entityType: blankToNull(f.entityType),
        taxYear: f.taxYear ? Number(f.taxYear) : null,
        filingPeriod: blankToNull(f.filingPeriod),
        relatedForm: blankToNull(f.relatedForm),
        agency: blankToNull(f.agency),
        jurisdiction: (f.jurisdiction || null) as ComplianceDeadline['jurisdiction'],
        state: f.state || null,
        dueOn: f.dueOn,
        dueTime: f.dueTime || null,
        ...(overrideNeeded ? { dueOverrideReason: f.overrideReason.trim() } : {}),
        paymentDueOn: f.paymentDueOn || null,
        priority: f.priority,
        status: f.status,
        assignedUserId: f.assignOn && f.assignedUserId ? f.assignedUserId : null,
        clientVisible: f.clientVisible,
        engagementId: f.engagementId || null,
      });
      // D04: its own reminders replace the firm's default; without them it follows it again.
      if (!followsDefault) await api.compliance.saveReminders(id, { reminders });
      else if (!initial?.remindersInherited) await api.compliance.useDefaultReminders(id);
    } else {
      d = await api.compliance.createDeadline({
        clientId: f.clientId,
        name: f.name.trim(),
        type: f.type,
        source: f.source,
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
        ...(f.internalNotes.trim() ? { internalNotes: f.internalNotes.trim() } : {}),
        ...(f.clientNotes.trim() ? { clientNotes: f.clientNotes.trim() } : {}),
        ...(f.entityType ? { entityType: f.entityType } : {}),
        ...(f.taxYear ? { taxYear: Number(f.taxYear) } : {}),
        ...(f.filingPeriod ? { filingPeriod: f.filingPeriod } : {}),
        ...(f.relatedForm.trim() ? { relatedForm: f.relatedForm.trim() } : {}),
        ...(f.agency.trim() ? { agency: f.agency.trim() } : {}),
        ...(f.jurisdiction
          ? { jurisdiction: f.jurisdiction as ComplianceDeadline['jurisdiction'] }
          : {}),
        ...(f.state ? { state: f.state } : {}),
        ...(f.statutoryDueOn ? { statutoryDueOn: f.statutoryDueOn } : {}),
        dueOn: f.dueOn,
        ...(f.dueTime ? { dueTime: f.dueTime } : {}),
        ...(overrideNeeded ? { dueOverrideReason: f.overrideReason.trim() } : {}),
        ...(f.paymentDueOn ? { paymentDueOn: f.paymentDueOn } : {}),
        priority: f.priority,
        status: f.status,
        ...(f.assignOn && f.assignedUserId ? { assignedUserId: f.assignedUserId } : {}),
        clientVisible: f.clientVisible,
        ...(f.engagementId ? { engagementId: f.engagementId } : {}),
        ...(followsDefault ? {} : { reminders }),
        createTask: f.createTask,
        ...(f.createTask && f.taskTemplateId ? { taskTemplateId: f.taskTemplateId } : {}),
      });
    }
    // Related items: only what changed since the deadline was opened.
    const before = saved ?? blank();
    const diff = (now: Pick[], was: Pick[]) => ({
      add: now.filter((x) => !was.some((w) => w.id === x.id)),
      drop: was.filter((w) => !now.some((x) => x.id === w.id)),
    });
    const t = diff(f.tasks, before.tasks);
    const docs = diff(f.documents, before.documents);
    const l = diff(f.links, before.links);
    for (const x of t.add) d = await api.compliance.linkTask(d.id, { taskId: x.id });
    for (const x of t.drop) d = await api.compliance.removeTask(d.id, x.id);
    for (const x of docs.add) d = await api.compliance.addDocument(d.id, { documentId: x.id });
    for (const x of docs.drop) d = await api.compliance.removeDocument(d.id, x.id);
    for (const x of l.add) d = await api.compliance.addLink(d.id, { relatedDeadlineId: x.id });
    for (const x of l.drop) d = await api.compliance.removeLink(d.id, x.id);
    return d;
  }, options);

  const check = (): boolean => {
    const e: Partial<Record<keyof Form, string>> = {};
    if (!f.name.trim()) e.name = 'Enter the deadline name';
    if (!f.clientId) e.clientId = 'Choose a client';
    if (!f.dueOn) e.dueOn = 'Choose the due date';
    if (overrideNeeded && !f.overrideReason.trim()) {
      e.overrideReason = 'Give a reason for changing the statutory date';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const fail = (e: unknown) =>
    setMessage({ text: errorMessage(e, COMPLIANCE_ERRORS), tone: 'error' });
  const executeSave = (after: 'open' | 'again' | 'recurring', tasksToUpdate?: Set<string>) => {
    save.mutate(undefined, {
      onSuccess: async (d) => {
        if (tasksToUpdate && tasksToUpdate.size > 0) {
          const kept = linkedTasks
            .filter((t) => !tasksToUpdate.has(t.id))
            .map((t) => unmovedRow(t, 'KEPT'));
          try {
            const result = await api.compliance.updateLinkedTaskDates(d.id, {
              dueOn: f.dueOn,
              taskIds: [...tasksToUpdate],
            });
            setTaskResults({
              deadline: d,
              after,
              dueOn: f.dueOn,
              rows: [...result.results, ...kept],
              retrying: false,
            });
          } catch (error) {
            setTaskResults({
              deadline: d,
              after,
              dueOn: f.dueOn,
              rows: [
                ...linkedTasks
                  .filter((t) => tasksToUpdate.has(t.id))
                  .map((t) => unmovedRow(t, 'FAILED', errorMessage(error, COMPLIANCE_ERRORS))),
                ...kept,
              ],
              retrying: false,
            });
          }
          return;
        }
        finish(d, after);
      },
      onError: fail,
    });
  };

  // R07: Retry Failed sends only the failed tasks again; the moved ones keep their result.
  const retryFailed = async () => {
    if (!taskResults) return;
    const failed = taskResults.rows.filter((r) => r.outcome === 'FAILED').map((r) => r.taskId);
    if (failed.length === 0) return;
    setTaskResults({ ...taskResults, retrying: true, error: undefined });
    try {
      const result = await api.compliance.updateLinkedTaskDates(taskResults.deadline.id, {
        dueOn: taskResults.dueOn,
        taskIds: failed,
      });
      const fresh = new Map(result.results.map((r) => [r.taskId, r]));
      setTaskResults({
        ...taskResults,
        retrying: false,
        rows: taskResults.rows.map((r) => fresh.get(r.taskId) ?? r),
      });
    } catch (error) {
      setTaskResults({
        ...taskResults,
        retrying: false,
        error: errorMessage(error, COMPLIANCE_ERRORS),
      });
    }
  };

  const finish = (d: ComplianceDeadline, after: 'open' | 'again' | 'recurring') => {
    if (after === 'again') {
      setF(blank());
      setErrors({});
      setRound(round + 1);
      setMessage({ text: `${d.name} saved. Add the next one.`, tone: 'success' });
    } else if (after === 'recurring') {
      router.push(`/compliance/recurring/new?deadline=${d.id}`);
    } else {
      // P08: opened from the deadline, back to that page as it was, its own way back included.
      // Opened from a list, the deadline keeps the way back to it.
      const page = `/compliance/${d.id}`;
      const fromPage = origin !== null && origin.split('?')[0] === page;
      router.push(fromPage ? origin : origin ? withOrigin(page, origin) : page);
    }
  };

  // Compliance Review 3, Red-N4: the dates and reminders an edit would save, for its preview.
  const previewBody = () => ({
    dueOn: f.dueOn,
    source: f.source,
    paymentDueOn: f.paymentDueOn || null,
    reminders: remindersNow(),
  });
  const needsTaskChoice = () => Boolean(id && initial && dateMoved && linkedTasks.length > 0);
  const run = (after: 'open' | 'again' | 'recurring') => {
    if (!check()) {
      focusFirstError();
      return;
    }
    if (id && initial && datesChange(initial, previewBody())) {
      setPreviewing(after);
      return;
    }
    proceed(after);
  };
  const proceed = (after: 'open' | 'again' | 'recurring') => {
    if (needsTaskChoice()) {
      setTaskPrompt({
        after,
        selectedTaskIds: new Set(),
      });
      return;
    }
    executeSave(after);
  };
  // Compliance Review 3, P13 / G11: the template's own fields, from the form as it is; saving
  // it creates no deadline and leaves the form as it was.
  const templateSource = (): TemplateSource => ({
    deadlineName: f.name,
    dueOn: f.dueOn,
    type: f.type,
    ...(f.description.trim() ? { description: f.description.trim() } : {}),
    ...(f.agency.trim() ? { agency: f.agency.trim() } : {}),
    ...(f.relatedForm.trim() ? { relatedForm: f.relatedForm.trim() } : {}),
    ...(f.jurisdiction
      ? { jurisdiction: f.jurisdiction as NonNullable<ComplianceDeadline['jurisdiction']> }
      : {}),
    ...(f.state ? { state: f.state } : {}),
    createTask: f.createTask,
    ...(f.createTask && f.taskTemplateId ? { taskTemplateId: f.taskTemplateId } : {}),
    ...(f.assignOn && f.assignedUserId ? { assignedUserId: f.assignedUserId } : {}),
    clientVisible: f.clientVisible,
    reminders: remindersNow(),
  });

  const clientName =
    clients.find((c) => c.id === f.clientId)?.displayName ?? initial?.client.displayName;
  const summary: [string, string][] = [
    ['Name', f.name || '—'],
    ['Client', clientName ?? '—'],
    ['Type', TYPE_LABEL[f.type]],
    ['Form', f.relatedForm || '—'],
    ['Agency', f.agency || '—'],
    [
      'Due Date',
      f.dueOn ? `${dayText(f.dueOn)}${f.dueTime ? ` at ${timeText(f.dueTime)}` : ''}` : '—',
    ],
    ['Priority', PRIORITY_LABEL[f.priority]],
    ['Status', STATUS_LABEL[f.status]],
    ['Recurring', f.recurring ? 'Yes' : initial?.recurring ? 'Yes' : 'No'],
    ['Client Visible', f.clientVisible ? 'Yes' : 'No'],
  ];
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="deadline-form" key={round}>
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
        <Link href="/compliance" aria-label="Back to Compliance & Deadlines" className="text-link">
          <ArrowLeft aria-hidden weight="bold" className="size-4" />
        </Link>
        <Link href="/compliance" className="text-link">
          Compliance &amp; Deadlines
        </Link>
        <span aria-hidden className="text-muted">
          ›
        </span>
        <span className="font-semibold text-heading">
          {id ? 'Edit Deadline' : 'Add New Deadline'}
        </span>
      </nav>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className="flex size-20 shrink-0 items-center justify-center rounded-xl bg-navigation text-on-action">
            <CalendarPlus aria-hidden weight="fill" className="size-10" />
          </span>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 font-display text-4xl font-bold text-heading">
              {id ? 'Edit Deadline' : 'Add Deadline'} <ComplianceHelp area="form" />
            </h1>
            <p className="text-base text-muted">
              Create a new deadline for a client or edit an existing one.
            </p>
          </div>
        </div>
        <Link
          href="/compliance/recurring/new?tab=library"
          className="inline-flex min-h-11 items-center gap-2 rounded-control border border-action bg-surface px-4 text-sm font-medium text-action hover:bg-accent-soft"
        >
          <Bank aria-hidden weight="fill" className="size-4" /> View Government Calendars
        </Link>
      </header>
      {message ? (
        <Toast message={message.text} tone={message.tone} onDismiss={() => setMessage(undefined)} />
      ) : null}
      {closed && initial ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning-soft p-3 text-sm text-heading"
          data-testid="closed-banner"
        >
          <span>
            This deadline is{' '}
            <strong>{STATUS_LABEL[initial.status as keyof typeof STATUS_LABEL]}</strong>. Reopen it
            to change it; until then it is shown as it was saved.
          </span>
          <Button
            disabled={reopen.isPending}
            onClick={() =>
              reopen.mutate(undefined, {
                onError: (e) =>
                  setMessage({ text: errorMessage(e, COMPLIANCE_ERRORS), tone: 'error' }),
              })
            }
          >
            Reopen
          </Button>
        </div>
      ) : null}

      <fieldset disabled={closed} className="min-w-0 disabled:opacity-80">
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            <Section
              step={1}
              title="Deadline Information"
              subtitle="Enter the main details for this deadline."
              testId="sec-info"
            >
              <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
                <Input
                  label="Deadline Name *"
                  value={f.name}
                  maxLength={200}
                  onChange={(e) => set({ name: e.target.value })}
                  {...(errors.name ? { error: errors.name } : {})}
                />
                <Label text="Deadline Type" required htmlFor="df-type">
                  <Selectbox
                    id="df-type"
                    label="Deadline Type"
                    value={f.type}
                    onChange={(v) => set({ type: v as DeadlineType })}
                    options={TYPE_OPTIONS}
                  />
                </Label>
                <fieldset className="min-w-0">
                  <legend className="text-sm font-medium text-text">
                    Source <span className="text-danger">*</span>
                  </legend>
                  {(Object.keys(SOURCE_LABEL) as DeadlineSource[]).map((s) => (
                    <Radio
                      key={s}
                      name="source"
                      label={SOURCE_LABEL[s]}
                      checked={f.source === s}
                      onChange={() => set({ source: s })}
                      className="min-h-8"
                    />
                  ))}
                </fieldset>
              </div>
              <div className="mt-3">
                <Textarea
                  label="Description"
                  value={f.description}
                  maxLength={2000}
                  rows={4}
                  onChange={(e) => set({ description: e.target.value })}
                />
                <p className="mt-1 text-right text-xs text-muted">
                  Characters: {f.description.length}/2000
                </p>
              </div>
            </Section>

            <Section
              step={2}
              title="Client & Filing Details"
              subtitle="Link this deadline to a client and filing requirements."
              testId="sec-client"
            >
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Label text="Client" required htmlFor="df-client" error={errors.clientId}>
                  <Selectbox
                    id="df-client"
                    label="Client"
                    invalid={Boolean(errors.clientId)}
                    value={f.clientId}
                    disabled={Boolean(id)}
                    onChange={(v) =>
                      set({ clientId: v, engagementId: '', tasks: [], documents: [], links: [] })
                    }
                    options={[
                      { value: '', label: 'Select client' },
                      ...(initial && !clients.some((c) => c.id === initial.client.id)
                        ? [{ value: initial.client.id, label: initial.client.displayName }]
                        : []),
                      ...clients.map((c) => ({ value: c.id, label: c.displayName })),
                    ]}
                  />
                </Label>
                <Label text="Entity Type" htmlFor="df-entity">
                  <Selectbox
                    id="df-entity"
                    label="Entity Type"
                    value={f.entityType}
                    onChange={(v) => set({ entityType: v })}
                    options={[
                      { value: '', label: 'Select entity type' },
                      ...ENTITY_TYPES.map((x) => ({ value: x, label: x })),
                    ]}
                  />
                </Label>
                <Label text="Tax Year" htmlFor="df-year">
                  <Selectbox
                    id="df-year"
                    label="Tax Year"
                    value={f.taxYear}
                    onChange={(v) => set({ taxYear: v })}
                    options={[
                      { value: '', label: 'Select year' },
                      ...TAX_YEARS.map((x) => ({ value: x, label: x })),
                      // A year saved before this list keeps showing.
                      ...(f.taxYear && !TAX_YEARS.includes(f.taxYear)
                        ? [{ value: f.taxYear, label: f.taxYear }]
                        : []),
                    ]}
                  />
                </Label>
                <Label text="Filing Period" htmlFor="df-period">
                  <Selectbox
                    id="df-period"
                    label="Filing Period"
                    value={customPeriod ? CUSTOM_PERIOD : f.filingPeriod}
                    onChange={(v) => {
                      setCustomPeriod(v === CUSTOM_PERIOD);
                      set({ filingPeriod: v === CUSTOM_PERIOD ? '' : v });
                    }}
                    options={[
                      { value: '', label: 'Select period' },
                      ...PERIODS.map((x) => ({ value: x, label: x })),
                      { value: CUSTOM_PERIOD, label: 'Custom period…' },
                    ]}
                  />
                </Label>
                {customPeriod ? (
                  <Input
                    label="Custom period"
                    value={f.filingPeriod}
                    maxLength={60}
                    placeholder="FY Jul 2025 – Jun 2026"
                    onChange={(e) => set({ filingPeriod: e.target.value })}
                  />
                ) : null}
                <Label text="Related To" htmlFor="df-related">
                  <Selectbox
                    id="df-related"
                    label="Related To"
                    value={f.engagementId}
                    onChange={(v) => set({ engagementId: v })}
                    options={[
                      { value: '', label: f.clientId ? 'None' : 'Choose a client first' },
                      ...(engagements.data ?? []).map((x) => ({ value: x.id, label: x.title })),
                    ]}
                  />
                </Label>
                <Input
                  label="Related Form (if applicable)"
                  value={f.relatedForm}
                  maxLength={60}
                  onChange={(e) => set({ relatedForm: e.target.value })}
                />
                <Input
                  label="Agency"
                  value={f.agency}
                  maxLength={120}
                  onChange={(e) => set({ agency: e.target.value })}
                />
                <Label text="Jurisdiction" htmlFor="df-juris">
                  <Selectbox
                    id="df-juris"
                    label="Jurisdiction"
                    value={f.jurisdiction}
                    onChange={(v) => set({ jurisdiction: v })}
                    options={JURISDICTIONS}
                  />
                </Label>
                <Label text="State (if applicable)" htmlFor="df-state">
                  <Selectbox
                    id="df-state"
                    label="State"
                    value={f.state}
                    onChange={(v) => set({ state: v })}
                    options={[
                      { value: '', label: 'Select State' },
                      ...COMPLIANCE_STATES.map((x) => ({ value: x, label: x })),
                    ]}
                  />
                </Label>
              </div>
            </Section>

            <Section
              step={3}
              title="Dates & Reminders"
              subtitle="Set the due date and reminder preferences."
              testId="sec-dates"
            >
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Input
                  label="Due Date *"
                  id="df-due"
                  type="date"
                  value={f.dueOn}
                  onChange={(e) => set({ dueOn: e.target.value })}
                  {...(errors.dueOn ? { error: errors.dueOn } : {})}
                />
                <Input
                  label="Due Time"
                  type="time"
                  value={f.dueTime}
                  onChange={(e) => set({ dueTime: e.target.value })}
                />
                <Label text="Priority" htmlFor="df-priority">
                  <Selectbox
                    id="df-priority"
                    label="Priority"
                    value={f.priority}
                    onChange={(v) => set({ priority: v as Form['priority'] })}
                    options={Object.entries(PRIORITY_LABEL).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                </Label>
                <Label text="Status" htmlFor="df-status">
                  <Selectbox
                    id="df-status"
                    label="Status"
                    value={f.status}
                    onChange={(v) => set({ status: v as Form['status'] })}
                    options={STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))}
                  />
                </Label>
              </div>
              {f.source === 'GOVERNMENT' || statutoryOn ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Statutory due date"
                    type="date"
                    value={statutoryOn}
                    disabled={Boolean(initial)}
                    onChange={(e) => set({ statutoryDueOn: e.target.value })}
                    {...(initial
                      ? {
                          hint: initial.statutoryDueOn
                            ? 'Kept as it is on file. It never changes.'
                            : 'None on file. Moving the due date keeps the date it had as the statutory one.',
                        }
                      : {})}
                  />
                  {overrideNeeded ? (
                    <Textarea
                      label="Reason for changing the statutory date *"
                      value={f.overrideReason}
                      rows={2}
                      maxLength={500}
                      onChange={(e) => set({ overrideReason: e.target.value })}
                      {...(errors.overrideReason ? { error: errors.overrideReason } : {})}
                    />
                  ) : !dateMoved && initial?.dueOverrideReason ? (
                    <p className="self-end text-sm text-muted" data-testid="saved-override-reason">
                      Moved to {dayText(initial.dueOn)} because: {initial.dueOverrideReason}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {/* Compliance Review 3, D05: the payment date, kept apart from the filing dates. */}
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Input
                  label="Payment Due Date"
                  id="df-payment"
                  type="date"
                  value={f.paymentDueOn}
                  onChange={(e) => set({ paymentDueOn: e.target.value })}
                  hint="Leave empty when nothing is paid. A filing extension never moves this date."
                />
              </div>
              <div className="mt-4 flex items-center gap-3">
                <Toggle
                  label="Enable Reminders"
                  checked={f.remindersOn}
                  onChange={(on) =>
                    set({
                      remindersOn: on,
                      ...(on && f.reminders.length === 0 ? { defaultReminders: true } : {}),
                    })
                  }
                />
                <span className="text-sm text-text">Enable Reminders</span>
              </div>
              {f.remindersOn ? (
                <div className="mt-3">
                  <Checkbox
                    label="Use the firm default reminders"
                    checked={f.defaultReminders}
                    onChange={(e) =>
                      set({
                        defaultReminders: e.target.checked,
                        // Own reminders start from the default they replace.
                        ...(e.target.checked || f.reminders.length > 0
                          ? {}
                          : { reminders: remindersToDrafts(defaults) }),
                      })
                    }
                  />
                </div>
              ) : null}
              {followsDefault ? (
                <div className="mt-3 text-sm text-text" data-testid="default-reminders">
                  {defaults.length > 0 ? (
                    <ul className="list-disc pl-5">
                      {remindersToDrafts(defaults).map((r) => (
                        <li key={r.key}>
                          {r.days} {r.days === '1' ? 'day' : 'days'} before ({MODE_LABEL[r.mode]})
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>
                      {settings.data
                        ? 'The firm default has no reminders.'
                        : settings.isError
                          ? 'The firm default is not available right now.'
                          : 'Loading…'}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-muted">
                    This deadline follows the firm default when it changes, until it has reminders
                    of its own.
                  </p>
                </div>
              ) : null}
              {f.remindersOn && !f.defaultReminders ? (
                <div className="mt-3">
                  <RemindersEditor
                    value={f.reminders}
                    onChange={(reminders) => set({ reminders })}
                  />
                </div>
              ) : null}
            </Section>

            <Section
              step={4}
              title="Automation & Tasks"
              subtitle="Automate next steps to keep work on track."
              testId="sec-automation"
            >
              <div className="flex flex-col gap-3">
                <div className="grid items-center gap-3 md:grid-cols-2">
                  <Checkbox
                    label="Automatically create a task for this deadline"
                    checked={f.createTask}
                    disabled={Boolean(id)}
                    onChange={(e) => set({ createTask: e.target.checked })}
                  />
                  {f.createTask && !id ? (
                    <Selectbox
                      label="Task template"
                      value={f.taskTemplateId}
                      onChange={(v) => set({ taskTemplateId: v })}
                      options={[
                        { value: '', label: 'No template' },
                        ...(templates.data ?? []).map((t) => ({
                          value: t.id,
                          label: `Use template: ${t.name}`,
                        })),
                      ]}
                    />
                  ) : null}
                </div>
                <div className="grid items-center gap-3 md:grid-cols-2">
                  <Checkbox
                    label="Assign task to"
                    checked={f.assignOn}
                    onChange={(e) => set({ assignOn: e.target.checked })}
                  />
                  {f.assignOn ? (
                    <Selectbox
                      label="Assigned to"
                      value={f.assignedUserId}
                      onChange={(v) => set({ assignedUserId: v })}
                      options={[
                        { value: '', label: 'Choose a team member' },
                        ...(initial?.assignedTo &&
                        !members.some((m) => m.userId === initial.assignedTo?.userId)
                          ? [{ value: initial.assignedTo.userId, label: initial.assignedTo.name }]
                          : []),
                        ...members.map((m) => ({ value: m.userId, label: m.name })),
                      ]}
                    />
                  ) : null}
                </div>
                <Checkbox
                  label="Create recurring deadline (set recurrence)"
                  checked={f.recurring}
                  onChange={(e) => set({ recurring: e.target.checked })}
                />
                <Checkbox
                  label="Add to client portal (visible to client)"
                  checked={f.clientVisible}
                  onChange={(e) => set({ clientVisible: e.target.checked })}
                />
              </div>
            </Section>
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <Section
              step={5}
              title="Additional Information"
              subtitle="Add notes, documents, and internal details."
              testId="sec-notes"
            >
              <div className="flex flex-col gap-3">
                <Textarea
                  label="Internal Notes (not visible to client)"
                  value={f.internalNotes}
                  rows={3}
                  maxLength={5000}
                  onChange={(e) => set({ internalNotes: e.target.value })}
                />
                <div>
                  <Textarea
                    label="Client-Facing Notes (optional)"
                    value={f.clientNotes}
                    rows={3}
                    maxLength={2000}
                    onChange={(e) => set({ clientNotes: e.target.value })}
                  />
                  <p className="mt-1 text-xs text-muted">
                    This deadline will be visible to the client if added to the portal.
                  </p>
                </div>
              </div>
            </Section>

            <Section step={3} title="Attachments (Optional)" testId="sec-attachments">
              <DeadlineAttachments
                clientId={f.clientId}
                engagements={engagements.data ?? []}
                defaultServiceId={f.engagementId}
                onAdded={(doc) =>
                  setF((cur) =>
                    cur.documents.some((x) => x.id === doc.id)
                      ? cur
                      : { ...cur, documents: [...cur.documents, doc] },
                  )
                }
              />
            </Section>

            <Section
              step={6}
              title="Related Items"
              subtitle="Link to other records."
              testId="sec-related"
            >
              <div className="flex flex-col gap-4">
                <Related
                  title="Related Tasks"
                  action={
                    <Adder
                      label="Link Task"
                      options={taskChoices}
                      disabled={!f.clientId}
                      onAdd={(x) => set({ tasks: [...f.tasks, x] })}
                    />
                  }
                >
                  <Chips
                    items={f.tasks}
                    empty={f.clientId ? 'No tasks linked.' : 'Choose a client to link tasks.'}
                    onRemove={(rid) => set({ tasks: f.tasks.filter((x) => x.id !== rid) })}
                  />
                </Related>
                <Related
                  title="Related Documents"
                  action={
                    <Adder
                      label="Add Document"
                      options={docChoices}
                      disabled={!f.clientId}
                      onAdd={(x) => set({ documents: [...f.documents, x] })}
                    />
                  }
                >
                  <Chips
                    items={f.documents}
                    empty={f.clientId ? 'No documents added.' : 'Choose a client to add documents.'}
                    onRemove={(rid) => set({ documents: f.documents.filter((x) => x.id !== rid) })}
                  />
                </Related>
                <Related title="Related Deadlines (Optional)">
                  <Selectbox
                    label="Related deadline"
                    value=""
                    disabled={!f.clientId}
                    onChange={(v) => {
                      const item = linkChoices.find((x) => x.id === v);
                      if (item) set({ links: [...f.links, item] });
                    }}
                    options={[
                      { value: '', label: 'Select related deadline' },
                      ...linkChoices.map((o) => ({ value: o.id, label: o.label })),
                    ]}
                  />
                  <Chips
                    items={f.links}
                    empty=""
                    onRemove={(rid) => set({ links: f.links.filter((x) => x.id !== rid) })}
                  />
                </Related>
              </div>
            </Section>

            <section
              className="min-w-0 rounded-xl bg-success-soft p-4"
              data-testid="deadline-summary"
              aria-label="Deadline Summary"
            >
              <h2 className="mb-2 flex items-center gap-2 font-display text-lg font-bold text-heading">
                <CalendarPlus aria-hidden weight="fill" className="size-5 text-success" /> Deadline
                Summary
              </h2>
              <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-sm">
                {summary.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-text">{k}:</dt>
                    <dd className="font-medium break-words text-heading">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </div>
      </fieldset>
      <footer className="flex flex-wrap items-center justify-between gap-3">
        <Link href={origin ?? (id ? `/compliance/${id}` : '/compliance')} className={subtle}>
          Cancel
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          {!id ? (
            <button
              type="button"
              className={subtle}
              disabled={save.isPending}
              onClick={() => run('again')}
            >
              Save &amp; Create Another
            </button>
          ) : null}
          <RequireRole roles={['OWNER', 'ADMIN']}>
            <button
              type="button"
              className={subtle}
              disabled={save.isPending}
              onClick={() => setAsTemplate(true)}
            >
              Save as Template
            </button>
          </RequireRole>
          <Button
            data-testid="deadline-save"
            disabled={save.isPending || closed}
            onClick={() => run(f.recurring ? 'recurring' : 'open')}
          >
            Save Deadline
          </Button>
        </div>
      </footer>
      {asTemplate ? (
        <SaveTemplateDialog
          source={templateSource()}
          onClose={() => setAsTemplate(false)}
          onSaved={(name) => {
            setAsTemplate(false);
            setMessage({
              text: `Template “${name}” saved. No deadline was created.`,
              tone: 'success',
            });
          }}
        />
      ) : null}
      {previewing && id ? (
        <DeadlineChangePreviewDialog
          deadlineId={id}
          body={previewBody()}
          continueLabel={needsTaskChoice() ? 'Continue' : 'Save Changes'}
          onBack={() => setPreviewing(null)}
          onContinue={() => {
            setPreviewing(null);
            proceed(previewing);
          }}
        />
      ) : null}
      {taskPrompt && initial ? (
        <Modal
          open
          title="Update linked task due dates?"
          subtitle={`The deadline's due date changed from ${dayText(initial.dueOn)} to ${dayText(f.dueOn)}. Choose which linked tasks should be updated to the new date.`}
          onClose={() => setTaskPrompt(null)}
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  const after = taskPrompt.after;
                  setTaskPrompt(null);
                  executeSave(after);
                }}
                data-testid="task-prompt-keep"
              >
                Keep Current Dates
              </Button>
              <Button
                disabled={taskPrompt.selectedTaskIds.size === 0}
                onClick={() => {
                  const after = taskPrompt.after;
                  const selected = taskPrompt.selectedTaskIds;
                  setTaskPrompt(null);
                  executeSave(after, selected);
                }}
                data-testid="task-prompt-update"
              >
                Update Selected Tasks
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3 py-2" data-testid="linked-tasks-prompt-list">
            <p className="text-sm text-muted">
              Select the tasks whose due dates should be moved to {dayText(f.dueOn)}:
            </p>
            <ul className="flex flex-col gap-2">
              {linkedTasks.map((t) => {
                const checked = taskPrompt.selectedTaskIds.has(t.id);
                return (
                  <li
                    key={t.id}
                    className="flex items-center justify-between rounded-lg border border-border bg-canvas p-3"
                    data-testid={`task-prompt-row-${t.id}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-medium text-heading">{t.title}</span>
                      <span className="text-xs text-muted">
                        Current due date: {t.dueOn ? dayText(t.dueOn) : 'No due date'}
                      </span>
                    </div>
                    <Checkbox
                      label={`Update ${t.title}`}
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(taskPrompt.selectedTaskIds);
                        if (e.target.checked) next.add(t.id);
                        else next.delete(t.id);
                        setTaskPrompt({ ...taskPrompt, selectedTaskIds: next });
                      }}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        </Modal>
      ) : null}
      {taskResults ? (
        <Modal
          open
          title="Linked Tasks"
          subtitle={`${taskResults.deadline.name} saved with its new due date, ${dayText(taskResults.dueOn)}. Each task's result:`}
          onClose={() => {
            const { deadline, after } = taskResults;
            setTaskResults(null);
            finish(deadline, after);
          }}
          footer={
            <div className="flex flex-wrap items-center justify-end gap-2">
              {taskResults.rows.some((r) => r.outcome === 'FAILED') ? (
                <Button
                  variant="secondary"
                  data-testid="task-results-retry"
                  disabled={taskResults.retrying}
                  aria-busy={taskResults.retrying}
                  onClick={() => void retryFailed()}
                >
                  {taskResults.retrying ? 'Retrying…' : 'Retry Failed'}
                </Button>
              ) : null}
              <Button
                data-testid="task-results-done"
                onClick={() => {
                  const { deadline, after } = taskResults;
                  setTaskResults(null);
                  finish(deadline, after);
                }}
              >
                Done
              </Button>
            </div>
          }
        >
          <ul className="flex flex-col gap-2 py-2" data-testid="task-results">
            {taskResults.rows.map((r) => (
              <li
                key={r.taskId}
                data-testid={`task-result-${r.taskId}`}
                data-outcome={r.outcome}
                className="flex items-start gap-2 rounded-lg border border-border bg-canvas p-3 text-sm"
              >
                {r.outcome === 'FAILED' ? (
                  <XCircle
                    aria-hidden
                    weight="fill"
                    className="mt-0.5 size-5 shrink-0 text-danger"
                  />
                ) : r.outcome === 'KEPT' ? (
                  <MinusCircle
                    aria-hidden
                    weight="fill"
                    className="mt-0.5 size-5 shrink-0 text-muted"
                  />
                ) : (
                  <CheckCircle
                    aria-hidden
                    weight="fill"
                    className="mt-0.5 size-5 shrink-0 text-success"
                  />
                )}
                <span className="min-w-0">
                  <span className="font-medium text-heading">{r.title ?? 'Task'}</span>
                  <span className="ml-2">
                    <Badge tone={OUTCOME_TONE[r.outcome]}>{OUTCOME_LABEL[r.outcome]}</Badge>
                  </span>
                  <span className="block text-text">{taskResultText(r, taskResults.dueOn)}</span>
                </span>
              </li>
            ))}
          </ul>
          {taskResults.rows.some((r) => r.outcome === 'FAILED') ? (
            <p role="alert" className="text-sm text-danger">
              {taskResults.rows.filter((r) => r.outcome === 'FAILED').length} of{' '}
              {taskResults.rows.filter((r) => r.outcome !== 'KEPT').length} chosen{' '}
              {taskResults.rows.filter((r) => r.outcome !== 'KEPT').length === 1 ? 'task' : 'tasks'}{' '}
              could not be updated. Fix what the reason says, then Retry Failed: only those tasks
              are sent again.
            </p>
          ) : null}
          {taskResults.error ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              {taskResults.error}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
