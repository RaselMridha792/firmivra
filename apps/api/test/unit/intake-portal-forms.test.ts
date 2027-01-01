// Client Portal Review 3 R03: one portal form per service. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { pickPortalForms, type PortalFormCandidate } from '../../src/intake/portal-form-pick.js';

const day = (d: number) => new Date(Date.UTC(2026, 11, d));
const form = (
  templateId: string,
  serviceId: string,
  extra: Partial<PortalFormCandidate> = {},
): PortalFormCandidate => ({
  templateId,
  serviceId,
  serviceDefault: false,
  publishedAt: day(1),
  createdAt: day(1),
  ...extra,
});
const pick = (list: PortalFormCandidate[], open: string[] = []) =>
  pickPortalForms(list, new Set(open)).map((f) => f.templateId);

describe('pickPortalForms (R03)', () => {
  it('keeps one form per service, in the order given', () => {
    expect(pick([form('a', 'bk'), form('b', 'tax'), form('c', 'payroll')])).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it("shows the firm's default form of a service over an older or newer one", () => {
    const old = form('old', 'bk', { publishedAt: day(1) });
    const def = form('def', 'bk', { serviceDefault: true, publishedAt: day(2) });
    const newer = form('new', 'bk', { publishedAt: day(9) });
    expect(pick([old, def, newer])).toEqual(['def']);
  });

  it('with no default, shows the newest published form', () => {
    const old = form('old', 'bk', { publishedAt: day(1), createdAt: day(1) });
    const newer = form('new', 'bk', { publishedAt: day(5), createdAt: day(2) });
    expect(pick([old, newer])).toEqual(['new']);
  });

  it('falls back to when the form was made when no publish time was kept', () => {
    const a = form('a', 'bk', { publishedAt: null, createdAt: day(3) });
    const b = form('b', 'bk', { publishedAt: day(2) });
    expect(pick([a, b])).toEqual(['a']);
  });

  it('keeps the form the client already has open, so they finish it', () => {
    const old = form('old', 'bk');
    const def = form('def', 'bk', { serviceDefault: true });
    expect(pick([old, def], ['old'])).toEqual(['old']);
  });

  it('ties go the same way every time', () => {
    expect(pick([form('x', 'bk'), form('y', 'bk')])).toEqual(
      pick([form('y', 'bk'), form('x', 'bk')]),
    );
  });
});
