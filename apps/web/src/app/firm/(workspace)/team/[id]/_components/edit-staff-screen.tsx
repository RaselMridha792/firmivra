'use client';

import {
  FIRM_ROLE_LABELS,
  type MembershipRole,
  type StaffAccessLevel,
  StaffAccountInput,
  type StaffDetail,
  StaffDetailsInput,
  type StaffEmploymentType,
} from '@firmivra/types';
import { Button, Callout, Checkbox, Input, Select } from '@firmivra/ui';
import {
  ArrowLeft,
  ArrowSquareOut,
  Briefcase,
  FileText,
  Info,
  LockSimple,
  User,
  UserGear,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFirm } from '../../../../../../components/firm-context';
import { formatPhone } from '../../../clients/_components/client-parts';
import { api } from '../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { UnsavedDialog, useUnsavedGuard } from '../../../tasks/_components/unsaved-guard';

import { BackToStaff } from '../../_components/back-to-staff';
import { ProfileHeader, ProfileSectionNav } from '../../_components/profile-sections';
import { NOT_LOADED } from '../../_components/quiet-card';
import { StaffPhotoControl } from '../../_components/staff-photo';
import { WorkloadLimitSwitch } from '../../_components/workload-limit';
import { limitProblem } from '../../_components/workload-limit-parts';
import { MultiPick } from '../../new/_components/multi-pick';
import { SectionCard } from '../../new/_components/section-card';
import {
  ACCESS_LEVELS,
  EMPLOYMENT_TYPES,
  STAFF_ERRORS,
  TIME_ZONES,
  levelForRole,
} from '../../new/_components/wizard-parts';
import { invitationLabel } from '../../_components/send-invitation';
import { ActionModal, type StaffAction } from './staff-actions';
import {
  ASKED_WHEN_CHANGED,
  MEMBER_ERRORS,
  STATUS_LOOKS,
  canManage,
  dateTime,
  sameAsBefore,
} from './staff-parts';
import { useFirmTimeZone } from './firm-time';
import {
  STAFF_ZONE_LOCKED_HINT,
  useStaffZoneLock,
} from '../../../settings/preferences/_components/staff-zone-policy';
import { StaffDocuments } from './staff-documents';
import { NO_PAY_DRAFT, type PayDraft, StaffPay } from './staff-pay';
import {
  AccessSummary,
  NotesCard,
  ProfileCard,
  RecentActivity,
  SecurityActions,
} from './staff-side';

interface Form {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  departmentIds: string[];
  jobTitle: string;
  role: MembershipRole | '';
  serviceAreas: string[];
  accessLevel: StaffAccessLevel | '';
  /** The first day they can sign in, apart from the first day of work. */
  accessStartsOn: string;
  employmentType: StaffEmploymentType | '';
  /** The design's "Start Date": the first day of work (SM11), apart from the hire date. */
  workStartDate: string;
  hireDate: string;
  office: string;
  endDate: string;
  supervisorId: string;
  timeZone: string;
  /** SM06: a company schedule's name, or the member's own (Custom). */
  workSchedule: string;
  /** SM25: the member's primary and backup team. */
  primaryTeamId: string;
  backupTeamId: string;
  employeeId: string;
  primarySpecialty: string;
  /** The most active clients they should carry, as typed; empty means no limit. */
  maxWorkload: string;
  /** R06: Workload Limit On/Off; on needs a maximum. */
  workloadLimitEnabled: boolean;
  acceptsNewClients: boolean;
}

const EMPTY: Form = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  departmentIds: [],
  jobTitle: '',
  role: '',
  serviceAreas: [],
  accessLevel: '',
  accessStartsOn: '',
  employmentType: '',
  workStartDate: '',
  hireDate: '',
  office: '',
  endDate: '',
  supervisorId: '',
  timeZone: '',
  workSchedule: '',
  primaryTeamId: '',
  backupTeamId: '',
  employeeId: '',
  primarySpecialty: '',
  maxWorkload: '',
  workloadLimitEnabled: false,
  acceptsNewClients: true,
};

const FIELD_ERRORS: Record<string, string> = {
  firstName: 'Enter a first name.',
  lastName: 'Enter a last name.',
  email: 'Enter a valid work email.',
  maxWorkload: 'Use a whole number from 1 to 10,000.',
  employeeId: 'Use up to 40 characters.',
  phone: 'Enter a valid phone number, or leave it empty.',
  departmentIds: 'Choose at least one department.',
  jobTitle: 'Enter or choose a job title.',
  role: 'Choose a role.',
};

const CUSTOM = '__custom__';

