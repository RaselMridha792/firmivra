'use client';

import { type MyProfile, PASSWORD_RULES, UpdateMyProfileRequest, US_STATES } from '@firmivra/types';
import { Badge, Button, Card, Input, Select } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CalendarDays,
  FileText,
  Lock,
  LockKeyhole,
  Pencil,
  Save,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { type FieldValues, type UseFormReturn, useForm, useWatch } from 'react-hook-form';
import { LeaveGuard } from '../../../../../../components/leave-guard';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../../lib/unsaved';
import { CancelPortalDialog, EmailChangeDialog } from './account-dialogs';
import { maskEmail, maskPhone } from './channel-mask';
import { NameChangeDialog, PROFILE_ERRORS } from './name-change-dialog';
import { FiscalYearCard } from './fiscal-year-card';
import { ServiceScheduleCard } from './service-schedule-card';
import { NotificationPreferencesCard } from './notification-preferences';
import { AnnouncementPreferencesCard } from './announcement-preferences';
import {
  type AccountValues,
  type AdditionalValues,
  accountChanges,
  accountValues,
  additionalChanges,
  additionalValues,
} from './profile-changes';
import { PortalPageHeader } from '../../_components/portal-page-header';
import { resetEmailKey } from '../../../(public)/forgot-password/_components/forgot-password-screen';

/**
 * "My Profile" (docs/mockups/client-portal/My profile.png, N05). Name and date of birth are
 * locked (a name change is a request to the firm). Only the primary login edits; a spouse sees
 * the record, an authorized login sees the name only.
 */
const textareaClass =
  'w-full rounded-control border border-border bg-surface px-3 py-2 text-base text-text focus-visible:outline-2 focus-visible:outline-focus disabled:bg-folder-surface';
const saveClass = 'bg-firm-button! text-on-firm-button! hover:bg-firm-button-hover!';
const READ_ONLY_NOTE = 'Only the main account holder can change these.';

export function ProfileScreen() {
  const { firmSlug: slug } = useParams<{ firmSlug: string }>();
  const profile = useApiQuery(['my-profile', slug], () => api.myProfile(slug).get());
  return (
    <div className="grid min-w-0 gap-4">
      {/* A plain navy title on the page background (My profile.png, R61). */}
      <PortalPageHeader
        plain
        title="My Profile"
        subtitle="Manage your information, preferences, and account settings."
      />
      <PageState query={profile} isEmpty={() => false}>
        {(p) => <ProfileContent key={p.portalRole} slug={slug} profile={p} />}
      </PageState>
      {/* R15: leaving with a card's changes not saved asks first (links and closing the tab). */}
      <LeaveGuard />
    </div>
  );
}

function ProfileContent({ slug, profile: p }: { slug: string; profile: MyProfile }) {
  const [naming, setNaming] = useState(false);
  const [changingEmail, setChangingEmail] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  return (
    <>
      <div data-testid="profile-form" className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <AccountCard slug={slug} profile={p} onRequestName={() => setNaming(true)} />
          <AdditionalCard slug={slug} profile={p} />
          {p.portalRole === 'AUTHORIZED' ? null : (
            <FiscalYearCard
              slug={slug}
              primary={p.portalRole === 'PRIMARY'}
              readOnlyNote={READ_ONLY_NOTE}
              heading={
                <SectionHeading
                  icon={CalendarDays}
                  title="Fiscal Year"
                  subtitle="When your fiscal year ends, and the tax year of your prior-year liability."
                />
              }
            />
          )}
          {p.portalRole === 'AUTHORIZED' ? null : (
            <ServiceScheduleCard
              slug={slug}
              primary={p.portalRole === 'PRIMARY'}
              readOnlyNote={READ_ONLY_NOTE}
              heading={
                <SectionHeading
                  icon={CalendarDays}
                  title="Service Schedule"
                  subtitle="How often, and by which day, you would like each service done. Official due dates do not change."
                />
              }
            />
          )}
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <NotificationPreferencesCard
            slug={slug}
            textNumber={p.portalRole === 'PRIMARY' && p.phone ? maskPhone(p.phone) : null}
          />
          <AnnouncementPreferencesCard slug={slug} />
          <LoginSecurityCard slug={slug} profile={p} onChangeEmail={() => setChangingEmail(true)} />
          <CancelAccountCard onCancel={() => setCancelling(true)} />
        </div>
      </div>
      <div className="[&_.ui-dialog>div>button]:text-firm-text">
        <NameChangeDialog slug={slug} open={naming} onClose={() => setNaming(false)} />
        <EmailChangeDialog
          slug={slug}
          current={p.email}
          open={changingEmail}
          onClose={() => setChangingEmail(false)}
        />
        <CancelPortalDialog slug={slug} open={cancelling} onClose={() => setCancelling(false)} />
      </div>
    </>
  );
}

