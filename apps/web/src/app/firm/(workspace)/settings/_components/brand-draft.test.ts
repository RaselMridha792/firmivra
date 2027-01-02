import { describe, expect, it } from 'vitest';
import { type BrandDraft, draftChanged } from './brand-draft';

const saved = { name: 'Sample Firm', tagline: '', showLogoText: true } as BrandDraft;

describe('draftChanged', () => {
  it('is true while a value differs from the saved one', () => {
    expect(draftChanged({ ...saved, name: 'Sample Firm LLC' }, saved)).toBe(true);
    expect(draftChanged({ ...saved, showLogoText: false }, saved)).toBe(true);
  });

  it('is false when the value was typed and put back', () => {
    expect(draftChanged({ ...saved }, saved)).toBe(false);
  });

  it('is false until the saved values are here', () => {
    expect(draftChanged(null, null)).toBe(false);
  });
});
