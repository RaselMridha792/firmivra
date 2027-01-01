'use client';

import {
  ApiRequestError,
  type ClientLink,
  type ClientRecord,
  type AutomationCustomFieldDefinition,
  clientFormIssues,
  ContactMethod,
  type DuplicatePhoneDetails,
  UpdateClientProfileRequest,
  UpdateClientRequest,
  zipStateWarning,
} from '@firmivra/types';
import { Button, Input, Modal, Select } from '@firmivra/ui';
import Link from 'next/link';
import { useState } from 'react';
import { type FieldPath, useForm } from 'react-hook-form';
import { TaxIdReveal } from '../../../../../../components/tax-id-reveal';
import { api } from '../../../../../../lib/api';
import { ENTITY_TYPES, joinOther, splitOther } from '../../../../../../lib/entity-types';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { TextArea } from '../../../../setup/_components/fields';
import { CLIENT_ERRORS, CLIENTS, formatPhone } from '../../_components/client-parts';
import { DuplicatePhoneDialog, duplicateOf } from '../../_components/duplicate-phone';
import { useZipCity, ZipCityNotice } from '../../_components/zip-city';
import { useClientRecord } from './use-client-record';

const CONTACT_FIELDS = ['displayName', 'email', 'phone'] as const;
const NAME_FIELDS = ['firstName', 'middleName', 'lastName', 'preferredName'] as const;
const BUSINESS_FIELDS = ['businessName', 'entityType'] as const;
const OTHER_FIELDS = [
  'dateOfBirth',
  'preferredContactMethod',
  'referralSource',
  'additionalInfo',
] as const;
const ADDRESS_FIELDS = ['line1', 'line2', 'city', 'state', 'postalCode'] as const;
/** E5: a Business's responsible party, sent as one (all three). */
const PARTY_FIELDS = ['rpName', 'rpEmail', 'rpPhone'] as const;
const NO_CUSTOM_FIELDS: AutomationCustomFieldDefinition[] = [];
type Values = Record<
  | (typeof CONTACT_FIELDS)[number]
  | (typeof NAME_FIELDS)[number]
  | (typeof BUSINESS_FIELDS)[number]
  | (typeof OTHER_FIELDS)[number]
  | (typeof ADDRESS_FIELDS)[number]
  | (typeof PARTY_FIELDS)[number]
  | 'ssn'
  | 'ein'
  | 'einStatus'
  | 'fiscalYearEndMonth'
  | 'priorYearTaxLiability'
  | 'priorYearTaxYear'
  | 'priorYearTaxLiabilitySource'
  | 'priorYearTaxLiabilityAsOf',
  string
>;

/** The form field an issue's path names (a responsible party's own fields are rp*). */
function fieldOf(path: readonly PropertyKey[]): FieldPath<Values> {
  const last = String(path.at(-1) ?? 'displayName');
  if (path.includes('responsibleParty')) {
    return `rp${last.charAt(0).toUpperCase()}${last.slice(1)}` as FieldPath<Values>;
  }
  return last as FieldPath<Values>;
}

function initial(client: ClientRecord): Values {
  const { profile } = client;
  return {
    displayName: client.displayName,
    email: client.email ?? '',
    phone: formatPhone(client.phone) ?? '',
    firstName: profile.firstName ?? '',
    middleName: profile.middleName ?? '',
    lastName: profile.lastName ?? '',
    preferredName: profile.preferredName ?? '',
    businessName: profile.businessName ?? '',
    entityType: profile.entityType ?? '',
    dateOfBirth: profile.dateOfBirth ?? '',
    preferredContactMethod: profile.preferredContactMethod ?? '',
    referralSource: profile.referralSource ?? '',
    additionalInfo: profile.additionalInfo ?? '',
    line1: profile.address.line1 ?? '',
    line2: profile.address.line2 ?? '',
    city: profile.address.city ?? '',
    state: profile.address.state ?? '',
    postalCode: profile.address.postalCode ?? '',
    ssn: '',
    ein: '',
    // A-X01: a number on file from before the status is Has EIN.
    einStatus: profile.einStatus ?? (profile.einLast4 ? 'HAS_EIN' : ''),
    rpName: profile.responsibleParty?.name ?? '',
    rpEmail: profile.responsibleParty?.email ?? '',
    rpPhone: formatPhone(profile.responsibleParty?.phone ?? null) ?? '',
    fiscalYearEndMonth: profile.fiscalYearEndMonth ? String(profile.fiscalYearEndMonth) : '',
    priorYearTaxLiability:
      profile.priorYearTaxLiabilityCents !== null &&
      profile.priorYearTaxLiabilityCents !== undefined
        ? String(profile.priorYearTaxLiabilityCents / 100)
        : '',
    priorYearTaxYear: profile.priorYearTaxYear ? String(profile.priorYearTaxYear) : '',
    priorYearTaxLiabilitySource: profile.priorYearTaxLiabilitySource ?? '',
    priorYearTaxLiabilityAsOf: profile.priorYearTaxLiabilityAsOf ?? '',
  };
}

