'use client';

import type { CreateComplianceRecurrenceRequest } from '@firmivra/types';
import { ApiRequestError } from '@firmivra/types';
import { Button, Input, Modal } from '@firmivra/ui';
import { useRef, useState } from 'react';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiMutation } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, Label, Selectbox } from './compliance-shared';
import { focusFirstError } from './focus-first-error';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** What the template keeps from the deadline form: never the client, the dates or the notes. */
export type TemplateSource = Omit<
  CreateComplianceRecurrenceRequest,
  'name' | 'frequency' | 'repeatRule' | 'isTemplate' | 'startOn'
> & {
  /** The form's due date, when one is entered: its month and day fill the yearly date. */
  dueOn: string;
  /** The deadline's name, the start of the template's name. */
  deadlineName: string;
};

type Field = 'name' | 'month' | 'day';

/**
 * Save as Template (Compliance Review 3, P13 / G11): saves exactly one reusable template from the
 * deadline form, through the recurring definitions API, and no deadline. A template has no
 * one-off due date, only the day of the year it falls on, so the form's due date is not needed;
 * the name and that day are required and each says what is missing.
 */
export function SaveTemplateDialog({
  source,
  onClose,
  onSaved,
}: {
  source: TemplateSource;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const { dueOn, deadlineName, ...fields } = source;
  // The form behind may have a wrong field of its own, so the first one is looked for here only.
  const dialogRef = useRef<HTMLDivElement>(null);
  const focusFirst = () => focusFirstError(dialogRef.current ?? undefined);
  const [name, setName] = useState(deadlineName.trim() ? `${deadlineName.trim()} template` : '');
  const [month, setMonth] = useState(dueOn ? String(Number(dueOn.slice(5, 7))) : '');
  const [day, setDay] = useState(dueOn ? String(Number(dueOn.slice(8, 10))) : '');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState<string>();
  const save = useApiMutation(
    () =>
      api.compliance.createRecurrence({
        ...fields,
        name: name.trim(),
        frequency: 'ANNUAL',
        repeatRule: { month: Number(month), day: Number(day) },
        isTemplate: true,
      }),
    { invalidate: [...COMPLIANCE_KEY] },
  );

  const submit = () => {
    const e: Partial<Record<Field, string>> = {};
    if (!name.trim()) e.name = 'Enter the template name';
    if (!month) e.month = 'Choose the month the deadline falls in';
    if (!day) e.day = 'Choose the day of the month';
    setErrors(e);
    setFailure(undefined);
    if (Object.keys(e).length > 0) {
      focusFirst();
      return;
    }
    save.mutate(undefined, {
      onSuccess: (t) => onSaved(t.name),
      onError: (error) => {
        const details = error instanceof ApiRequestError ? (error.details ?? []) : [];
        const onName = details.find((d) => d.path.split('.')[0] === 'name');
        const duplicate = error instanceof ApiRequestError && error.code === 'DUPLICATE';
        if (!onName && !duplicate) {
          setFailure(errorMessage(error, COMPLIANCE_ERRORS));
          return;
        }
        setErrors({
          name: onName
            ? onName.message
            : 'A template with this name already exists. Choose another name.',
        });
        focusFirst();
      },
    });
  };

  return (
    <Modal
      open
      title="Save as Template"
      subtitle="A template keeps the type, agency, form, reminders and task settings, not the client or a due date. No deadline is created."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            data-testid="template-save"
            disabled={save.isPending}
            aria-busy={save.isPending}
            onClick={submit}
          >
            Save Template
          </Button>
        </>
      }
    >
      <div ref={dialogRef} className="flex flex-col gap-3" data-testid="template-dialog">
        <Input
          id="tpl-name"
          label="Template name *"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
          {...(errors.name ? { error: errors.name } : {})}
        />
        <p className="text-sm text-text">
          Repeats every year on this day. Choosing the template later fills in the schedule.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label text="Month" required htmlFor="tpl-month" error={errors.month}>
            <Selectbox
              id="tpl-month"
              label="Month"
              invalid={Boolean(errors.month)}
              value={month}
              onChange={setMonth}
              options={[
                { value: '', label: 'Select month' },
                ...MONTHS.map((m, i) => ({ value: String(i + 1), label: m })),
              ]}
            />
          </Label>
          <Label text="Day" required htmlFor="tpl-day" error={errors.day}>
            <Selectbox
              id="tpl-day"
              label="Day"
              invalid={Boolean(errors.day)}
              value={day}
              onChange={setDay}
              options={[
                { value: '', label: 'Select day' },
                ...Array.from({ length: 31 }, (_, i) => ({
                  value: String(i + 1),
                  label: String(i + 1),
                })),
              ]}
            />
          </Label>
        </div>
        {failure ? (
          <p role="alert" className="text-sm text-danger">
            {failure}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
