import type { PublicInquiry } from '@firmivra/types';

/** Home > Request a Custom Integration as typed (FIR-70 H08). */
export interface IntegrationRequestForm {
  firstName: string;
  lastName: string;
  email: string;
  businessName: string;
  /** "I don't have a Firmivra account yet". */
  noAccount: boolean;
  accountEmail: string;
  productName: string;
  details: string;
  websiteUrl: string;
  website: string;
}

export const EMPTY_INTEGRATION_REQUEST: IntegrationRequestForm = {
  firstName: '',
  lastName: '',
  email: '',
  businessName: '',
  noAccount: false,
  accountEmail: '',
  productName: '',
  details: '',
  websiteUrl: '',
  website: '',
};

export const INTEGRATION_REQUEST_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'businessName',
  'accountEmail',
  'productName',
  'details',
  'websiteUrl',
] as const;

/** The design's line under the account switch. */
export function accountStatus(noAccount: boolean): string {
  return noAccount
    ? 'New account request: no Firmivra account email is needed.'
    : 'Existing account request: your Firmivra account email is required.';
}

/** The request POST /public/inquiries takes; with no account yet, the account email is left out. */
export function integrationRequestBody(form: IntegrationRequestForm): PublicInquiry {
  return {
    kind: 'INTEGRATION_REQUEST',
    firstName: form.firstName,
    lastName: form.lastName,
    email: form.email,
    businessName: form.businessName,
    noAccount: form.noAccount,
    accountEmail: form.noAccount ? '' : form.accountEmail,
    productName: form.productName,
    details: form.details,
    websiteUrl: form.websiteUrl,
    ...(form.website ? { website: form.website } : {}),
  };
}
