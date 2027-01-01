'use client';

import {
  ApiRequestError,
  ImportAutomationTemplateRequest,
  LOG_RETENTION_DAYS,
  type AutomationCatalog,
  type AutomationPreview,
  type AutomationRuleRow,
  type AutomationTemplateDetail,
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
import {
  AUTOMATIONS_KEY,
  AUTOMATION_ERRORS,
  CONFLICT_POLICY_HINT,
  MISSED_POLICY_HINT,
  quiet,
  replayWindowError,
  useAutomationRights,
} from './automations-shared';
import { needsConnection } from './automation-trigger';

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
  const [dialog, setDialog] = useState<'test' | 'template' | 'activate'>();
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
                  // Automations Review 3 R27: the same review as the builder's before it goes live.
                  item(row.status === 'PAUSED' ? 'Resume' : 'Activate', Play, () =>
                    setDialog('activate'),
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
      {dialog === 'activate' ? (
        <ListActivateReview
          id={row.id}
          name={row.name}
          resuming={row.status === 'PAUSED'}
          onClose={() => setDialog(undefined)}
          onActivate={() => {
            setDialog(undefined);
            void act(() => api.automations.activate(row.id), `${row.name} is active.`);
          }}
        />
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

/**
 * Automations Review 3 R27: one review before a rule goes live, from the builder and from the
 * list: the trigger and its timing, the records it would act on now, each action in order (with
 * its delay) and the checks. A check that blocks keeps Activate off. In `test` mode it is Test
 * Only: nothing is saved, sent or changed.
 */
export function ActivateReviewDialog({
  name,
  mode,
  preview,
  loading,
  failed,
  pending,
  resuming = false,
  onClose,
  onActivate,
}: {
  name: string;
  mode: 'activate' | 'test';
  preview: AutomationPreview | undefined;
  loading: boolean;
  failed: boolean;
  pending: boolean;
  /** The rule is paused: turning it on resumes it (#81, Dec 29). */
  resuming?: boolean;
  onClose: () => void;
  onActivate: () => void;
}) {
  const blocked = preview?.checks.some((c) => c.severity === 'BLOCK') ?? true;
  return (
    <Modal
      open
      title={
        mode === 'test'
          ? 'Test only'
          : resuming
            ? 'Review before resuming'
            : 'Review before activating'
      }
      subtitle={
        mode === 'test'
          ? `${name} · a dry run: nothing is saved, sent or changed`
          : `${name} · check what it will do before it goes live`
      }
      onClose={onClose}
      footer={
        mode === 'test' ? (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={blocked || pending || loading}
              data-testid="review-activate"
              onClick={onActivate}
            >
              {resuming ? 'Resume' : 'Activate'}
            </Button>
          </>
        )
      }
    >
      {preview ? (
        <div className="flex flex-col gap-3" data-testid="activate-review">
          {mode === 'activate' && resuming ? (
            <p
              className="rounded-control bg-canvas px-3 py-2 text-sm text-heading"
              data-testid="resume-note"
            >
              This rule acts only on what happens after you resume it. Anything that came due during
              the pause is not acted on; the log shows it as Skipped.
            </p>
          ) : null}
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="text-text">Trigger and timing</dt>
            <dd className="text-heading">{preview.triggerPreview}</dd>
            <dt className="text-text">Eligible records</dt>
            <dd className="text-heading" data-testid="review-eligible">
              {preview.matchCount === 1
                ? '1 record matches right now.'
                : `${preview.matchCount} records match right now.`}
            </dd>
            <dt className="text-text">Actions</dt>
            <dd className="text-heading">
              <ol className="list-decimal pl-5" data-testid="review-actions">
                {preview.plannedActions.map((a) => (
                  <li key={a.id}>{a.summary}</li>
                ))}
              </ol>
            </dd>
          </dl>
          <PreviewPanel preview={preview} />
          {mode === 'activate' && blocked ? (
            <p className="text-sm text-danger" role="alert">
              This rule is not ready to turn on. Fix the checks first.
            </p>
          ) : null}
        </div>
      ) : (
        <p className={quiet}>
          {failed
            ? 'The review is not available right now.'
            : loading
              ? 'Loading…'
              : 'Choose a trigger and add an action to see the review.'}
        </p>
      )}
    </Modal>
  );
}

/** R27 from the rules list (its menu and its switch): the saved rule's dry run, then the review. */
export function ListActivateReview({
  id,
  name,
  resuming,
  onClose,
  onActivate,
}: {
  id: string;
  name: string;
  resuming: boolean;
  onClose: () => void;
  onActivate: () => void;
}) {
  const q = useApiQuery([...AUTOMATIONS_KEY, 'test', id], () => api.automations.testRule(id));
  return (
    <ActivateReviewDialog
      name={name}
      mode="activate"
      preview={q.data ?? undefined}
      loading={q.isLoading}
      failed={q.isError}
      pending={false}
      resuming={resuming}
      onClose={onClose}
      onActivate={onActivate}
    />
  );
}

type CatalogEvent = AutomationCatalog['events'][number];

/**
 * Automations Review 3 R29: find a trigger by its name, its example or its module, grouped by
 * the sidebar module, each with its one-line example. Choosing one sets the category and event. A
 * custom trigger is also found by "Custom", the other category it is offered in (#81, Dec 26).
 */
export function TriggerSearch({
  catalog,
  query,
  onQuery,
  onPick,
}: {
  catalog: AutomationCatalog;
  query: string;
  onQuery: (q: string) => void;
  onPick: (e: CatalogEvent) => void;
}) {
  const q = query.trim().toLowerCase();
  const moduleLabel = (m: string) => catalog.modules.find((x) => x.module === m)?.label ?? m;
  const hits = q
    ? catalog.events.filter((e) =>
        [e.label, e.example, moduleLabel(e.module), ...e.alsoIn.map(moduleLabel)].some((t) =>
          t.toLowerCase().includes(q),
        ),
      )
    : [];
  const groups = catalog.modules
    .map((m) => ({ ...m, events: hits.filter((e) => e.module === m.module) }))
    .filter((g) => g.events.length > 0);
  return (
    <div className="mb-3 flex flex-col gap-2">
      <Input
        label="Find a trigger"
        type="search"
        placeholder="Search by name, example or module"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
      />
      {q ? (
        groups.length === 0 ? (
          <p className="text-sm text-muted" data-testid="trigger-results">
            No trigger matches “{query.trim()}”.
          </p>
        ) : (
          <div
            className="max-h-80 overflow-y-auto rounded-lg border border-divider"
            data-testid="trigger-results"
          >
            {groups.map((g) => (
              <section key={g.module} aria-label={g.label}>
                <h3 className="bg-subtle px-3 py-1.5 text-xs font-semibold uppercase text-muted">
                  {g.label}
                </h3>
                <ul>
                  {g.events.map((e) => (
                    <li key={e.code} className="border-t border-divider first:border-t-0">
                      <button
                        type="button"
                        className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-subtle"
                        onClick={() => onPick(e)}
                      >
                        <span className="text-sm font-semibold text-heading">{e.label}</span>
                        <span className="text-xs text-muted">{e.example}</span>
                        {needsConnection(e, catalog.connectedProviders) ? (
                          <Badge tone="warning">Needs a connection</Badge>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )
      ) : null}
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
  // R33: a member without the Manage right reads the settings; only Save is taken away.
  const { manage } = useAutomationRights();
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
              // The window is only read (and only shown) with Replay within a window.
              ...(f.missedPolicy === 'REPLAY_WINDOW'
                ? { missedRunWindowDays: Number(f.missedWindow) }
                : {}),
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
  // Automations Review 3 R11: the replay window, checked before Save as the API checks it.
  const windowError =
    admin && f.missedPolicy === 'REPLAY_WINDOW' ? replayWindowError(f.missedWindow) : undefined;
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
          {manage ? (
            <Button
              disabled={save.isPending || retentionError !== undefined || windowError !== undefined}
              onClick={() => save.mutate(undefined, { onSuccess: onDone })}
            >
              Save Settings
            </Button>
          ) : null}
        </>
      }
    >
      <fieldset
        disabled={!manage}
        className="flex min-w-0 flex-col gap-3"
        data-testid="settings-form"
      >
        <legend className="sr-only">Automation settings</legend>
        {!manage ? (
          <p
            className="rounded-lg bg-info-soft p-3 text-sm text-info"
            data-testid="settings-read-only"
          >
            You can read these settings. Changing them needs the Manage right on Automations.
          </p>
        ) : null}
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
              error={windowError}
              onChange={(e) => setF({ ...f, missedWindow: e.target.value })}
            />
          ) : null}
          <p className="text-xs text-muted sm:col-span-2" data-testid="missed-policy-hint">
            {MISSED_POLICY_HINT[f.missedPolicy]}
          </p>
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
          <p className="text-xs text-muted sm:col-span-2" data-testid="conflict-policy-hint">
            {CONFLICT_POLICY_HINT[f.conflictPolicy]}
          </p>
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
      </fieldset>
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

/** The kinds of setting that name one firm's own records: another firm's choice never carries. */
const FIRM_CHOICES = new Set([
  'TEMPLATE',
  'MEMBER',
  'MEMBERS',
  'TAGS',
  'DOCUMENT_CATEGORY',
  'INTAKE_FORM',
  'TASK_TEMPLATE',
  'SERVICE',
  'RESOURCE',
]);
/** Condition fields that name the firm's tags, people or appointment types. */
const FIRM_CONDITIONS = new Set([
  'tags',
  'clientTags',
  'tagsAdded',
  'tagsRemoved',
  'assignedUserId',
  'clientAssignedUserId',
  'taskAssignedUserId',
  'appointmentTypeId',
]);
const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

interface TemplateChoice {
  label: string;
  missing: boolean;
  required: boolean;
}

/** What a template copies as it is, and what the firm must choose (again) for itself. */
export function templatePlan(
  t: AutomationTemplateDetail,
  catalog: AutomationCatalog,
): { copies: string[]; choose: TemplateChoice[] } {
  const event = catalog.events.find((e) => e.code === t.definition.trigger.event);
  const copies = [
    `Trigger and timing: ${t.triggerSummary}`,
    t.definition.conditions.length === 0
      ? 'Conditions: none'
      : `Conditions: ${t.definition.conditions.length}`,
    ...t.definition.actions.map((a, i) => {
      const info = catalog.actions.find((x) => x.type === a.type);
      const delay = a.delayMinutes > 0 ? `, after ${minutesText(a.delayMinutes)}` : '';
      return `Action ${i + 1}: ${info?.label.replace(' (optional)', '') ?? a.type}${delay}`;
    }),
  ];
  const choose: TemplateChoice[] = [];
  t.definition.conditions.forEach((c) => {
    if (!FIRM_CONDITIONS.has(c.field)) return;
    const label = event?.conditionFields.find((f) => f.field === c.field)?.label ?? c.field;
    choose.push({ label: `Condition: ${label}`, missing: isEmpty(c.value), required: true });
  });
  t.definition.actions.forEach((a, i) => {
    const info = catalog.actions.find((x) => x.type === a.type);
    for (const f of info?.fields ?? []) {
      if (!FIRM_CHOICES.has(f.type)) continue;
      choose.push({
        label: `Action ${i + 1}, ${info?.label.replace(' (optional)', '') ?? a.type}: ${f.label}`,
        missing: isEmpty(a.config[f.key]),
        required: f.required,
      });
    }
  });
  return { copies, choose };
}

const minutesText = (m: number) =>
  m % 1440 === 0
    ? `${m / 1440} day${m === 1440 ? '' : 's'}`
    : m % 60 === 0
      ? `${m / 60} hour${m === 60 ? '' : 's'}`
      : `${m} minute${m === 1 ? '' : 's'}`;

/**
 * Automations Review 3 R31: before Use Template, what the new rule copies as it is and what the
 * firm must choose again (tags, assignees, message templates...). A required choice left empty is
 * flagged: the rule opens as a draft and its checks keep it off until it is chosen.
 */
export function TemplatePreviewDialog({
  id,
  name,
  pending,
  onClose,
  onUse,
}: {
  id: string;
  name: string;
  pending: boolean;
  onClose: () => void;
  onUse: () => void;
}) {
  const t = useApiQuery([...AUTOMATIONS_KEY, 'template', id], () => api.automations.template(id));
  const catalog = useApiQuery([...AUTOMATIONS_KEY, 'catalog'], () => api.automations.catalog());
  const plan = t.data && catalog.data ? templatePlan(t.data, catalog.data) : undefined;
  const missing = t.data?.integrationsMissing ?? [];
  const flagged = plan?.choose.filter((c) => c.missing && c.required).length ?? 0;
  return (
    <Modal
      open
      title="Template preview"
      subtitle={`${name} · what the new rule copies, and what you choose`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!plan || pending || missing.length > 0}
            data-testid="template-preview-use"
            onClick={onUse}
          >
            Use Template
          </Button>
        </>
      }
    >
      {plan ? (
        <div className="flex flex-col gap-4 text-sm" data-testid="template-preview">
          <section>
            <h3 className="mb-1 font-semibold text-heading">Copies as it is</h3>
            <ul className="list-disc pl-5 text-text" data-testid="template-copies">
              {plan.copies.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </section>
          <section>
            <h3 className="mb-1 font-semibold text-heading">Choose for your firm</h3>
            {plan.choose.length === 0 ? (
              <p className="text-muted">Nothing to choose: no tags, people or templates.</p>
            ) : (
              <ul className="flex flex-col gap-1.5" data-testid="template-choose">
                {plan.choose.map((c) => (
                  <li key={c.label} className="flex flex-wrap items-center gap-2">
                    <span className="text-heading">{c.label}</span>
                    {c.missing ? (
                      <Badge tone={c.required ? 'danger' : 'warning'}>
                        {c.required ? 'Choose before activating' : 'Not chosen'}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Check it</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {flagged > 0 ? (
            <p
              className="rounded-lg bg-warning-soft p-3 text-warning"
              data-testid="template-flagged"
            >
              {flagged === 1 ? '1 choice is' : `${flagged} choices are`} needed before this rule can
              be activated. It opens as a draft.
            </p>
          ) : (
            <p className="text-muted">
              The new rule opens as a draft; nothing runs until you activate it.
            </p>
          )}
          {missing.length > 0 ? (
            <p className="text-danger" role="alert">
              Connect {missing.map((m) => m.name).join(', ')} in Integrations first.
            </p>
          ) : null}
        </div>
      ) : (
        <p className={quiet}>
          {t.isError || catalog.isError ? 'The preview is not available right now.' : 'Loading…'}
        </p>
      )}
    </Modal>
  );
}
