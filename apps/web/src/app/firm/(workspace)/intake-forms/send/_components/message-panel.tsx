'use client';

import { type Expiry, ExpiryField } from '../../_components/expiry';
import { CalendarBlank, XSquare } from '@phosphor-icons/react';
import { Input, Toggle } from '@firmivra/ui';
import { type ReactNode, useEffect, useId } from 'react';
import { api } from '../../../../../../lib/api';
import { errorCode } from '../../../../../../lib/errors';
import { useApiQuery } from '../../../../../../lib/query';
import {
  controlBox,
  FieldError,
  FieldLabel,
  Loading,
  Panel,
  QuietLine,
  UNAVAILABLE,
} from './panel';
import { PersonPicker } from './person-picker';
import {
  type FieldErrors,
  formatDay,
  type Member,
  MESSAGE_MAX,
  type Recipient,
  type SendChoices,
  unfilledFields,
} from './send-model';
import { TemplatePicker } from '../../../../../../components/template-picker';
import { formWords, type ReturnWords } from '../../_components/form-words';

/**
 * A calendar day (or none): the calendar icon, the day as "Oct 10, 2026" and a clear button. The
 * browser's own date input lies over the box, unseen, so a click opens its calendar and it keeps
 * the label, the value and the keyboard.
 */
function DateField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | undefined;
}) {
  const id = useId();
  const errorId = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <FieldLabel htmlFor={id} optional>
        {label}
      </FieldLabel>
      <div
        className={`relative flex min-h-11 min-w-0 items-center gap-2 rounded-control border bg-surface pr-1 pl-3 focus-within:outline-2 focus-within:outline-accent-500 ${error ? 'border-danger' : 'border-border'}`}
      >
        <CalendarBlank aria-hidden weight="fill" className="size-5 shrink-0 text-heading" />
        <span
          aria-hidden
          className={`min-w-0 flex-1 truncate text-base ${value ? 'text-text' : 'text-muted'}`}
        >
          {value ? formatDay(value) : 'Select a date'}
        </span>
        <input
          id={id}
          type="date"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onClick={(event) => event.currentTarget.showPicker?.()}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="absolute inset-0 size-full cursor-pointer rounded-control opacity-0"
        />
        <button
          type="button"
          aria-label={`Clear ${label.toLowerCase()}`}
          disabled={!value}
          onClick={() => onChange('')}
          className="relative flex size-8 shrink-0 items-center justify-center rounded-md text-control-border hover:text-heading disabled:cursor-not-allowed disabled:opacity-40"
        >
          <XSquare aria-hidden weight="fill" className="size-5" />
        </button>
      </div>
      <FieldError id={errorId}>{error}</FieldError>
    </div>
  );
}

/** Assign To: the firm's active members (GET /business/team, Owner and Admin). */
function AssignField({
  value,
  onChange,
}: {
  value: Member | undefined;
  onChange: (member: Member | undefined) => void;
}) {
  const team = useApiQuery(['team'], () => api.team.list());
  const labelId = useId();
  const buttonId = useId();
  const members: Member[] = (team.data ?? [])
    .filter((m) => m.status === 'ACTIVE')
    .map((m) => ({ userId: m.user.id, name: m.user.name }));

  let body: ReactNode;
  if (team.isPending) body = <Loading rows={1} />;
  else if (team.isError)
    body = (
      <QuietLine>
        {errorCode(team.error) === 'FORBIDDEN'
          ? 'Only an owner or admin can choose who the form is assigned to.'
          : UNAVAILABLE}
      </QuietLine>
    );
  else if (members.length === 0) body = <QuietLine>No active team members yet.</QuietLine>;
  else
    body = (
      <PersonPicker
        compact
        labelId={labelId}
        buttonId={buttonId}
        listLabel="Team members"
        placeholder="Not assigned"
        noneLabel="Not assigned"
        value={value ? { id: value.userId, name: value.name } : undefined}
        options={members.map((m) => ({ id: m.userId, name: m.name }))}
        onSelect={(option) => onChange(members.find((m) => m.userId === option?.id))}
      />
    );

  return (
    <div className="flex flex-col gap-1">
      <FieldLabel id={labelId} htmlFor={buttonId} optional>
        Assign To
      </FieldLabel>
      {body}
    </div>
  );
}

/** A setting with its bold title, the switch and the line that explains it. */
function Setting({
  title,
  checked,
  onChange,
  label,
  text,
  action,
  disabled,
}: {
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  text: string;
  action?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-bold text-heading">{title}</p>
      <div className="flex items-center gap-3">
        <Toggle checked={checked} onChange={onChange} label={label} disabled={disabled} />
        <span className="min-w-0 flex-1 text-sm text-text">{text}</span>
        {action ? <span className="shrink-0">{action}</span> : null}
      </div>
    </div>
  );
}

export interface MessageValues {
  subject: string;
  message: string;
  dueOn: string;
  expiry: Expiry;
  assignee: Member | undefined;
  reminders: boolean;
  allowSave: boolean;
  template?: SendChoices['template'];
}

