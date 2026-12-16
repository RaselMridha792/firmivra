'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CreateServicePackageRequest,
  type CatalogServiceRow,
  type PackagePricingRequest,
} from '@firmivra/types';
import { Button, Checkbox, IconButton, Input, Modal, Select, Textarea, Toggle } from '@firmivra/ui';
import { ArrowLeft, Cube, FileText, Gear, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useMemo, useState } from 'react';
import {
  useFieldArray,
  useForm,
  useWatch,
  type FieldPath,
  type FieldPathValue,
} from 'react-hook-form';
import { api } from '../../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { BookingTypeSelect } from '../../../_components/booking-type-select';
import { PACKAGE_SETTING_ID, PackageReadiness } from '../../../_components/package-readiness';
import { CATALOG_ERRORS, money } from '../../../_components/catalog-shared';
import {
  FixFields,
  PriceBreakdown,
  focusFirst,
  type FieldProblem,
} from '../../../_components/package-discount';
import {
  DISCOUNT_PROBLEM_TEXT,
  DISCOUNT_REFUSED,
  FIELD_ID,
  FIELD_TEXT,
  PRICE_FROM_DISCOUNT,
  PRICE_INCLUDES_DISCOUNT,
  discountFieldError,
} from '../../../_components/package-discount-rules';
import { QuoteRequiredNote, selectedTotal } from '../../../_components/package-parts';
import {
  PackageIcon,
  PackagePreview,
  Panel,
  SelectedServices,
  ServicePicker,
} from './package-parts';

const SETTINGS = [
  ['visibleToClients', 'Visible to Clients'],
  ['allowClientAddOns', 'Allow Client to Add Optional Add-Ons'],
  ['displayOnWebsite', 'Display on Website/Portal'],
] as const;

