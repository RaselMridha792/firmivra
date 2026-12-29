'use client';

import type { ClientFiscalYear, UpdateClientFiscalYearRequest } from '@firmivra/types';
import { Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { FiscalYearFields } from '../../../../../components/fiscal-year-fields';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import {
  type FiscalYearErrors,
  fiscalYearEndText,
  fiscalYearForm,
  fiscalYearRequest,
  liabilityYearText,
} from '../../../../../lib/fiscal-year';
import { useMyGrants } from '../../../../../lib/my-grants';
import { useApiMutation, useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, quiet, subtle } from './compliance-shared';
import { DetailCard, Facts } from './detail-card';

/**
 * Compliance Review 3, D02: the deadline client's fiscal year-end and prior-year liability tax
 * year, which formula due dates (R08) and liability rules (R09) read. A member with the Compliance
 * edit right changes them here; the client's portal shows and changes the same saved values.
 */
export function FiscalYearCard({ clientId, onSaved }: { clientId: string; onSaved: () => void }) {
  const query = useApiQuery([...COMPLIANCE_KEY, 'fiscal-year', clientId], () =>
    api.compliance.clientFiscalYear(clientId),
  );
  const can = useMyGrants();
  const [editing, setEditing] = useState(false);
  const f = query.data;
  return (
    <DetailCard title="Client Fiscal Year" testId="detail-fiscal-year">
      {f ? (
        <>
          <Facts
            rows={[
              ['Fiscal year-end', fiscalYearEndText(f)],
              ['Liability tax year', liabilityYearText(f)],
            ]}
          />
          <p className={`${quiet} mt-2`}>
            {f.fiscalYearEndMonth === null
              ? 'With no year-end saved, an individual’s formula due dates count from the calendar year and a business goes to review.'
              : 'Formula due dates count from this year-end.'}{' '}
            Liability rules check this tax year.
          </p>
          {can('COMPLIANCE', 'EDIT') ? (
            <button type="button" className={`${subtle} mt-3`} onClick={() => setEditing(true)}>
              Edit Fiscal Year
            </button>
          ) : null}
        </>
      ) : (
        <p className={quiet}>
          {query.isPending ? 'Loading…' : 'The fiscal year is not available right now.'}
        </p>
      )}
      {editing && f ? (
        <FiscalYearDialog
          value={f}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onSaved();
          }}
        />
      ) : null}
    </DetailCard>
  );
}

function FiscalYearDialog({
  value,
  onClose,
  onSaved,
}: {
  value: ClientFiscalYear;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState(() => fiscalYearForm(value));
  const [errors, setErrors] = useState<FiscalYearErrors>({});
  const save = useApiMutation(
    (body: UpdateClientFiscalYearRequest) =>
      api.compliance.updateClientFiscalYear(value.clientId, body),
    { invalidate: [...COMPLIANCE_KEY] },
  );
  const submit = () => {
    const request = fiscalYearRequest(form, value.hasPriorYearLiability);
    setErrors(request.ok ? {} : request.errors);
    if (request.ok) save.mutate(request.body, { onSuccess: onSaved });
  };
  return (
    <Modal
      open
      title="Edit Fiscal Year"
      subtitle="Saved on the client: the client's portal shows the same values."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={save.isPending} onClick={submit}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3" data-testid="fiscal-year-dialog">
        <FiscalYearFields
          form={form}
          errors={errors}
          disabled={save.isPending}
          hasLiability={value.hasPriorYearLiability}
          onChange={setForm}
        />
        {save.error ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {errorMessage(save.error, COMPLIANCE_ERRORS)}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
