'use client';

import {
  type AccountType,
  type EinStatus,
  type LegalKind,
  PASSWORD_RULES,
  SignUpBusiness,
  SignUpFields,
  type SignUpRequest,
  US_STATES,
} from '@firmivra/types';
import { Button, Input, Select } from '@firmivra/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Eye, EyeOff, Circle, MapPin } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { type FieldErrors, type Resolver, useForm, useWatch } from 'react-hook-form';
import { useAuthReady } from '../../../../../../components/auth/use-auth-ready';
import { portalAuth } from '../../../../../../lib/auth';
import { errorCode, errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { usePortal } from '../../../layout';
import { LegalDialog } from '../../_components/legal-dialog';
import { SIGN_UP_ERRORS } from './shared';

const ACCOUNT_RADIO_CLASSES = [
  'mt-1 grid size-6 shrink-0 cursor-pointer appearance-none place-content-center rounded-full border-2 border-platform-blue bg-surface',
  'checked:border-transparent checked:bg-linear-135/srgb checked:from-action checked:to-action-hover',
  "before:invisible before:size-2 before:rounded-full before:bg-white before:content-[''] checked:before:visible",
  'focus-visible:outline-platform-blue disabled:cursor-not-allowed',
].join(' ');

const AGREEMENT_CHECKBOX_CLASSES = [
  'grid size-6 shrink-0 cursor-pointer appearance-none place-content-center rounded-sm border-2 border-platform-blue bg-surface',
  'checked:border-transparent checked:bg-linear-135/srgb checked:from-action checked:to-action-hover',
  "before:invisible before:-mt-1 before:h-3 before:w-2 before:rotate-45 before:border-r-2 before:border-b-2 before:border-white before:content-[''] checked:before:visible",
  'focus-visible:outline-platform-blue disabled:cursor-not-allowed',
].join(' ');

/** The API's fields (the versions come from the firm's info), plus the two the screen checks. */
const Fields = SignUpFields.omit({ accepted: true, business: true });
/** R04: the business part as it is typed; checked and sent for a Business account only. */
type BusinessValues = Record<keyof SignUpBusiness, string>;
type Values = Omit<SignUpRequest, 'accepted' | 'business'> & {
  confirm: string;
  agree: boolean;
  business: BusinessValues;
};
const businessOf = ({ addressLine2, ...b }: BusinessValues) => ({
  ...b,
  ...(addressLine2.trim() ? { addressLine2 } : {}),
});

const STATES = [
  { value: '', label: 'Choose the state' },
  ...Object.entries(US_STATES).map(([value, label]) => ({ value, label })),
];
const EIN_ANSWERS: { value: EinStatus | ''; label: string }[] = [
  { value: '', label: 'Choose an answer' },
  { value: 'HAS_EIN', label: 'Yes' },
  { value: 'TO_BE_APPLIED_FOR', label: 'Not yet, it still has to apply for one' },
  { value: 'NOT_APPLICABLE', label: "No, it doesn't need one" },
];

const fieldsResolver = zodResolver(Fields);
/** `needsOffice`: the firm has active locations, so the person picks one (PRT-1). */
const resolver: Resolver<Values, { needsOffice: boolean }> = async (values, context, options) => {
  const result = await fieldsResolver(values, context, options as never);
  const errors: FieldErrors<Values> = { ...(result.errors as FieldErrors<Values>) };
  if (values.accountType === 'BUSINESS') {
    const business = SignUpBusiness.safeParse(businessOf(values.business));
    const wrong: NonNullable<FieldErrors<Values>['business']> = {};
    for (const issue of business.error?.issues ?? []) {
      wrong[issue.path[0] as keyof BusinessValues] ??= { type: 'validate', message: issue.message };
    }
    if (!business.success) errors.business = wrong;
  }
  if (context?.needsOffice && !values.officeId) {
    errors.officeId = { type: 'validate', message: 'Choose the office you will work with' };
  }
  if (values.confirm !== values.password) {
    errors.confirm = { type: 'validate', message: 'The passwords do not match' };
  }
  if (!values.agree) {
    errors.agree = { type: 'validate', message: 'Agree to the Terms and Privacy Policy' };
  }
  return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} };
};