/** Step 4: subject, message, dates, who it is assigned to, reminders and save-and-continue. */
export function MessagePanel({
  values,
  set,
  errors,
  onEditSchedule,
  formId = '',
  recipient,
  emailed,
  taxReturn,
}: {
  values: MessageValues;
  set: (patch: Partial<MessageValues>) => void;
  errors: FieldErrors;
  onEditSchedule: () => void;
  /** The chosen form: its own default expiration (EXPIRY-01). */
  formId?: string;
  /** M05: whom a template is filled in for. */
  recipient: Recipient | undefined;
  /** The form goes by email, with its secure link. */
  emailed: boolean;
  /** M10: the return the form is for. */
  taxReturn?: ReturnWords | undefined;
}) {
  const open = unfilledFields(values);
  const chosenForm = useApiQuery(['intake-forms', 'send', 'form', formId], () =>
    formId ? api.intakeForms.form(formId) : Promise.resolve(null),
  );
  const formDays = chosenForm.data ? chosenForm.data.settings.expiresAfterDays : undefined;
  // Review Two 22: the firm's No reminders holds; this switch only turns them off for one form.
  const firm = useApiQuery(['intake-forms', 'send', 'settings'], () => api.intakeForms.settings());
  const firmOff = firm.data?.notifications.firstReminderAfterMinutes === null;
  useEffect(() => {
    if (firmOff && values.reminders) set({ reminders: false });
  }, [firmOff, values.reminders, set]);
  const subjectId = useId();
  const subjectLabelId = useId();
  const messageId = useId();
  const messageErrorId = useId();
  return (
    <Panel
      step={4}
      title="Message & Settings"
      subtitle="Add a personal message and set delivery options."
      testId="send-message"
      grow
    >
      {taxReturn ? (
        <p className="text-sm text-muted" data-testid="send-for-return">
          For the {taxReturn.taxYear} {taxReturn.title}. The answers go to that return.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="send-words">
        <p className="min-w-0 flex-1 text-sm text-muted">
          {recipient
            ? values.template
              ? `Words from “${values.template.name}”. Edit them here; the template is not changed.`
              : 'Write the invitation, or start from one of your Email templates.'
            : 'Choose who it goes to first to use a template.'}
        </p>
        {recipient ? (
          <TemplatePicker
            kind="EMAIL"
            context={
              recipient.kind === 'LEAD' ? { leadId: recipient.id } : { clientId: recipient.id }
            }
            target="Form Invite"
            channel={emailed ? 'Email with the form’s secure link' : 'Client portal'}
            maxLength={MESSAGE_MAX}
            onPick={(t) => {
              const fill = formWords({ dueOn: values.dueOn || null, emailed, taxReturn });
              set({
                template: { id: t.templateId, name: t.name, unresolved: t.unresolved },
                message: fill(t.text).slice(0, MESSAGE_MAX),
                ...(t.subject ? { subject: fill(t.subject).slice(0, 200) } : {}),
              });
            }}
          />
        ) : null}
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel id={subjectLabelId} htmlFor={subjectId} required>
          Subject
        </FieldLabel>
        <Input
          id={subjectId}
          label="Subject"
          hideLabel
          aria-labelledby={subjectLabelId}
          required
          maxLength={200}
          value={values.subject}
          onChange={(event) => set({ subject: event.target.value })}
          error={errors.subject}
        />
      </div>
      <div className="flex flex-col gap-1">
        <FieldLabel htmlFor={messageId} required>
          Message
        </FieldLabel>
        <textarea
          id={messageId}
          rows={12}
          required
          maxLength={MESSAGE_MAX}
          value={values.message}
          onChange={(event) => set({ message: event.target.value })}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={errors.message ? messageErrorId : undefined}
          className={`${controlBox} resize-none ${errors.message ? 'border-danger' : 'border-border'}`}
        />
        <div className="flex justify-between gap-2 text-xs">
          <FieldError id={messageErrorId}>{errors.message}</FieldError>
          <p className="ml-auto text-muted">
            {values.message.length}/{MESSAGE_MAX}
          </p>
        </div>
      </div>
      {open.length > 0 ? (
        <p role="alert" className="text-sm text-warning" data-testid="send-words-unfilled">
          Replace {open.map((f) => `[${f}]`).join(', ')} before you send.
        </p>
      ) : null}
      {/* Bottom-aligned: a label that wraps in a narrow column keeps both boxes level. */}
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <DateField
          label="Due Date"
          value={values.dueOn}
          onChange={(dueOn) => set({ dueOn })}
          error={errors.dueOn}
        />
      </div>
      <ExpiryField
        value={values.expiry}
        onChange={(expiry) => set({ expiry })}
        error={errors.expiry}
        defaultDays={formDays}
      />
      <AssignField value={values.assignee} onChange={(assignee) => set({ assignee })} />
      <Setting
        title="Send Reminders"
        label="Send reminders"
        checked={values.reminders && !firmOff}
        onChange={(reminders) => set({ reminders })}
        disabled={firmOff}
        text={
          firmOff
            ? 'Your firm sends no reminders (Intake Form Settings)'
            : 'Yes, send reminder notifications'
        }
        action={
          <button
            type="button"
            disabled={!values.reminders || firmOff}
            onClick={onEditSchedule}
            className="text-sm font-medium text-link underline disabled:cursor-not-allowed disabled:text-muted disabled:no-underline"
          >
            View Schedule
          </button>
        }
      />
      <Setting
        title="Allow Client to Save and Continue"
        label="Allow client to save and continue"
        checked={values.allowSave}
        onChange={(allowSave) => set({ allowSave })}
        text="Yes, allow the client to save and come back later"
      />
    </Panel>
  );
}
