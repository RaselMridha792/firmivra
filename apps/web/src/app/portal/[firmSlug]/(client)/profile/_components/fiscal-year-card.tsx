'use client';

import type { ClientFiscalYear, UpdateClientFiscalYearRequest } from '@firmivra/types';
import { Button, Card } from '@firmivra/ui';
import { type FormEvent, type ReactNode, useState } from 'react';
import { FiscalYearFields } from '../../../../../../components/fiscal-year-fields';
import { PageState } from '../../../../../../components/page-state';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import {
  type FiscalYearErrors,
  fiscalYearForm,
  fiscalYearRequest,
} from '../../../../../../lib/fiscal-year';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { useUnsavedChanges } from '../../../../../../lib/unsaved';

/**
 * Compliance Review 3, D02: the client's fiscal year-end and prior-year liability tax year, the
 * same saved values the firm's Compliance shows and changes. The main login changes them; a
 * spouse login reads them.
 */
export function FiscalYearCard({
  slug,
  primary,
  heading,
  readOnlyNote,
}: {
  slug: string;
  primary: boolean;
  heading: ReactNode;
  readOnlyNote: string;
}) {
  const query = useApiQuery(['my-fiscal-year', slug], () => api.myFiscalYear(slug).get());
  return (
    <Card className="grid min-w-0 content-start gap-3" data-testid="fiscal-year-card">
      {heading}
      <PageState query={query} isEmpty={() => false}>
        {(f) => (
          <FiscalYearEditor slug={slug} value={f} primary={primary} readOnlyNote={readOnlyNote} />
        )}
      </PageState>
    </Card>
  );
}

function FiscalYearEditor({
  slug,
  value,
  primary,
  readOnlyNote,
}: {
  slug: string;
  value: ClientFiscalYear;
  primary: boolean;
  readOnlyNote: string;
}) {
  const saved = fiscalYearForm(value);
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState<FiscalYearErrors>({});
  const save = useApiMutation(
    (body: UpdateClientFiscalYearRequest) => api.myFiscalYear(slug).update(body),
    { invalidate: ['my-fiscal-year', slug] },
  );
  const dirty = (Object.keys(saved) as (keyof typeof saved)[]).some((k) => form[k] !== saved[k]);
  useUnsavedChanges(dirty);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const request = fiscalYearRequest(form, value.hasPriorYearLiability);
    setErrors(request.ok ? {} : request.errors);
    if (request.ok) save.mutate(request.body, { onSuccess: (f) => setForm(fiscalYearForm(f)) });
  };
  return (
    <form noValidate onSubmit={submit} className="grid gap-3">
      <FiscalYearFields
        form={form}
        errors={errors}
        disabled={!primary || save.isPending}
        hasLiability={value.hasPriorYearLiability}
        onChange={setForm}
      />
      {save.isSuccess && !dirty ? (
        <p role="status" className="text-sm font-medium text-success">
          Saved. Your firm sees the same dates.
        </p>
      ) : null}
      {save.error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {errorMessage(save.error)}
        </p>
      ) : null}
      {primary ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending || !dirty}>
            {save.isPending ? 'Saving…' : 'Save Fiscal Year'}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">{readOnlyNote}</p>
      )}
    </form>
  );
}
