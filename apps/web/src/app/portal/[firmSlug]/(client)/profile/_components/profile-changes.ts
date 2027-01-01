import type { MyProfile, UpdateMyProfileRequest } from '@firmivra/types';

/** What the Account Information card edits, as its boxes hold it. */
export interface AccountValues {
  phone: string;
  address: { line1: string; line2: string; city: string; state: string; postalCode: string };
}

/** What the Additional Information card edits, as its boxes hold it. */
export interface AdditionalValues {
  preferredContactMethod: string;
  referralSource: string;
  additionalInfo: string;
}

export const accountValues = (p: MyProfile): AccountValues => ({
  phone: p.phone ?? '',
  address: {
    line1: p.address.line1 ?? '',
    line2: p.address.line2 ?? '',
    city: p.address.city ?? '',
    state: p.address.state ?? '',
    postalCode: p.address.postalCode ?? '',
  },
});

export const additionalValues = (p: MyProfile): AdditionalValues => ({
  preferredContactMethod: p.preferredContactMethod ?? '',
  referralSource: p.referralSource ?? '',
  additionalInfo: p.additionalInfo ?? '',
});

// Spaces around a value are not a change: the API trims them.
const same = (a: string, b: string) => a.trim() === b.trim();

/**
 * Client Portal Review 3 R15: Account Information saves only its own fields, and only the ones
 * that changed. The phone goes only when it changed (a new number turns texts off until it is
 * verified again); the address goes whole when any part of it changed. Null when nothing did.
 */
export function accountChanges(
  now: AccountValues,
  saved: AccountValues,
): UpdateMyProfileRequest | null {
  const body: UpdateMyProfileRequest = {};
  if (!same(now.phone, saved.phone)) body.phone = now.phone;
  const keys = Object.keys(now.address) as (keyof AccountValues['address'])[];
  if (keys.some((k) => !same(now.address[k], saved.address[k]))) body.address = { ...now.address };
  return Object.keys(body).length ? body : null;
}

/** R15: Additional Information saves only its own three fields that changed. Null when none. */
export function additionalChanges(
  now: AdditionalValues,
  saved: AdditionalValues,
): UpdateMyProfileRequest | null {
  const body: UpdateMyProfileRequest = {};
  for (const k of ['preferredContactMethod', 'referralSource', 'additionalInfo'] as const) {
    if (!same(now[k], saved[k])) Object.assign(body, { [k]: now[k] });
  }
  return Object.keys(body).length ? body : null;
}