const initialCustomValues = (
  client: ClientRecord,
  definitions: readonly AutomationCustomFieldDefinition[],
): Record<string, string> =>
  Object.fromEntries(
    definitions
      .filter((definition) => !definition.archivedAt)
      .map((definition) => {
        const value = client.profile.customFields[definition.key];
        return [definition.key, value === null || value === undefined ? '' : String(value)];
      }),
  );

function customFieldChanges(
  client: ClientRecord,
  values: Record<string, string>,
  definitions: readonly AutomationCustomFieldDefinition[],
): Record<string, string | number | boolean | null> {
  const changed: Record<string, string | number | boolean | null> = {};
  for (const definition of definitions) {
    if (definition.archivedAt) continue;
    const raw = values[definition.key] ?? '';
    const stored = client.profile.customFields[definition.key];
    if (raw === (stored === null || stored === undefined ? '' : String(stored))) continue;
    if (raw === '') {
      changed[definition.key] = null;
    } else if (definition.valueType === 'NUMBER') {
      changed[definition.key] = Number(raw);
    } else if (definition.valueType === 'BOOLEAN') {
      changed[definition.key] = raw === 'true';
    } else {
      changed[definition.key] = raw;
    }
  }
  return changed;
}

/** Only the fields that changed; SSN and EIN only when a new number is typed. */
function bodies(client: ClientRecord, values: Values) {
  const was = initial(client);
  const changed = <K extends keyof Values>(keys: readonly K[]) =>
    Object.fromEntries(keys.filter((k) => values[k] !== was[k]).map((k) => [k, values[k]]));
  const address = changed(ADDRESS_FIELDS);
  // Sent once all three are typed; until then the required check names what is missing.
  const party =
    client.accountType === 'BUSINESS' &&
    Object.keys(changed(PARTY_FIELDS)).length &&
    PARTY_FIELDS.every((k) => values[k].trim())
      ? { responsibleParty: { name: values.rpName, email: values.rpEmail, phone: values.rpPhone } }
      : {};
  const profile = {
    ...changed([...NAME_FIELDS, ...BUSINESS_FIELDS, ...OTHER_FIELDS]),
    ...(values.ssn ? { ssn: values.ssn } : {}),
    ...(values.ein && (values.einStatus === '' || values.einStatus === 'HAS_EIN')
      ? { ein: values.ein }
      : {}),
    ...(values.einStatus !== was.einStatus ? { einStatus: values.einStatus || null } : {}),
    ...(values.fiscalYearEndMonth !== was.fiscalYearEndMonth
      ? { fiscalYearEndMonth: values.fiscalYearEndMonth ? Number(values.fiscalYearEndMonth) : null }
      : {}),
    ...(values.priorYearTaxLiability !== was.priorYearTaxLiability
      ? {
          priorYearTaxLiabilityCents:
            values.priorYearTaxLiability !== ''
              ? Math.round(Number(values.priorYearTaxLiability) * 100)
              : null,
        }
      : {}),
    ...(values.priorYearTaxYear !== was.priorYearTaxYear
      ? { priorYearTaxYear: values.priorYearTaxYear ? Number(values.priorYearTaxYear) : null }
      : {}),
    ...(values.priorYearTaxLiabilitySource !== was.priorYearTaxLiabilitySource
      ? { priorYearTaxLiabilitySource: values.priorYearTaxLiabilitySource || null }
      : {}),
    ...(values.priorYearTaxLiabilityAsOf !== was.priorYearTaxLiabilityAsOf
      ? { priorYearTaxLiabilityAsOf: values.priorYearTaxLiabilityAsOf || null }
      : {}),
    ...(Object.keys(address).length ? { address } : {}),
    ...party,
  };
  return { contact: changed(CONTACT_FIELDS), profile };
}

