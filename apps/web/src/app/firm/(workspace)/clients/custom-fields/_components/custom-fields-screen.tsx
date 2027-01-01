'use client';

import {
  AutomationCustomFieldType,
  MAX_AUTOMATION_CUSTOM_FIELDS,
  type AutomationCustomFieldDefinition,
} from '@firmivra/types';
import { Button, Card, Input, Select } from '@firmivra/ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';

const FIELDS_KEY = ['automations', 'custom-fields'] as const;
type CustomFieldType = (typeof AutomationCustomFieldType.options)[number];
type CustomFieldForm = { key: string; label: string; valueType: CustomFieldType };
const FIELD_ERRORS = {
  DUPLICATE_CUSTOM_FIELD: 'A field with this key or label already exists.',
  CUSTOM_FIELD_LIMIT: `A firm can have up to ${MAX_AUTOMATION_CUSTOM_FIELDS} active custom fields.`,
};

export function CustomFieldsScreen() {
  const fields = useApiQuery(FIELDS_KEY, () => api.automations.customFields());
  const [form, setForm] = useState<CustomFieldForm>({
    key: '',
    label: '',
    valueType: 'TEXT',
  });
  const create = useApiMutation(
    (body: CustomFieldForm) => api.automations.createCustomField(body),
    { invalidate: FIELDS_KEY },
  );
  const active = fields.data?.filter((field) => !field.archivedAt) ?? [];
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(form, {
      onSuccess: () => setForm({ key: '', label: '', valueType: 'TEXT' }),
    });
  };

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted">
            <Link href="/clients" className="text-link underline">
              Clients
            </Link>{' '}
            / Custom fields
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-heading">Client custom fields</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Add fields to client profiles. Values are visible to your firm and can be edited from
            each client&apos;s profile.
          </p>
        </div>
        <p className="text-sm font-medium text-text" data-testid="custom-field-count">
          {active.length} of {MAX_AUTOMATION_CUSTOM_FIELDS} fields
        </p>
      </div>

      <Card title="Add a field" className="flex flex-col gap-4">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Field name"
            required
            maxLength={80}
            value={form.label}
            onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))}
          />
          <Input
            label="Field key"
            required
            maxLength={40}
            pattern="[a-z][a-zA-Z0-9_]*"
            title="Start with a lowercase letter; use letters, numbers, and underscores."
            value={form.key}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                key: event.target.value.replace(/[^a-zA-Z0-9_]/g, ''),
              }))
            }
          />
          <Select
            label="Value type"
            value={form.valueType}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                valueType: event.target.value as CustomFieldType,
              }))
            }
            options={AutomationCustomFieldType.options.map((value) => ({
              value,
              label: { TEXT: 'Text', NUMBER: 'Number', DATE: 'Date', BOOLEAN: 'Yes or no' }[value],
            }))}
          />
          {create.error ? (
            <p role="alert" className="text-sm text-danger sm:col-span-2">
              {errorMessage(create.error, FIELD_ERRORS)}
            </p>
          ) : null}
          <div className="sm:col-span-2">
            <Button
              type="submit"
              disabled={
                create.isPending ||
                active.length >= MAX_AUTOMATION_CUSTOM_FIELDS ||
                !form.key.trim() ||
                !form.label.trim()
              }
            >
              {create.isPending ? 'Adding…' : 'Add field'}
            </Button>
          </div>
        </form>
      </Card>

      <Card title="Fields on client profiles">
        {fields.isLoading ? (
          <p className="text-sm text-muted">Loading custom fields…</p>
        ) : fields.error ? (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(fields.error)}
          </p>
        ) : fields.data?.length ? (
          <ul className="divide-y divide-border" data-testid="custom-field-list">
            {fields.data.map((field: AutomationCustomFieldDefinition) => (
              <li
                key={field.id}
                className="grid gap-1 py-3 sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-5"
              >
                <span className="font-medium text-text">{field.label}</span>
                <code className="text-sm text-muted">{field.key}</code>
                <span className="text-sm text-muted">
                  {field.archivedAt ? 'Archived' : field.valueType}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No custom fields yet.</p>
        )}
      </Card>
    </main>
  );
}
