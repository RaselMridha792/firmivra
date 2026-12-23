import type { FirmAgreementSummary } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { serviceAgreementState, serviceAgreementWarning } from './service-agreement-state';

// Appointments Review 4 (R10): the service editor says what the API does with the service's
// intakes: signed, submitted unsigned, or refused while nothing is published to sign.
const SERVICE = '0199b6a3-0000-7000-8000-000000000001';
const OTHER = '0199b6a3-0000-7000-8000-000000000002';
const current = {
  version: 2,
  title: 'Client Intake Agreement (sample)',
  effectiveDate: null,
  publishedAt: '2026-12-01T09:00:00.000Z',
  publishedBy: null,
  pdf: null,
};
const agreement = (
  id: string,
  scope: FirmAgreementSummary['scope'],
  extra: Partial<FirmAgreementSummary> = {},
): FirmAgreementSummary => ({
  id,
  scope,
  service: scope === 'SERVICE' ? { id: SERVICE, name: 'Bookkeeping', agreementOff: false } : null,
  sortOrder: 0,
  archivedAt: null,
  current,
  versionCount: 1,
  ...extra,
});
const firmWide = agreement('a1', 'ALL_INTAKES');
const own = agreement('a2', 'SERVICE');

describe('serviceAgreementState', () => {
  it('off: nothing to sign, whatever is published', () => {
    const state = serviceAgreementState({
      off: true,
      firmRequires: true,
      agreements: [],
      serviceId: SERVICE,
    });
    expect(state).toEqual({ kind: 'off' });
    expect(serviceAgreementWarning(state)).toBeNull();
  });

  it("signed: the firm-wide agreement and the service's own, not another service's or archived ones", () => {
    const state = serviceAgreementState({
      off: false,
      firmRequires: true,
      agreements: [
        firmWide,
        own,
        agreement('a3', 'SERVICE', {
          service: { id: OTHER, name: 'Payroll', agreementOff: false },
        }),
        agreement('a4', 'SERVICE', { archivedAt: '2026-12-02T09:00:00.000Z' }),
        agreement('a5', 'SERVICE', { current: null }),
      ],
      serviceId: SERVICE,
    });
    expect(state.kind).toBe('signed');
    expect(state.kind === 'signed' && state.agreements.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(serviceAgreementWarning(state)).toBeNull();
  });

  it('a new service (no id yet) gets only the firm-wide agreement', () => {
    const state = serviceAgreementState({
      off: false,
      firmRequires: false,
      agreements: [firmWide, own],
      serviceId: null,
    });
    expect(state.kind === 'signed' && state.agreements.map((a) => a.id)).toEqual(['a1']);
  });

  it("blocked: Require Signature on and none published, so clients can't submit", () => {
    const state = serviceAgreementState({
      off: false,
      firmRequires: true,
      agreements: [],
      serviceId: SERVICE,
    });
    expect(state).toEqual({ kind: 'blocked', serviceOnly: false });
    expect(serviceAgreementWarning(state)).toBe(
      "Signing is on, but there's no published agreement for this service. Clients can't submit until you publish one in Settings > Legal.",
    );
    // Only the service's own: it is signed with the firm-wide one, which is missing.
    const serviceOnly = serviceAgreementState({
      off: false,
      firmRequires: true,
      agreements: [own, agreement('a6', 'ALL_INTAKES', { archivedAt: current.publishedAt })],
      serviceId: SERVICE,
    });
    expect(serviceOnly).toEqual({ kind: 'blocked', serviceOnly: true });
    expect(serviceAgreementWarning(serviceOnly)).toMatch(/firm-wide agreement isn't published/);
  });

  it('unsigned: Require Signature off and none published, so portal intakes go unsigned', () => {
    const state = serviceAgreementState({
      off: false,
      firmRequires: false,
      agreements: [],
      serviceId: SERVICE,
    });
    expect(state).toEqual({ kind: 'unsigned', serviceOnly: false });
    expect(serviceAgreementWarning(state)).toMatch(
      /portal intakes are submitted without signing, and Begin Online forms and links sent to leads can't be submitted/,
    );
  });
});