function fromMember(m: StaffDetail): Form {
  const p = m.profile;
  return {
    firstName: m.firstName,
    lastName: m.lastName,
    email: m.email,
    // Stored as E.164 (R2 NEW2); shown as people type a US number.
    phone: formatPhone(m.phone) ?? '',
    departmentIds: m.departments.map((d) => d.id),
    jobTitle: m.jobTitle ?? '',
    role: m.role,
    serviceAreas: m.serviceAreas,
    accessLevel: m.accessLevel,
    accessStartsOn: m.accessStartsOn ?? '',
    employmentType: p.employmentType ?? '',
    workStartDate: p.workStartDate ?? '',
    hireDate: p.hireDate ?? '',
    office: p.office ?? '',
    endDate: p.endDate ?? '',
    supervisorId: p.supervisor?.id ?? '',
    timeZone: p.timeZone ?? '',
    workSchedule: p.workSchedule ?? '',
    primaryTeamId: p.primaryTeam?.id ?? '',
    backupTeamId: p.backupTeam?.id ?? '',
    employeeId: p.employeeId ?? '',
    primarySpecialty: p.primarySpecialty ?? '',
    maxWorkload: p.maxWorkload == null ? '' : String(p.maxWorkload),
    workloadLimitEnabled: p.workloadLimitEnabled,
    acceptsNewClients: p.acceptsNewClients,
  };
}

const toAccount = (f: Form) => ({
  firstName: f.firstName.trim(),
  lastName: f.lastName.trim(),
  email: f.email.trim(),
  phone: f.phone.trim() || null,
  departmentIds: f.departmentIds,
  jobTitle: f.jobTitle.trim(),
  role: f.role as MembershipRole,
  serviceAreas: f.serviceAreas,
  accessLevel: f.accessLevel || levelForRole(f.role),
  accessStartsOn: f.accessStartsOn || null,
});

const toDetails = (f: Form) => ({
  employmentType: f.employmentType || null,
  workStartDate: f.workStartDate || null,
  hireDate: f.hireDate || null,
  office: f.office || null,
  endDate: f.endDate || null,
  supervisorId: f.supervisorId || null,
  timeZone: f.timeZone || null,
  workSchedule: f.workSchedule.trim() || null,
  primaryTeamId: f.primaryTeamId || null,
  backupTeamId: f.backupTeamId || null,
  employeeId: f.employeeId.trim() || null,
  primarySpecialty: f.primarySpecialty || null,
  maxWorkload: f.maxWorkload.trim() ? Number(f.maxWorkload) : null,
  workloadLimitEnabled: f.workloadLimitEnabled,
  acceptsNewClients: f.acceptsNewClients,
});

/** Only what changed is sent, so Save Changes never overwrites a field nobody touched. */
function changed<T extends object>(next: T, before: T): Partial<T> | undefined {
  const out = Object.fromEntries(
    Object.entries(next).filter(
      ([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof T]),
    ),
  ) as Partial<T>;
  return Object.keys(out).length ? out : undefined;
}

/** The employment fields this screen checks itself before Save Changes sends them. */
const CHECKED_DETAILS = new Set(['maxWorkload', 'employeeId']);

function check(f: Form, before: Form): Record<string, string> {
  const errors: Record<string, string> = {};
  // R05: a missing job title or department stops a save only when this save changes it.
  const untouched = sameAsBefore(toAccount(f), toAccount(before), ASKED_WHEN_CHANGED);
  const account = StaffAccountInput.safeParse(toAccount(f));
  for (const issue of account.success ? [] : account.error.issues) {
    const field = String(issue.path[0] ?? '');
    if (field && !untouched.has(field) && !errors[field])
      errors[field] = FIELD_ERRORS[field] ?? issue.message;
  }
  const details = StaffDetailsInput.safeParse(toDetails(f));
  for (const issue of details.success ? [] : details.error.issues) {
    const field = String(issue.path[0] ?? '');
    if (CHECKED_DETAILS.has(field) && !errors[field])
      errors[field] = FIELD_ERRORS[field] ?? issue.message;
  }
  // R06: on needs a maximum to compare with.
  const limit = limitProblem(f.workloadLimitEnabled, f.maxWorkload);
  if (limit) errors.workloadLimitEnabled = limit;
  return errors;
}

const HALF_DATE = 'This date is not complete. Finish it, or clear it to remove the date.';

/**
 * Staff Review 3 R08: an optional date (Start, Hire, End) that can be removed on purpose. Clear
 * Date empties the field whatever the browser's date control shows, a half-typed date included,
 * and Save Changes then sends the date as removed (null), so it stays empty after a reload.
 */
