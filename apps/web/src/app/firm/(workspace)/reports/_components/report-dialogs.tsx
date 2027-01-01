'use client';

import type {
  ReportDefinitionBody,
  ReportDefinitionView,
  ReportScheduleDetail,
  ReportScheduleRow,
  ScheduleIntervalUnit,
} from '@firmivra/types';
import { Button, Checkbox, Input, Modal, Select, Textarea } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { useFirm } from '../../../../../components/firm-context';
import { PRESETS, RP_ERRORS, RP_KEY } from './reports-shared';
import { ReportHelp } from './report-help';
import { schedulePreview } from './schedule-preview';
import { type DeliveryMessage, openIn, ScheduleMessage } from './schedule-message';
import { ScheduleRecipients, useRecipients } from './schedule-recipients';

export type Notice = (text: string, tone: 'success' | 'error') => void;
export const bodyOf = (d: ReportDefinitionView): ReportDefinitionBody =>
  ({ ...d }) as ReportDefinitionBody;

/** Save Report: a name, a description and who may open it. */
export function SaveReportDialog({
  definition,
  restricted = false,
  copy = false,
  defaultName,
  onClose,
  onSaved,
}: {
  definition: ReportDefinitionView;
  /** Its data source is only for roles that may see money or team data. */
  restricted?: boolean;
  /** Save As: a new report beside the saved one, so its name starts as a copy's. */
  copy?: boolean;
  defaultName: string;
  onClose: () => void;
  onSaved: (id: string, name: string) => void;
}) {
  const [name, setName] = useState(copy ? `${defaultName.slice(0, 113)} (Copy)` : defaultName);
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'SELECTED' | 'COMPANY'>('PRIVATE');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      title={copy ? 'Save As' : 'Save Report'}
      subtitle={
        copy
          ? 'Makes a new report. The one you opened, its schedules and its sharing stay as they are.'
          : 'A saved report keeps its settings, not its numbers.'
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || !name.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api.reports.save({
                  name: name.trim(),
                  ...(description.trim() ? { description: description.trim() } : {}),
                  visibility,
                  definition: bodyOf(definition),
                });
                onSaved(r.id, r.name);
              } catch (e) {
                setError(errorMessage(e, RP_ERRORS));
                setBusy(false);
              }
            }}
          >
            {copy ? 'Save Copy' : 'Save Report'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="save-dialog">
        <Input label="Report name" value={name} onChange={(e) => setName(e.target.value)} />
        <Textarea
          label="Description (optional)"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <Select
          label="Who can open it"
          value={visibility}
          onChange={(e) => setVisibility(e.target.value as typeof visibility)}
          options={[
            { value: 'PRIVATE', label: 'Only me' },
            { value: 'SELECTED', label: 'Selected people' },
            { value: 'COMPANY', label: 'Everyone in the firm' },
          ]}
        />
        {restricted && visibility !== 'PRIVATE' ? (
          <p className="text-xs text-muted" data-testid="restricted-share">
            This report has money or team data, so only Owners, Admins and roles that manage Reports
            can open it. Others will not see it in their list.
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

type Target =
  | { kind: 'SYSTEM'; key: string }
  | { kind: 'SAVED'; id: string }
  | { kind: 'NEW'; definition: ReportDefinitionView; name: string };

/**
 * Reports Review 3 row 17: only an Owner or an Admin makes, copies or changes a custom schedule
 * (the API refuses anyone else); standard schedules keep their own rules.
 */
export function useMayChange() {
  const { role } = useFirm();
  const custom = role === 'OWNER' || role === 'ADMIN';
  return {
    custom,
    schedule: (s: Pick<ReportScheduleRow, 'frequency'>) => custom || s.frequency !== 'CUSTOM',
  };
}

/** The current minute, kept fresh while a dialog is open (a preview that names "next"). */
function useMinute(): number {
  const subscribe = useCallback((onChange: () => void) => {
    const timer = window.setInterval(onChange, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const snapshot = () => Math.floor(Date.now() / 60_000) * 60_000;
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * Schedule Report: when it runs, what it covers, who gets it and how. With `schedule` it is Edit
 * Schedule (Reports Review 3 row 04): the same schedule changes, and its report stays.
 */
export function ScheduleReportDialog({
  target,
  schedule,
  dataSource,
  defaultName,
  onClose,
  onNotice,
}: {
  target: Target;
  schedule?: ReportScheduleDetail;
  /** The report's data source: it decides who may receive the report (row 05). */
  dataSource: string;
  defaultName: string;
  onClose: () => void;
  onNotice: Notice;
}) {
  const [name, setName] = useState(defaultName);
  const may = useMayChange();
  const [frequency, setFrequency] = useState<ReportScheduleRow['frequency']>(
    schedule?.frequency ?? 'WEEKLY',
  );
  const [count, setCount] = useState(String(schedule?.intervalCount ?? 2));
  const [unit, setUnit] = useState<ScheduleIntervalUnit>(schedule?.intervalUnit ?? 'WEEK');
  // Empty until chosen: the form then uses today in the firm's zone.
  const [firstDate, setFirstDate] = useState(schedule?.startsOn ?? undefined);
  const [weekday, setWeekday] = useState(String(schedule?.weekday ?? 1));
  const [dayOfMonth, setDayOfMonth] = useState(String(schedule?.dayOfMonth ?? 1));
  const [month, setMonth] = useState(String(schedule?.monthOfYear ?? 1));
  const [time, setTime] = useState(schedule?.runTime ?? '08:00');
  const [preset, setPreset] = useState<string>(schedule?.datePreset ?? 'last_30_days');
  const [formats, setFormats] = useState<string[]>(schedule?.formats ?? ['PDF']);
  const [users, setUsers] = useState<string[]>(schedule?.recipientUsers.map((u) => u.userId) ?? []);
  const [emails, setEmails] = useState(schedule?.recipientEmails.join(', ') ?? '');
  const [deliverEmail, setDeliverEmail] = useState(schedule?.deliverEmail ?? true);
  const [deliverInApp, setDeliverInApp] = useState(schedule?.deliverInApp ?? false);
  // Templates Review 3 M17: the firm's own message in the email.
  const [message, setMessage] = useState<DeliveryMessage>({
    text: schedule?.deliveryMessage ?? '',
    unresolved: [],
  });
  const qc = useQueryClient();
  // A recipient who may no longer receive the report leaves the schedule on Save, and is named.
  const allowed = useRecipients(dataSource);
  const refused = new Set((allowed.data?.items ?? []).flatMap((m) => (m.reason ? [m.userId] : [])));
  const sendTo = users.filter((u) => !refused.has(u));
  const leaving = (schedule?.recipientUsers ?? []).filter((u) => refused.has(u.userId));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mails = emails.split(/[\s,;]+/).filter(Boolean);
  // RP-F19 (Octavia's Reports review, Oct 28): the next run, with the schedules' own rules, in the
  // firm's named time zone, recomputed as the frequency, day, month and time change.
  const settings = useApiQuery([...RP_KEY, 'settings'], () => api.reports.settings());
  // A schedule keeps the zone it was made in.
  const zone = schedule?.timezone ?? settings.data?.timezone ?? 'America/New_York';
  const minute = useMinute();
  const startsOn =
    firstDate ?? new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(minute));
  const interval =
    frequency === 'CUSTOM'
      ? { intervalCount: Number(count), intervalUnit: unit, startsOn: startsOn || null }
      : {};
  const preview = schedulePreview(
    {
      frequency,
      weekday: frequency === 'WEEKLY' ? Number(weekday) : null,
      dayOfMonth: ['MONTHLY', 'QUARTERLY', 'ANNUAL'].includes(frequency)
        ? Number(dayOfMonth)
        : null,
      monthOfYear: frequency === 'ANNUAL' ? Number(month) : null,
      ...interval,
      runTime: time,
    },
    zone,
    new Date(minute),
  );
  return (
    <Modal
      open
      title={schedule ? 'Edit Schedule' : 'Schedule Report'}
      subtitle={
        schedule
          ? `${schedule.reportName}. It runs in your firm's time zone, ${zone}.`
          : `The report runs in your firm's time zone, ${zone}.`
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy ||
              !name.trim() ||
              'problem' in preview ||
              openIn(message).length > 0 ||
              formats.length === 0 ||
              sendTo.length + mails.length === 0 ||
              // Edit needs the rule loaded, so it never sends someone who would be refused.
              (!!schedule && !allowed.data)
            }
            onClick={async () => {
              setBusy(true);
              try {
                const rule = {
                  name: name.trim(),
                  frequency,
                  ...(frequency === 'WEEKLY' ? { weekday: Number(weekday) } : {}),
                  ...(['MONTHLY', 'QUARTERLY', 'ANNUAL'].includes(frequency)
                    ? { dayOfMonth: Number(dayOfMonth) }
                    : {}),
                  ...(frequency === 'ANNUAL' ? { monthOfYear: Number(month) } : {}),
                  ...interval,
                  runTime: time,
                  datePreset: preset as never,
                  formats: formats as never,
                  recipientUserIds: sendTo,
                  recipientEmails: mails,
                  deliverEmail,
                  deliverInApp,
                  deliveryMessage: message.text.trim() || null,
                  ...(message.templateId && message.text.trim()
                    ? { deliveryTemplateId: message.templateId }
                    : {}),
                };
                if (schedule) await api.reports.updateSchedule(schedule.id, rule);
                else {
                  const t =
                    target.kind === 'NEW'
                      ? {
                          kind: 'NEW' as const,
                          report: { name: target.name, definition: bodyOf(target.definition) },
                        }
                      : target;
                  await api.reports.createSchedule({ target: t as never, ...rule });
                }
                await qc.invalidateQueries({ queryKey: [...RP_KEY] });
                onNotice(schedule ? 'Schedule updated.' : 'Report scheduled.', 'success');
                onClose();
              } catch (e) {
                setError(errorMessage(e, RP_ERRORS));
                setBusy(false);
              }
            }}
          >
            {schedule ? 'Save Changes' : 'Schedule Report'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3" data-testid="schedule-dialog">
        <p className="flex items-center gap-2 text-sm text-muted">
          How schedules work <ReportHelp area="schedules" />
        </p>
        <Input label="Schedule name" value={name} onChange={(e) => setName(e.target.value)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="How often"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as typeof frequency)}
            options={[
              { value: 'DAILY', label: 'Daily' },
              { value: 'WEEKLY', label: 'Weekly' },
              { value: 'MONTHLY', label: 'Monthly' },
              { value: 'QUARTERLY', label: 'Quarterly' },
              { value: 'ANNUAL', label: 'Annually' },
              ...(may.custom ? [{ value: 'CUSTOM', label: 'Custom' }] : []),
            ]}
          />
          <Input
            label="At"
            type="time"
            step={300}
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
          {frequency === 'WEEKLY' ? (
            <Select
              label="On"
              value={weekday}
              onChange={(e) => setWeekday(e.target.value)}
              options={[
                'Sunday',
                'Monday',
                'Tuesday',
                'Wednesday',
                'Thursday',
                'Friday',
                'Saturday',
              ].map((d, i) => ({ value: String(i), label: d }))}
            />
          ) : null}
          {['MONTHLY', 'QUARTERLY', 'ANNUAL'].includes(frequency) ? (
            <Input
              label="Day of the month"
              type="number"
              value={dayOfMonth}
              onChange={(e) => setDayOfMonth(e.target.value)}
            />
          ) : null}
          {frequency === 'ANNUAL' ? (
            <Input
              label="Month (1 to 12)"
              type="number"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          ) : null}
          {frequency === 'CUSTOM' ? (
            <>
              <Input
                label="Every"
                type="number"
                min={1}
                max={52}
                value={count}
                onChange={(e) => setCount(e.target.value)}
              />
              <Select
                label="Days, weeks or months"
                value={unit}
                onChange={(e) => setUnit(e.target.value as ScheduleIntervalUnit)}
                options={[
                  { value: 'DAY', label: 'Days' },
                  { value: 'WEEK', label: 'Weeks' },
                  { value: 'MONTH', label: 'Months' },
                ]}
              />
              <Input
                label="First date"
                type="date"
                value={startsOn}
                onChange={(e) => setFirstDate(e.target.value)}
              />
            </>
          ) : null}
          <Select
            label="Each run covers"
            value={preset}
            onChange={(e) => setPreset(e.target.value)}
            options={PRESETS.map((p) => ({ value: p.value, label: p.label }))}
          />
        </div>
        <p
          role="status"
          data-testid="next-run"
          className={`rounded-lg p-3 text-sm ${'text' in preview ? 'bg-info-soft text-heading' : 'bg-warning-soft text-warning'}`}
        >
          {'text' in preview ? (
            <>
              <strong>
                {schedule && !schedule.active ? 'Paused. Once resumed:' : 'Next run:'}
              </strong>{' '}
              {preview.text}
            </>
          ) : (
            preview.problem
          )}
        </p>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-1 text-sm font-semibold text-heading">Formats</legend>
          {['PDF', 'XLSX', 'CSV'].map((f) => (
            <Checkbox
              key={f}
              label={f}
              checked={formats.includes(f)}
              onChange={(e) =>
                setFormats(e.target.checked ? [...formats, f] : formats.filter((x) => x !== f))
              }
            />
          ))}
        </fieldset>
        {leaving.length ? (
          <p
            role="status"
            data-testid="leaving"
            className="rounded-lg bg-warning-soft p-3 text-sm text-warning"
          >
            {leaving.map((u) => u.name).join(', ')} can no longer receive this report and will be
            removed when you save.
          </p>
        ) : null}
        <ScheduleRecipients
          dataSource={dataSource}
          users={users}
          onUsers={setUsers}
          emails={emails}
          onEmails={setEmails}
        />
        <div className="flex flex-wrap gap-4">
          <Checkbox
            label="Email"
            checked={deliverEmail}
            onChange={(e) => setDeliverEmail(e.target.checked)}
          />
          <Checkbox
            label="In the app"
            checked={deliverInApp}
            onChange={(e) => setDeliverInApp(e.target.checked)}
          />
        </div>
        {deliverEmail || message.text ? (
          <ScheduleMessage value={message} onChange={setMessage} />
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

/** Edit Schedule from a list: loads the schedule, then opens the form with what it has. */
export function EditScheduleDialog({
  id,
  onClose,
  onNotice,
}: {
  id: string;
  onClose: () => void;
  onNotice: Notice;
}) {
  // Read again each time it opens, so the form never starts from an older copy.
  const [opened] = useState(() => Date.now());
  const s = useApiQuery([...RP_KEY, 'schedule', id, opened], () => api.reports.schedule(id));
  if (s.data)
    return (
      <ScheduleReportDialog
        target={s.data.target}
        schedule={s.data}
        dataSource={s.data.dataSource}
        defaultName={s.data.name}
        onClose={onClose}
        onNotice={onNotice}
      />
    );
  return (
    <Modal
      open
      title="Edit Schedule"
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      }
    >
      {s.isError ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(s.error, RP_ERRORS)}
        </p>
      ) : (
        <p role="status" className="text-sm text-muted">
          Loading the schedule…
        </p>
      )}
    </Modal>
  );
}

/** Rename Report: edit a saved report's name, preserving its ID and schedules. */
export function RenameReportDialog({
  initialName,
  onClose,
  onSave,
}: {
  initialName: string;
  onClose: () => void;
  onSave: (newName: string) => Promise<void>;
}) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      title="Rename Report"
      subtitle="Enter a new name for this saved report. Existing schedules and report ID will be preserved."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={busy || !name.trim() || name.trim() === initialName}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(name.trim());
                onClose();
              } catch (e) {
                setError(errorMessage(e, RP_ERRORS));
              } finally {
                setBusy(false);
              }
            }}
          >
            Rename
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <Input
          label="Report name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </div>
    </Modal>
  );
}