/** What a Save sends: the changed fields, and (R03) whether the user kept the address's city. */
type Saving = ReturnType<typeof bodies> & { confirmCity?: boolean };

/**
 * Edit the client's contact details and profile. Checked with the contract's schemas before
 * anything is sent, and (Octavia's E5) with the same required fields as Add New Client: email,
 * phone and address, and for a Business its name and responsible party. SSN and EIN can be
 * replaced but never read back (only the last 4 show).
 */
export function EditClient({
  client,
  initiallyOpen = false,
}: {
  client: ClientRecord;
  /** `?edit=1` (TX-F07): opened from another module's Edit Client Details. */
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  /** Closing after an edit asks first (Octavia's E6): Save Changes, Discard Changes, Keep Editing. */
  const [leaving, setLeaving] = useState(false);
  const form = useForm<Values>({ defaultValues: initial(client) });
  const customFieldsQuery = useApiQuery(['automations', 'custom-fields'], () =>
    api.automations.customFields(),
  );
  const customFieldDefinitions = customFieldsQuery.data ?? NO_CUSTOM_FIELDS;
  const [customValueState, setCustomValueState] = useState<{
    clientId: string;
    values: Record<string, string>;
  }>({ clientId: client.id, values: {} });
  const savedCustomValues = initialCustomValues(client, customFieldDefinitions);
  const customValues = {
    ...savedCustomValues,
    ...(customValueState.clientId === client.id ? customValueState.values : {}),
  };
  const setCustomValue = (key: string, value: string) =>
    setCustomValueState((current) => ({
      clientId: client.id,
      values: {
        ...savedCustomValues,
        ...(current.clientId === client.id ? current.values : {}),
        [key]: value,
      },
    }));
  const resetCustomValues = () =>
    setCustomValueState({ clientId: client.id, values: savedCustomValues });
  const [customValueError, setCustomValueError] = useState<string>();
  // Clients Review 2: a phone another client has asks first (Possible duplicate client).
  const [duplicate, setDuplicate] = useState<{
    details: DuplicatePhoneDetails;
    saving: Saving;
  } | null>(null);
  const save = useApiMutation(
    async ({
      contact,
      profile,
      allowDuplicatePhone,
      confirmCity,
    }: Saving & { allowDuplicatePhone?: boolean }) => {
      if (Object.keys(contact).length) {
        await api.clients.update(client.id, {
          ...contact,
          ...(allowDuplicatePhone ? { allowDuplicatePhone: true } : {}),
        });
      }
      if (Object.keys(profile).length) {
        // R03: a city the user kept for this ZIP goes with the address change.
        await api.clients.updateProfile(
          client.id,
          confirmCity && profile.address
            ? { ...profile, address: { ...profile.address, confirmCity: true } }
            : profile,
        );
      }
    },
    { invalidate: CLIENTS },
  );
  const business = client.accountType === 'BUSINESS';
  // Clients Review 3 R03: a ZIP of another state, or one no US ZIP has, is said while typing and
  // refused on Save (clientFormIssues), here, in the unsaved-changes dialog and on the server.
  const zipWarning = form.formState.errors.postalCode
    ? undefined
    : zipStateWarning(form.watch('postalCode') ?? '', form.watch('state') ?? '');
  // R03 (city, Dec 26): only when this edit changes the address, so an address saved before the
  // ZIP code list doesn't hold up an unrelated change; the server checks it the same way.
  const saved = initial(client);
  const addressChanged = ADDRESS_FIELDS.some((k) => (form.watch(k) ?? '') !== saved[k]);
  const zipCity = useZipCity(
    form.watch('postalCode') ?? '',
    form.watch('state') ?? '',
    form.watch('city') ?? '',
    addressChanged,
  );
  const cityAsked = Boolean(zipCity.warning) && !zipCity.confirmed;
  const field = (name: keyof Values) => ({
    error: form.formState.errors[name]?.message,
    ...form.register(name),
  });

  const submit = form.handleSubmit((values) => {
    const { contact, profile: baseProfile } = bodies(client, values);
    const changedAddress = ADDRESS_FIELDS.some((k) => values[k] !== saved[k]);
    const invalidNumber = customFieldDefinitions.find(
      (definition) =>
        !definition.archivedAt &&
        definition.valueType === 'NUMBER' &&
        (customValues[definition.key] ?? '') !== '' &&
        !Number.isFinite(Number(customValues[definition.key])),
    );
    if (invalidNumber) {
      setCustomValueError(`${invalidNumber.label} must be a number.`);
      return;
    }
    setCustomValueError(undefined);
    const changedCustomFields = customFieldChanges(client, customValues, customFieldDefinitions);
    const profile = Object.keys(changedCustomFields).length
      ? { ...baseProfile, customFields: changedCustomFields }
      : baseProfile;
    // E5: what the record must hold once saved, whatever this edit changes.
    const required = clientFormIssues({
      accountType: client.accountType,
      email: values.email,
      phone: values.phone,
      profile: {
        businessName: values.businessName,
        address: {
          line1: values.line1,
          city: values.city,
          state: values.state,
          postalCode: values.postalCode,
          country: client.profile.address.country,
          confirmCity: zipCity.confirmed,
          unchanged: !changedAddress,
        },
        responsibleParty: { name: values.rpName, email: values.rpEmail, phone: values.rpPhone },
      },
    });
    const checks = [
      Object.keys(contact).length ? UpdateClientRequest.safeParse(contact) : null,
      Object.keys(profile).length ? UpdateClientProfileRequest.safeParse(profile) : null,
    ];
    let valid = required.length === 0;
    for (const issue of required) form.setError(fieldOf(issue.path), { message: issue.message });
    for (const check of checks) {
      if (!check || check.success) continue;
      valid = false;
      for (const issue of check.error.issues) {
        form.setError(fieldOf(issue.path), { message: issue.message });
      }
    }
    if (!valid) return;
    if (!checks.some(Boolean)) return setOpen(false);
    const confirmCity = zipCity.confirmed;
    save.mutate(
      { contact, profile, confirmCity },
      {
        onSuccess: () => setOpen(false),
        onError: (error) => {
          const details = duplicateOf(error);
          if (details) setDuplicate({ details, saving: { contact, profile, confirmCity } });
          // R03: the server's own check (say the ZIP code list didn't load here) names the field.
          else if (error instanceof ApiRequestError) {
            for (const d of error.details ?? []) {
              form.setError(fieldOf(d.path.split('.')), { message: d.message });
            }
          }
        },
      },
    );
  });
  const saveAnyway = () => {
    if (!duplicate) return;
    save.mutate(
      { ...duplicate.saving, allowDuplicatePhone: true },
      {
        onSuccess: () => {
          setDuplicate(null);
          setOpen(false);
        },
      },
    );
  };
  const dirty = form.formState.isDirty;
  const customDirty =
    Object.keys(customFieldChanges(client, customValues, customFieldDefinitions)).length > 0;
  const close = () => (dirty || customDirty ? setLeaving(true) : setOpen(false));
  const discard = () => {
    form.reset(initial(client));
    resetCustomValues();
    setCustomValueError(undefined);
    setLeaving(false);
    setOpen(false);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          save.reset();
          form.reset(initial(client));
          resetCustomValues();
          setCustomValueError(undefined);
          setLeaving(false);
          setOpen(true);
        }}
      >
        Edit details
      </Button>
      <Modal open={open} title={`Edit ${client.displayName}`} onClose={close}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-5">
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-text">Contact</legend>
            <div className="sm:col-span-2">
              <Input label="Name shown in lists" {...field('displayName')} />
            </div>
            <Input
              label={business ? 'Business email *' : 'Email *'}
              type="email"
              {...field('email')}
            />
            <Input
              label={business ? 'Business phone *' : 'Phone *'}
              type="tel"
              {...field('phone')}
            />
            <Select
              label="Preferred contact"
              {...field('preferredContactMethod')}
              options={[
                { value: '', label: 'Not set' },
                ...ContactMethod.options.map((value) => ({
                  value,
                  label: { EMAIL: 'Email', PHONE: 'Phone call', TEXT: 'Text message' }[value],
                })),
              ]}
            />
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-text">Profile</legend>
            <div className="sm:col-span-2">
              <Link
                href="/clients/custom-fields"
                className="text-sm font-medium text-link underline"
              >
                Manage custom fields
              </Link>
            </div>
            {business ? (
              <>
                <Input label="Business name *" {...field('businessName')} />
                {/* A-NEW1: the advisory plan's entity list, with Other and Specify. */}
                <EntityTypeField
                  value={form.watch('entityType') ?? ''}
                  error={form.formState.errors.entityType?.message}
                  onChange={(v) => form.setValue('entityType', v, { shouldDirty: true })}
                />
                {/* A-X01: the EIN's status apart from the number, which goes only with Has EIN. */}
                <Select
                  label="EIN status"
                  {...field('einStatus')}
                  options={[
                    { value: '', label: 'Not set' },
                    { value: 'HAS_EIN', label: 'Has EIN' },
                    { value: 'NOT_APPLICABLE', label: 'Not Applicable' },
                    { value: 'TO_BE_APPLIED_FOR', label: 'To Be Applied For' },
                  ]}
                />
                <Input
                  label={`New EIN${client.profile.einLast4 ? ` (now ends ${client.profile.einLast4})` : ''}`}
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={!['', 'HAS_EIN'].includes(form.watch('einStatus') ?? '')}
                  {...field('ein')}
                />
                {/* Tax Returns F31/F32: the number on file, Show for the roles that may. */}
                {client.profile.einLast4 && client.taxIdFullViewAllowed ? (
                  <div className="text-sm text-muted sm:col-span-2">
                    EIN on file:{' '}
                    <TaxIdReveal
                      field="ein"
                      masked={`••-•••${client.profile.einLast4}`}
                      allowed
                      reveal={() => api.clients.revealTaxId(client.id, { field: 'ein' })}
                    />
                  </div>
                ) : null}
              </>
            ) : null}
            <Input label="First name" {...field('firstName')} />
            <Input label="Middle name" {...field('middleName')} />
            <Input label="Last name" {...field('lastName')} />
            <Input label="Preferred name" {...field('preferredName')} />
            {business ? null : (
              <>
                <Input label="Date of birth" type="date" {...field('dateOfBirth')} />
                <Input
                  label={`New SSN${client.profile.ssnLast4 ? ` (now ends ${client.profile.ssnLast4})` : ''}`}
                  inputMode="numeric"
                  autoComplete="off"
                  {...field('ssn')}
                />
                {client.profile.ssnLast4 && client.taxIdFullViewAllowed ? (
                  <div className="text-sm text-muted sm:col-span-2">
                    SSN on file:{' '}
                    <TaxIdReveal
                      field="ssn"
                      masked={`•••-••-${client.profile.ssnLast4}`}
                      allowed
                      reveal={() => api.clients.revealTaxId(client.id, { field: 'ssn' })}
                    />
                  </div>
                ) : null}
              </>
            )}
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-2" data-testid="custom-client-fields">
            <legend className="mb-2 text-sm font-semibold text-text">Custom client fields</legend>
            {customFieldsQuery.isLoading ? (
              <p className="text-sm text-muted">Loading custom fields…</p>
            ) : customFieldsQuery.error ? (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(customFieldsQuery.error, CLIENT_ERRORS)}
              </p>
            ) : customFieldDefinitions.filter((definition) => !definition.archivedAt).length ? (
              customFieldDefinitions
                .filter((definition) => !definition.archivedAt)
                .map((definition) =>
                  definition.valueType === 'BOOLEAN' ? (
                    <Select
                      key={definition.key}
                      label={definition.label}
                      value={customValues[definition.key] ?? ''}
                      onChange={(event) => setCustomValue(definition.key, event.target.value)}
                      options={[
                        { value: '', label: 'Not set' },
                        { value: 'true', label: 'Yes' },
                        { value: 'false', label: 'No' },
                      ]}
                    />
                  ) : (
                    <Input
                      key={definition.key}
                      label={definition.label}
                      type={
                        definition.valueType === 'NUMBER'
                          ? 'number'
                          : definition.valueType === 'DATE'
                            ? 'date'
                            : 'text'
                      }
                      value={customValues[definition.key] ?? ''}
                      onChange={(event) => setCustomValue(definition.key, event.target.value)}
                    />
                  ),
                )
            ) : (
              <p className="text-sm text-muted">
                No custom fields yet.{' '}
                <Link href="/clients/custom-fields" className="text-link underline">
                  Create one
                </Link>
              </p>
            )}
            {customValueError ? (
              <p role="alert" className="text-sm text-danger sm:col-span-2">
                {customValueError}
              </p>
            ) : null}
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-text">
              {business ? 'Business address' : 'Home address'}
            </legend>
            <Input label="Street address *" {...field('line1')} />
            <Input label="Apt, suite (optional)" {...field('line2')} />
            <Input
              label="City *"
              {...field('city')}
              // R03: the notice below asks about the city; one message, not two.
              error={cityAsked ? undefined : form.formState.errors.city?.message}
            />
            <Input label="State *" placeholder="GA" {...field('state')} />
            <Input label="ZIP code *" inputMode="numeric" {...field('postalCode')} />
            {zipWarning ? (
              <p
                role="status"
                data-testid="zip-warning"
                className="text-sm text-danger sm:col-span-2"
              >
                {zipWarning}
              </p>
            ) : null}
            <ZipCityNotice
              check={zipCity}
              city={form.watch('city') ?? ''}
              onUse={(listed) => {
                form.setValue('city', listed, { shouldDirty: true });
                form.clearErrors('city');
              }}
              onKeep={() => form.clearErrors('city')}
            />
          </fieldset>
          {business ? (
            <fieldset className="grid gap-4 sm:grid-cols-2" data-testid="responsible-party-fields">
              <legend className="mb-2 text-sm font-semibold text-text">Responsible party</legend>
              <LinkedPartyFill
                clientId={client.id}
                onFill={(found) => {
                  // Only what is still blank: what the firm typed stays.
                  const blank = PARTY_FIELDS.filter((k) => !form.getValues(k).trim());
                  for (const k of blank)
                    form.setValue(k, found[k], {
                      shouldDirty: true,
                      shouldValidate: form.formState.isSubmitted,
                    });
                  return blank.length;
                }}
              />
              <div className="sm:col-span-2">
                <Input label="Full name *" autoComplete="off" {...field('rpName')} />
              </div>
              <Input label="Their email *" type="email" autoComplete="off" {...field('rpEmail')} />
              <Input label="Their phone *" type="tel" autoComplete="off" {...field('rpPhone')} />
            </fieldset>
          ) : null}
          <fieldset className="grid gap-4 sm:grid-cols-2" data-testid="tax-compliance-fields">
            <legend className="mb-2 text-sm font-semibold text-text">Tax &amp; Compliance</legend>
            <Select
              label="Fiscal year end"
              {...field('fiscalYearEndMonth')}
              options={[
                { value: '', label: 'Not set (unknown)' },
                { value: '12', label: 'December 31 (Calendar Year)' },
                { value: '1', label: 'January 31' },
                { value: '2', label: 'February 28/29' },
                { value: '3', label: 'March 31' },
                { value: '4', label: 'April 30' },
                { value: '5', label: 'May 31' },
                { value: '6', label: 'June 30' },
                { value: '7', label: 'July 31' },
                { value: '8', label: 'August 31' },
                { value: '9', label: 'September 30' },
                { value: '10', label: 'October 31' },
                { value: '11', label: 'November 30' },
              ]}
            />
            <Input
              label="Prior year tax liability ($)"
              type="number"
              min="0"
              step="1"
              placeholder="e.g. 5000"
              {...field('priorYearTaxLiability')}
            />
            <Input
              label="Tax year"
              type="number"
              placeholder={String(new Date().getFullYear() - 1)}
              {...field('priorYearTaxYear')}
            />
            <Input
              label="Liability source"
              placeholder="e.g. Form 1120-S line 22c"
              {...field('priorYearTaxLiabilitySource')}
            />
            <Input label="As-of date" type="date" {...field('priorYearTaxLiabilityAsOf')} />
          </fieldset>
          <fieldset className="grid gap-4">
            <legend className="mb-2 text-sm font-semibold text-text">Firm details</legend>
            <Input label="Referral source" {...field('referralSource')} />
            <TextArea label="Additional Information" rows={3} {...field('additionalInfo')} />
          </fieldset>
          {save.error && !duplicateOf(save.error) ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(save.error, CLIENT_ERRORS)}
              {/* Clients Review 3 R20: the draft stays; saving again is safe (the same values). */}{' '}
              Your changes are still here; Save changes tries again.
            </p>
          ) : null}
          {duplicate ? (
            <DuplicatePhoneDialog
              details={duplicate.details}
              confirmLabel="Save Anyway"
              pending={save.isPending}
              onCancel={() => setDuplicate(null)}
              onConfirm={saveAnyway}
            />
          ) : null}
          {leaving ? (
            <div
              role="alertdialog"
              aria-labelledby="edit-client-leaving"
              data-testid="unsaved-changes"
              className="flex flex-col gap-3 rounded-control border border-warning bg-warning-soft p-4"
            >
              <p id="edit-client-leaving" className="text-sm font-semibold text-heading">
                You have unsaved changes. Save them before you close?
              </p>
              <div className="flex flex-wrap justify-end gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  autoFocus
                  onClick={() => setLeaving(false)}
                >
                  Keep Editing
                </Button>
                <Button type="button" variant="secondary" onClick={discard}>
                  Discard Changes
                </Button>
                <Button
                  type="button"
                  disabled={save.isPending}
                  onClick={() => {
                    setLeaving(false);
                    void submit();
                  }}
                >
                  Save Changes
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end gap-3">
              <Button type="button" variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                Save changes
              </Button>
            </div>
          )}
        </form>
      </Modal>
    </>
  );
}

