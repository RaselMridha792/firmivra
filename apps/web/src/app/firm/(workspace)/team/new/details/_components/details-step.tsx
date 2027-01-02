'use client';

import {
  StaffAccountInput,
  StaffCompensationInput,
  megabytes,
  type StaffDetailsInput as DetailsInput,
  StaffDetailsInput,
  STAFF_DOCUMENT_LIMITS,
  type StaffDocumentType,
  type StaffDraftData,
  type StaffEmploymentType,
  type StaffPayFrequency,
  type StaffPayType,
} from '@firmivra/types';
import { Button, Callout, Checkbox, FileDropzone, Input, Modal, Select } from '@firmivra/ui';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Briefcase,
  CurrencyDollar,
  FileText,
  Info,
  LockSimple,
  PaperPlaneTilt,
  UsersThree,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { refusedFiles } from '../../../../../../../lib/refused-files';
import { uploadFile } from '../../../../../../../lib/upload';
import { SectionCard } from '../../_components/section-card';
import { RecipientCheck } from '../../../_components/send-invitation';
import { WithDraft, savedSummary, useDraftSaver } from '../../_components/with-draft';
import { UnsavedDialog, useUnsavedGuard } from '../../../../tasks/_components/unsaved-guard';
import { WizardHeader } from '../../_components/wizard-header';
import { WorkloadLimitSwitch } from '../../../_components/workload-limit';
import { limitProblem } from '../../../_components/workload-limit-parts';
import {
  STAFF_ZONE_LOCKED_HINT,
  useStaffZoneLock,
} from '../../../../settings/preferences/_components/staff-zone-policy';
import {
  DOCUMENT_TYPES,
  EMPLOYMENT_TYPES,
  PAY_FREQUENCIES,
  PAY_TYPES,
  STAFF_ERRORS,
  TIME_ZONES,
  stepHref,
} from '../../_components/wizard-parts';
import { AccountPreview, WizardNotes, previewFromDraft } from '../../_components/wizard-side';

/** The Work Schedule choice that opens a typed one (Octavia's SM8). */
const CUSTOM_SCHEDULE = '__custom__';

/** A file chosen here; it uploads once the account exists (documents belong to a member). */
interface QueuedFile {
  key: string;
  file: File;
  type: StaffDocumentType;
}

/**
 * The files chosen here, by draft, while the person moves between the steps (Octavia's SM5: a
 * file and its type were lost after Back). They stay in this browser tab only, never in the draft
 * (a draft keeps no attachment yet), and upload on Submit.
 */
const keptFiles = new Map<string, QueuedFile[]>();

/**
 * Keeps this tab's unsaved files for the draft. Pay is no longer kept here: Staff Review 3, R07
 * saves it with the draft, sealed, where only the draft's creator reads it back.
 */
const keepInTab = (id: string, files: QueuedFile[]) => {
  keptFiles.set(id, files);
};

interface Form {
  employmentType: StaffEmploymentType | '';
  endDate: string;
  workSchedule: string;
  supervisorId: string;
  office: string;
  timeZone: string;
  hireDate: string;
  workStartDate: string;
  employeeId: string;
  primaryTeamId: string;
  primarySpecialty: string;
  backupTeamId: string;
  maxWorkload: string;
  workloadLimitEnabled: boolean;
  acceptsNewClients: boolean;
  payType: StaffPayType | '';
  commission: string;
  rate: string;
  payFrequency: StaffPayFrequency | '';
  payrollId: string;
}

function fromDraft(d: StaffDraftData, pay?: StaffCompensationInput | null): Form {
  const x = d.details ?? {};
  return {
    employmentType: x.employmentType ?? '',
    endDate: x.endDate ?? '',
    workSchedule: x.workSchedule ?? '',
    supervisorId: x.supervisorId ?? '',
    office: x.office ?? '',
    timeZone: x.timeZone ?? 'America/New_York',
    hireDate: x.hireDate ?? '',
    workStartDate: x.workStartDate ?? '',
    employeeId: x.employeeId ?? '',
    primaryTeamId: x.primaryTeamId ?? '',
    primarySpecialty: x.primarySpecialty ?? '',
    backupTeamId: x.backupTeamId ?? '',
    maxWorkload: x.maxWorkload != null ? String(x.maxWorkload) : '',
    workloadLimitEnabled: x.workloadLimitEnabled ?? false,
    acceptsNewClients: x.acceptsNewClients ?? true,
    // R07: the pay kept with the draft comes back for its creator.
    payType: pay?.payType ?? '',
    commission: pay?.commission ?? '',
    rate:
      pay?.rateCents != null
        ? pay.rateCents % 100 === 0
          ? String(pay.rateCents / 100)
          : (pay.rateCents / 100).toFixed(2)
        : '',
    payFrequency: pay?.payFrequency ?? '',
    payrollId: pay?.payrollId ?? '',
  };
}

