import type { FirmSettingPolicyItem } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  editOf,
  HISTORY_OPTIONS,
  historyInForce,
  leadError,
  POLICY,
  policyValue,
  savedText,
} from './firm-policies';

const item = (key: string, value: string | number | null) =>
  ({
    key,
    policy:
      value === null
        ? null
        : { value, locked: false, version: 4, updatedAt: '2026-12-27T00:00:00Z', updatedBy: 'Ann' },
  }) as FirmSettingPolicyItem;

describe('firm policies in Compliance Settings', () => {
  it('shows days of audit history as years and stores years as days', () => {
    const items = [item(POLICY.history, 1095)];
    expect(savedText(items, 'history')).toBe('3');
    expect(editOf(items, 'history', '7')).toEqual({ text: '7', version: 4, locked: false });
    expect(policyValue('history', '7')).toBe(2555);
    expect(policyValue('history', '')).toBeNull();
    expect(HISTORY_OPTIONS.map((o) => o.value)).toEqual([
      '',
      ...Array.from({ length: 10 }, (_, i) => String(i + 1)),
    ]);
  });

  it('keeps the firm lock of a setting it changes', () => {
    const locked = item(POLICY.lead, 2);
    locked.policy!.locked = true;
    expect(editOf([locked], 'lead', '3')).toEqual({ text: '3', version: 4, locked: true });
    expect(editOf([item(POLICY.lead, null)], 'lead', '3')).toEqual({
      text: '3',
      version: null,
      locked: false,
    });
  });

  it('names the period in force and where it comes from', () => {
    expect(historyInForce([item(POLICY.history, null)])).toBe(
      'In force now: 7 years, Firmivra default.',
    );
    expect(historyInForce([item(POLICY.history, 365)])).toBe(
      'In force now: 1 year, set by your firm (Ann).',
    );
  });

  it('keeps a lead time of 0 apart from none, and refuses what is not 0 to 30', () => {
    expect(savedText([item(POLICY.lead, 0)], 'lead')).toBe('0');
    expect(savedText([item(POLICY.lead, null)], 'lead')).toBe('');
    expect(policyValue('lead', '0')).toBe(0);
    expect(policyValue('cutoff', '15:00')).toBe('15:00');
    for (const ok of ['', '0', '30']) expect(leadError(ok)).toBeUndefined();
    for (const bad of ['31', '-1', '1.5']) expect(leadError(bad)).toBeDefined();
  });
});