/**
 * Client Portal Review 3 R15: one card's own form and Save. It sends only this card's fields that
 * changed, says Saving… while the request runs, says saved only when the API answered, and
 * registers unsaved changes so leaving the page asks first.
 */
function useCardSave<V extends FieldValues>(
  slug: string,
  saved: V,
  changes: (now: V, saved: V) => UpdateMyProfileRequest | null,
  fromProfile: (p: MyProfile) => V,
) {
  const form = useForm<V>({
    resolver: zodResolver(UpdateMyProfileRequest) as never,
    defaultValues: saved as never,
  });
  const [unchanged, setUnchanged] = useState(false);
  const save = useApiMutation((body: UpdateMyProfileRequest) => api.myProfile(slug).update(body), {
    invalidate: ['my-profile', slug],
  });
  const now = useWatch({ control: form.control }) as V;
  const dirty = changes(now, saved) !== null;
  useUnsavedChanges(dirty);
  const onSubmit = form.handleSubmit(() => {
    const body = changes(form.getValues() as V, saved);
    setUnchanged(body === null);
    if (!body) return;
    save.mutate(body, { onSuccess: (updated) => form.reset(fromProfile(updated) as never) });
  });
  return { form, save, dirty, unchanged: unchanged && !dirty, onSubmit };
}

function CardStatus({
  save,
  dirty,
  unchanged,
}: {
  save: ReturnType<typeof useCardSave>['save'];
  dirty: boolean;
  unchanged: boolean;
}) {
  if (save.isPending) return null;
  if (save.isError)
    return (
      <p role="alert" className="text-sm text-danger">
        {errorMessage(save.error, PROFILE_ERRORS)}
      </p>
    );
  if (dirty)
    return (
      <p role="status" className="text-sm text-muted">
        You have changes that are not saved.
      </p>
    );
  if (unchanged)
    return (
      <p role="status" className="text-sm text-muted">
        No changes to save.
      </p>
    );
  if (save.isSuccess)
    return (
      <p role="status" className="text-sm text-success">
        Your changes were saved.
      </p>
    );
  return null;
}

function SaveButton({ pending, label }: { pending: boolean; label: string }) {
  return (
    <Button type="submit" disabled={pending} aria-busy={pending} className={saveClass}>
      <Save aria-hidden className="size-5" /> {pending ? 'Saving…' : label}
    </Button>
  );
}

function AccountCard({
  slug,
  profile: p,
  onRequestName,
}: {
  slug: string;
  profile: MyProfile;
  onRequestName: () => void;
}) {
  const primary = p.portalRole === 'PRIMARY';
  const nameOnly = p.portalRole === 'AUTHORIZED';
  const card = useCardSave<AccountValues>(slug, accountValues(p), accountChanges, accountValues);
  const form = card.form as UseFormReturn<AccountValues>;
  const errors = form.formState.errors;
  const initials = p.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
  const dob = p.dateOfBirth
    ? new Date(`${p.dateOfBirth}T12:00:00`).toLocaleDateString('en-US', {
        month: '2-digit',
        day: '2-digit',
        year: 'numeric',
      })
    : p.dateOfBirthUnavailable
      ? 'Unavailable right now. Ask your firm.'
      : 'Not on file';

  return (
    <form noValidate data-testid="account-form" onSubmit={card.onSubmit} className="min-w-0">
      <Card className="grid min-w-0 content-start gap-4">
        <div className="flex items-center gap-3">
          <span
            role="img"
            aria-label={`Profile initials: ${initials}`}
            className="grid size-14 shrink-0 place-items-center rounded-full bg-folder-surface font-display text-xl font-bold text-firm-text"
          >
            {initials}
          </span>
          <div>
            <h2 className="font-display text-xl font-bold text-heading">Account Information</h2>
            <p className="text-sm text-muted">
              Keep your information current so we can serve you better.
            </p>
          </div>
        </div>
        <fieldset className="grid gap-3" disabled={!primary || card.save.isPending}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Locked
              label="Full Name"
              value={p.fullName}
              hint="Name changes must be requested through our team."
            />
            {!nameOnly && (
              <Locked
                label="Date of Birth"
                value={dob}
                hint="To correct it, send your firm a message."
              />
            )}
          </div>
          {nameOnly ? (
            <p className="text-sm text-muted">Your access shows the client&apos;s name only.</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {/* R15: why the email can't be typed in here: it is the sign-in email. */}
                <Input
                  label="Email Address"
                  value={p.email}
                  hint="The email you sign in with. To change it, use Change Email under Login & Security."
                  title={p.email}
                  readOnly
                  disabled
                />
                <div className="grid gap-2">
                  <Input
                    label="Mailing Address"
                    autoComplete="address-line1"
                    {...form.register('address.line1')}
                  />
                  <Input
                    label="Apt, Suite, etc. (optional)"
                    autoComplete="address-line2"
                    {...form.register('address.line2')}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Phone Number"
                  type="tel"
                  autoComplete="tel"
                  error={errors.phone?.message}
                  {...form.register('phone')}
                />
                {/* Client Portal Review 3 R15: City on its own line, then State and ZIP, so
                    no value is cut off in the half-width column. */}
                <Input
                  label="City"
                  autoComplete="address-level2"
                  {...form.register('address.city')}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="State"
                  autoComplete="address-level1"
                  options={stateOptions(p.address.state)}
                  {...form.register('address.state')}
                />
                <Input
                  label="ZIP Code"
                  autoComplete="postal-code"
                  inputMode="numeric"
                  error={errors.address?.postalCode?.message}
                  {...form.register('address.postalCode')}
                />
              </div>
              <CardStatus save={card.save} dirty={card.dirty} unchanged={card.unchanged} />
              {primary ? (
                <div className="flex flex-wrap gap-2">
                  <SaveButton pending={card.save.isPending} label="Save Changes" />
                  <Button
                    variant="secondary"
                    className="border-action text-action hover:bg-folder-surface"
                    onClick={onRequestName}
                  >
                    <Pencil aria-hidden className="size-5" /> Request Name Change
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted">{READ_ONLY_NOTE}</p>
              )}
            </>
          )}
        </fieldset>
      </Card>
    </form>
  );
}

