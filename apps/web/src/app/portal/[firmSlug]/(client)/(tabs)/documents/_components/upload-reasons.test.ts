import type { UploadTargets } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import { kindOfService, reasonTargets } from './upload-reasons';

const target = (serviceId: string, title: string) => ({
  serviceId,
  title,
  taxYear: null,
  openRequests: [],
});
const targets: UploadTargets = {
  tax: [target('e-tax', '2025 Personal Tax')],
  business: [target('e-books', 'Bookkeeping'), target('e-adv', 'Business Advisory')],
  advisory: [target('e-adv', 'Business Advisory')],
  maxFileSizeMb: 25,
};

describe('reasonTargets (BA-04)', () => {
  it('offers Business Development services as their own reason, not under business', () => {
    const got = reasonTargets(targets);
    expect(got.advisory.map((x) => x.serviceId)).toEqual(['e-adv']);
    expect(got.business.map((x) => x.serviceId)).toEqual(['e-books']);
    expect(got.tax.map((x) => x.serviceId)).toEqual(['e-tax']);
  });

  it('a client with no Business Development service, or an older answer, gets none', () => {
    const { advisory: _a, ...older } = targets;
    const got = reasonTargets(older);
    expect(got.advisory).toEqual([]);
    expect(got.business).toHaveLength(2);
  });

  it("a request's Upload opens on the reason listing its service", () => {
    expect(kindOfService(targets, 'e-tax')).toBe('tax');
    expect(kindOfService(targets, 'e-adv')).toBe('advisory');
    expect(kindOfService(targets, 'e-books')).toBe('business');
  });
});
