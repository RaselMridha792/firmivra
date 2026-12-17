import { describe, expect, it } from 'vitest';
import { softwareSteps } from './software-steps';

const day = (iso: string) => iso.slice(0, 10);
const qbo = {
  provider: 'quickbooks',
  label: 'QuickBooks Online',
  companyName: 'Fake Green Co',
  status: 'CONNECTED' as const,
  lastSuccessfulSyncAt: null,
};
const pending = {
  readiness: 'SETUP_PENDING' as const,
  nextStep: { who: 'FIRMIVRA' as const, what: 'Firmivra finishes its developer setup.' },
};
const ready = {
  readiness: 'READY' as const,
  nextStep: { who: 'FIRM' as const, what: 'Connect it.' },
};

describe('softwareSteps (Bookkeeping Review 3, I01)', () => {
  it('never calls the company Authorized while the provider is not set up, and holds Sync Now', () => {
    const r = softwareSteps(qbo, pending, day);
    expect(r.steps.map((s) => s.done)).toEqual([false, false, false]);
    expect(r.steps[0]!.detail).toBe(
      'Developer setup pending. Next: Firmivra: Firmivra finishes its developer setup.',
    );
    expect(r.steps[1]!.detail).not.toMatch(/Authorized/);
    expect(r.steps[1]!.detail).toMatch(/on file, but it can't be used until/);
    expect(r.canSync).toBe(false);
    expect(r.reason).toBe('Sync Now waits for QuickBooks Online setup in Firmivra.');
  });

  it('is ready to sync when the provider is set up and the company authorized', () => {
    const r = softwareSteps({ ...qbo, lastSuccessfulSyncAt: '2026-12-01T10:00:00Z' }, ready, day);
    expect(r.steps.every((s) => s.done)).toBe(true);
    expect(r.steps[1]!.detail).toBe('Authorized: Fake Green Co');
    expect(r.steps[2]!.detail).toBe('Last successful sync 2026-12-01');
    expect(r.canSync).toBe(true);
    expect(r.reason).toBeNull();
  });

  it('waits for the company when it is not authorized', () => {
    const r = softwareSteps({ ...qbo, status: 'EXPIRED' }, ready, day);
    expect(r.steps.map((s) => s.done)).toEqual([true, false, false]);
    expect(r.reason).toBe("Sync Now waits for this client's company to be authorized.");
  });

  it('a provider outside the catalog has no setup step to wait for', () => {
    expect(softwareSteps({ ...qbo, provider: 'freshbooks' }, undefined, day).canSync).toBe(true);
  });
});