function toDetails(f: Form): DetailsInput {
  return {
    employmentType: f.employmentType || null,
    workSchedule: f.workSchedule || null,
    office: f.office || null,
    hireDate: f.hireDate || null,
    workStartDate: f.workStartDate || null,
    endDate: f.endDate || null,
    supervisorId: f.supervisorId || null,
    timeZone: f.timeZone || null,
    employeeId: f.employeeId.trim() || null,
    primaryTeamId: f.primaryTeamId || null,
    backupTeamId: f.backupTeamId || null,
    primarySpecialty: f.primarySpecialty || null,
    maxWorkload: f.maxWorkload.trim() ? Number(f.maxWorkload) : null,
    workloadLimitEnabled: f.workloadLimitEnabled,
    acceptsNewClients: f.acceptsNewClients,
  };
}

/** Pay in cents, or nothing when no pay field was filled. */
function toCompensation(f: Form) {
  const filled = f.payType || f.rate.trim() || f.payFrequency || f.commission || f.payrollId;
  if (!filled) return undefined;
  return {
    payType: f.payType || null,
    rateCents: f.rate.trim() ? Math.round(Number(f.rate) * 100) : null,
    payFrequency: f.payFrequency || null,
    commission: f.commission.trim() || null,
    payrollId: f.payrollId.trim() || null,
  };
}

const MESSAGES: Record<string, string> = {
  maxWorkload: 'Use a whole number from 1 to 10,000.',
  employeeId: 'Use up to 40 characters.',
  rateCents: 'Enter an amount like 55000.00.',
  payrollId: 'Use up to 40 characters.',
  commission: 'Use up to 200 characters.',
};

function check(f: Form): Record<string, string> {
  const errors: Record<string, string> = {};
  const details = StaffDetailsInput.safeParse(toDetails(f));
  if (!details.success) {
    for (const issue of details.error.issues) {
      const field = String(issue.path[0] ?? '');
      if (field && !errors[field]) errors[field] = MESSAGES[field] ?? issue.message;
    }
  }
  // Staff Review 3 R06: on needs a maximum to compare with.
  const limit = limitProblem(f.workloadLimitEnabled, f.maxWorkload);
  if (limit) errors.workloadLimitEnabled = limit;
  if (f.rate.trim() && !Number.isFinite(Number(f.rate)))
    errors.rateCents = MESSAGES.rateCents ?? '';
  const pay = toCompensation(f);
  if (pay) {
    const result = StaffCompensationInput.safeParse(pay);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = String(issue.path[0] ?? '');
        if (field && !errors[field]) errors[field] = MESSAGES[field] ?? issue.message;
      }
    }
  }
  return errors;
}

/**
 * Create Staff, step 4 (additinal-details-tab-4.jpg, guide §8-10): employment, team assignment,
 * compensation (Owner and Admin only; kept sealed with a draft, R07) and staff documents, then
 * Save Staff Record (nothing is emailed) or Send Invitation (after the recipient is confirmed).
 * Documents belong to a member, so the chosen files upload right after the account is created;
 * the Success page then opens.
 */
export function DetailsStep({ draftId }: { draftId?: string }) {
  return (
    <WithDraft draftId={draftId} step="details">
      {(state) => <DetailsForm {...state} />}
    </WithDraft>
  );
}