const ACCOUNT_TYPES: { value: AccountType; label: string; description: string }[] = [
  { value: 'INDIVIDUAL', label: 'Individual', description: 'For personal tax services' },
  {
    value: 'BUSINESS',
    label: 'Business',
    description: 'For business tax, bookkeeping and formation services',
  },
];

/**
 * Step 1, "Create Your Account". The answer is the same whether or not the email already has
 * an account at this firm (the API emails that person instead of sending a code), so the screen
 * always moves on to Verify Email.
 */
export function SignUpForm() {
  const { business, legal, signUpOpen } = usePortal();
  const slug = business.slug;
  const router = useRouter();
  const ready = useAuthReady();
  const queryClient = useQueryClient();
  const [show, setShow] = useState(false);
  const [reading, setReading] = useState<LegalKind | null>(null);
  // Client Portal guide 2, 7.4 and 9.1 (PRT-1): the firm's active locations, full addresses.
  const offices = useApiQuery(['portal-offices', slug], () => portalAuth(slug).offices());
  const officeList = offices.data?.offices ?? [];
  const form = useForm<Values, { needsOffice: boolean }>({
    resolver,
    context: { needsOffice: officeList.length > 0 },
    defaultValues: {
      name: '',
      email: '',
      phone: '',
      password: '',
      confirm: '',
      accountType: 'INDIVIDUAL',
      accountTypeUnsure: false,
      announcements: true,
      business: {
        name: '',
        addressLine1: '',
        addressLine2: '',
        city: '',
        state: '',
        postalCode: '',
        einStatus: '',
      },
      agree: false,
    },
  });
  const create = useApiMutation((body: SignUpRequest) => portalAuth(slug).signUp(body));
  const password = useWatch({ control: form.control, name: 'password' });
  const accountType = useWatch({ control: form.control, name: 'accountType' });
  const einStatus = useWatch({ control: form.control, name: 'business.einStatus' });
  const errors = form.formState.errors;
  // One location: it is the choice (still shown, so the person sees where they are going).
  const only = officeList.length === 1 ? officeList[0]?.id : undefined;
  useEffect(() => {
    if (only && !form.getValues('officeId')) form.setValue('officeId', only);
  }, [only, form]);

  if (!signUpOpen || !legal.terms || !legal.privacy) {
    return (
      <p role="status" data-testid="sign-up-closed" className="text-lg text-text">
        {business.name} is not taking new sign-ups online right now. Please contact the firm.
      </p>
    );
  }
  const accepted = { termsVersion: legal.terms.version, privacyVersion: legal.privacy.version };

  return (
    <form
      noValidate
      data-testid="sign-up-form"
      onSubmit={form.handleSubmit(({ confirm: _confirm, agree: _agree, business, ...fields }) =>
        create.mutate(
          {
            ...fields,
            ...(fields.accountType === 'BUSINESS'
              ? // The resolver checked it.
                { business: businessOf(business) as SignUpBusiness }
              : {}),
            accepted,
          },
          {
            onSuccess: (state) => {
              queryClient.setQueryData(['sign-up-state', slug], state);
              router.push(`/${slug}/sign-up/verify-email`);
            },
            onError: (error) => {
              if (errorCode(error) === 'TERMS_OUTDATED') {
                form.setValue('agree', false);
                void queryClient.invalidateQueries({ queryKey: ['portal-info', slug] });
              }
              if (errorCode(error) === 'OFFICE_NOT_AVAILABLE') {
                form.setValue('officeId', undefined);
                void queryClient.invalidateQueries({ queryKey: ['portal-offices', slug] });
              }
            },
          },
        ),
      )}
    >
      <fieldset className="grid gap-4 md:grid-cols-2" disabled={!ready || create.isPending}>
        <Input
          label="Full Name *"
          autoComplete="name"
          placeholder="Enter your full name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <Input
          label="Email Address *"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <div className="md:col-span-2">
          <Input
            label="Phone Number *"
            type="tel"
            autoComplete="tel-national"
            placeholder="(770) 123-4567"
            error={errors.phone?.message}
            {...form.register('phone')}
          />
          <p className="mt-1 text-xs text-muted">A US mobile number: we text it a code.</p>
        </div>
        {(['password', 'confirm'] as const).map((name) => (
          <div key={name} className="relative md:col-span-2">
            <Input
              label={name === 'password' ? 'Create a Password *' : 'Confirm Password *'}
              type={show ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder={name === 'password' ? 'Create a password' : 'Confirm your password'}
              className="pr-12"
              error={errors[name]?.message}
              {...form.register(name)}
            />
            <Button
              variant="ghost"
              className="absolute top-6 right-0"
              aria-label={show ? 'Hide passwords' : 'Show passwords'}
              aria-pressed={show}
              onClick={() => setShow(!show)}
            >
              {show ? (
                <EyeOff aria-hidden className="size-5" />
              ) : (
                <Eye aria-hidden className="size-5" />
              )}
            </Button>
          </div>
        ))}
        <ul aria-label="Password rules" className="grid gap-1 text-sm md:col-span-2 md:grid-cols-2">
          {PASSWORD_RULES.map((rule) => {
            const met = rule.test(password);
            const Icon = met ? Check : Circle;
            return (
              <li
                key={rule.id}
                className={`flex items-center gap-2 ${met ? 'text-success' : 'text-muted'}`}
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                {rule.label}
                <span className="sr-only">{met ? ', done' : ', not yet'}</span>
              </li>
            );
          })}
        </ul>
        <fieldset className="md:col-span-2">
          <legend className="mb-2 text-lg font-bold text-heading">Account Type *</legend>
          <div className="grid gap-4 md:grid-cols-2">
            {ACCOUNT_TYPES.map((type) => (
              <label
                key={type.value}
                className="flex cursor-pointer gap-3 rounded-card border border-border p-4 has-checked:border-platform-blue has-checked:bg-folder-surface"
              >
                <input
                  type="radio"
                  value={type.value}
                  className={ACCOUNT_RADIO_CLASSES}
                  {...form.register('accountType')}
                />
                <span>
                  <span className="block font-bold text-heading">{type.label}</span>
                  <span className="text-sm text-text">{type.description}</span>
                </span>
              </label>
            ))}
          </div>
          <label className="mt-3 flex min-h-11 items-center gap-3 text-sm text-text">
            <input
              type="checkbox"
              className={AGREEMENT_CHECKBOX_CLASSES}
              {...form.register('accountTypeUnsure')}
            />
            I&apos;m not sure which type fits. {business.name} will confirm it with me.
          </label>
        </fieldset>
        {accountType === 'BUSINESS' ? (
          <fieldset
            className="grid gap-4 md:col-span-2 md:grid-cols-2"
            data-testid="sign-up-business"
          >
            <legend className="mb-2 text-lg font-bold text-heading">Your Business</legend>
            <div className="md:col-span-2">
              <Input
                label="Business Name *"
                autoComplete="organization"
                error={errors.business?.name?.message}
                {...form.register('business.name')}
              />
            </div>
            <Input
              label="Business Street Address *"
              autoComplete="address-line1"
              error={errors.business?.addressLine1?.message}
              {...form.register('business.addressLine1')}
            />
            <Input
              label="Suite or Unit"
              autoComplete="address-line2"
              error={errors.business?.addressLine2?.message}
              {...form.register('business.addressLine2')}
            />
            <Input
              label="City *"
              autoComplete="address-level2"
              error={errors.business?.city?.message}
              {...form.register('business.city')}
            />
            <Select
              label="State *"
              options={STATES}
              error={errors.business?.state?.message}
              {...form.register('business.state')}
            />
            <Input
              label="ZIP Code *"
              inputMode="numeric"
              autoComplete="postal-code"
              error={errors.business?.postalCode?.message}
              {...form.register('business.postalCode')}
            />
            <div>
              <Select
                label="Does the business have an EIN? *"
                options={EIN_ANSWERS}
                error={errors.business?.einStatus?.message}
                {...form.register('business.einStatus')}
              />
              {einStatus === 'HAS_EIN' ? (
                <p className="mt-1 text-xs text-muted">
                  Don&apos;t enter the number here. Your firm asks for it when it is needed.
                </p>
              ) : null}
            </div>
          </fieldset>
        ) : null}
        {officeList.length ? (
          <fieldset className="md:col-span-2" data-testid="sign-up-offices">
            <legend className="text-lg font-bold text-heading">Your Office *</legend>
            <p className="mb-2 text-sm text-text">
              Choose the office you plan to visit or work with. Its contact details show in your
              portal.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              {officeList.map((office) => (
                <label
                  key={office.id}
                  className="flex cursor-pointer gap-3 rounded-card border border-border p-4 has-checked:border-platform-blue has-checked:bg-folder-surface"
                >
                  <input
                    type="radio"
                    value={office.id}
                    className={ACCOUNT_RADIO_CLASSES}
                    aria-invalid={errors.officeId ? true : undefined}
                    {...form.register('officeId')}
                  />
                  <span>
                    <span className="block font-bold text-heading">{office.name}</span>
                    {office.addressLines.length ? (
                      <span className="flex gap-1.5 text-sm text-text">
                        <MapPin aria-hidden className="mt-0.5 size-4 shrink-0" />
                        <span>
                          {office.addressLines.map((line) => (
                            <span key={line} className="block">
                              {line}
                            </span>
                          ))}
                        </span>
                      </span>
                    ) : (
                      <span className="text-sm text-text">Online / Remote</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            {errors.officeId ? (
              <p className="mt-1 text-xs text-danger">{errors.officeId.message}</p>
            ) : null}
          </fieldset>
        ) : null}
        <div className="md:col-span-2">
          <div className="flex flex-wrap items-center gap-x-1 text-base text-text">
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className={AGREEMENT_CHECKBOX_CLASSES}
                aria-invalid={errors.agree ? true : undefined}
                {...form.register('agree')}
              />
              I agree to the
            </label>
            <LegalLink onClick={() => setReading('terms')}>Terms of Service</LegalLink>
            and
            <span>
              <LegalLink onClick={() => setReading('privacy')}>Privacy Policy</LegalLink>.
            </span>
          </div>
          {errors.agree ? <p className="text-xs text-danger">{errors.agree.message}</p> : null}
        </div>
        {/* R3-R05: the same choice as My Profile's Announcements card. */}
        <div className="md:col-span-2">
          <label className="flex min-h-11 items-center gap-3 text-base text-text">
            <input
              type="checkbox"
              className={AGREEMENT_CHECKBOX_CLASSES}
              aria-describedby="announcements-note"
              {...form.register('announcements')}
            />
            Send me announcements
          </label>
          <p id="announcements-note" className="text-sm text-muted">
            News and updates from {business.name}. You can change this later in My Profile. Notices
            about your account and services always reach you.
          </p>
        </div>
        {create.isError ? (
          <p role="alert" className="text-sm text-danger md:col-span-2">
            {errorMessage(create.error, SIGN_UP_ERRORS)}
          </p>
        ) : null}
        <Button type="submit" className="text-lg md:col-span-2" aria-busy={create.isPending}>
          {create.isPending ? 'Creating your account…' : 'Create Account'}
          <ArrowRight aria-hidden className="size-6" />
        </Button>
      </fieldset>
      <LegalDialog slug={slug} kind={reading} onClose={() => setReading(null)} />
    </form>
  );
}

function LegalLink({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <button type="button" className="text-link underline" onClick={onClick}>
      {children}
    </button>
  );
}
