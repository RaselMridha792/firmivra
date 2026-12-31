import { describe, expect, it } from 'vitest';
import { PROVIDER_STATE_LABEL, providerStateOf } from './provider-state';

describe('providerStateOf (Payroll Review 3 Flow-N7)', () => {
  it('a run not yet submitted is a Draft, whatever its Firmivra step', () => {
    for (const status of [
      'NOT_STARTED',
      'DRAFT',
      'IN_PROGRESS',
      'READY_FOR_REVIEW',
      'APPROVED',
    ] as const) {
      expect(providerStateOf({ status })).toBe('DRAFT');
    }
  });

  it('a submitted or processing run is Sent to provider', () => {
    expect(providerStateOf({ status: 'SUBMITTED', providerConfirmed: true })).toBe('SENT');
    expect(providerStateOf({ status: 'PROCESSING' })).toBe('SENT');
  });

  it('a completed run is Provider-confirmed only with the provider’s confirmation', () => {
    expect(providerStateOf({ status: 'COMPLETED', providerConfirmed: true })).toBe('CONFIRMED');
    expect(providerStateOf({ status: 'COMPLETED', providerConfirmed: false })).toBe('UNCONFIRMED');
    expect(providerStateOf({ status: 'COMPLETED' })).toBe('UNCONFIRMED');
  });

  it('a run that needs attention has no provider state of its own', () => {
    expect(providerStateOf({ status: 'NEEDS_ATTENTION' })).toBeNull();
  });

  it('a run imported from the provider is never a Draft (F09/B02/B03)', () => {
    const imported = { status: 'READY_FOR_REVIEW', source: 'provider' } as const;
    expect(providerStateOf({ ...imported, providerConfirmed: true })).toBe('CONFIRMED');
    expect(providerStateOf({ ...imported, status: 'IN_PROGRESS', providerConfirmed: false })).toBe(
      'UNCONFIRMED',
    );
    expect(providerStateOf({ status: 'READY_FOR_REVIEW', source: 'manual' })).toBe('DRAFT');
  });

  it('labels the three states Octavia named', () => {
    expect([
      PROVIDER_STATE_LABEL.DRAFT,
      PROVIDER_STATE_LABEL.SENT,
      PROVIDER_STATE_LABEL.CONFIRMED,
    ]).toEqual(['Draft', 'Sent to provider', 'Provider-confirmed']);
  });
});
