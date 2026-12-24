'use client';

import type { StaffPayFrequency, StaffPayType } from '@firmivra/types';
import { Button, Input, Select, Skeleton } from '@firmivra/ui';
import { useState } from 'react';
import { api } from '../../../../../../lib/api';
import { errorMessage } from '../../../../../../lib/errors';
import { useApiMutation, useApiQuery } from '../../../../../../lib/query';
import { ApartBlock, FactList } from '../../_components/profile-sections';
import { NOT_LOADED } from '../../_components/quiet-card';
import { PAY_FREQUENCIES, PAY_TYPES } from '../../new/_components/wizard-parts';
import { type PayForm, fromPay, money, payErrors, payInput } from './staff-pay-parts';
import { MEMBER_ERRORS } from './staff-parts';

const PAY_KEY = (id: string) => ['staff', 'compensation', id];

/**
 * Staff Review 3 R03: pay, kept apart from everyday edits. It is read and saved on its own
 * (`api.staff.compensation`, Owner and Admin only), with its own Edit Pay, Save Pay and Cancel,
 * and the page's Save Changes never touches it. Everyone else sees that it is restricted.
 */
const PAY_NOTE =
  'Visible to the firm’s Owner and Admins only. Saved on its own, never by Save Changes.';

/**
 * What the Pay block is showing: an open edit (unsaved) and its last result. Held by the page, so
 * the everyday form refilling after Save Changes never closes or empties an open pay edit.
 */
export interface PayDraft {
  form: PayForm | null;
  saved: string;
}
export const NO_PAY_DRAFT: PayDraft = { form: null, saved: '' };

export function StaffPay({
  id,
  mayRead,
  mayEdit,
  draft,
  onDraft,
}: {
  id: string;
  /** Owner and Admin: the API refuses everyone else, so nothing is asked for them. */
  mayRead: boolean;
  /** The API's word for this member (authority.edit). */
  mayEdit: boolean;
  draft: PayDraft;
  onDraft: (next: PayDraft) => void;
}) {
  if (!mayRead) {
    return (
      <ApartBlock title="Pay" note={PAY_NOTE} testId="staff-pay">
        <p className="text-sm text-muted">Pay details are kept by the firm’s Owner and Admins.</p>
      </ApartBlock>
    );
  }
  return <PayBlock id={id} mayEdit={mayEdit} draft={draft} onDraft={onDraft} />;
}

function PayBlock({
  id,
  mayEdit,
  draft,
  onDraft,
}: {
  id: string;
  mayEdit: boolean;
  draft: PayDraft;
  onDraft: (next: PayDraft) => void;
}) {
  const pay = useApiQuery(PAY_KEY(id), () => api.staff.compensation(id));
  const { form, saved } = draft;
  const setForm = (next: PayForm | null) => onDraft({ form: next, saved: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useApiMutation(
    (body: ReturnType<typeof payInput>) => api.staff.setCompensation(id, body),
    { invalidate: PAY_KEY(id) },
  );
  const c = pay.data;
  const set = <K extends keyof PayForm>(field: K, value: PayForm[K]) => {
    if (form) setForm({ ...form, [field]: value });
  };
  const note = PAY_NOTE;

  return (
    <ApartBlock
      title="Pay"
      note={note}
      testId="staff-pay"
      action={
        form || !c ? null : (
          <Button
            variant="secondary"
            disabled={!mayEdit}
            onClick={() => {
              setErrors({});
              save.reset();
              setForm(fromPay(c));
            }}
          >
            Edit Pay
          </Button>
        )
      }
    >
      {pay.isPending ? (
        <Skeleton className="h-20" />
      ) : pay.isError || !c ? (
        <p className="text-sm text-muted">{NOT_LOADED}</p>
      ) : form ? (
        <form
          noValidate
          aria-label="Pay"
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const found = payErrors(form);
            setErrors(found);
            if (Object.keys(found).length) return;
            save.mutate(payInput(form), {
              onSuccess: () => onDraft({ form: null, saved: 'Pay saved.' }),
            });
          }}
        >
          <div className="grid items-start gap-4 md:grid-cols-2">
            <Select
              label="Pay Type"
              options={[
                { value: '', label: 'Select pay type' },
                ...Object.entries(PAY_TYPES).map(([value, label]) => ({ value, label })),
              ]}
              value={form.payType}
              onChange={(e) => set('payType', e.target.value as StaffPayType | '')}
            />
            <Input
              label="Pay Rate / Salary (USD)"
              inputMode="decimal"
              placeholder="0.00"
              value={form.rate}
              error={errors.rateCents}
              onChange={(e) => set('rate', e.target.value)}
            />
            <Select
              label="Pay Frequency"
              options={[
                { value: '', label: 'Select frequency' },
                ...Object.entries(PAY_FREQUENCIES).map(([value, label]) => ({ value, label })),
              ]}
              value={form.payFrequency}
              onChange={(e) => set('payFrequency', e.target.value as StaffPayFrequency | '')}
            />
            <Input
              label="Internal Payroll ID (Optional)"
              maxLength={40}
              value={form.payrollId}
              error={errors.payrollId}
              onChange={(e) => set('payrollId', e.target.value)}
            />
            <Input
              label="Commission Arrangement (if applicable)"
              maxLength={200}
              value={form.commission}
              error={errors.commission}
              onChange={(e) => set('commission', e.target.value)}
            />
          </div>
          {save.error ? (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(save.error, MEMBER_ERRORS)}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save Pay'}
            </Button>
            <Button variant="secondary" disabled={save.isPending} onClick={() => setForm(null)}>
              Cancel Pay Edit
            </Button>
          </div>
        </form>
      ) : (
        <>
          <FactList
            testId="staff-pay-facts"
            rows={[
              ['Pay type', c.payType ? PAY_TYPES[c.payType] : '—'],
              ['Pay rate / salary', c.rateCents == null ? '—' : money(c.rateCents)],
              ['Pay frequency', c.payFrequency ? PAY_FREQUENCIES[c.payFrequency] : '—'],
              ['Commission arrangement', c.commission ?? '—'],
              ['Internal payroll ID', c.payrollId ?? '—'],
            ]}
          />
          {saved ? (
            <p role="status" data-testid="pay-saved" className="text-sm text-success">
              {saved}
            </p>
          ) : null}
        </>
      )}
    </ApartBlock>
  );
}
