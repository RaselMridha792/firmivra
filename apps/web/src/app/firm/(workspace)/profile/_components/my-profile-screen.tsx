'use client';

import { FIRM_ROLE_LABELS, type UpdateStaffMyProfileRequest } from '@firmivra/types';
import { Button, Input, Skeleton } from '@firmivra/ui';
import { Briefcase, FileText, LockSimple, User, UserCircle } from '@phosphor-icons/react';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { employmentRows } from './my-employment';
import { MyPhone } from './my-phone';
import { useFirm } from '../../../../../components/firm-context';
import { useMe } from '../../../../../components/signed-in';
import { api } from '../../../../../lib/api';
import { ApiRequestError } from '@firmivra/types';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../lib/unsaved';
import { StaffDocuments } from '../../team/[id]/_components/staff-documents';
import { canManage } from '../../team/[id]/_components/staff-parts';
import { MySecurityCard } from '../../team/_components/my-security-card';
import { StaffPhotoControl } from '../../team/_components/staff-photo';
import {
  FactList,
  ProfileHeader,
  ProfileSectionNav,
} from '../../team/_components/profile-sections';
import { SectionCard } from '../../team/new/_components/section-card';

const PROFILE = ['staff-profile'] as const;

/**
 * My Profile (Settings review, Overview items 9 and 20; Dashboard Review 2, R2 NEW2; Staff Review
 * 3 R03): the signed-in person's own record at this firm, in the same four sections and under the
 * same plain header as Edit Staff. Profile: the firm's Owner edits their own name and job title
 * (Edit Profile, Save or Cancel, audited) and everyone changes their own mobile number; every
 * other role reads the rest. Employment & Workload is read here and changed in Staff Management;
 * pay is never shown. Access & Security holds the role and the person's own security actions,
 * apart from the profile edit. Documents: staff documents are the Owner's and Admins', who see
 * their own files here. The work email and the role are never changed here. Never the company
 * profile.
 */
export function MyProfileScreen() {
  const { me } = useMe();
  const { firm, role } = useFirm();
  const profile = useApiQuery(PROFILE, () => api.staffProfile.get());
  const [editing, setEditing] = useState(false);
  const p = profile.data;
  const name = p ? `${p.firstName} ${p.lastName}`.trim() : me.user.name;
  const rows: [string, string][] = [
    ['Name', name],
    ['Work email', p?.email ?? me.user.email],
    ['Job title', p?.jobTitle ?? '—'],
    ['Firm', firm.name],
  ];
  const quiet = 'rounded-lg bg-subtle p-4 text-sm text-muted';
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <ProfileHeader
        icon={UserCircle}
        title="My Profile"
        subtitle="Your own details at this firm."
      />
      <ProfileSectionNav />
      <SectionCard
        id="profile"
        number={1}
        title="Profile"
        subtitle="Your name, contact details and job title."
        icon={User}
      >
        {/* R05: everyone changes their own photo; the initials show when there is none. */}
        <StaffPhotoControl
          name={name}
          avatarUrl={p?.avatarUrl ?? null}
          mayChange={!!p}
          calls={{
            start: (facts) => api.staffProfile.createPhotoUpload(facts as never),
            finish: (uploadToken) => api.staffProfile.confirmPhotoUpload({ uploadToken }),
            remove: () => api.staffProfile.removePhoto(),
          }}
          invalidate={PROFILE}
        />
        <div className="flex flex-wrap items-center gap-4 border-t border-divider pt-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-semibold text-heading">{name}</p>
            <p className="truncate text-sm text-muted">{p?.email ?? me.user.email}</p>
          </div>
          {p?.canEdit && !editing ? (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit Profile
            </Button>
          ) : null}
        </div>
        {profile.isPending ? (
          <Skeleton className="h-32" />
        ) : editing && p ? (
          <EditProfile
            initial={{ firstName: p.firstName, lastName: p.lastName, jobTitle: p.jobTitle ?? '' }}
            onDone={() => setEditing(false)}
          />
        ) : (
          <div className="border-t border-divider pt-4">
            <FactList testId="my-profile" rows={rows} />
          </div>
        )}
        <MyPhone />
        <p className="text-sm text-muted">
          {p?.canEdit ? (
            <>
              Your work email and role stay as your sign-in has them. To change an employee&apos;s
              details, open them in{' '}
              <Link href="/team" className="font-medium text-link hover:underline">
                Staff Management
              </Link>
              .
            </>
          ) : (
            <>Your details are managed by your firm&apos;s Owner.</>
          )}
        </p>
      </SectionCard>

      <SectionCard
        id="employment-workload"
        number={2}
        title="Employment & Workload"
        subtitle="Your employment details, teams and client workload at this firm."
        icon={Briefcase}
      >
        {profile.isPending ? (
          <Skeleton className="h-40" />
        ) : p ? (
          <FactList testId="my-employment" rows={employmentRows(p.employment)} />
        ) : (
          <p className={quiet}>Not available right now. It shows once the data loads.</p>
        )}
        {/* R06: the Workload Limit On/Off state goes here, beside the maximum. */}
        <p className="text-sm text-muted" data-testid="my-employment-note">
          Your firm&apos;s Owner or an Admin changes these in Staff Management. Pay details are not
          shown here.
        </p>
      </SectionCard>

      <SectionCard
        id="access-security"
        number={3}
        title="Access & Security"
        subtitle="Your role and your own sign-in security, apart from your profile details."
        icon={LockSimple}
      >
        <FactList
          testId="my-access"
          rows={[
            ['Role', role ? FIRM_ROLE_LABELS[role] : 'Staff'],
            ['Sign-in email', p?.email ?? me.user.email],
          ]}
        />
        <p className="text-sm text-muted">
          Another Owner or Admin changes your role and access. Choose which notices reach you in{' '}
          <Link href="/settings/notifications" className="font-medium text-link hover:underline">
            My Settings
          </Link>
          .
        </p>
        <MySecurityCard />
      </SectionCard>

      <SectionCard
        id="documents"
        number={4}
        title="Documents"
        subtitle="Staff documents your firm keeps for you."
        icon={FileText}
      >
        {canManage(role) && p?.id ? (
          <>
            {/* Owners and Admins read staff documents; nobody adds to or archives their own. */}
            <StaffDocuments id={p.id} mayChange={false} />
            <p className="text-sm text-muted">
              Another Owner or Admin adds or archives your documents in Staff Management.
            </p>
          </>
        ) : (
          <p className={quiet} data-testid="documents-restricted">
            Staff documents are kept by your firm&apos;s Owner and Admins. Ask them for a copy of
            anything you need.
          </p>
        )}
      </SectionCard>
    </div>
  );
}

