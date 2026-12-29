'use client';

import { MAX_LEAD_BUSINESS_DAYS } from '@firmivra/types';
import { Input, Select } from '@firmivra/ui';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { quiet } from './compliance-shared';
import {
  editOf,
  HISTORY_OPTIONS,
  historyInForce,
  leadError,
  type PolicyEdits,
  type PolicyField,
  savedText,
} from './firm-policies';

/** The cache key every screen reads the firm's setting policies under. */
export const SETTING_POLICIES = ['setting-policies'] as const;

/**
 * Compliance Review 3, inside Compliance Settings, for Owners and Admins: Tax Payment Settings
 * (P18 / D05, the lead time and cut-off of tax payments) and the firm's audit history period (D03).
 * Compliance Settings saves what changed here with its own Save.
 */
export function FirmPolicyFields({
  edits,
  onEdit,
}: {
  edits: PolicyEdits;
  onEdit: (edits: PolicyEdits) => void;
}) {
  const q = useApiQuery([...SETTING_POLICIES], () => api.settingPolicies.list());
  if (!q.data) {
    return (
      <p className={quiet} data-testid="firm-policies-note">
        {q.isError
          ? 'Tax payment settings and the audit history period are not available right now.'
          : 'Loading…'}
      </p>
    );
  }
  const items = q.data.items;
  const shown = (f: PolicyField) => edits[f]?.text ?? savedText(items, f);
  const edit = (f: PolicyField, text: string) => {
    const { [f]: _gone, ...rest } = edits;
    onEdit(text === savedText(items, f) ? rest : { ...rest, [f]: editOf(items, f, text) });
  };
  const error = leadError(shown('lead'));
  return (
    <>
      <section className="flex flex-col gap-3" data-testid="tax-payment-settings">
        <div>
          <h3 className="text-sm font-semibold text-heading">Tax Payment Settings</h3>
          <p className="text-sm text-muted">
            Plan when a tax payment has to be ready. The deadline shows this internal target next to
            the official due date, which never moves.
          </p>
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <Input
            label="Tax payment lead time (business days)"
            type="number"
            min={0}
            max={MAX_LEAD_BUSINESS_DAYS}
            value={shown('lead')}
            placeholder="No lead time"
            hint="Counted back from the official payment date, skipping weekends and federal holidays."
            {...(error ? { error } : {})}
            onChange={(e) => edit('lead', e.target.value)}
          />
          <Input
            label="Tax payment cut-off time"
            type="time"
            value={shown('cutoff')}
            hint="In your firm's time zone, on the internal target day. Leave empty for no cut-off."
            onChange={(e) => edit('cutoff', e.target.value)}
          />
        </div>
        <p className="text-xs text-muted">
          The lead time of payroll deadlines is in Payroll, under Payroll Settings.
        </p>
      </section>
      <section className="flex flex-col gap-3" data-testid="audit-history-settings">
        <div>
          <h3 className="text-sm font-semibold text-heading">Audit history period</h3>
          <p className="text-sm text-text" data-testid="audit-history-in-force">
            {historyInForce(items)}
          </p>
        </div>
        <Select
          label="How long your firm keeps its audit history"
          options={HISTORY_OPTIONS}
          value={shown('history')}
          onChange={(e) => edit('history', e.target.value)}
        />
        <p className="text-xs text-muted" data-testid="audit-history-note">
          Nothing is deleted today, whatever you choose: this sets the period shown here and on the
          Audit Log. Entries older than a shorter period stay and can still be read. Nobody can edit
          or delete an entry, and each change of this period is in the Audit Log.
        </p>
      </section>
    </>
  );
}