function OptionalDate({
  label,
  name,
  value,
  disabled,
  onChange,
}: {
  label: string;
  /** Which date, for the Clear button's name: "Hire" reads "Clear Hire Date". */
  name: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  // Some parts typed, others empty: the browser reports '' although the field shows a date.
  const [half, setHalf] = useState(false);
  const read = (input: HTMLInputElement) => setHalf(input.validity.badInput);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Input
        id={id}
        label={label}
        type="date"
        disabled={disabled}
        value={value}
        error={half ? HALF_DATE : undefined}
        onChange={(e) => {
          read(e.target);
          onChange(e.target.value);
        }}
        onInput={(e) => read(e.currentTarget)}
        onBlur={(e) => read(e.currentTarget)}
      />
      {(value || half) && !disabled ? (
        <button
          type="button"
          onClick={() => {
            const input = document.getElementById(id);
            // The parts still shown go too: the state alone is already '' for a half-typed date.
            if (input instanceof HTMLInputElement) input.value = '';
            setHalf(false);
            onChange('');
          }}
          className="inline-flex min-h-8 w-fit items-center text-sm font-semibold text-action hover:underline"
        >
          {/* Named by its text ("Clear Hire Date"); the field keeps the label to itself. */}
          <span>
            Clear <span className="sr-only">{name} </span>Date
          </span>
        </button>
      ) : null}
    </div>
  );
}

/**
 * Edit Staff Account (edit-staff-account.jpg, guide §12; Staff Review 3 R03, the approved
 * simplification): the member's record in four sections, Profile, Employment & Workload, Access &
 * Security and Documents, under a plain header. Everyday edits are filled from the member
 * (`api.staff.get`) and saved together by Save Changes with the record's `version` (409
 * SAVE_CONFLICT when someone saved first). Pay, the security actions and the documents are set
 * apart inside their sections: each acts on its own and Save Changes never touches them. Save
 * Changes and Cancel stay at the bottom of the window at every width. Every card keeps its frame
 * when the member or a call is missing (docs/design-match.md rule 2).
 */
export function EditStaffScreen({ id }: { id: string }) {
  const { role } = useFirm();
  const member = useApiQuery(['staff', 'detail', id], () => api.staff.get(id));
  const [action, setAction] = useState<StaffAction | null>(null);
  const [result, setResult] = useState<{ text: string; error?: boolean } | null>(null);
  // Kept here: a save refetches the member, and its new version refills the form below.
  const [saved, setSaved] = useState('');
  // Pay is edited apart: its open edit outlives the everyday form's refill after Save Changes.
  const [payDraft, setPayDraft] = useState<PayDraft>(NO_PAY_DRAFT);
  // Cancel and Save Changes run along the bottom of both columns and stay in view.
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const m = member.data;
  const failed = member.isError ? errorMessage(member.error, MEMBER_ERRORS) : undefined;
  // SM14: the API's word (authority.edit): never yourself or the Original Owner; an Admin only the
  // roles below Admin.
  const manages = m?.authority.edit ?? false;

  return (
    <div className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-4 min-[1440px]:col-span-2">
        <ProfileHeader
          icon={UserGear}
          title="Edit Staff Account"
          subtitle="Update this staff member’s profile, employment, access and documents."
          back={
            <BackToStaff className="inline-flex min-h-9 w-fit items-center gap-2 text-sm font-semibold text-link hover:underline">
              <ArrowLeft aria-hidden weight="bold" className="size-4" />
              Back to Staff Management
            </BackToStaff>
          }
        />
        <ProfileSectionNav />
        {failed ? (
          <Callout icon={Info} tone="navy" surface="plain" size="compact">
            {errorCode(member.error) === 'NOT_FOUND' ? failed : NOT_LOADED}
          </Callout>
        ) : m?.isYou ? (
          <Callout icon={Info} tone="navy" surface="plain" size="compact">
            {m.authority.originalOwner
              ? "This is your own account, the firm's Original Owner's: nobody else changes it."
              : 'This is your own account. Another Owner or Admin changes your role and access.'}
          </Callout>
        ) : m && !canManage(role) ? (
          <Callout icon={Info} tone="navy" surface="plain" size="compact">
            Only an Owner or an Admin can change staff accounts. You can read this one.
          </Callout>
        ) : m?.authority.originalOwner ? (
          <Callout icon={Info} tone="navy" surface="plain" size="compact">
            This is the firm&apos;s Original Owner. Only they can change their own account.
          </Callout>
        ) : m && !manages ? (
          <Callout icon={Info} tone="navy" surface="plain" size="compact">
            Admins change the roles below Admin only. An Owner changes this account.
          </Callout>
        ) : null}
        <EditForm
          // A new version (after Save Changes or a reload) refills the form from the server.
          key={m?.version ?? 'none'}
          id={id}
          member={m}
          manages={manages}
          saved={saved}
          onSaved={setSaved}
          onReload={() => void member.refetch()}
          footer={footer}
          pay={
            <StaffPay
              id={id}
              mayRead={canManage(role)}
              mayEdit={manages}
              draft={payDraft}
              onDraft={setPayDraft}
            />
          }
          securityActions={
            <SecurityActions
              member={m}
              enabled={manages}
              message={result}
              onAction={(a) => {
                setResult(null);
                setAction(a);
              }}
            />
          }
        />
      </div>
      <aside className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2 min-[1440px]:grid-cols-1">
        <ProfileCard member={m} loading={member.isPending} failed={failed} />
        <AccessSummary id={id} />
        <RecentActivity id={id} />
        {canManage(role) ? <NotesCard id={id} enabled={manages} /> : null}
      </aside>
      {/* R03: Save Changes and Cancel stay reachable, at 390 px too. */}
      <div ref={setFooter} className="sticky bottom-0 z-10 min-w-0 min-[1440px]:col-span-3" />
      {action && m ? (
        <ActionModal
          action={action}
          id={m.id}
          name={m.name}
          onClose={() => setAction(null)}
          onDone={(text) => {
            setAction(null);
            setResult({ text });
          }}
        />
      ) : null}
    </div>
  );
}

