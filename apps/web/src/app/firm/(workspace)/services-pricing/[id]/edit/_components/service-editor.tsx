'use client';

import { ServiceAddOns } from './service-addons';
import { zodResolver } from '@hookform/resolvers/zod';
import { ApiRequestError, CreateCatalogServiceRequest, type CatalogService } from '@firmivra/types';
import {
  Button,
  IconButton,
  Input,
  Modal,
  RichTextEditor,
  Select,
  Textarea,
  Toggle,
} from '@firmivra/ui';
import { Gear, Plus, Trash, ArrowUp, ArrowDown } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import {
  useFieldArray,
  useForm,
  useWatch,
  type FieldPath,
  type FieldPathValue,
} from 'react-hook-form';
import { PageState } from '../../../../../../../components/page-state';
import { api } from '../../../../../../../lib/api';
import { errorCode, errorMessage } from '../../../../../../../lib/errors';
import { activationGap, CATALOG_ERRORS, recurringPrice } from '../../../_components/catalog-shared';
import { InvoiceEntitySelect } from '../../../_components/invoice-entity-select';
import { lineCents, serviceTotalCents } from '../../../_components/service-total';
import { useFirstError } from '../../../_components/use-first-error';
import { useApiMutation, useApiQuery } from '../../../../../../../lib/query';
import { useListReturn } from '../../../_components/list-return';
import { ServiceAgreementSection } from '../../../_components/service-agreement';
import { ServiceReadiness } from '../../../_components/service-readiness';
import { CatalogHeader, ClientPreview, IconPicker, money, Panel, TextList } from './service-parts';

type Values = CreateCatalogServiceRequest;
const defaults: Values = {
  name: '',
  entityId: null,
  categoryId: '',
  shortDescription: '',
  pricingType: 'FIXED',
  basePriceCents: 0,
  billingFrequency: 'ONE_TIME',
  icon: 'user',
  activate: false,
  taxable: false,
  requireClientApproval: false,
  // Appointments Review 4 (R10): clients sign the agreements that apply, unless turned off.
  agreementOff: false,
  fullDescription: '',
  included: [],
  notIncluded: [],
  lineItems: [],
  lineItemsMode: 'INCLUDED',
  addOns: [],
  internalNotes: '',
};
const priceOptions = [
  { value: 'FIXED', label: 'Fixed Price' },
  { value: 'STARTING_AT', label: 'Starting At' },
  { value: 'HOURLY', label: 'Hourly' },
  { value: 'CUSTOM_QUOTE', label: 'Custom Quote' },
  { value: 'RECURRING', label: 'Recurring' },
];
const frequencies = [
  { value: 'ONE_TIME', label: 'One-Time' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'BIWEEKLY', label: 'Biweekly' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'QUARTERLY', label: 'Quarterly' },
  { value: 'SEMIANNUAL', label: 'Semiannual' },
  { value: 'ANNUAL', label: 'Annual' },
];