/** R15: Additional Information has its own Save, which sends only these three fields. */
function AdditionalCard({ slug, profile: p }: { slug: string; profile: MyProfile }) {
  const primary = p.portalRole === 'PRIMARY';
  const card = useCardSave<AdditionalValues>(
    slug,
    additionalValues(p),
    additionalChanges,
    additionalValues,
  );
  const form = card.form as UseFormReturn<AdditionalValues>;
  const errors = form.formState.errors;
  return (
    <form noValidate data-testid="additional-form" onSubmit={card.onSubmit} className="min-w-0">
      <Card className="grid min-w-0 content-start gap-3">
        <SectionHeading
          icon={FileText}
          title="Additional Information"
          subtitle="Help us keep your records accurate."
        />
        <fieldset className="grid gap-3" disabled={!primary || card.save.isPending}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label="Preferred Contact Method"
              options={[
                { value: '', label: 'No preference' },
                { value: 'EMAIL', label: 'Email' },
                { value: 'PHONE', label: 'Phone' },
                { value: 'TEXT', label: 'Text message' },
              ]}
              {...form.register('preferredContactMethod')}
            />
            <Input
              label="How did you hear about us?"
              placeholder="Select an option"
              error={errors.referralSource?.message}
              {...form.register('referralSource')}
            />
          </div>
          <label className="grid gap-1 text-sm font-medium text-text">
            Notes (optional)
            <textarea
              rows={3}
              placeholder="Add any additional information here..."
              className={textareaClass}
              {...form.register('additionalInfo')}
            />
          </label>
          {errors.additionalInfo?.message ? (
            <p className="text-sm font-medium text-danger">{errors.additionalInfo.message}</p>
          ) : null}
          <CardStatus save={card.save} dirty={card.dirty} unchanged={card.unchanged} />
          {primary ? (
            <div className="flex flex-wrap gap-2">
              <SaveButton pending={card.save.isPending} label="Save Additional Information" />
            </div>
          ) : (
            <p className="text-sm text-muted">{READ_ONLY_NOTE}</p>
          )}
        </fieldset>
      </Card>
    </form>
  );
}

