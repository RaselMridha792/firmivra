// Client Portal Review 3 R15: each My Profile card saves only its own fields that changed.
import type { MyProfile } from '@firmivra/types';
import { describe, expect, it } from 'vitest';
import {
  accountChanges,
  accountValues,
  additionalChanges,
  additionalValues,
} from './profile-changes';

const profile: MyProfile = {
  portalRole: 'PRIMARY',
  fullName: 'Sam Sample',
  dateOfBirth: null,
  dateOfBirthUnavailable: false,
  email: 'sam@example.test',
  phone: '(555) 010-0000',
  address: {
    line1: '1 Example St',
    line2: null,
    city: 'Exampleton',
    state: 'GA',
    postalCode: '30000',
    country: 'US',
  },
  preferredContactMethod: null,
  referralSource: 'A friend',
  additionalInfo: null,
};

describe('accountChanges', () => {
  it('is null when nothing changed, or only spaces around a value', () => {
    const saved = accountValues(profile);
    expect(accountChanges(saved, saved)).toBeNull();
    expect(accountChanges({ ...saved, phone: ' (555) 010-0000 ' }, saved)).toBeNull();
  });

  it('sends the whole address when one part changed, and no phone', () => {
    const saved = accountValues(profile);
    const now = { ...saved, address: { ...saved.address, city: 'Sampleville' } };
    expect(accountChanges(now, saved)).toEqual({
      address: { ...saved.address, city: 'Sampleville' },
    });
  });

  it('sends a changed or cleared phone on its own', () => {
    const saved = accountValues(profile);
    expect(accountChanges({ ...saved, phone: '' }, saved)).toEqual({ phone: '' });
  });

  it('never sends the Additional Information fields', () => {
    const saved = accountValues(profile);
    const body = accountChanges({ ...saved, phone: '(555) 010-0001' }, saved);
    expect(Object.keys(body ?? {})).toEqual(['phone']);
  });
});

describe('additionalChanges', () => {
  it('is null when nothing changed', () => {
    const saved = additionalValues(profile);
    expect(additionalChanges(saved, saved)).toBeNull();
  });

  it('sends only the fields that changed, a cleared one as empty', () => {
    const saved = additionalValues(profile);
    const now = { ...saved, preferredContactMethod: 'EMAIL', referralSource: '' };
    expect(additionalChanges(now, saved)).toEqual({
      preferredContactMethod: 'EMAIL',
      referralSource: '',
    });
  });
});
