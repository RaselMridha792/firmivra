'use client';

import {
  ApiRequestError,
  ImportAutomationTemplateRequest,
  LOG_RETENTION_DAYS,
  type AutomationPreview,
  type AutomationRuleRow,
} from '@firmivra/types';
import {
  ActionMenu,
  type ActionMenuItem,
  Badge,
  Button,
  Checkbox,
  Input,
  Modal,
  Radio,
  Select,
  Textarea,
} from '@firmivra/ui';
import {
  Archive,
  ArrowCounterClockwise,
  ClipboardText,
  Copy,
  DotsThreeVertical,
  FloppyDisk,
  Flask,
  Pause,
  PencilSimple,
  Play,
} from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useQueryClient } from '@tanstack/react-query';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { useFirm } from '../../../../../components/firm-context';
import { AUTOMATIONS_KEY, AUTOMATION_ERRORS, quiet } from './automations-shared';

/** The three-dot menu of a rule: Edit, Duplicate, Test, Pause or Activate, View Logs, Save as Template, Archive. */
export function RuleMenu({
  row,
  onNotice,
  canManage = true,
}: {
  row: Pick<AutomationRuleRow, 'id' | 'name' | 'status'>;
  onNotice: (text: string, tone: 'success' | 'error') => void;
  canManage?: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<'test' | 'template'>();
  const options = { invalidate: [...AUTOMATIONS_KEY] };
  const fail = (e: unknown) => onNotice(errorMessage(e, AUTOMATION_ERRORS), 'error');
  const duplicate = useApiMutation(() => api.automations.duplicateRule(row.id), options);
  const qc = useQueryClient();
  // The row can leave the list when the change lands, so the notice is shown from here, not from a per-call callback.
  const act = (change: () => Promise<unknown>, done: string) =>
    change()
      .then(() => {
        onNotice(done, 'success');
        return qc.invalidateQueries({ queryKey: [...AUTOMATIONS_KEY] });
      })
      .catch(fail);
  const item = (
    label: string,
    icon: typeof Copy,
    onSelect: () => void,
    danger?: boolean,
  ): ActionMenuItem => ({
    label,
    icon,
    onSelect,
    ...(danger ? { danger } : {}),
  });
  const items: ActionMenuItem[] = [
    item('View / Edit', PencilSimple, () => router.push(`/automations/${row.id}/edit`)),
    ...(canManage
      ? [
          item('Duplicate', Copy, () =>
            duplicate.mutate(undefined, {
              onSuccess: (d) => router.push(`/automations/${d.id}/edit`),
              onError: fail,
            }),
          ),
          item('Test', Flask, () => setDialog('test')),
          ...(row.status === 'ACTIVE'
            ? [
                item('Pause', Pause, () =>
                  act(() => api.automations.pause(row.id), `${row.name} paused.`),
                ),
              ]
            : row.status === 'ARCHIVED'
              ? []
              : [
                  item('Activate', Play, () =>
                    act(() => api.automations.activate(row.id), `${row.name} is active.`),
                  ),
                ]),
        ]
      : []),
    item('View Logs', ClipboardText, () => router.push(`/automations/logs?ruleId=${row.id}`)),
    ...(canManage
      ? [
          item('Save as Template', FloppyDisk, () => setDialog('template')),
          row.status === 'ARCHIVED'
            ? item('Restore', ArrowCounterClockwise, () =>
                act(() => api.automations.restoreRule(row.id), `${row.name} restored as a draft.`),
              )
            : item(
                'Archive',
                Archive,
                () => act(() => api.automations.archiveRule(row.id), `${row.name} archived.`),
                true,
              ),
        ]
      : []),
  ];
  return (
    <>
      <ActionMenu
        label={`Actions for ${row.name}`}
        sections={[{ items }]}
        trigger={<DotsThreeVertical aria-hidden weight="bold" className="size-4" />}
      />
      {dialog === 'test' ? (
        <TestDialog id={row.id} name={row.name} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog === 'template' ? (
        <SaveTemplateDialog
          id={row.id}
          name={row.name}
          onClose={() => setDialog(undefined)}
          onDone={() => {
            setDialog(undefined);
            onNotice('Saved as a template.', 'success');
          }}
        />
      ) : null}
    </>
  );
}

/** The checks and the planned actions of a rule, without running it. */
export function PreviewPanel({ preview }: { preview: AutomationPreview }) {
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="preview-panel">
      <p className="text-heading">
        <span className="font-semibold">{preview.triggerPreview}</span> · {preview.matchCount}{' '}
        matching record(s) right now.
      </p>
      {/* Automations Review Two R02: the builder's count, its preview and Test agree. */}
      <p className="text-xs text-muted" data-testid="preview-window">
        Events from the last 7 days count; once live, the rule acts only on what happens after it is
        activated.
      </p>
      {preview.sample.length > 0 ? (
        <ul className="rounded-lg border border-divider">
          {preview.sample.map((s) => (
            <li key={s.recordId} className="border-t border-divider px-3 py-1.5 first:border-t-0">
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <h3 className="mb-1 font-semibold text-heading">What would happen</h3>
        <ol className="list-decimal pl-5 text-text">
          {preview.plannedActions.map((a) => (
            <li key={a.id}>{a.summary}</li>
          ))}
        </ol>
      </div>
      {preview.checks.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label="Checks">
          {preview.checks.map((c, i) => (
            <li key={`${c.code}-${i}`} className="flex items-start gap-2">
              <Badge tone={c.severity === 'BLOCK' ? 'danger' : 'warning'}>
                {c.severity === 'BLOCK' ? 'Fix' : 'Note'}
              </Badge>
              <span className="text-heading">{c.message}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-success">All checks passed.</p>
      )}
    </div>
  );
}

function TestDialog({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const q = useApiQuery([...AUTOMATIONS_KEY, 'test', id], () => api.automations.testRule(id));
  return (
    <Modal
      open
      title="Test rule"
      subtitle={`${name} · a dry run: nothing is sent or changed`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {q.data ? (
        <PreviewPanel preview={q.data} />
      ) : (
        <p className={quiet}>{q.isError ? 'The test is not available right now.' : 'Loading…'}</p>
      )}
    </Modal>
  );
}

export function SaveTemplateDialog({
  id,
  name,
  onClose,
  onDone,
}: {
  id: string;
  name: string;
  onClose: () => void;
  onDone: () => void;
}) {
  // R04: the default name fits the 120-character limit.
  const [text, setText] = useState(`${name} template`.slice(0, 120));
  const save = useApiMutation(() => api.automations.saveRuleAsTemplate(id, { name: text.trim() }), {
    invalidate: [...AUTOMATIONS_KEY],
  });
  return (
    <Modal
      open
      title="Save as Template"
      subtitle="A template keeps the trigger, conditions and actions, not the history."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!text.trim() || save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: onDone })}
          >
            Save Template
          </Button>
        </>
      }
    >
      <Input
        label="Template name"
        value={text}
        maxLength={120}
        onChange={(e) => setText(e.target.value)}
      />
      {/* Automations Review Two R04: what a template leaves out, so nothing is a surprise. */}
      <p className="mt-2 text-xs text-muted" data-testid="template-leaves-out">
        Choices that name your own records (tags, people, appointment types, message templates) are
        left out; whoever uses the template chooses their own.
      </p>
      {save.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(save.error, {
            ...AUTOMATION_ERRORS,
            DUPLICATE_NAME:
              'Another template, possibly an archived one, uses this name. Choose another.',
          })}
        </p>
      ) : null}
    </Modal>
  );
}

/** Automation Settings: quiet hours, duplicate prevention, depth, safety threshold, alerts and retention. */
export function SettingsDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const q = useApiQuery([...AUTOMATIONS_KEY, 'settings'], () => api.automations.settings());
  if (!q.data) {
    return (
      <Modal
        open
        title="Automation Settings"
        onClose={onClose}
        footer={
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        }
      >
        <p className={quiet}>{q.isError ? 'Settings are not available right now.' : 'Loading…'}</p>
      </Modal>
    );
  }
  const s = q.data;
  return (
    <SettingsForm
      initial={{
        quiet: s.quietHours !== null,
        start: s.quietHours?.start ?? '20:00',
        end: s.quietHours?.end ?? '07:00',
        dedupe: String(s.defaultDedupeDays),
        depth: String(s.maxDepth),
        threshold: String(s.safetyThreshold),
        minutes: String(s.minutesSavedPerAction),
        retention: String(s.logRetentionDays),
        alerts: s.failureAlertUsers.map((m) => m.userId),
        manual: s.manualConfirmationEnabled,
        missedPolicy: s.missedRunPolicy,
        missedWindow: String(s.missedRunWindowDays),
        conflictPolicy: s.conflictPolicy,
      }}
      timezone={s.timezone}
      onClose={onClose}
      onDone={onDone}
    />
  );
}
function SettingsForm({
  initial,
  timezone,
  onClose,
  onDone,
}: {
  initial: {
    quiet: boolean;
    start: string;
    end: string;
    dedupe: string;
    depth: string;
    threshold: string;
    minutes: string;
    retention: string;
    alerts: string[];
    manual: boolean;
    missedPolicy: 'RUN_ONCE' | 'SKIP' | 'REPLAY_WINDOW';
    missedWindow: string;
    conflictPolicy: 'PRIORITY_THEN_OLDEST' | 'SKIP_BOTH';
  };
  timezone: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = useState(initial);
  // AU-F29: only an Owner or Admin turns Manual Event Confirmation on or off.
  const { role } = useFirm();
  const admin = role === 'OWNER' || role === 'ADMIN';
  const team = useApiQuery([...AUTOMATIONS_KEY, 'members'], () => api.team.list());
  const members = (team.data ?? []).filter((m) => m.status === 'ACTIVE');
  const save = useApiMutation(
    () =>
      api.automations.saveSettings({
        quietHours: f.quiet ? { start: f.start, end: f.end } : null,
        defaultDedupeDays: Number(f.dedupe),
        maxDepth: Number(f.depth),
        safetyThreshold: Number(f.threshold),
        minutesSavedPerAction: Number(f.minutes),
        logRetentionDays: Number(f.retention),
        failureAlertUserIds: f.alerts,
        ...(admin && f.manual !== initial.manual ? { manualConfirmationEnabled: f.manual } : {}),
        ...(admin
          ? {
              missedRunPolicy: f.missedPolicy,
              missedRunWindowDays: Number(f.missedWindow),
              conflictPolicy: f.conflictPolicy,
            }
          : {}),
      }),
    { invalidate: [...AUTOMATIONS_KEY] },
  );
  // R26: the same range as the API and the database, checked before Save.
  const days = Number(f.retention);
  const retentionError =
    f.retention.trim() === '' ||
    !Number.isInteger(days) ||
    days < LOG_RETENTION_DAYS.min ||
    days > LOG_RETENTION_DAYS.max
      ? 'Enter a whole number of days from 90 to 3,650.'
      : undefined;
  const num = (
    label: string,
    key: 'dedupe' | 'depth' | 'threshold' | 'minutes' | 'retention',
    hint: string,
    error?: string,
    range?: { min: number; max: number },
  ) => (
    <div className="flex flex-col gap-1">
      <Input
        label={label}
        type="number"
        min={range?.min ?? 0}
        max={range?.max}
        value={f[key]}
        error={error}
        onChange={(e) => setF({ ...f, [key]: e.target.value })}
      />
      <p className="text-xs text-muted">{hint}</p>
    </div>
  );
  return (
    <Modal
      open
      title="Automation Settings"
      subtitle={`Defaults for every rule · times use ${timezone}`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={save.isPending || retentionError !== undefined}
            onClick={() => save.mutate(undefined, { onSuccess: onDone })}
          >
            Save Settings
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="settings-form">
        <Checkbox
          label="Do not contact clients during quiet hours"
          checked={f.quiet}
          onChange={(e) => setF({ ...f, quiet: e.target.checked })}
        />
        {f.quiet ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label="Quiet hours start"
              type="time"
              value={f.start}
              onChange={(e) => setF({ ...f, start: e.target.value })}
            />
            <Input
              label="Quiet hours end"
              type="time"
              value={f.end}
              onChange={(e) => setF({ ...f, end: e.target.value })}
            />
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {num(
            'Prevent duplicates (days)',
            'dedupe',
            'The same action is not repeated for the same record within this time.',
          )}
          {num('Longest chain', 'depth', 'How many rules can start each other.')}
          {num('Safety threshold', 'threshold', 'Warn when more records than this match a rule.')}
          {num('Minutes saved per action', 'minutes', 'Used for the Time Saved card.')}
          {num(
            'Keep logs (days)',
            'retention',
            'Between 90 and 3,650 days.',
            retentionError,
            LOG_RETENTION_DAYS,
          )}
        </div>
        <fieldset className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-medium text-text">Missed runs and conflicts</legend>
          <Select
            label="Default missed-run policy"
            value={f.missedPolicy}
            disabled={!admin}
            onChange={(e) => setF({ ...f, missedPolicy: e.target.value as typeof f.missedPolicy })}
            options={[
              { value: 'RUN_ONCE', label: 'Run once on recovery' },
              { value: 'SKIP', label: 'Skip missed runs' },
              { value: 'REPLAY_WINDOW', label: 'Replay within a window' },
            ]}
          />
          {f.missedPolicy === 'REPLAY_WINDOW' ? (
            <Input
              label="Replay window (days)"
              type="number"
              min={1}
              max={90}
              value={f.missedWindow}
              disabled={!admin}
              onChange={(e) => setF({ ...f, missedWindow: e.target.value })}
            />
          ) : null}
          <Select
            label="Rule conflict policy"
            value={f.conflictPolicy}
            disabled={!admin}
            onChange={(e) =>
              setF({ ...f, conflictPolicy: e.target.value as typeof f.conflictPolicy })
            }
            options={[
              { value: 'PRIORITY_THEN_OLDEST', label: 'Priority, then oldest rule' },
              { value: 'SKIP_BOTH', label: 'Skip both and log the conflict' },
            ]}
          />
          {!admin ? (
            <p className="text-xs text-muted">Only an Owner or Admin can change these policies.</p>
          ) : null}
        </fieldset>
        <div className="flex flex-col gap-1">
          <Checkbox
            label="Manual Event Confirmation"
            checked={f.manual}
            disabled={!admin}
            onChange={(e) => setF({ ...f, manual: e.target.checked })}
          />
          <p className="text-xs text-muted">
            {admin
              ? 'Lets members confirm a known outcome by hand, such as a return accepted, one occurrence at a time. A confirmation never files, submits or pays anything.'
              : 'Only an Owner or Admin turns this on or off.'}
          </p>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium text-text">
            Tell these people when a rule fails
          </legend>
          {members.map((m) => (
            <Checkbox
              key={m.user.id}
              label={m.user.name}
              checked={f.alerts.includes(m.user.id)}
              onChange={(e) =>
                setF({
                  ...f,
                  alerts: e.target.checked
                    ? [...f.alerts, m.user.id]
                    : f.alerts.filter((x) => x !== m.user.id),
                })
              }
            />
          ))}
        </fieldset>
        {save.isError ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error, AUTOMATION_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** R13: choose how pending work is handled when the firm-wide pause is lifted. */
export function ResumeBacklogDialog({
  onClose,
  onResume,
}: {
  onClose: () => void;
  onResume: (backlog: 'RUN_NOW' | 'SKIP_DUE') => void;
}) {
  const [backlog, setBacklog] = useState<'RUN_NOW' | 'SKIP_DUE'>('RUN_NOW');
  return (
    <Modal
      open
      title="Resume Automations"
      subtitle="Choose what happens to actions that became due while automations were paused."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onResume(backlog)}>Resume</Button>
        </>
      }
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="sr-only">Paused automation backlog</legend>
        <Radio
          name="automation-backlog"
          label="Run due actions now"
          value="RUN_NOW"
          checked={backlog === 'RUN_NOW'}
          onChange={() => setBacklog('RUN_NOW')}
        />
        <Radio
          name="automation-backlog"
          label="Skip actions due during the pause"
          value="SKIP_DUE"
          checked={backlog === 'SKIP_DUE'}
          onChange={() => setBacklog('SKIP_DUE')}
        />
      </fieldset>
    </Modal>
  );
}

/** Automations Review 3 R24: the largest template file read (an export is a few kilobytes). */
const MAX_TEMPLATE_BYTES = 256 * 1024;

const where = (path: readonly PropertyKey[]) =>
  path.length ? path.map(String).join(' › ') : 'the file';

/**
 * R24: why a pasted or uploaded template cannot be imported, in plain words, or null when it can
 * be sent. The same check for both, before the API's own (which also checks the firm's records).
 */
export function templateProblem(text: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return 'This is not a template file: it is not the text Firmivra exports.';
  }
  const o = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
  if (o['format'] !== 'firmivra.automation-template')
    return 'This is not a Firmivra automation template. Export one from Automation Templates and import that file.';
  if (o['schemaVersion'] !== 1)
    return `This template comes from another version of Firmivra (version ${String(o['schemaVersion'])}). This account imports version 1.`;
  const checked = ImportAutomationTemplateRequest.safeParse(parsed);
  if (checked.success) return null;
  const first = checked.error.issues[0];
  return `This template cannot be used here: ${where(first?.path ?? [])}: ${first?.message ?? 'not valid'}.`;
}

/** R24: the API's reason, with the part of the template it is about when it says. */
function importRefusal(e: unknown): string {
  const detail = e instanceof ApiRequestError ? e.details?.[0] : undefined;
  return detail
    ? `This template cannot be used here: ${detail.path || 'the file'}: ${detail.message}.`
    : errorMessage(e, AUTOMATION_ERRORS);
}

/** Import Automation Templates: paste the exported text, or R24 choose the exported file. */
export function ImportDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (name: string) => void;
}) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string>();
  const [error, setError] = useState<string>();
  const send = useApiMutation(
    (body: Parameters<typeof api.automations.importTemplate>[0]) =>
      api.automations.importTemplate(body),
    { invalidate: [...AUTOMATIONS_KEY] },
  );
  const choose = async (file: File | undefined) => {
    setError(undefined);
    if (!file) return;
    if (file.size > MAX_TEMPLATE_BYTES)
      return setError('This file is too large to be a template (an export is a few kilobytes).');
    setFileName(file.name);
    setText(await file.text());
  };
  return (
    <Modal
      open
      title="Import Automation Templates"
      subtitle="Choose a template file exported from Firmivra, or paste its text."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!text.trim() || send.isPending}
            onClick={() => {
              const problem = templateProblem(text);
              if (problem) return setError(problem);
              setError(undefined);
              send.mutate(
                JSON.parse(text) as Parameters<typeof api.automations.importTemplate>[0],
                {
                  onSuccess: (t) => onDone(t.name),
                  onError: (e) => setError(importRefusal(e)),
                },
              );
            }}
          >
            Import
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="import-form">
        <div className="flex flex-col gap-1">
          <label htmlFor="import-file" className="text-sm font-medium text-text">
            Upload the exported file (.json)
          </label>
          <input
            id="import-file"
            type="file"
            accept=".json,application/json"
            data-testid="import-file"
            className="text-sm text-text file:mr-3 file:rounded-control file:border file:border-border file:bg-surface file:px-3 file:py-2 file:text-sm file:text-text"
            onChange={(e) => void choose(e.target.files?.[0])}
          />
          {fileName ? (
            <p className="text-xs text-muted" data-testid="import-file-name">
              Read from {fileName}.
            </p>
          ) : null}
        </div>
        <Textarea
          label="Template file"
          value={text}
          rows={8}
          onChange={(e) => {
            setFileName(undefined);
            setText(e.target.value);
          }}
        />
        <p className="text-xs text-muted">
          Importing adds a template to your list. It never turns a rule on: you use the template,
          review the draft and activate it yourself.
        </p>
        {error ? (
          <p role="alert" className="text-sm text-danger" data-testid="import-error">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Duplicate Existing Rule: pick one, and its copy opens as a draft. */
export function DuplicateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const list = useApiQuery([...AUTOMATIONS_KEY, 'pick'], () =>
    api.automations.rules({ pageSize: 100 }),
  );
  const [id, setId] = useState('');
  const dup = useApiMutation(() => api.automations.duplicateRule(id), {
    invalidate: [...AUTOMATIONS_KEY],
  });
  return (
    <Modal
      open
      title="Duplicate Existing Rule"
      subtitle="The copy is a draft with no history."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!id || dup.isPending}
            onClick={() =>
              dup.mutate(undefined, { onSuccess: (d) => router.push(`/automations/${d.id}/edit`) })
            }
          >
            Duplicate
          </Button>
        </>
      }
    >
      <Select
        label="Rule"
        value={id}
        onChange={(e) => setId(e.target.value)}
        options={[
          { value: '', label: 'Choose a rule' },
          ...(list.data?.items ?? []).map((r) => ({ value: r.id, label: r.name })),
        ]}
      />
      {dup.isError ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {errorMessage(dup.error, AUTOMATION_ERRORS)}
        </p>
      ) : null}
    </Modal>
  );
}
