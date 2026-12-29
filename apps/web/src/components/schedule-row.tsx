'use client';

import {
  type ScheduleService,
  SERVICE_CADENCE_LABEL,
  type ServiceSchedule,
  type ServiceScheduleCadence,
  serviceScheduleText,
} from '@firmivra/types';
import { Button, Select } from '@firmivra/ui';
import { useState } from 'react';
import { errorMessage } from '../lib/errors';
import { useApiMutation } from '../lib/query';

const CADENCES = Object.keys(SERVICE_CADENCE_LABEL) as ServiceScheduleCadence[];
const DAYS = Array.from({ length: 31 }, (_, i) => ({
  value: String(i + 1),
  label: i === 30 ? 'Last day' : String(i + 1),
}));

/**
 * Compliance Review 3, D01: one service's schedule (how often, and by which day), saved on its own.
 * The same row in the firm's Compliance (the firm default and a client's schedule) and the
 * client's My Profile (their preference). `none` is what no schedule means there.
 */
export function ScheduleRow({
  service,
  value,
  none,
  note,
  disabled = false,
  save,
  invalidate,
  errors,
  onDirty,
}: {
  service: ScheduleService;
  value: ServiceSchedule | null;
  none: string;
  note?: string;
  disabled?: boolean;
  save: (serviceId: string, schedule: ServiceSchedule | null) => Promise<unknown>;
  invalidate: readonly unknown[];
  errors?: Record<string, string>;
  onDirty?: (serviceId: string, dirty: boolean) => void;
}) {
  const saved = { cadence: value?.cadence ?? '', day: String(value?.dayOfMonth ?? 15) };
  const [form, setForm] = useState(saved);
  // A value that arrives later (a refetch) replaces what is shown, never what someone is editing.
  const [base, setBase] = useState(saved);
  if (base.cadence !== saved.cadence || base.day !== saved.day) {
    setBase(saved);
    if (form.cadence === base.cadence && form.day === base.day) setForm(saved);
  }
  const next: ServiceSchedule | null = form.cadence
    ? { cadence: form.cadence as ServiceScheduleCadence, dayOfMonth: Number(form.day) }
    : null;
  const same = (cadence: string, day: string) =>
    cadence === saved.cadence && (cadence === '' || day === saved.day);
  const dirty = !same(form.cadence, form.day);
  const request = useApiMutation(() => save(service.id, next), { invalidate: [...invalidate] });
  const change = (to: typeof form) => {
    setForm(to);
    onDirty?.(service.id, !same(to.cadence, to.day));
  };
  return (
    <form
      noValidate
      className="grid min-w-0 gap-3 rounded-lg border border-divider p-3"
      data-testid="schedule-row"
      onSubmit={(e) => {
        e.preventDefault();
        request.mutate(undefined, { onSuccess: () => onDirty?.(service.id, false) });
      }}
    >
      <h3 className="min-w-0 break-words text-sm font-semibold text-heading">{service.name}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label={`How often for ${service.name}`}
          value={form.cadence}
          disabled={disabled || request.isPending}
          options={[
            { value: '', label: none },
            ...CADENCES.map((c) => ({ value: c, label: SERVICE_CADENCE_LABEL[c] })),
          ]}
          onChange={(e) => change({ ...form, cadence: e.target.value })}
        />
        <Select
          label={`By which day for ${service.name}`}
          value={form.day}
          disabled={disabled || request.isPending || form.cadence === ''}
          options={DAYS}
          onChange={(e) => change({ ...form, day: e.target.value })}
        />
      </div>
      <p className="text-xs text-muted" data-testid="schedule-text">
        {next ? `${serviceScheduleText(next)}.` : `${none}.`}
        {note ? ` ${note}` : ''}
      </p>
      {request.error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {errorMessage(request.error, errors)}
        </p>
      ) : request.isSuccess && !dirty ? (
        <p role="status" className="text-sm font-medium text-success">
          Saved.
        </p>
      ) : null}
      {disabled ? null : (
        <div>
          <Button type="submit" disabled={!dirty || request.isPending}>
            {request.isPending ? 'Saving…' : 'Save Schedule'}
          </Button>
        </div>
      )}
    </form>
  );
}