type Values = CreateServicePackageRequest;
type AddOn = NonNullable<Values['addOns']>[number];
const blankAddon: AddOn = { name: '', description: '', priceCents: 0, offered: true };
export function PackageBuilder() {
  const router = useRouter();
  const categories = useApiQuery(['services-pricing', 'categories'], () =>
    api.servicesPricing.categories(),
  );
  const form = useForm<Values, unknown, ReturnType<typeof CreateServicePackageRequest.parse>>({
    resolver: zodResolver(CreateServicePackageRequest),
    defaultValues: {
      name: '',
      categoryId: '',
      shortDescription: '',
      icon: 'briefcase',
      services: [],
      packagePriceCents: null,
      discountType: 'NONE',
      discountValue: null,
      addOns: [],
      visibleToClients: true,
      allowClientAddOns: true,
      displayOnWebsite: true,
      appointmentTypeId: null,
      internalNotes: '',
      activate: false,
    },
  });
  const {
    register,
    control,
    setValue,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = form;
  const value = useWatch({ control }) as Values;
  const addonFields = useFieldArray({ control, name: 'addOns' });
  const [knownServices, setKnownServices] = useState<Record<string, CatalogServiceRow>>({});
  const [picker, setPicker] = useState(false);
  const [active, setActive] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [addon, setAddon] = useState<{ index: number | null; value: AddOn } | null>(null);
  const [addonError, setAddonError] = useState('');
  const [checked, setChecked] = useState(false);
  const [refused, setRefused] = useState(false);
  const put = <K extends FieldPath<Values>>(key: K, next: FieldPathValue<Values, K>) =>
    setValue(key, next, { shouldDirty: true, shouldValidate: true });
  const pricingInput = useMemo<PackagePricingRequest>(
    () => ({
      services: (value.services ?? []).map((s) => ({
        serviceId: s.serviceId,
        included: s.included ?? true,
      })),
      packagePriceCents: value.packagePriceCents ?? null,
      discountType: value.discountType ?? 'NONE',
      discountValue: value.discountValue ?? null,
    }),
    [value.services, value.packagePriceCents, value.discountType, value.discountValue],
  );
  const deferredPricing = useDeferredValue(pricingInput);
  const pricing = useApiQuery(['services-pricing', 'package-pricing', deferredPricing], () =>
    api.servicesPricing.packagePricing(deferredPricing),
  );
  const totals = pricing.isError ? undefined : pricing.data;
  // R2: the discount's own error beside it, and a summary of every field to fix before a save.
  const discountType = value.discountType ?? 'NONE';
  const discountRaw = value.discountValue == null ? '' : String(value.discountValue / 100);
  const discountError =
    discountFieldError(discountType, discountRaw, totals?.totalSelectedCents ?? null) ??
    (totals?.discountProblem ? DISCOUNT_PROBLEM_TEXT[totals.discountProblem] : null) ??
    (refused ? DISCOUNT_REFUSED : null);
  const showDiscountError =
    !!discountError && (checked || (value.discountValue ?? 0) !== 0 || refused);
  const problems: FieldProblem[] = [
    ...(value.name?.trim() ? [] : [{ id: FIELD_ID.name, message: FIELD_TEXT.name }]),
    ...(value.categoryId ? [] : [{ id: FIELD_ID.categoryId, message: FIELD_TEXT.categoryId }]),
    ...(value.shortDescription?.trim()
      ? []
      : [{ id: FIELD_ID.shortDescription, message: FIELD_TEXT.shortDescription }]),
    ...(discountError ? [{ id: FIELD_ID.discountValue, message: discountError }] : []),
  ];
  // Q1 (decided Nov 19): a typed price wins; a discount works out the price only without one.
  const priceTyped = discountType === 'NONE' && value.packagePriceCents != null;
  const rows = (value.services ?? []).flatMap((item) => {
    const row = knownServices[item.serviceId];
    return row ? [{ row, included: item.included ?? true }] : [];
  });
  const addOns = value.addOns ?? [];
  const allOffered = addOns.length > 0 && addOns.every((a) => !!a.offered);
  const save = useApiMutation((body: Values) => api.servicesPricing.createPackage(body), {
    invalidate: ['services-pricing'],
  });
  const submit = (activate: boolean) => {
    setChecked(true);
    if (problems.length) {
      // The form's own checks still mark each field (aria-invalid, its message) beside the summary.
      void form.trigger();
      focusFirst(problems);
      return;
    }
    setValue('activate', activate);
    void handleSubmit((body) =>
      save.mutate(
        { ...body, packagePriceCents: discountType === 'NONE' ? body.packagePriceCents : null },
        {
          onSuccess: () => {
            reset(body);
            router.push('/services-pricing/packages');
          },
          onError: (e) => {
            if (errorCode(e) !== 'INVALID_DISCOUNT') return;
            setRefused(true);
            document.getElementById(FIELD_ID.discountValue)?.focus();
          },
        },
      ),
    )();
  };
  const back = () => (isDirty ? setCancel(true) : router.push('/services-pricing/packages'));
  const saveAddon = () => {
    if (!addon) return;
    const validation = CreateServicePackageRequest.shape.addOns.safeParse([addon.value]);
    if (!validation.success) {
      setAddonError(validation.error.issues.map((i) => i.message).join('. '));
      return;
    }
    if (addon.index === null) addonFields.append(addon.value);
    else addonFields.update(addon.index, addon.value);
    setAddon(null);
  };
  return (
    <div className="min-w-0 space-y-4" data-testid="package-builder-page">
      <header className="space-y-4">
        <nav aria-label="Breadcrumb" className="text-sm text-action">
          <Link href="/services-pricing">Services &amp; Pricing</Link>
          <span className="mx-2 text-muted">›</span>
          <Link href="/services-pricing/packages">Package Builder</Link>
          <span className="mx-2 text-muted">›</span>
          <span className="text-heading">Create Package</span>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="flex size-16 shrink-0 items-center justify-center rounded-lg bg-action text-on-action">
              <Cube weight="fill" className="size-9" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-3xl font-bold text-heading sm:text-4xl">
                Create Package
              </h1>
              <p className="mt-1 text-muted">
                Combine services, set a package price, and offer optional add-ons.
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={back}>
            <ArrowLeft aria-hidden weight="bold" className="size-4" />
            Back to Packages
          </Button>
        </div>
      </header>
      <form
        className="grid min-w-0 items-start gap-3 xl:grid-cols-3"
        data-testid="package-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit(active);
        }}
      >
        <div className="min-w-0 space-y-3 xl:col-span-2">
          <Panel title="Package Information" marker={1}>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="min-w-0 space-y-3 md:col-span-2">
                <Input
                  id={FIELD_ID.name}
                  label="Package Name *"
                  {...register('name')}
                  error={checked && !value.name?.trim() ? FIELD_TEXT.name : errors.name?.message}
                  data-testid="package-name"
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select
                    id={FIELD_ID.categoryId}
                    label="Package Category *"
                    {...register('categoryId')}
                    options={[
                      { value: '', label: 'Select category' },
                      ...(categories.data ?? [])
                        .filter((c) => c.status === 'ACTIVE')
                        .map((c) => ({ value: c.id, label: c.name })),
                    ]}
                    error={
                      errors.categoryId || (checked && !value.categoryId)
                        ? FIELD_TEXT.categoryId
                        : undefined
                    }
                    data-testid="package-category"
                  />
                  <div>
                    <Textarea
                      id={FIELD_ID.shortDescription}
                      label="Short Description *"
                      maxLength={200}
                      rows={3}
                      {...register('shortDescription')}
                      error={
                        checked && !value.shortDescription?.trim()
                          ? FIELD_TEXT.shortDescription
                          : errors.shortDescription?.message
                      }
                    />
                    <p className="text-right text-xs text-muted">
                      {value.shortDescription?.length ?? 0}/200
                    </p>
                  </div>
                </div>
              </div>
              <div className="space-y-3">
                <p className="text-sm font-medium">Status</p>
                <div className="flex items-center gap-2">
                  <Toggle label="Active package" checked={active} onChange={setActive} />
                  <span className="text-sm">{active ? 'Active' : 'Draft'}</span>
                </div>
                <PackageIcon value={value.icon} onChange={(next) => put('icon', next)} />
              </div>
            </div>
            {categories.isError ? (
              <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <span>Categories are unavailable right now.</span>
                <Button variant="ghost" onClick={() => void categories.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null}
          </Panel>
          <Panel
            title="Select Services to Include"
            marker={2}
            action={
              <Button variant="outline" onClick={() => setPicker(true)}>
                <Plus aria-hidden weight="bold" className="size-4" />
                Add Service
              </Button>
            }
          >
            <SelectedServices
              rows={rows}
              onRemove={(id) =>
                put(
                  'services',
                  (value.services ?? []).filter((s) => s.serviceId !== id),
                )
              }
              onToggle={(id, included) =>
                put(
                  'services',
                  (value.services ?? []).map((s) => (s.serviceId === id ? { ...s, included } : s)),
                )
              }
              onToggleAll={(included) =>
                put(
                  'services',
                  (value.services ?? []).map((s) => ({ ...s, included })),
                )
              }
            />
          </Panel>
          <Panel title="Package Pricing" marker={3}>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <p className="text-sm font-medium">Total of Selected Services</p>
                <p
                  className="mt-2 rounded-control bg-disabled px-3 py-2 text-xl font-bold text-heading"
                  data-testid="package-total"
                >
                  {selectedTotal(totals)}
                </p>
                <p className="mt-1 text-xs text-muted">Based on current individual prices.</p>
              </div>
              {discountType === 'NONE' ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <p aria-hidden className="text-sm font-medium text-text">
                    Package Price *
                  </p>
                  <div className="flex items-start gap-2">
                    <span className="py-2 text-muted">$</span>
                    <div className="min-w-0 grow">
                      <Input
                        label="Package Price *"
                        hideLabel
                        type="number"
                        min={0}
                        step="0.01"
                        value={value.packagePriceCents == null ? '' : value.packagePriceCents / 100}
                        onChange={(e) =>
                          put(
                            'packagePriceCents',
                            e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
                          )
                        }
                        error={errors.packagePriceCents?.message}
                        data-testid="package-price"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-medium text-text">Package Price</p>
                  <p
                    className="rounded-control bg-disabled px-3 py-2 text-base text-heading"
                    data-testid="package-price-worked"
                  >
                    {money(totals?.packagePriceCents)}
                  </p>
                  <p className="text-xs text-muted">{PRICE_FROM_DISCOUNT}</p>
                </div>
              )}
              <div className="min-w-0 space-y-2">
                <div className="grid grid-cols-2 items-end gap-2">
                  <Select
                    label="Discount (Optional)"
                    value={discountType}
                    // Q1: a typed price wins: the discount is off while a price is entered.
                    disabled={priceTyped}
                    options={[
                      { value: 'NONE', label: 'None' },
                      { value: 'PERCENTAGE', label: 'Percentage' },
                      { value: 'FIXED', label: 'Fixed Amount' },
                    ]}
                    onChange={(e) => {
                      setRefused(false);
                      put('discountType', e.target.value as Values['discountType']);
                      put('discountValue', e.target.value === 'NONE' ? null : 0);
                      if (e.target.value !== 'NONE') put('packagePriceCents', null);
                    }}
                  />
                  <div className="flex min-w-0 items-center gap-2">
                    {discountType === 'FIXED' ? <span className="text-muted">$</span> : null}
                    <div className="min-w-0 grow">
                      <Input
                        id={FIELD_ID.discountValue}
                        label={
                          discountType === 'PERCENTAGE'
                            ? 'Discount percentage'
                            : discountType === 'FIXED'
                              ? 'Discount amount'
                              : 'Discount value'
                        }
                        hideLabel
                        type="number"
                        min={0}
                        max={discountType === 'PERCENTAGE' ? 100 : undefined}
                        step="0.01"
                        disabled={discountType === 'NONE'}
                        value={value.discountValue == null ? '' : value.discountValue / 100}
                        error={showDiscountError ? (discountError ?? undefined) : undefined}
                        data-testid="package-discount-value"
                        onChange={(e) => {
                          setRefused(false);
                          put(
                            'discountValue',
                            e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
                          );
                        }}
                      />
                    </div>
                    {discountType === 'FIXED' ? null : <span className="text-muted">%</span>}
                  </div>
                </div>
                {priceTyped ? (
                  <p className="text-xs text-muted" data-testid="discount-off-note">
                    {PRICE_INCLUDES_DISCOUNT}
                  </p>
                ) : null}
                <p
                  className="rounded-control bg-success-soft px-3 py-2 text-center text-sm text-success"
                  data-testid="package-savings"
                >
                  Client Savings: {money(totals?.savingsCents)}
                  {totals?.savingsPercent != null ? ` (${totals.savingsPercent}%)` : ''}
                </p>
              </div>
            </div>
            {totals?.quoteRequired ? (
              <QuoteRequiredNote />
            ) : totals?.variablePrice ? (
              <p role="status" className="text-sm text-warning">
                Variable-price services are included. Savings are an estimate, not guaranteed.
              </p>
            ) : null}
            {pricing.isError ? (
              <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <span>Totals are unavailable right now.</span>
                <Button variant="ghost" onClick={() => void pricing.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null}
            <PriceBreakdown
              pricing={(value.services ?? []).length ? totals : null}
              addOnCount={addOns.filter((a) => a.offered && a.name.trim()).length}
            />
          </Panel>
          <Panel
            title="Optional Add-Ons (Client Can Choose)"
            marker={4}
            action={
              <Button
                variant="outline"
                disabled={addonFields.fields.length >= 30}
                onClick={() => {
                  setAddonError('');
                  setAddon({ index: null, value: { ...blankAddon } });
                }}
              >
                <Plus aria-hidden weight="bold" className="size-4" />
                Add Add-On
              </Button>
            }
          >
            <div className="hidden grid-cols-12 items-center gap-2 border-b border-divider pb-2 text-xs font-semibold text-heading md:grid">
              <span className="col-span-4 flex items-center gap-1">
                <Checkbox
                  label=""
                  aria-label="Offer every add-on"
                  checked={allOffered}
                  disabled={!addonFields.fields.length}
                  onChange={(e) =>
                    addonFields.fields.forEach((_, i) =>
                      put(`addOns.${i}.offered`, e.target.checked),
                    )
                  }
                />
                Add-On Name
              </span>
              <span className="col-span-4">Description</span>
              <span className="col-span-2">Price</span>
              <span className="col-span-2">Actions</span>
            </div>
            {addonFields.fields.length ? (
              addonFields.fields.map((field, i) => {
                const item = value.addOns?.[i];
                return (
                  <div
                    key={field.id}
                    className="grid min-w-0 gap-2 border-b border-divider pb-2 text-sm md:grid-cols-12 md:items-center"
                    data-testid="package-addon-row"
                  >
                    <div className="flex min-w-0 items-center gap-1 md:col-span-4">
                      <Checkbox
                        label=""
                        aria-label={`Offer ${item?.name ?? 'add-on'}`}
                        checked={!!item?.offered}
                        onChange={(e) => put(`addOns.${i}.offered`, e.target.checked)}
                      />
                      <span className="break-words">{item?.name}</span>
                    </div>
                    <p className="break-words text-muted md:col-span-4">{item?.description}</p>
                    <span className="md:col-span-2">{money(item?.priceCents)}</span>
                    <div className="flex gap-2 md:col-span-2">
                      <IconButton
                        icon={PencilSimple}
                        tone="action"
                        label={`Edit add-on ${i + 1}`}
                        onClick={() => {
                          setAddonError('');
                          if (item) setAddon({ index: i, value: item });
                        }}
                      />
                      <IconButton
                        icon={Trash}
                        tone="danger"
                        label={`Remove add-on ${i + 1}`}
                        onClick={() => addonFields.remove(i)}
                      />
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="py-3 text-sm text-muted">No optional add-ons added.</p>
            )}
          </Panel>
        </div>
        <aside className="min-w-0 space-y-3">
          <PackagePreview
            value={{
              ...value,
              packagePriceCents: totals?.packagePriceCents ?? value.packagePriceCents,
            }}
            selected={rows.filter((s) => s.included).map((s) => s.row)}
          />
          <Panel
            title="Internal Notes (Not Visible to Clients)"
            marker={<FileText weight="fill" className="size-4" />}
          >
            <Textarea
              label="Internal Notes"
              rows={4}
              maxLength={500}
              {...register('internalNotes')}
              error={errors.internalNotes?.message}
              data-testid="package-internal-notes"
            />
            <p className="text-right text-xs text-muted">{value.internalNotes?.length ?? 0}/500</p>
          </Panel>
          <Panel title="Package Settings" marker={<Gear weight="fill" className="size-4" />}>
            {SETTINGS.map(([key, label]) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 border-b border-divider pb-2 text-sm last:border-0 last:pb-0"
              >
                <span>{label}</span>
                <span className="flex shrink-0 items-center gap-2">
                  <Toggle
                    id={key === 'allowClientAddOns' ? undefined : PACKAGE_SETTING_ID[key]}
                    label={label}
                    checked={!!value[key]}
                    onChange={(next) => put(key, next)}
                  />
                  <span className="w-6">{value[key] ? 'Yes' : 'No'}</span>
                </span>
              </div>
            ))}
            <BookingTypeSelect
              value={value.appointmentTypeId ?? ''}
              onChange={(typeId) => put('appointmentTypeId', typeId || null)}
            />
          </Panel>
          {/* R8, R11: what it still needs to be activated and seen, and where to set it up. */}
          <PackageReadiness
            input={{
              name: value.name ?? '',
              categoryId: value.categoryId ?? '',
              description: value.shortDescription ?? '',
              // The picker offers active services only.
              services: (value.services ?? []).map((s) => ({ included: s.included ?? true })),
              priced: (totals?.packagePriceCents ?? value.packagePriceCents ?? null) !== null,
              discountError,
              status: null,
              visibleToClients: !!value.visibleToClients,
              displayOnWebsite: !!value.displayOnWebsite,
              bookingTypeId: value.appointmentTypeId ?? '',
            }}
          />
          {save.error && errorCode(save.error) !== 'INVALID_DISCOUNT' ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(save.error, CATALOG_ERRORS)}
            </p>
          ) : null}
          {checked && problems.length ? (
            <FixFields problems={problems} />
          ) : Object.keys(errors).length ? (
            <p role="alert" className="text-sm text-danger">
              Check the highlighted fields before saving.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" className="grow" onClick={back}>
              Cancel
            </Button>
            <Button
              variant="outline"
              className="grow"
              disabled={save.isPending}
              onClick={() => submit(false)}
              data-testid="package-save-draft"
            >
              Save as Draft
            </Button>
            <Button
              className="grow"
              disabled={save.isPending}
              onClick={() => submit(true)}
              data-testid="package-save-activate"
            >
              {save.isPending ? 'Saving…' : 'Save & Activate'}
            </Button>
          </div>
        </aside>
      </form>
      {picker ? (
        <ServicePicker
          open
          onClose={() => setPicker(false)}
          selected={(value.services ?? []).map((s) => s.serviceId)}
          categories={categories.data ?? []}
          onAdd={(row) => {
            if (value.services?.some((s) => s.serviceId === row.id)) return;
            setKnownServices((current) => ({ ...current, [row.id]: row }));
            put('services', [...(value.services ?? []), { serviceId: row.id, included: true }]);
          }}
        />
      ) : null}
      <Modal
        open={cancel}
        title="Unsaved package changes"
        onClose={() => setCancel(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancel(false)}>
              Keep Editing
            </Button>
            <Button variant="secondary" onClick={() => router.push('/services-pricing/packages')}>
              Discard
            </Button>
            <Button
              onClick={() => {
                setCancel(false);
                submit(false);
              }}
            >
              Save Draft
            </Button>
          </>
        }
      >
        <p>Save this package as a draft or discard your changes.</p>
      </Modal>
      <Modal
        open={addon !== null}
        title={addon?.index == null ? 'Add package add-on' : 'Edit package add-on'}
        onClose={() => setAddon(null)}
        footer={<Button onClick={saveAddon}>Save Add-On</Button>}
      >
        {addon ? (
          <div className="space-y-3">
            <Input
              label="Add-On Name *"
              maxLength={120}
              value={addon.value.name}
              onChange={(e) =>
                setAddon({ ...addon, value: { ...addon.value, name: e.target.value } })
              }
            />
            <Textarea
              label="Add-On Description"
              value={addon.value.description ?? ''}
              maxLength={300}
              onChange={(e) =>
                setAddon({ ...addon, value: { ...addon.value, description: e.target.value } })
              }
            />
            <Input
              label="Add-On Price"
              type="number"
              min={0}
              step="0.01"
              value={addon.value.priceCents / 100}
              onChange={(e) =>
                setAddon({
                  ...addon,
                  value: { ...addon.value, priceCents: Math.round(Number(e.target.value) * 100) },
                })
              }
            />
            {addonError ? (
              <p role="alert" className="text-sm text-danger">
                {addonError}
              </p>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