/** The linked person a Business's responsible party comes from: its Responsible party, else Owner. */
function partyLink(links: ClientLink[] | undefined): ClientLink | undefined {
  const people = (links ?? []).filter(
    (l) => l.side === 'LINKED' && l.other.accountType === 'INDIVIDUAL' && !l.other.archived,
  );
  return (
    people.find((l) => l.role === 'RESPONSIBLE_PARTY') ?? people.find((l) => l.role === 'OWNER')
  );
}

/**
 * Clients Review 2 (G9): a Business linked to its responsible party's (or owner's) personal
 * profile fills the Responsible party from that profile, so the firm types only what is missing.
 * Nothing shows without such a link, or when this person can't open that profile.
 */
function LinkedPartyFill({
  clientId,
  onFill,
}: {
  clientId: string;
  /** Fills the blank fields; returns how many it filled. */
  onFill: (found: Record<(typeof PARTY_FIELDS)[number], string>) => number;
}) {
  // The same query as Linked Profiles on Overview.
  const links = useApiQuery(['clients', clientId, 'links'], () => api.clients.links(clientId));
  const link = partyLink(links.data);
  return link ? <PersonFill personId={link.other.id} onFill={onFill} /> : null;
}

function PersonFill({
  personId,
  onFill,
}: {
  personId: string;
  onFill: (found: Record<(typeof PARTY_FIELDS)[number], string>) => number;
}) {
  const person = useClientRecord(personId);
  const [notice, setNotice] = useState('');
  if (!person.data) return null;
  const p = person.data;
  const name =
    [p.profile.firstName, p.profile.lastName].filter((x) => x?.trim()).join(' ') || p.displayName;
  return (
    <div className="flex flex-col items-start gap-1 sm:col-span-2" data-testid="party-fill">
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          const filled = onFill({
            rpName: name,
            rpEmail: p.email ?? '',
            rpPhone: formatPhone(p.phone) ?? '',
          });
          setNotice(
            filled
              ? `Filled from ${p.displayName}'s profile. Check the details before you save.`
              : 'Every field is already filled; nothing was changed.',
          );
        }}
      >
        Fill from {p.displayName}
      </Button>
      <p className="text-xs text-muted" role="status">
        {notice || `Linked profile: fills only the blank fields below from ${p.displayName}.`}
      </p>
    </div>
  );
}

/**
 * Entity type (Business Advisory A-NEW1): the list a business plan offers; Other asks the type, and
 * that text is saved. A type saved before that is outside the list opens as Other with its text.
 */
function EntityTypeField({
  value,
  error,
  onChange,
}: {
  value: string;
  error?: string;
  onChange: (value: string) => void;
}) {
  const [split, setSplit] = useState(() => splitOther(ENTITY_TYPES, value));
  const update = (next: { choice: string; other: string }) => {
    setSplit(next);
    onChange(joinOther(next.choice, next.other));
  };
  return (
    <>
      <Select
        label="Entity type"
        value={split.choice}
        onChange={(e) =>
          update({
            choice: e.target.value,
            other: e.target.value === 'Other' ? split.other : '',
          })
        }
        options={[
          { value: '', label: 'Not set' },
          ...ENTITY_TYPES.map((v) => ({ value: v, label: v })),
        ]}
        {...(error && split.choice !== 'Other' ? { error } : {})}
      />
      {split.choice === 'Other' ? (
        <Input
          label="Specify entity type"
          maxLength={60}
          value={split.other}
          onChange={(e) => update({ choice: 'Other', other: e.target.value })}
          {...(error ? { error } : {})}
        />
      ) : null}
    </>
  );
}
