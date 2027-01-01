'use client';

import { Button, Callout, IconButton, Input, Modal } from '@firmivra/ui';
import { ArrowDown, ArrowUp, Info, Plus, Trash } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import {
  adminSales,
  errorMessage,
  fieldErrors,
  type EditablePlan,
  type EditPlanInput,
  type PlanId,
} from './sales-api';
import { FrameState, SALES_KEY } from './sales-ui';

interface FeatureLine {
  /** The row's React key: the stored key, or a new one for a line added here. */
  id: string;
  key: string | null;
  label: string;
}

interface PlanForm {
  name: string;
  price: string;
  includedSeats: string;
  maxSeats: string;
  seatPrice: string;
  includedLocations: string;
  locationPrice: string;
  features: FeatureLine[];
}

const MONEY = /^\d{1,6}(\.\d{1,2})?$/;
const WHOLE = /^\d{1,6}$/;

const moneyText = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2));

function formOf(plan: EditablePlan): PlanForm {
  return {
    name: plan.name,
    price: moneyText(plan.priceCents),
    includedSeats: String(plan.includedSeats),
    maxSeats: plan.maxSeats === null ? '' : String(plan.maxSeats),
    seatPrice: moneyText(plan.seatPriceCents),
    includedLocations: String(plan.includedLocations),
    locationPrice: moneyText(plan.locationPriceCents),
    features: plan.features.map((feature, n) => ({
      id: feature.key ?? `line-${n}`,
      key: feature.key,
      label: feature.label,
    })),
  };
}

/**
 * The form as the request, or the fields that are not numbers. A blank optional field is null
 * (no ceiling, nothing sold); the contract checks the rest.
 */
function inputOf(form: PlanForm): { body: EditPlanInput } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const money = (field: string, text: string, what: string, optional: boolean) => {
    const value = text.trim().replace(/^\$/, '').replace(/,/g, '');
    if (!value && optional) return null;
    if (!MONEY.test(value)) {
      errors[field] = `Enter the ${what} in dollars and cents, like 59.00.`;
      return 0;
    }
    return Math.round(Number(value) * 100);
  };
  const whole = (field: string, text: string, what: string, optional: boolean) => {
    const value = text.trim();
    if (!value && optional) return null;
    if (!WHOLE.test(value)) {
      errors[field] = `Enter a whole number of ${what}.`;
      return 0;
    }
    return Number(value);
  };
  const body: EditPlanInput = {
    name: form.name,
    priceCents: money('priceCents', form.price, 'price', false) ?? 0,
    includedSeats: whole('includedSeats', form.includedSeats, 'users', false) ?? 0,
    maxSeats: whole('maxSeats', form.maxSeats, 'users', true),
    seatPriceCents: money('seatPriceCents', form.seatPrice, 'price per extra user', true),
    includedLocations: whole('includedLocations', form.includedLocations, 'locations', false) ?? 0,
    locationPriceCents: money(
      'locationPriceCents',
      form.locationPrice,
      'price per extra location',
      true,
    ),
    features: form.features.map(({ key, label }) => ({ key, label })),
  };
  return Object.keys(errors).length ? { errors } : { body };
}

/** Edit Plan (Super Admin): the plan's name, price, limits and feature lines. */
export function EditPlanModal({
  code,
  onClose,
  onSaved,
}: {
  code: PlanId;
  onClose: () => void;
  onSaved: (plan: EditablePlan) => void;
}) {
  const plan = useApiQuery([...SALES_KEY, 'plan-edit', code], () => adminSales.planForEdit(code));
  return (
    <Modal
      open
      title={plan.data ? `Edit ${plan.data.name}` : 'Edit Plan'}
      subtitle="Changes show on every plan screen: Sales Center, Subscriptions and each firm's Billing page."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="sales-edit-plan" disabled={!plan.data}>
            Save Plan
          </Button>
        </>
      }
    >
      <FrameState
        query={plan}
        empty="This plan is no longer listed."
        isEmpty={() => false}
        lines={6}
      >
        {(loaded) => <EditPlanForm key={code} plan={loaded} onSaved={onSaved} />}
      </FrameState>
    </Modal>
  );
}