export function ServiceEditor({
  initial,
  onSaved,
  disabled = false,
  notice,
}: {
  initial?: CatalogService;
  onSaved: (values: Values) => Promise<CatalogService>;
  disabled?: boolean;
  /** Loading, not-found or error state of the service, shown under the page header. */
  notice?: ReactNode;
}) {
  const router = useRouter();
  const { back } = useListReturn();
  const categories = useApiQuery(['services-pricing', 'categories'], () =>
    api.servicesPricing.categories(),
  );
  const form = useForm<Values, unknown, ReturnType<typeof CreateCatalogServiceRequest.parse>>({
    resolver: zodResolver(CreateCatalogServiceRequest),
    defaultValues: defaults,
    shouldFocusError: false,
  });
  const {
    register,
    control,
    setValue,
    reset,
    handleSubmit,
    formState: { errors, isDirty, submitCount },
  } = form;
  const { formRef, showFirstError } = useFirstError(submitCount);
  const value = useWatch({ control }) as Values;
  const lines = useFieldArray({ control, name: 'lineItems' });
  const [cancel, setCancel] = useState(false);
  const [removeLine, setRemoveLine] = useState<number | null>(null);
  const [activeOverride, setActiveOverride] = useState<boolean | null>(null);
  const active = activeOverride ?? initial?.status === 'ACTIVE';
  useEffect(() => {
    if (initial)
      reset({
        ...defaults,
        name: initial.name,
        entityId: initial.entityId,
        categoryId: initial.category?.id ?? '',
        shortDescription: initial.shortDescription ?? '',
        pricingType: initial.price.type,
        basePriceCents: initial.basePriceCents,
        billingFrequency: initial.billingFrequency,
        icon: initial.icon,
        taxable: initial.taxable,
        requireClientApproval: initial.requireClientApproval,
        agreementOff: initial.agreementOff,
        fullDescription: initial.fullDescription ?? '',
        included: initial.included,
        notIncluded: initial.notIncluded,
        lineItems: initial.lineItems.map(({ id, name, description, quantity, rateCents }) => ({
          id,
          name,
          description,
          quantity,
          rateCents,
        })),
        lineItemsMode: initial.lineItemsMode,
        addOns: initial.addOns,
        internalNotes: initial.internalNotes ?? '',
      });
  }, [initial, reset]);
  const save = useApiMutation((body: Values) => onSaved(body), {
    invalidate: ['services-pricing'],
  });
  // R12: a price change on a service that packages include is confirmed first, with what changes.
  const usage = useApiQuery(['services-pricing', 'usage', initial?.id ?? 'new'], async () =>
    initial ? api.servicesPricing.usage(initial.id) : null,
  );
  const [priceAsk, setPriceAsk] = useState<boolean | null>(null);
  const linked = (usage.data?.packages ?? []).filter((p) => p.status !== 'ARCHIVED');
  const priceChanged =
    !!initial &&
    (value.pricingType !== initial.price.type ||
      serviceTotalCents(value) !== initial.price.amountCents);
  const submit = (activate: boolean, confirmed = false) => {
    if (priceChanged && linked.length > 0 && !confirmed) {
      setPriceAsk(activate);
      return;
    }
    setPriceAsk(null);
    setValue('activate', activate);
    void handleSubmit((body) =>
      save.mutate(body, {
        onSuccess: () => {
          reset(body);
          router.push(back);
        },
        onError: (error) => {
          const code = errorCode(error);
          if (code === 'DUPLICATE_NAME') {
            form.setError('name', {
              message:
                'Another service or package already uses this name, possibly a draft (see Drafts). Choose another name.',
            });
          } else if (code === 'ACTIVATION_INCOMPLETE') {
            const gap = activationGap(body);
            if (gap) form.setError(gap.field, { message: gap.message });
          } else if (code === 'CATEGORY_INACTIVE') {
            form.setError('categoryId', {
              message: 'That category is inactive. Choose an active one.',
            });
          } else if (error instanceof ApiRequestError && error.details?.length) {
            for (const detail of error.details) {
              const field = detail.path.split('.')[0] as FieldPath<Values>;
              if (field in body) form.setError(field, { message: detail.message });
            }
          }
          showFirstError();
        },
      }),
    )();
  };
  const put = <K extends FieldPath<Values>>(key: K, next: FieldPathValue<Values, K>) =>
    setValue(key, next, { shouldDirty: true, shouldValidate: true });
  const categoryOptions = [
    { value: '', label: 'Select category' },
    ...(categories.data ?? [])
      .filter((c) => c.status === 'ACTIVE' || c.id === initial?.category?.id)
      .map((c) => ({ value: c.id, label: c.name })),
  ];
  // The total as the API works it out, shown while editing: ADDITIVE line items add to the base
  // price (S6).
  const currency = money(serviceTotalCents(value));
  const previewPrice =
    value.pricingType === 'CUSTOM_QUOTE'
      ? 'Quote required'
      : value.pricingType === 'HOURLY'
        ? `${currency}/hour`
        : value.pricingType === 'STARTING_AT'
          ? `Starting at ${currency}`
          : value.pricingType === 'RECURRING'
            ? recurringPrice(currency, value.billingFrequency)
            : currency;
  return (
    <div className="min-w-0 space-y-4" data-testid="service-editor">
      <CatalogHeader edit onBack={() => (isDirty ? setCancel(true) : router.push(back))} />
      {notice}
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) submit(active);
        }}
        className="grid min-w-0 grid-cols-1 items-start gap-3 xl:grid-cols-3"
        data-testid="service-form"
      >
        <fieldset disabled={disabled} className="min-w-0 border-0 p-0 xl:col-span-2">
          <div className="min-w-0 space-y-3">
            <Panel title="Basic Information" marker={1}>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="min-w-0 space-y-3 md:col-span-2">
                  <Input
                    label="Service Name *"
                    {...register('name')}
                    error={errors.name?.message}
                    data-testid="service-name"
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Select
                      label="Service Category *"
                      options={categoryOptions}
                      // R7: controlled, so a saved category shows even when the categories
                      // arrive after the service (an uncontrolled select stayed blank).
                      name="categoryId"
                      value={value.categoryId ?? ''}
                      onChange={(event) => put('categoryId', event.target.value)}
                      error={errors.categoryId?.message}
                      data-testid="service-category"
                    />
                    {categories.data && !categories.data.some((c) => c.status === 'ACTIVE') ? (
                      <p data-testid="no-categories" className="text-sm text-muted sm:col-span-2">
                        No active categories yet, so the list is empty.{' '}
                        <Link
                          href="/services-pricing/categories"
                          className="font-medium text-link hover:underline"
                        >
                          Add New Category
                        </Link>
                      </p>
                    ) : null}
                    <div>
                      <Textarea
                        label="Short Description *"
                        rows={3}
                        maxLength={300}
                        {...register('shortDescription')}
                        error={errors.shortDescription?.message}
                      />
                      <p className="text-right text-xs text-muted">
                        {value.shortDescription?.length ?? 0}/300
                      </p>
                    </div>
                  </div>
                  <InvoiceEntitySelect
                    value={value.entityId}
                    initialId={initial?.entityId}
                    onChange={(entityId) => put('entityId', entityId)}
                    error={errors.entityId?.message}
                  />
                </div>
                <div className="space-y-3">
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-text">Status</p>
                    <div className="flex items-center gap-2">
                      <Toggle
                        label="Active service"
                        checked={active}
                        onChange={setActiveOverride}
                      />
                      <span
                        className={`text-sm ${active && !disabled ? 'text-success' : 'text-muted'}`}
                      >
                        {disabled
                          ? 'Unavailable'
                          : active
                            ? 'Active'
                            : initial?.status === 'INACTIVE'
                              ? 'Inactive'
                              : 'Draft'}
                      </span>
                    </div>
                  </div>
                  <IconPicker value={value.icon} onChange={(next) => put('icon', next)} />
                </div>
              </div>
              {/* Only once the service is here; otherwise the notice above says it once. */}
              {!disabled && (!categories.data?.length || categories.isError) ? (
                <PageState
                  query={categories}
                  empty="No categories available. A category is needed before saving."
                >
                  {() => null}
                </PageState>
              ) : null}
            </Panel>
            <Panel title="Pricing & Billing" marker={2}>
              <div className="grid gap-3 sm:grid-cols-3">
                <Select
                  label="Pricing Type *"
                  options={priceOptions}
                  {...register('pricingType')}
                />
                {value.pricingType !== 'CUSTOM_QUOTE' ? (
                  <Input
                    label="Base Price *"
                    type="number"
                    min={0}
                    step="0.01"
                    value={disabled ? '' : (value.basePriceCents ?? 0) / 100}
                    onChange={(e) =>
                      put(
                        'basePriceCents',
                        e.target.value === '' ? null : Math.round(Number(e.target.value) * 100),
                      )
                    }
                    error={errors.basePriceCents?.message}
                    data-testid="service-price"
                  />
                ) : (
                  <p className="self-center text-sm text-muted">Quote required before billing.</p>
                )}
                <Select
                  label="Billing Frequency"
                  options={
                    value.pricingType === 'RECURRING'
                      ? frequencies.filter((f) => f.value !== 'ONE_TIME')
                      : frequencies
                  }
                  disabled={value.pricingType !== 'RECURRING'}
                  value={value.billingFrequency ?? 'ONE_TIME'}
                  onChange={(e) =>
                    put('billingFrequency', e.target.value as Values['billingFrequency'])
                  }
                  error={errors.billingFrequency?.message}
                />
              </div>
              <div className="flex flex-wrap gap-6">
                <label className="flex items-center gap-2 text-sm">
                  <Toggle
                    label="Taxable Service"
                    checked={!!value.taxable}
                    onChange={(next) => put('taxable', next)}
                  />
                  Taxable Service
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Toggle
                    label="Require Client Approval"
                    checked={!!value.requireClientApproval}
                    onChange={(next) => put('requireClientApproval', next)}
                  />
                  Require Client Approval
                  <span className="text-xs text-muted">Not active yet</span>
                </label>
              </div>
            </Panel>
            <Panel title="Service Details" marker={3}>
              <div className="grid gap-4 lg:grid-cols-5">
                <div className="min-w-0 lg:col-span-3">
                  <RichTextEditor
                    disabled={disabled}
                    label="Full Description (Client-Facing)"
                    value={value.fullDescription ?? ''}
                    onChange={(next) => put('fullDescription', next)}
                    maxLength={1000}
                  />
                  {errors.fullDescription ? (
                    <p className="text-sm text-danger">{errors.fullDescription.message}</p>
                  ) : null}
                </div>
                <div className="min-w-0 space-y-4 lg:col-span-2">
                  <TextList
                    label="What's Included"
                    items={value.included ?? []}
                    onChange={(next) => put('included', next)}
                  />
                  <TextList
                    label="Not Included"
                    items={value.notIncluded ?? []}
                    onChange={(next) => put('notIncluded', next)}
                  />
                </div>
              </div>
            </Panel>
            <Panel title="Service Line Items (Optional)" marker={4}>
              <Select
                label="Line item pricing"
                value={value.lineItemsMode ?? 'INCLUDED'}
                options={[
                  { value: 'INCLUDED', label: 'Included within base price' },
                  { value: 'ADDITIVE', label: 'Add line item charges' },
                ]}
                onChange={(e) => put('lineItemsMode', e.target.value as Values['lineItemsMode'])}
              />
              <div className="hidden grid-cols-12 gap-2 border-b border-divider pb-2 text-xs font-semibold text-heading lg:grid">
                <span>#</span>
                <span className="col-span-3">
                  Item Name <span className="text-danger">*</span>
                </span>
                <span className="col-span-2">Description</span>
                <span>Quantity</span>
                <span className="col-span-2">Price</span>
                <span>Total</span>
                <span className="col-span-2 text-center">Actions</span>
              </div>
              {lines.fields.length ? (
                lines.fields.map((line, i) => (
                  <div
                    key={line.id}
                    className="grid min-w-0 gap-2 border-b border-divider py-2 sm:grid-cols-2 lg:grid-cols-12 lg:items-center lg:[&_label]:sr-only"
                    data-testid="service-line"
                  >
                    <span className="hidden text-sm text-text lg:block">{i + 1}</span>
                    <div className="min-w-0 lg:col-span-3">
                      <Input
                        label={`Item Name ${i + 1} *`}
                        {...register(`lineItems.${i}.name`)}
                        error={errors.lineItems?.[i]?.name?.message}
                      />
                    </div>
                    <div className="min-w-0 lg:col-span-2">
                      <Input
                        label={`Description ${i + 1}`}
                        {...register(`lineItems.${i}.description`)}
                      />
                    </div>
                    <Input
                      label={`Quantity ${i + 1}`}
                      type="number"
                      min="0.01"
                      step="0.01"
                      {...register(`lineItems.${i}.quantity`, { valueAsNumber: true })}
                      error={errors.lineItems?.[i]?.quantity?.message}
                    />
                    <div className="min-w-0 lg:col-span-2">
                      <Input
                        label={`Price ${i + 1}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={(value.lineItems?.[i]?.rateCents ?? 0) / 100}
                        // Only this line's rate: setting the whole list would remount the rows
                        // and take the cursor out of the field on every key.
                        onChange={(e) =>
                          put(`lineItems.${i}.rateCents`, Math.round(Number(e.target.value) * 100))
                        }
                        error={errors.lineItems?.[i]?.rateCents?.message}
                      />
                    </div>
                    <p className="self-center text-sm text-text" title="Quantity × price">
                      {money(lineCents(value.lineItems?.[i]))}
                    </p>
                    <div className="flex flex-wrap gap-1 sm:col-span-2 lg:col-span-2 lg:justify-center">
                      <IconButton
                        icon={ArrowUp}
                        tone="action"
                        label={`Move line ${i + 1} up`}
                        disabled={i === 0}
                        onClick={() => lines.move(i, i - 1)}
                      />
                      <IconButton
                        icon={ArrowDown}
                        tone="action"
                        label={`Move line ${i + 1} down`}
                        disabled={i === lines.fields.length - 1}
                        onClick={() => lines.move(i, i + 1)}
                      />
                      <IconButton
                        icon={Trash}
                        tone="danger"
                        label={`Remove line ${i + 1}`}
                        onClick={() => setRemoveLine(i)}
                      />
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted">No line items added.</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button
                  variant="outline"
                  disabled={lines.fields.length >= 50}
                  onClick={() =>
                    lines.append({ name: '', description: '', quantity: 1, rateCents: 0 })
                  }
                >
                  <Plus weight="fill" className="size-4" />
                  Add Line Item
                </Button>
                <p className="text-base text-text">
                  Total Price:{' '}
                  <strong className="text-lg text-heading" data-testid="service-total">
                    {disabled ? '—' : currency}
                  </strong>
                </p>
              </div>
            </Panel>
            <Panel title="Client Agreement" marker={5}>
              <ServiceAgreementSection
                serviceId={initial?.id ?? null}
                off={!!value.agreementOff}
                onChange={(next) => put('agreementOff', next)}
                disabled={disabled}
              />
            </Panel>
          </div>
        </fieldset>
        <aside className="min-w-0 space-y-3">
          <fieldset disabled={disabled} className="min-w-0 space-y-3 border-0 p-0">
            <ClientPreview
              name={value.name}
              description={value.shortDescription}
              icon={value.icon}
              price={disabled ? 'No price available.' : previewPrice}
              included={(value.included ?? []).filter(Boolean)}
              notIncluded={(value.notIncluded ?? []).filter(Boolean)}
              addons={(value.addOns ?? []).filter(
                (a) => a.status !== 'INACTIVE' && a.clientSelectable,
              )}
              fullDescription={value.fullDescription}
            />
            <ServiceAddOns items={value.addOns ?? []} onChange={(next) => put('addOns', next)} />
            <ServiceReadiness value={value} status={initial?.status ?? null} />
            <Panel title="Internal Settings" marker={<Gear weight="fill" className="size-4" />}>
              <Textarea
                label="Internal Notes (Not Visible to Clients)"
                rows={4}
                maxLength={500}
                {...register('internalNotes')}
                error={errors.internalNotes?.message}
                data-testid="internal-notes"
              />
              <p className="text-right text-xs text-muted">
                {value.internalNotes?.length ?? 0}/500
              </p>
            </Panel>
          </fieldset>
          {/* Outside the disabled fieldset: Cancel works even when the service can't load. */}
          {save.error ? (
            <p role="alert" data-testid="save-error" className="text-sm text-danger">
              {errorMessage(save.error, CATALOG_ERRORS)}
            </p>
          ) : null}
          {Object.keys(errors).length ? (
            <p role="alert" className="text-sm text-danger">
              Check the highlighted fields before saving.
            </p>
          ) : null}
          <p data-testid="draft-note" className="text-xs text-muted">
            A draft keeps unfinished work. Fields marked * are needed to activate.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              className="flex-1 whitespace-nowrap"
              onClick={() => (isDirty ? setCancel(true) : router.push(back))}
            >
              Cancel
            </Button>
            <Button
              variant="outline"
              className="flex-1 whitespace-nowrap"
              disabled={disabled || save.isPending}
              onClick={() => submit(active)}
              data-testid="save-changes"
            >
              Save Changes
            </Button>
            <Button
              className="flex-1 whitespace-nowrap"
              disabled={disabled || save.isPending}
              onClick={() => submit(true)}
              data-testid="save-activate"
            >
              {save.isPending ? 'Saving…' : 'Save & Activate'}
            </Button>
          </div>
        </aside>
      </form>
      <Modal
        open={priceAsk !== null}
        title={`Change the price of ${value.name || 'this service'}?`}
        subtitle="Packages that include it show the new price at once."
        onClose={() => setPriceAsk(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPriceAsk(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => submit(priceAsk ?? false, true)}
              data-testid="price-change-confirm"
            >
              Save the New Price
            </Button>
          </>
        }
      >
        <ul
          className="list-disc space-y-1 pl-5 text-sm text-text"
          data-testid="price-change-impact"
        >
          <li>
            In {linked.length === 1 ? '1 package' : `${linked.length} packages`}:{' '}
            {linked.map((p) => p.name).join(', ')}. Their total of included services and the client
            savings change.
          </li>
          <li>
            A package keeps the price it is sold at; a draft package whose price comes from its
            discount is worked out again.
          </li>
          <li>Invoices already sent keep their amounts.</li>
        </ul>
      </Modal>
      <Modal
        open={cancel}
        title="Unsaved changes"
        onClose={() => setCancel(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancel(false)}>
              Keep Editing
            </Button>
            <Button variant="secondary" onClick={() => router.push(back)}>
              Discard
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => {
                setCancel(false);
                submit(active);
              }}
            >
              Save Changes
            </Button>
          </>
        }
      >
        <p>Your changes have not been saved.</p>
      </Modal>
      <Modal
        open={removeLine !== null}
        title="Remove line item?"
        onClose={() => setRemoveLine(null)}
        footer={
          <Button
            onClick={() => {
              if (removeLine !== null) lines.remove(removeLine);
              setRemoveLine(null);
            }}
          >
            Remove line item
          </Button>
        }
      >
        <p>This removes the line from this service. Historical transactions stay unchanged.</p>
      </Modal>
    </div>
  );
}