function DetailsForm({
  draftId: startDraft,
  base,
  pay,
  notice,
}: {
  draftId: string | null;
  base: StaffDraftData;
  pay?: StaffCompensationInput | null;
  notice?: string;
}) {
  const router = useRouter();
  const options = useApiQuery(['staff', 'options'], () => api.staff.options());
  const o = options.data;
  // SA-SYS-F8: while the firm locks the staff time zone, the new member gets that zone.
  const zoneLock = useStaffZoneLock();
  const [form, setForm] = useState<Form>(() => fromDraft(base, pay));
  // R01: Send Invitation shows the recipient and waits for Confirm.
  const [confirming, setConfirming] = useState(false);
  // The presets and the firm's own saved schedules; anything else is a custom one.
  const schedules = o?.workSchedules ?? [];
  const [customOpen, setCustomOpen] = useState(false);
  const customSchedule =
    customOpen || Boolean(form.workSchedule && o && !schedules.includes(form.workSchedule));
  const [files, setFiles] = useState<QueuedFile[]>(() =>
    startDraft ? (keptFiles.get(startDraft) ?? []) : [],
  );
  const [fileNote, setFileNote] = useState('');
  // SM17: Save under Remove keeps a file and its type with the draft (its creator's alone).
  const [savingKey, setSavingKey] = useState('');
  const [fileError, setFileError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stepOne, setStepOne] = useState('');
  const [uploading, setUploading] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  const draft = useDraftSaver(startDraft, 4);
  // SM18: leaving with unsaved changes asks Keep Editing, Discard Changes or Save Draft.
  const guard = useUnsavedGuard({ form, files: files.map((f) => [f.file.name, f.type]) });
  const client = useQueryClient();
  // Creating the account deletes its draft: drop the draft from the cache before the staff
  // lists refresh, so the open draft query is not fetched again (it would answer 404).
  const create = useApiMutation(async (body: Parameters<typeof api.staff.create>[0]) => {
    const created = await api.staff.create(body);
    client.removeQueries({ queryKey: ['staff', 'drafts'] });
    await client.invalidateQueries({ queryKey: ['staff'] });
    return created;
  });
  const set = <K extends keyof Form>(field: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    draft.touched();
  };
  const data = (): StaffDraftData => ({ ...base, details: toDetails(form) });
  /** R07: the pay to keep with the draft; null removes what it held. An unreadable rate is left out. */
  const draftPay = (): StaffCompensationInput | null => {
    const typed = toCompensation(form);
    return typed && StaffCompensationInput.safeParse(typed).success ? typed : null;
  };
  const keptKey = ['staff', 'drafts', draft.draftId ?? 'none', 'files'];
  const kept = useApiQuery(keptKey, async () =>
    draft.draftId ? ((await api.staff.draft(draft.draftId)).attachments ?? []) : [],
  );
  const saveFile = (q: QueuedFile) => {
    setFileError('');
    setSavingKey(q.key);
    const upload = async (id: string) => {
      try {
        await uploadFile(q.file, {
          start: (facts) =>
            api.staff.createDraftUpload(id, {
              ...facts,
              contentType: facts.contentType as never,
              type: q.type,
            }),
          finish: (uploadToken) => api.staff.confirmDraftUpload(id, { uploadToken }),
          maxBytes: STAFF_DOCUMENT_LIMITS.maxBytes,
        });
        setFiles((list) => list.filter((x) => x.key !== q.key));
        await client.invalidateQueries({ queryKey: ['staff', 'drafts', id, 'files'] });
      } catch (e) {
        setFileError(errorMessage(e, STAFF_ERRORS));
      } finally {
        setSavingKey('');
      }
    };
    // No draft yet: the form is saved as one first, then the file goes with it.
    if (draft.draftId) void upload(draft.draftId);
    else draft.save(data(), (id) => void upload(id), draftPay());
  };
  const removeKept = async (fileId: string) => {
    if (!draft.draftId) return;
    setFileError('');
    try {
      await api.staff.deleteDraftAttachment(draft.draftId, fileId);
      await client.invalidateQueries({ queryKey: keptKey });
    } catch (e) {
      setFileError(errorMessage(e, STAFF_ERRORS));
    }
  };
  const keptFilesHere = kept.data ?? [];
  const pending = draft.pending || create.isPending || uploading;

  /** The form can become a record: step 4 is valid and step 1 is complete. */
  const ready = () => {
    const found = check(form);
    setErrors(found);
    if (Object.keys(found).length) return false;
    // Step 1 must be complete before anything is created.
    const account = StaffAccountInput.safeParse(base.account ?? {});
    if (!account.success) {
      setStepOne('Account Information is not complete yet. Finish step 1 first.');
      return false;
    }
    setStepOne('');
    return true;
  };
  /**
   * R01: Save Staff Record (`invite` false) saves and emails nothing; Send Invitation saves and
   * emails, only after the recipient was confirmed.
   */
  const submit = (invite: boolean) => {
    if (!ready()) return;
    create.mutate(
      {
        idempotencyKey: key,
        account: base.account as Parameters<typeof api.staff.create>[0]['account'],
        permissions: base.permissions,
        access: base.access,
        details: zoneLock.zone ? { ...toDetails(form), timeZone: zoneLock.zone } : toDetails(form),
        compensation: toCompensation(form),
        sendWelcomeEmail: invite,
        ...(draft.draftId ? { draftId: draft.draftId } : {}),
      },
      {
        onSuccess: async (res) => {
          const id = res.staff.id;
          if (draft.draftId) keptFiles.delete(draft.draftId);
          // The draft's saved files that could not be added, then the ones uploaded from here.
          let failed = res.filesNotAdded ?? 0;
          setUploading(true);
          for (const q of files) {
            try {
              await uploadFile(q.file, {
                start: (facts) =>
                  api.staff.createDocumentUpload(id, {
                    ...facts,
                    contentType: facts.contentType as never,
                    type: q.type,
                  }),
                finish: (uploadToken) => api.staff.confirmDocumentUpload(id, { uploadToken }),
                maxBytes: STAFF_DOCUMENT_LIMITS.maxBytes,
              });
            } catch {
              failed += 1;
            }
          }
          setUploading(false);
          router.push(`/team/${id}/created${failed ? `?documentsFailed=${failed}` : ''}`);
        },
        onError: (e) => {
          const code = errorCode(e);
          if (code === 'EMPLOYEE_ID_TAKEN')
            setErrors({ employeeId: STAFF_ERRORS.EMPLOYEE_ID_TAKEN ?? '' });
          // The email is on step 1: said with the link to it.
          if (code === 'DUPLICATE_EMAIL') setStepOne(STAFF_ERRORS.DUPLICATE_EMAIL ?? '');
          if (code === 'DOCUMENT_NOT_READY') void client.invalidateQueries({ queryKey: keptKey });
        },
      },
    );
  };

  const teams = (o?.teams ?? []).filter(
    (t) =>
      !base.account?.departmentIds?.length || base.account.departmentIds.includes(t.departmentId),
  );
  const teamOptions = (none: string) => [
    { value: '', label: none },
    ...teams.map((t) => ({ value: t.id, label: t.name })),
  ];
  const preview = previewFromDraft(
    { ...base, details: { ...base.details, employmentType: form.employmentType || null } },
    o,
    'Invitation not sent',
  );
  const hint = 'text-xs text-muted';
  const grid = 'grid gap-4 md:grid-cols-2';

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <WizardHeader step="details" />
      {notice ? (
        <Callout icon={Info} tone="navy" surface="plain" size="compact">
          {notice}
        </Callout>
      ) : null}
      {/* The design's two-to-one split from 1440 px; narrower, the side cards go under. */}
      <div className="grid grid-cols-1 items-start gap-4 min-[1440px]:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 min-[1440px]:col-span-2">
          <SectionCard
            id="additional-details"
            number={4}
            title="Additional Details"
            subtitle="Add optional information, team assignment, employment details, and supporting documents."
            icon={FileText}
          >
            {options.isError ? (
              <Callout icon={Info} tone="navy" surface="plain" size="compact">
                The choices could not be loaded right now. They fill in once the data is available.
              </Callout>
            ) : null}
          </SectionCard>

          <SubCard
            id="employment-information"
            title="Employment Information"
            subtitle="Set employment type, schedule, and work location."
            icon={Briefcase}
          >
            <div className={grid}>
              <Select
                label="Employment Type"
                options={[
                  { value: '', label: 'Select employment type' },
                  ...Object.entries(EMPLOYMENT_TYPES).map(([value, label]) => ({ value, label })),
                ]}
                value={form.employmentType}
                onChange={(e) => set('employmentType', e.target.value as StaffEmploymentType | '')}
              />
              <Input
                label="End Date (if applicable)"
                type="date"
                value={form.endDate}
                onChange={(e) => set('endDate', e.target.value)}
              />
              <div className="flex min-w-0 flex-col gap-2">
                <Select
                  label="Work Schedule"
                  options={[
                    { value: '', label: 'Select schedule' },
                    ...schedules.map((x) => ({ value: x, label: x })),
                    { value: CUSTOM_SCHEDULE, label: 'Custom schedule…' },
                  ]}
                  value={customSchedule ? CUSTOM_SCHEDULE : form.workSchedule}
                  onChange={(e) => {
                    const custom = e.target.value === CUSTOM_SCHEDULE;
                    setCustomOpen(custom);
                    set('workSchedule', custom ? '' : e.target.value);
                  }}
                />
                {customSchedule ? (
                  <Input
                    label="Custom schedule"
                    maxLength={80}
                    placeholder="e.g., Mon-Thu, 10-hour days"
                    value={form.workSchedule}
                    onChange={(e) => set('workSchedule', e.target.value)}
                  />
                ) : null}
                <p className="text-xs text-muted">
                  A custom schedule stays on this staff record. The firm&apos;s saved schedules are
                  managed in Staff Settings &gt; Offices &amp; Job Titles.
                </p>
              </div>
              <Select
                label="Supervisor / Manager"
                options={[
                  { value: '', label: 'Select manager' },
                  ...(o?.managers ?? []).map((m) => ({ value: m.id, label: m.name })),
                ]}
                value={form.supervisorId}
                onChange={(e) => set('supervisorId', e.target.value)}
              />
              <Select
                label="Office / Branch"
                options={[
                  { value: '', label: 'Select office' },
                  ...(o?.offices ?? []).map((x) => ({ value: x, label: x })),
                ]}
                value={form.office}
                onChange={(e) => set('office', e.target.value)}
              />
              <Select
                label="Time Zone"
                disabled={zoneLock.zone !== null}
                hint={zoneLock.zone ? STAFF_ZONE_LOCKED_HINT : undefined}
                options={[
                  ...(zoneLock.zone && !TIME_ZONES.some(([z]) => z === zoneLock.zone)
                    ? [{ value: zoneLock.zone, label: zoneLock.zone }]
                    : []),
                  ...TIME_ZONES.map(([value, label]) => ({ value, label })),
                ]}
                value={zoneLock.zone ?? form.timeZone}
                onChange={(e) => set('timeZone', e.target.value)}
              />
              <Input
                label="Hire Date"
                type="date"
                value={form.hireDate}
                onChange={(e) => set('hireDate', e.target.value)}
              />
              <Input
                label="Employee ID (Optional)"
                placeholder="e.g., EMP001"
                maxLength={40}
                value={form.employeeId}
                error={errors.employeeId}
                onChange={(e) => set('employeeId', e.target.value)}
              />
              {/* Octavia's SM11: the first day of work, apart from Hire Date and Access Start Date. */}
              <Input
                label="Work Start Date"
                type="date"
                value={form.workStartDate}
                onChange={(e) => set('workStartDate', e.target.value)}
              />
            </div>
          </SubCard>

          <SubCard
            id="team-assignment"
            title="Team Assignment"
            subtitle="Assign this staff member to a team and identify additional team access."
            icon={UsersThree}
          >
            <div className={grid}>
              <Select
                label="Primary Team"
                options={teamOptions('Select team')}
                value={form.primaryTeamId}
                onChange={(e) => set('primaryTeamId', e.target.value)}
              />
              <Select
                label="Primary Service Specialty"
                options={[
                  { value: '', label: 'Select specialty' },
                  ...(o?.serviceAreas ?? []).map((x) => ({ value: x.code, label: x.label })),
                ]}
                value={form.primarySpecialty}
                onChange={(e) => set('primarySpecialty', e.target.value)}
              />
              <Select
                label="Backup Team (Optional)"
                options={teamOptions('Select team')}
                value={form.backupTeamId}
                onChange={(e) => set('backupTeamId', e.target.value)}
              />
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex min-w-0 items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      label="Maximum Active Clients (Optional)"
                      inputMode="numeric"
                      placeholder="e.g., 50"
                      value={form.maxWorkload}
                      error={errors.maxWorkload}
                      onChange={(e) => set('maxWorkload', e.target.value)}
                    />
                  </div>
                  <span className="pb-2.5 text-sm text-muted">clients</span>
                </div>
                {/* Octavia's SM8: one unit, and what it does (SM08, Review 2: a warning). */}
                <p className="text-xs text-muted">
                  The most active clients this person should carry. Assigning a client past it, or
                  while they are not receiving new clients, shows a warning and still assigns.
                </p>
              </div>
              <WorkloadLimitSwitch
                checked={form.workloadLimitEnabled}
                error={errors.workloadLimitEnabled}
                onChange={(on) => set('workloadLimitEnabled', on)}
              />
            </div>
            <Checkbox
              label="Can receive new client assignments"
              checked={form.acceptsNewClients}
              onChange={(e) => set('acceptsNewClients', e.target.checked)}
              className="text-sm"
            />
            {!teams.length && o ? (
              <p className={hint}>No active teams in these departments yet.</p>
            ) : null}
          </SubCard>

          <SubCard
            id="compensation-information"
            title="Compensation Information"
            subtitle="Add compensation details (visible to authorized administrators only). Kept with your draft, restricted."
            icon={CurrencyDollar}
          >
            <div className={`${grid} items-start`}>
              <Select
                label="Pay Type"
                options={[
                  { value: '', label: 'Select pay type' },
                  ...Object.entries(PAY_TYPES).map(([value, label]) => ({ value, label })),
                ]}
                value={form.payType}
                onChange={(e) => set('payType', e.target.value as StaffPayType | '')}
              />
              <Input
                label="Commission Arrangement (if applicable)"
                placeholder="e.g., 10% of new client fees"
                maxLength={200}
                value={form.commission}
                error={errors.commission}
                onChange={(e) => set('commission', e.target.value)}
              />
              <div className="grid items-start gap-4 sm:grid-cols-2">
                <div className="flex min-w-0 items-end gap-2">
                  <span aria-hidden className="pb-2.5 text-sm font-semibold text-heading">
                    $
                  </span>
                  <div className="min-w-0 flex-1">
                    <Input
                      label="Pay Rate / Salary"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={form.rate}
                      error={errors.rateCents}
                      onChange={(e) => set('rate', e.target.value)}
                    />
                  </div>
                </div>
                <Select
                  label="Pay Frequency"
                  options={[
                    { value: '', label: 'Select frequency' },
                    ...Object.entries(PAY_FREQUENCIES).map(([value, label]) => ({
                      value,
                      label,
                    })),
                  ]}
                  value={form.payFrequency}
                  onChange={(e) => set('payFrequency', e.target.value as StaffPayFrequency | '')}
                />
              </div>
              <div className="flex min-w-0 flex-col gap-3">
                <Input
                  label="Internal Payroll ID (Optional)"
                  placeholder="e.g., PR001"
                  maxLength={40}
                  value={form.payrollId}
                  error={errors.payrollId}
                  onChange={(e) => set('payrollId', e.target.value)}
                />
                <Callout icon={LockSimple} tone="navy" surface="warning" size="compact">
                  Compensation details are only visible to administrators and authorized HR
                  personnel. Save as Draft keeps them with your draft, where only you can open them;
                  they never appear in previews, notifications or the audit log.
                </Callout>
              </div>
            </div>
          </SubCard>

          <SubCard
            id="staff-documents"
            title="Staff Documents"
            subtitle="Upload important staff-related documents."
            icon={FileText}
          >
            <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
              <FileDropzone
                label="Staff documents"
                multiple
                accept={['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx']}
                maxBytes={STAFF_DOCUMENT_LIMITS.maxBytes}
                title="Drag & drop files here or click to upload"
                hints={[
                  'Accepted formats: PDF, JPG, PNG, DOC, DOCX',
                  `Max size: ${megabytes(STAFF_DOCUMENT_LIMITS.maxBytes)} per file`,
                ]}
                onFiles={(chosen) => {
                  setFileNote('');
                  setFiles((list) => [
                    ...list,
                    ...chosen.map((file) => ({
                      key: crypto.randomUUID(),
                      file,
                      type: 'OTHER' as StaffDocumentType,
                    })),
                  ]);
                }}
                onReject={(rejections) =>
                  setFileNote(
                    refusedFiles(rejections, {
                      types: 'PDF, JPG, PNG, DOC or DOCX',
                      maxBytes: STAFF_DOCUMENT_LIMITS.maxBytes,
                    }),
                  )
                }
              />
              <div className="min-w-0 overflow-x-auto rounded-lg border border-divider">
                <table className="w-full text-left text-sm" data-testid="staff-documents">
                  <caption className="sr-only">Staff documents to upload</caption>
                  <thead className="bg-table-head text-xs text-text">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Document Type
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        File Name
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Upload Date
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {keptFilesHere.map((f) => (
                      <tr key={f.id} className="border-t border-divider" data-testid="kept-file">
                        <td className="px-3 py-1.5">{DOCUMENT_TYPES[f.type]}</td>
                        <td className="max-w-48 truncate px-3 py-1.5 text-link">{f.fileName}</td>
                        <td className="px-3 py-1.5 text-muted">
                          {f.scanStatus === 'CLEAN'
                            ? 'Saved with this draft'
                            : f.scanStatus === 'PENDING'
                              ? 'Saved · being checked'
                              : 'Failed the check: will not be added'}
                        </td>
                        <td className="px-3 py-1.5">
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => void removeKept(f.id)}
                            className="min-h-9 rounded-control px-2 text-sm font-semibold text-danger hover:bg-danger-soft"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                    {files.length || keptFilesHere.length ? (
                      files.map((q) => (
                        <tr key={q.key} className="border-t border-divider">
                          <td className="px-3 py-1.5">
                            <Select
                              label={`Document type of ${q.file.name}`}
                              hideLabel
                              options={Object.entries(DOCUMENT_TYPES).map(([value, label]) => ({
                                value,
                                label,
                              }))}
                              value={q.type}
                              onChange={(e) =>
                                setFiles((list) =>
                                  list.map((x) =>
                                    x.key === q.key
                                      ? { ...x, type: e.target.value as StaffDocumentType }
                                      : x,
                                  ),
                                )
                              }
                            />
                          </td>
                          <td className="max-w-48 truncate px-3 py-1.5 text-link">{q.file.name}</td>
                          <td className="px-3 py-1.5 text-muted">On submit</td>
                          <td className="px-3 py-1.5">
                            <div className="flex flex-col items-start">
                              <button
                                type="button"
                                disabled={savingKey === q.key}
                                onClick={() =>
                                  setFiles((list) => list.filter((x) => x.key !== q.key))
                                }
                                className="min-h-9 rounded-control px-2 text-sm font-semibold text-danger hover:bg-danger-soft"
                              >
                                Remove
                              </button>
                              {/* SM17: kept with the draft, so it survives closing this tab. */}
                              <button
                                type="button"
                                aria-label={`Save ${q.file.name} with this draft`}
                                disabled={savingKey !== '' || pending}
                                onClick={() => saveFile(q)}
                                className="min-h-9 rounded-control px-2 text-sm font-semibold text-link hover:bg-subtle"
                              >
                                {savingKey === q.key ? 'Saving…' : 'Save'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr className="border-t border-divider">
                        <td colSpan={4} className="px-3 py-4 text-center text-muted">
                          No documents yet. Files upload when you submit.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            <p className="text-xs text-muted">
              Save keeps a file and its type with this draft; only you can see your drafts. Files
              not saved stay while this tab is open and upload when you submit.
            </p>
            {fileNote || fileError ? (
              <p role="alert" className="text-sm text-danger">
                {fileNote || fileError}
              </p>
            ) : null}
          </SubCard>

          {stepOne ? (
            <p role="alert" className="text-sm text-danger">
              {stepOne}{' '}
              <Link href={stepHref('account', draft.draftId)} className="font-semibold underline">
                Open Account Information
              </Link>
            </p>
          ) : null}
          {(create.error && !stepOne) || draft.error ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(stepOne ? draft.error : (create.error ?? draft.error), STAFF_ERRORS)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() =>
                draft.save(
                  data(),
                  (id) => {
                    keepInTab(id, files);
                    router.push(stepHref('security', id));
                  },
                  draftPay(),
                )
              }
            >
              <ArrowLeft aria-hidden weight="bold" className="size-4" />
              Back
            </Button>
            {draft.saved ? (
              <span role="status" className="text-sm text-success" data-testid="draft-saved">
                {savedSummary({
                  sections: draft.holds?.sections ?? [],
                  files: keptFilesHere.length,
                })}
                {files.length
                  ? `. ${files.length} file${files.length === 1 ? ' is' : 's are'} not saved yet: use Save next to ${files.length === 1 ? 'it' : 'each one'}.`
                  : '.'}
              </span>
            ) : (
              // SM16: the autosave, said where it happens.
              <span className="text-xs text-muted" data-testid="autosave-note">
                Progress saved as a draft. Back saves this step too, with the pay typed here.
              </span>
            )}
            {uploading ? (
              <span role="status" className="text-sm text-muted">
                Uploading documents…
              </span>
            ) : null}
            <div className="ml-auto flex flex-wrap gap-3">
              <Button
                variant="secondary"
                disabled={pending}
                onClick={() =>
                  draft.save(
                    data(),
                    (id) => {
                      keepInTab(id, files);
                      guard.rebase();
                      router.replace(stepHref('details', id), { scroll: false });
                    },
                    draftPay(),
                  )
                }
              >
                Save as Draft
              </Button>
              {/* R01: saving never emails; sending asks who it goes to first. */}
              <Button variant="secondary" disabled={pending} onClick={() => submit(false)}>
                Save Staff Record
              </Button>
              <Button
                disabled={pending}
                onClick={() => {
                  if (ready()) setConfirming(true);
                }}
              >
                <PaperPlaneTilt aria-hidden weight="fill" className="size-4" />
                Send Invitation
              </Button>
            </div>
          </div>
          {confirming ? (
            <Modal open title="Send Invitation" onClose={() => setConfirming(false)}>
              <div className="flex flex-col gap-4">
                <p className="text-sm text-text">
                  Check who this invitation goes to. The staff record is saved and the email, with a
                  secure time-limited link, is sent only after you confirm.
                </p>
                <RecipientCheck
                  name={`${base.account?.firstName ?? ''} ${base.account?.lastName ?? ''}`}
                  email={base.account?.email ?? ''}
                />
                <div className="flex flex-wrap justify-end gap-3">
                  <Button variant="secondary" onClick={() => setConfirming(false)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={pending}
                    onClick={() => {
                      setConfirming(false);
                      submit(true);
                    }}
                  >
                    Confirm &amp; Send Invitation
                  </Button>
                </div>
              </div>
            </Modal>
          ) : null}
          <UnsavedDialog
            guard={guard}
            saveLabel="Save Draft"
            saving={pending}
            onSave={() => {
              const to = guard.pending;
              draft.save(
                data(),
                (id) => {
                  keepInTab(id, files);
                  guard.allow();
                  if (to) router.push(to);
                },
                draftPay(),
              );
            }}
          />
        </div>

        <aside className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2 min-[1440px]:grid-cols-1">
          <AccountPreview values={preview} editHref={stepHref('account', draft.draftId)} />
          <WizardNotes
            created="The account will be created with the information above."
            third="The staff member will be set to the selected role, permissions, and access."
            tips
          />
        </aside>
      </div>
    </div>
  );
}

/** A sub-section of step 4 (Employment, Team, Compensation, Documents): tile, title and line. */
function SubCard({
  id,
  title,
  subtitle,
  icon: Glyph,
  children,
}: {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof FileText;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-xl border border-divider bg-surface p-4 shadow-sm"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-info-soft text-heading"
        >
          <Glyph weight="fill" className="size-6" />
        </span>
        <div className="min-w-0">
          <h3 id={id} className="text-lg font-bold text-heading">
            {title}
          </h3>
          <p className="text-sm text-muted">{subtitle}</p>
        </div>
      </div>
      {children}
    </section>
  );
}