function EditPlanForm({
  plan,
  onSaved,
}: {
  plan: EditablePlan;
  onSaved: (plan: EditablePlan) => void;
}) {
  const [form, setForm] = useState<PlanForm>(() => formOf(plan));
  const [local, setLocal] = useState<Record<string, string>>({});
  const [added, setAdded] = useState(0);
  const save = useApiMutation((body: EditPlanInput) => adminSales.updatePlan(plan.code, body), {
    invalidate: SALES_KEY,
  });
  const errors = { ...fieldErrors(save.error), ...local };
  const general =
    save.error && !Object.keys(fieldErrors(save.error)).length ? errorMessage(save.error) : null;
  const cycle = plan.billingCycle === 'ANNUAL' ? 'year' : 'month';

  const set = (field: keyof Omit<PlanForm, 'features'>) => (value: string) =>
    setForm((was) => ({ ...was, [field]: value }));
  const setFeatures = (change: (lines: FeatureLine[]) => FeatureLine[]) =>
    setForm((was) => ({ ...was, features: change(was.features) }));
  const move = (from: number, to: number) =>
    setFeatures((lines) => {
      const next = [...lines];
      const [line] = next.splice(from, 1);
      if (line) next.splice(to, 0, line);
      return next;
    });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (save.isPending) return;
    const result = inputOf(form);
    if ('errors' in result) {
      save.reset();
      setLocal(result.errors);
      return;
    }
    setLocal({});
    save.mutate(result.body, { onSuccess: onSaved });
  }

  return (
    <form id="sales-edit-plan" noValidate onSubmit={submit} className="flex flex-col gap-4">
      {plan.firmsOnPrice > 0 ? (
        <Callout icon={Info} size="compact" surface="warning">
          {plan.firmsOnPrice === 1 ? '1 firm is' : `${plan.firmsOnPrice} firms are`} on this plan at
          its listed price. After a price change, check{' '}
          {plan.firmsOnPrice === 1 ? 'its subscription' : 'their subscriptions'} in Subscriptions.
        </Callout>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Plan name"
          value={form.name}
          maxLength={60}
          onChange={(e) => set('name')(e.target.value)}
          error={errors['name']}
        />
        <Input
          label={`Price per ${cycle} ($)`}
          inputMode="decimal"
          value={form.price}
          onChange={(e) => set('price')(e.target.value)}
          error={errors['priceCents']}
        />
        <Input
          label="Users included"
          inputMode="numeric"
          value={form.includedSeats}
          onChange={(e) => set('includedSeats')(e.target.value)}
          error={errors['includedSeats']}
        />
        <Input
          label="Maximum users"
          hint="Leave blank for no limit."
          inputMode="numeric"
          value={form.maxSeats}
          onChange={(e) => set('maxSeats')(e.target.value)}
          error={errors['maxSeats']}
        />
        <Input
          label={`Price per extra user, per ${cycle} ($)`}
          hint="Leave blank if the plan sells no extra users."
          inputMode="decimal"
          value={form.seatPrice}
          onChange={(e) => set('seatPrice')(e.target.value)}
          error={errors['seatPriceCents']}
        />
        <Input
          label="Locations included"
          inputMode="numeric"
          value={form.includedLocations}
          onChange={(e) => set('includedLocations')(e.target.value)}
          error={errors['includedLocations']}
        />
        <Input
          label={`Price per extra location, per ${cycle} ($)`}
          hint="Leave blank if the plan sells no extra locations."
          inputMode="decimal"
          value={form.locationPrice}
          onChange={(e) => set('locationPrice')(e.target.value)}
          error={errors['locationPriceCents']}
        />
      </div>
      <p className="text-xs text-muted">
        Users and locations included apply to new subscriptions; a firm keeps the counts it started
        with.
      </p>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold text-heading">Features</legend>
        <p className="text-xs text-muted">
          Saved features can be renamed or moved. A line you add can be removed until you save.
        </p>
        <ol className="flex flex-col gap-2" data-testid="edit-plan-features">
          {form.features.map((line, n) => (
            <li key={line.id} className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  label={`Feature ${n + 1}`}
                  hideLabel
                  value={line.label}
                  maxLength={160}
                  onChange={(e) => {
                    const label = e.target.value;
                    setFeatures((lines) =>
                      lines.map((item) => (item.id === line.id ? { ...item, label } : item)),
                    );
                  }}
                  error={errors[`feature-${n}`]}
                />
              </div>
              <IconButton
                icon={ArrowUp}
                label={`Move feature ${n + 1} up`}
                disabled={n === 0}
                onClick={() => move(n, n - 1)}
                className="mt-1"
              />
              <IconButton
                icon={ArrowDown}
                label={`Move feature ${n + 1} down`}
                disabled={n === form.features.length - 1}
                onClick={() => move(n, n + 1)}
                className="mt-1"
              />
              {line.key === null ? (
                <IconButton
                  icon={Trash}
                  tone="danger"
                  label={`Remove feature ${n + 1}`}
                  onClick={() =>
                    setFeatures((lines) => lines.filter((item) => item.id !== line.id))
                  }
                  className="mt-1"
                />
              ) : (
                <span aria-hidden className="size-8 shrink-0" />
              )}
            </li>
          ))}
        </ol>
        {errors['features'] ? (
          <p className="text-sm font-medium text-danger">{errors['features']}</p>
        ) : null}
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setAdded((n) => n + 1);
              setFeatures((lines) => [...lines, { id: `new-${added}`, key: null, label: '' }]);
            }}
          >
            <Plus aria-hidden weight="bold" className="size-4" />
            Add Feature
          </Button>
        </div>
      </fieldset>
      {save.isPending ? (
        <p role="status" className="text-sm text-muted">
          Saving…
        </p>
      ) : null}
      {general ? (
        <p role="alert" className="text-sm text-danger">
          {general}
        </p>
      ) : null}
    </form>
  );
}