/** A group of fields inside a section, under its own small title. */
function FieldGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-3 text-sm font-bold text-heading">{title}</legend>
      {children}
    </fieldset>
  );
}

function EditForm({
  id,
  member: m,
  manages,
  saved,
  onSaved: setSaved,
  onReload,
  footer,
  pay,
  securityActions,
}: {
  id: string;
  member: StaffDetail | undefined;
  manages: boolean;
  saved: string;
  onSaved: (text: string) => void;
  onReload: () => void;
  /** Where Cancel and Save Changes go: under both columns, kept in view. */
  footer: HTMLDivElement | null;
  /** Pay, set apart in Employment & Workload with its own Save Pay. */
  pay: ReactNode;
  /** Reset Password, Deactivate and the rest: set apart in Access & Security. */
  securityActions: ReactNode;
}) {
  const options = useApiQuery(['staff', 'options'], () => api.staff.options());
  const security = useApiQuery(['staff', 'security', id], () => api.staff.security(id));
  const o = options.data;
  const initial = m ? fromMember(m) : EMPTY;
  const [form, setForm] = useState<Form>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mustChange, setMustChange] = useState<boolean | null>(null);
  const set = <K extends keyof Form>(field: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setSaved('');
  };
  const requirePasswordChange = mustChange ?? security.data?.requirePasswordChange ?? false;
  const timeZone = useFirmTimeZone(); // SM38: the firm's time zone
  // SA-SYS-F8: while the firm locks the staff time zone, it shows here and can't change.
  const zoneLock = useStaffZoneLock();
  // SM18 (Staff Management Review 2): leaving with unsaved changes (Cancel, Back to Staff
  // Management, the sidebar, closing the tab) asks Keep Editing, Discard Changes or Save.
  const guard = useUnsavedGuard({ form, mustChange });
  const save = useApiMutation(
    async (body: {
      account?: Partial<ReturnType<typeof toAccount>>;
      details?: Partial<ReturnType<typeof toDetails>>;
      access?: { requirePasswordChange: boolean };
    }) => {
      if (!m) throw new Error('No member');
      // Step 3's password box lives with the security settings, not the member.
      if (body.access) await api.staff.updateSecurity(m.id, body.access);
      if (body.account || body.details) {
        await api.staff.update(m.id, {
          version: m.version,
          ...(body.account ? { account: body.account } : {}),
          ...(body.details ? { details: body.details } : {}),
        });
      }
      // Said here, not in mutate's onSuccess: the refetched version remounts this form first.
      setSaved(`Changes saved for ${form.firstName.trim()} ${form.lastName.trim()}.`);
    },
    { invalidate: ['staff'] },
  );
  const locked = !manages || save.isPending;
  // R2 NEW2: the phone field is the firm's Owner's.
  const { role } = useFirm();

  const onSave = () => {
    if (!m) return;
    const found = check(form, initial);
    setErrors(found);
    if (Object.keys(found).length) return;
    // R08: a half-typed date reads as empty to the browser; saving it would remove the date
    // without anyone asking. The field says so; nothing is sent until it is finished or cleared.
    const half = [
      ...document.querySelectorAll<HTMLInputElement>('[data-edit-staff] input[type="date"]'),
    ].find((input) => input.validity.badInput);
    if (half) {
      half.focus();
      return;
    }
    const account = changed(toAccount(form), toAccount(initial));
    const details = changed(toDetails(form), toDetails(initial));
    const access =
      mustChange !== null && mustChange !== security.data?.requirePasswordChange
        ? { requirePasswordChange: mustChange }
        : undefined;
    if (!account && !details && !access) {
      setSaved('Nothing has changed yet.');
      return;
    }
    save.mutate(
      { account, details, access },
      {
        onError: (e) => {
          const code = errorCode(e);
          if (code === 'EMPLOYEE_ID_TAKEN')
            setErrors({ employeeId: STAFF_ERRORS.EMPLOYEE_ID_TAKEN ?? '' });
          if (code === 'DUPLICATE_EMAIL') setErrors({ email: STAFF_ERRORS.DUPLICATE_EMAIL ?? '' });
        },
      },
    );
  };

  const departments = (o?.departments ?? []).map((d) => ({ value: d.id, label: d.name }));
  const teamOptions = (o?.teams ?? []).map((t) => ({ value: t.id, label: t.name }));
  // SM06: a saved schedule that is not one of the company's shows as Custom.
  const schedules = o?.workSchedules ?? [];
  const [customChosen, setCustomSchedule] = useState(false);
  const customSchedule =
    customChosen || (!!o && !!form.workSchedule && !schedules.includes(form.workSchedule));
  // SM14: the roles you may give this member (Owner only from the Original Owner).
  const givable = new Set(m?.authority.roles ?? []);
  const roles = [
    ...(givable.has('OWNER') ? [{ value: 'OWNER' as const, label: FIRM_ROLE_LABELS.OWNER }] : []),
    ...(o?.roles ?? [])
      .filter((r) => givable.has(r.role))
      .map((r) => ({ value: r.role, label: r.label })),
  ];
  // Keep the member's own values choosable while the options load or when they are missing.
  const roleOptions =
    m && !roles.some((r) => r.value === m.role)
      ? [{ value: m.role, label: FIRM_ROLE_LABELS[m.role] }, ...roles]
      : roles;
  const departmentOptions = m
    ? [
        ...departments,
        ...m.departments
          .filter((d) => !departments.some((x) => x.value === d.id))
          .map((d) => ({ value: d.id, label: d.name })),
      ]
    : departments;
  const supervisors = (o?.managers ?? []).filter((x) => x.id !== m?.id);
  const supervisorOptions = [
    { value: '', label: 'Select manager' },
    ...supervisors.map((x) => ({ value: x.id, label: x.name })),
    ...(m?.profile.supervisor && !supervisors.some((x) => x.id === m.profile.supervisor?.id)
      ? [{ value: m.profile.supervisor.id, label: m.profile.supervisor.name }]
      : []),
  ];
  const offices = [...new Set([...(o?.offices ?? []), ...(form.office ? [form.office] : [])])];
  const fieldGrid = 'grid gap-4 md:grid-cols-2';
  const hint = 'text-xs text-muted';
  const status = m ? invitationLabel(m, STATUS_LOOKS[m.status].label) : 'Not loaded';

  // Enter in a field saves, as Save Changes does. Pay and the documents have their own forms.
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSave();
  };
  // The visible Save Changes sits in the bar below; each form keeps a default button for Enter.
  const enterSaves = (
    <button type="submit" hidden disabled={locked} tabIndex={-1} aria-hidden="true" />
  );

  return (
    <div data-edit-staff className="flex min-w-0 flex-col gap-4">
      {options.isError ? (
        <Callout icon={Info} tone="navy" surface="plain" size="compact">
          The choices could not be loaded right now. They fill in once the data is available.
        </Callout>
      ) : null}
      <SectionCard
        id="profile"
        number={1}
        title="Profile"
        subtitle="Name, contact details, job title and department."
        icon={User}
      >
        {/* R05: their own photo on their own record; someone else's with the right to edit them. */}
        {m ? (
          <StaffPhotoControl
            name={m.name}
            avatarUrl={m.avatarUrl ?? null}
            mayChange={m.isYou || manages}
            calls={
              m.isYou
                ? {
                    start: (facts) => api.staffProfile.createPhotoUpload(facts as never),
                    finish: (uploadToken) => api.staffProfile.confirmPhotoUpload({ uploadToken }),
                    remove: () => api.staffProfile.removePhoto(),
                  }
                : {
                    start: (facts) => api.staff.createPhotoUpload(m.id, facts as never),
                    finish: (uploadToken) => api.staff.confirmPhotoUpload(m.id, { uploadToken }),
                    remove: () => api.staff.removePhoto(m.id),
                  }
            }
            invalidate={['staff']}
          />
        ) : null}
        <form noValidate aria-label="Profile" onSubmit={submit} className={fieldGrid}>
          <Input
            label="First Name *"
            autoComplete="off"
            maxLength={60}
            disabled={locked}
            value={form.firstName}
            error={errors.firstName}
            onChange={(e) => set('firstName', e.target.value)}
          />
          <Input
            label="Last Name *"
            autoComplete="off"
            maxLength={60}
            disabled={locked}
            value={form.lastName}
            error={errors.lastName}
            onChange={(e) => set('lastName', e.target.value)}
          />
          <Input
            label="Work Email *"
            type="email"
            autoComplete="off"
            disabled={locked}
            value={form.email}
            error={errors.email}
            onChange={(e) => set('email', e.target.value)}
          />
          <Input
            label="Phone Number"
            type="tel"
            placeholder="(XXX) XXX-XXXX"
            // Dashboard Review 2 (R2 NEW2): only the firm's Owner sets a member's number.
            disabled={locked || role !== 'OWNER'}
            hint={role === 'OWNER' ? undefined : "Only the firm's Owner changes a member's phone."}
            value={form.phone}
            error={errors.phone}
            onChange={(e) => set('phone', e.target.value)}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <Input
              label="Job Title *"
              list="edit-job-titles"
              maxLength={100}
              disabled={locked}
              value={form.jobTitle}
              error={errors.jobTitle}
              onChange={(e) => set('jobTitle', e.target.value)}
            />
            <datalist id="edit-job-titles">
              {(o?.jobTitles ?? []).map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          {locked ? (
            <Input
              label="Department(s) *"
              disabled
              value={
                m?.departments.map((d) => d.name).join(', ') || (m ? 'No department' : 'Not loaded')
              }
              readOnly
            />
          ) : (
            <MultiPick
              label="Department(s) *"
              placeholder="Select department(s)"
              options={departmentOptions}
              value={form.departmentIds}
              error={errors.departmentIds}
              emptyText="No departments yet. Add one in Teams & Departments."
              onChange={(v) => set('departmentIds', v)}
            />
          )}
          {enterSaves}
        </form>
      </SectionCard>

      <SectionCard
        id="employment-workload"
        number={2}
        title="Employment & Workload"
        subtitle="Employment details, schedule, teams and how many clients they carry."
        icon={Briefcase}
      >
        <form
          noValidate
          aria-label="Employment and workload"
          onSubmit={submit}
          className="flex min-w-0 flex-col gap-6"
        >
          <FieldGroup title="Employment">
            <div className={fieldGrid}>
              <Select
                label="Employment Type"
                disabled={locked}
                options={[
                  { value: '', label: 'Select employment type' },
                  ...Object.entries(EMPLOYMENT_TYPES).map(([value, label]) => ({ value, label })),
                ]}
                value={form.employmentType}
                onChange={(e) => set('employmentType', e.target.value as StaffEmploymentType | '')}
              />
              <OptionalDate
                label="Start Date"
                name="Start"
                disabled={locked}
                value={form.workStartDate}
                onChange={(value) => set('workStartDate', value)}
              />
              <Select
                label="Work Location"
                disabled={locked}
                options={[
                  { value: '', label: 'Select location' },
                  ...offices.map((x) => ({ value: x, label: x })),
                ]}
                value={form.office}
                onChange={(e) => set('office', e.target.value)}
              />
              <OptionalDate
                label="End Date (if applicable)"
                name="End"
                disabled={locked}
                value={form.endDate}
                onChange={(value) => set('endDate', value)}
              />
              <Select
                label="Supervisor / Manager"
                disabled={locked}
                options={supervisorOptions}
                value={form.supervisorId}
                onChange={(e) => set('supervisorId', e.target.value)}
              />
              <Select
                label="Time Zone"
                disabled={locked || zoneLock.zone !== null}
                hint={zoneLock.zone ? STAFF_ZONE_LOCKED_HINT : undefined}
                options={[
                  { value: '', label: 'Select time zone' },
                  ...(zoneLock.zone && !TIME_ZONES.some(([z]) => z === zoneLock.zone)
                    ? [{ value: zoneLock.zone, label: zoneLock.zone }]
                    : []),
                  ...TIME_ZONES.map(([value, label]) => ({ value, label })),
                ]}
                value={zoneLock.zone ?? form.timeZone}
                onChange={(e) => set('timeZone', e.target.value)}
              />
              {/* SM06: the company's schedules (Staff Settings), or a custom one for this member. */}
              <Select
                label="Work Schedule"
                disabled={locked}
                options={[
                  { value: '', label: 'No schedule' },
                  ...schedules.map((name) => ({ value: name, label: name })),
                  { value: CUSTOM, label: 'Custom…' },
                ]}
                value={customSchedule ? CUSTOM : form.workSchedule}
                onChange={(e) => {
                  setCustomSchedule(e.target.value === CUSTOM);
                  set('workSchedule', e.target.value === CUSTOM ? '' : e.target.value);
                }}
              />
              {customSchedule ? (
                <Input
                  label="Custom work schedule"
                  disabled={locked}
                  maxLength={80}
                  value={form.workSchedule}
                  onChange={(e) => set('workSchedule', e.target.value)}
                />
              ) : null}
              {/* Create Staff step 4's Hire Date, kept apart from the Start Date above (SM11). */}
              <OptionalDate
                label="Hire Date"
                name="Hire"
                disabled={locked}
                value={form.hireDate}
                onChange={(value) => set('hireDate', value)}
              />
              <Input
                label="Employee ID"
                maxLength={40}
                disabled={locked}
                value={form.employeeId}
                error={errors.employeeId}
                onChange={(e) => set('employeeId', e.target.value)}
              />
            </div>
          </FieldGroup>
          <FieldGroup title="Teams & Workload">
            <div className={fieldGrid}>
              {/* SM25: the member's primary and backup team, kept on the record. */}
              <Select
                label="Primary Team"
                disabled={locked}
                options={[{ value: '', label: 'No team' }, ...teamOptions]}
                value={form.primaryTeamId}
                onChange={(e) => set('primaryTeamId', e.target.value)}
              />
              <Select
                label="Backup Team"
                disabled={locked}
                options={[
                  { value: '', label: 'No team' },
                  ...teamOptions.filter((t) => t.value !== form.primaryTeamId),
                ]}
                value={form.backupTeamId}
                onChange={(e) => set('backupTeamId', e.target.value)}
              />
              {locked ? (
                <Input
                  label="Service Area(s)"
                  disabled
                  readOnly
                  value={
                    m?.serviceAreas
                      .map((c) => o?.serviceAreas.find((s) => s.code === c)?.label ?? c)
                      .join(', ') || '—'
                  }
                />
              ) : (
                <MultiPick
                  chips="tags"
                  label="Service Area(s)"
                  placeholder="Select service areas"
                  options={(o?.serviceAreas ?? []).map((s) => ({ value: s.code, label: s.label }))}
                  value={form.serviceAreas}
                  onChange={(v) => set('serviceAreas', v)}
                />
              )}
              <Select
                label="Primary Service Specialty"
                disabled={locked}
                options={[
                  { value: '', label: 'Select specialty' },
                  ...(o?.serviceAreas ?? []).map((x) => ({ value: x.code, label: x.label })),
                  ...(form.primarySpecialty &&
                  !(o?.serviceAreas ?? []).some((x) => x.code === form.primarySpecialty)
                    ? [{ value: form.primarySpecialty, label: form.primarySpecialty }]
                    : []),
                ]}
                value={form.primarySpecialty}
                onChange={(e) => set('primarySpecialty', e.target.value)}
              />
              <div className="flex min-w-0 flex-col gap-1">
                <Input
                  label="Maximum Active Clients (Optional)"
                  inputMode="numeric"
                  placeholder="e.g., 50"
                  disabled={locked}
                  value={form.maxWorkload}
                  error={errors.maxWorkload}
                  onChange={(e) => set('maxWorkload', e.target.value)}
                />
                <p className={hint}>
                  The most active clients this person should carry. Assigning a client past it, or
                  while they are not receiving new clients, shows a warning and still assigns.
                </p>
              </div>
              <WorkloadLimitSwitch
                checked={form.workloadLimitEnabled}
                disabled={locked}
                error={errors.workloadLimitEnabled}
                onChange={(on) => set('workloadLimitEnabled', on)}
              />
            </div>
            <Checkbox
              label="Can receive new client assignments"
              disabled={locked}
              checked={form.acceptsNewClients}
              onChange={(e) => set('acceptsNewClients', e.target.checked)}
              className="text-sm"
            />
          </FieldGroup>
          {enterSaves}
        </form>
        {pay}
      </SectionCard>

      <SectionCard
        id="access-security"
        number={3}
        title="Access & Security"
        subtitle="Role, access level and sign-in settings. Security actions are set apart below."
        icon={LockSimple}
      >
        <form noValidate aria-label="Access and security" onSubmit={submit} className={fieldGrid}>
          <div className="flex min-w-0 flex-col gap-1">
            <Select
              label="Role *"
              disabled={locked || !m?.authority.changeRole}
              options={[{ value: '', label: 'Select a role' }, ...roleOptions]}
              value={form.role}
              error={errors.role}
              onChange={(e) => {
                const next = e.target.value as MembershipRole | '';
                setSaved('');
                setForm((f) => ({
                  ...f,
                  role: next,
                  // The level follows the role unless someone picked another one.
                  accessLevel:
                    f.accessLevel && f.accessLevel !== levelForRole(f.role)
                      ? f.accessLevel
                      : levelForRole(next),
                }));
              }}
            />
            <Link
              href="/team/roles"
              className="inline-flex min-h-8 items-center gap-1.5 self-start text-sm font-semibold text-link hover:underline"
            >
              <ArrowSquareOut aria-hidden weight="bold" className="size-4" />
              Manage Roles &amp; Permissions
            </Link>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Select
              label="User Access Level"
              disabled={locked}
              options={Object.entries(ACCESS_LEVELS).map(([value, label]) => ({ value, label }))}
              value={form.accessLevel || levelForRole(form.role)}
              onChange={(e) => set('accessLevel', e.target.value as StaffAccessLevel)}
            />
            <p className={hint}>Access based on assigned role permissions.</p>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            {/* Status changes are actions with their own checks (Deactivate, Lock), not a field. */}
            <Select
              label="Account Status"
              disabled
              options={[{ value: 'status', label: status }]}
              value="status"
              onChange={() => undefined}
            />
            <p className={hint}>Deactivate or reactivate with the account’s actions.</p>
          </div>
          <div className="flex flex-col">
            <Checkbox
              label="Require password change at next login"
              disabled={locked || !security.data}
              checked={requirePasswordChange}
              onChange={(e) => {
                setMustChange(e.target.checked);
                setSaved('');
              }}
              className="text-sm"
            />
            {/* Two-factor sign-in is always on for staff (contract): shown, never turned off. */}
            <Checkbox
              label="Require two-factor authentication (2FA)"
              checked
              disabled
              readOnly
              className="text-sm"
            />
            <Checkbox
              label="Send notification of changes (not active yet)"
              checked={false}
              disabled
              readOnly
              className="text-sm"
            />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex min-w-0 flex-col gap-1">
              <OptionalDate
                label="Access Start Date"
                name="Access Start"
                disabled={locked}
                value={form.accessStartsOn}
                onChange={(v) => set('accessStartsOn', v)}
              />
              <p className={hint}>
                They cannot sign in before this day. It does not apply to an Owner.
              </p>
            </div>
            <Input
              label="Last Login"
              disabled
              readOnly
              value={
                m?.lastLogin ? dateTime(m.lastLogin.at, timeZone) : m ? 'Not signed in yet' : '—'
              }
            />
          </div>
          {enterSaves}
        </form>
        {securityActions}
      </SectionCard>

      <SectionCard
        id="documents"
        number={4}
        title="Documents"
        subtitle="Staff documents for this person. Each file is added and archived on its own."
        icon={FileText}
      >
        {canManage(role) ? (
          <StaffDocuments id={id} mayChange={manages} />
        ) : (
          <p
            className="rounded-lg bg-subtle p-4 text-sm text-muted"
            data-testid="documents-restricted"
          >
            Staff documents are kept by the firm’s Owner and Admins.
          </p>
        )}
      </SectionCard>

      {footer
        ? createPortal(
            <div
              data-testid="edit-save-bar"
              className="flex flex-wrap items-center gap-3 rounded-xl border border-divider bg-surface p-3 shadow-md"
            >
              {save.error ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger">
                  {errorMessage(save.error, MEMBER_ERRORS)}
                  {errorCode(save.error) === 'SAVE_CONFLICT' ? (
                    <Button variant="secondary" onClick={onReload}>
                      Reload
                    </Button>
                  ) : null}
                </div>
              ) : saved ? (
                <span role="status" data-testid="edit-saved" className="text-sm text-success">
                  {saved}
                </span>
              ) : null}
              <div className="ml-auto flex w-full gap-3 sm:w-auto">
                <BackToStaff className="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center rounded-control border border-action px-4 text-sm font-semibold text-action hover:bg-folder-surface sm:flex-none sm:px-12">
                  Cancel
                </BackToStaff>
                <Button
                  disabled={locked}
                  onClick={onSave}
                  className="min-w-0 flex-1 px-4 whitespace-nowrap sm:min-w-60 sm:flex-none sm:px-8"
                >
                  <LockSimple aria-hidden weight="fill" className="size-4" />
                  Save Changes
                </Button>
              </div>
            </div>,
            footer,
          )
        : null}
      <UnsavedDialog guard={guard} onSave={onSave} saving={save.isPending} />
    </div>
  );
}