type Form = { firstName: string; lastName: string; jobTitle: string };

/** The fields the API refused (400 VALIDATION_FAILED), each with its message. */
const fieldErrors = (e: unknown): Record<string, string> =>
  e instanceof ApiRequestError && e.code === 'VALIDATION_FAILED'
    ? Object.fromEntries(
        (e.details ?? []).map((x) => [String(x.path).split('.')[0] ?? '', x.message]),
      )
    : {};

/** Edit Profile (R2 NEW2, the Owner only): Save keeps the changes; Cancel changes nothing. */
function EditProfile({ initial, onDone }: { initial: Form; onDone: () => void }) {
  const [form, setForm] = useState<Form>(initial);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useUnsavedChanges(dirty);
  const save = useApiMutation(
    (body: UpdateStaffMyProfileRequest) => api.staffProfile.update(body),
    { invalidate: PROFILE },
  );
  const errors = save.error ? fieldErrors(save.error) : {};
  const missing = (v: string) => (v.trim() ? undefined : 'Enter this');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (missing(form.firstName) || missing(form.lastName)) return;
    save.mutate(
      { firstName: form.firstName.trim(), lastName: form.lastName.trim(), jobTitle: form.jobTitle },
      { onSuccess: onDone },
    );
  };
  const set = (key: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  return (
    <form
      onSubmit={submit}
      noValidate
      data-testid="edit-profile"
      aria-label="Edit Profile"
      className="flex flex-col gap-4 border-t border-divider pt-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="First name *"
          value={form.firstName}
          maxLength={60}
          autoComplete="given-name"
          error={errors['firstName'] ?? (save.isIdle ? undefined : missing(form.firstName))}
          onChange={set('firstName')}
        />
        <Input
          label="Last name *"
          value={form.lastName}
          maxLength={60}
          autoComplete="family-name"
          error={errors['lastName'] ?? (save.isIdle ? undefined : missing(form.lastName))}
          onChange={set('lastName')}
        />
        <Input
          label="Job title"
          value={form.jobTitle}
          maxLength={100}
          error={errors['jobTitle']}
          onChange={set('jobTitle')}
        />
      </div>
      {save.error && Object.keys(errors).length === 0 ? (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(save.error)}
        </p>
      ) : null}
      {/* R03: Save and Cancel stay in view on a small screen. */}
      <div className="sticky bottom-0 z-10 flex flex-wrap gap-3 bg-surface py-3">
        <Button
          type="submit"
          disabled={save.isPending || !dirty || !form.firstName.trim() || !form.lastName.trim()}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
