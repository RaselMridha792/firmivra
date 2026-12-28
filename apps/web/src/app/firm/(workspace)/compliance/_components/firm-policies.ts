import {
  AUDIT_HISTORY_YEAR_DAYS,
  AUDIT_HISTORY_YEARS,
  type FirmSettingPolicyItem,
  MAX_LEAD_BUSINESS_DAYS,
  type SettingKey,
} from '@firmivra/types';

/** The setting policies Compliance Settings edits (Compliance Review 3, P18 / D05 and D03). */
export const POLICY = {
  lead: 'tax_payment.lead_business_days',
  cutoff: 'tax_payment.cutoff_time',
  history: 'audit.retention_days',
} as const satisfies Record<string, SettingKey>;
export type PolicyField = keyof typeof POLICY;

/**
 * One field the user changed: its text, the version it was changed from (null: not set) and the
 * firm's lock on it, which a save here keeps as it is.
 */
export interface PolicyEdit {
  text: string;
  version: number | null;
  locked: boolean;
}
export type PolicyEdits = Partial<Record<PolicyField, PolicyEdit>>;

const itemOf = (items: readonly FirmSettingPolicyItem[], f: PolicyField) =>
  items.find((i) => i.key === POLICY[f]);

/** The saved value as its field shows it; empty when the firm has not set one. */
export function savedText(items: readonly FirmSettingPolicyItem[], f: PolicyField): string {
  const value = itemOf(items, f)?.policy?.value;
  if (value === undefined) return '';
  return f === 'history' ? String(Number(value) / AUDIT_HISTORY_YEAR_DAYS) : String(value);
}

/** What the user typed in a field, as an edit of the saved policy. */
export function editOf(
  items: readonly FirmSettingPolicyItem[],
  f: PolicyField,
  text: string,
): PolicyEdit {
  const policy = itemOf(items, f)?.policy;
  return { text, version: policy?.version ?? null, locked: policy?.locked ?? false };
}

/** The value a field's text stands for, as the API stores it; null means not set. */
export function policyValue(f: PolicyField, text: string): string | number | null {
  if (text === '') return null;
  if (f === 'cutoff') return text;
  return f === 'history' ? Number(text) * AUDIT_HISTORY_YEAR_DAYS : Number(text);
}

/** Why the lead time cannot be saved, or undefined. */
export function leadError(text: string): string | undefined {
  if (text === '') return undefined;
  const days = Number(text);
  return Number.isInteger(days) && days >= 0 && days <= MAX_LEAD_BUSINESS_DAYS
    ? undefined
    : `Use a whole number from 0 to ${MAX_LEAD_BUSINESS_DAYS}`;
}

const years = (n: number) => `${n} ${n === 1 ? 'year' : 'years'}`;

/** The choices of the audit history period: Firmivra's default, or 1 to 10 years of the firm's. */
export const HISTORY_OPTIONS = [
  { value: '', label: `Firmivra default (${years(AUDIT_HISTORY_YEARS.default)})` },
  ...Array.from({ length: AUDIT_HISTORY_YEARS.max - AUDIT_HISTORY_YEARS.min + 1 }, (_, i) => {
    const n = AUDIT_HISTORY_YEARS.min + i;
    return { value: String(n), label: years(n) };
  }),
];

/** D03: the period in force now and where it comes from. */
export function historyInForce(items: readonly FirmSettingPolicyItem[]): string {
  const saved = savedText(items, 'history');
  if (saved === '') return `In force now: ${years(AUDIT_HISTORY_YEARS.default)}, Firmivra default.`;
  const by = itemOf(items, 'history')?.policy?.updatedBy;
  return `In force now: ${years(Number(saved))}, set by your firm${by ? ` (${by})` : ''}.`;
}