function LoginSecurityCard({
  slug,
  profile,
  onChangeEmail,
}: {
  slug: string;
  profile: MyProfile;
  onChangeEmail: () => void;
}) {
  const queryClient = useQueryClient();
  const email = profile.email;
  // R15: the primary login's texts go to the profile's phone; another login's go to their own.
  const textTo = profile.portalRole === 'PRIMARY' ? profile.phone : null;
  return (
    <Card className="grid gap-3 bg-folder-surface">
      <SectionHeading
        icon={LockKeyhole}
        title="Login & Security"
        subtitle="Update your password and security settings."
      />
      {/* Client Portal Review 3 R15: the sign-in email, changed only through a code sent to the
          new address. */}
      <div className="grid gap-2 text-sm text-text">
        <p className="min-w-0">
          <span className="font-medium">Sign-in email: </span>
          <span className="break-all">{email}</span>
        </p>
        <Button
          variant="secondary"
          className="justify-self-start border-firm-primary text-firm-text hover:bg-folder-surface"
          onClick={onChangeEmail}
        >
          Change Email
        </Button>
      </div>
      {/* Client Portal Review 3 R15: where security codes and notices go, masked, each with
          whether it was proved by a code. */}
      <div className="grid gap-2 text-sm text-text" data-testid="security-channels">
        <p className="font-medium">Security codes and notices go to:</p>
        <ul className="grid gap-2">
          <ChannelRow
            label="Email"
            destination={maskEmail(email)}
            verified={profile.emailVerified === true}
          />
          {textTo ? (
            <ChannelRow
              label="Text"
              destination={maskPhone(textTo)}
              verified={profile.phoneVerified === true}
            />
          ) : null}
        </ul>
      </div>
      {/* Client Portal Review 3 R15: what Update Password really does (a 6-digit code by email,
          not a link), and the real rules. */}
      <p className="text-sm text-text">
        We&apos;ll email a 6-digit code to your sign-in email. On the next page, enter the code and
        choose a new password.
      </p>
      <div className="text-sm text-text">
        <p className="font-medium">Your new password needs:</p>
        <ul className="mt-1 list-disc pl-5">
          {PASSWORD_RULES.map((rule) => (
            <li key={rule.id}>{rule.label}</li>
          ))}
        </ul>
      </div>
      <Link
        className="inline-flex min-h-11 items-center justify-center rounded-control bg-firm-button px-4 py-2 text-sm font-medium text-on-firm-button hover:bg-firm-button-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-firm-primary"
        href={`/${slug}/forgot-password`}
        onClick={() => queryClient.setQueryData(resetEmailKey(slug), email)}
      >
        Update Password
      </Link>
    </Card>
  );
}

/** One place security codes go: its kind, the masked address or number, and its state. */
function ChannelRow({
  label,
  destination,
  verified,
}: {
  label: string;
  destination: string;
  verified: boolean;
}) {
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-medium">{label}:</span>
      <span className="break-all">{destination}</span>
      <Badge tone={verified ? 'success' : 'neutral'}>
        {verified ? 'Verified' : 'Not verified yet'}
      </Badge>
    </li>
  );
}

/** The 50 states and DC by name; a saved value not in the list stays a choice so it is kept. */
function stateOptions(saved: string | null | undefined) {
  const options = [
    { value: '', label: 'Select a state' },
    ...Object.entries(US_STATES).map(([value, label]) => ({ value, label })),
  ];
  return saved && !options.some((o) => o.value === saved)
    ? [...options, { value: saved, label: saved }]
    : options;
}

function SectionHeading({
  icon: Icon,
  title,
  subtitle,
  danger = false,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  danger?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={`grid size-12 shrink-0 place-items-center rounded-full ${danger ? 'bg-danger/15 text-danger' : 'bg-folder-surface text-firm-text'}`}
      >
        <Icon aria-hidden className="size-7" />
      </span>
      <div>
        <h2 className={`font-display text-xl font-bold ${danger ? 'text-danger' : 'text-heading'}`}>
          {title}
        </h2>
        <p className="text-sm text-muted">{subtitle}</p>
      </div>
    </div>
  );
}

function CancelAccountCard({ onCancel }: { onCancel: () => void }) {
  return (
    <Card className="grid content-start gap-3 border-danger bg-danger-soft">
      <SectionHeading
        danger
        icon={Trash2}
        title="Cancel My Client Portal Account"
        subtitle="This will remove your access to the client portal."
      />
      <div className="flex gap-3 rounded-control border border-danger bg-surface/70 p-3 text-sm text-text">
        <AlertCircle aria-hidden className="size-6 shrink-0 text-danger" />
        <p>
          Canceling your client portal account does not cancel your services or subscriptions. To
          cancel those, contact your firm. Your records are kept, and your firm can turn your
          account back on.
        </p>
      </div>
      <Button variant="danger" onClick={onCancel}>
        Cancel My Client Portal Account
      </Button>
    </Card>
  );
}

function Locked({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1 text-sm">
      <span className="font-medium text-text">{label}</span>
      <span className="flex min-w-0 items-center justify-between gap-2 rounded-control border border-border bg-folder-surface px-3 py-2 text-base text-muted">
        <span className="truncate">{value}</span>
        <Lock aria-label="Locked" className="size-4 shrink-0" />
      </span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );
}
