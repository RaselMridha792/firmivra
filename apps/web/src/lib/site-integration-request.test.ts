import { describe, expect, it } from 'vitest';
import {
  accountStatus,
  EMPTY_INTEGRATION_REQUEST,
  integrationRequestBody,
} from './site-integration-request';
import { checkInquiry } from './website-inquiry';

const filled = {
  ...EMPTY_INTEGRATION_REQUEST,
  firstName: 'Jordan',
  lastName: 'Sample',
  email: 'jordan@example.com',
  accountEmail: 'owner@example.com',
  productName: 'Example Ledger',
  details: 'Sync invoices both ways.',
};

describe('Request a Custom Integration (FIR-70 H08)', () => {
  it('says what an empty request needs, the account email included', () => {
    expect(checkInquiry(integrationRequestBody(EMPTY_INTEGRATION_REQUEST))).toEqual({
      ok: false,
      errors: {
        firstName: 'Enter your first name.',
        lastName: 'Enter your last name.',
        email: 'Enter a valid email address.',
        productName: 'Enter the product or platform name.',
        details: 'Describe the product and the connection you need.',
        accountEmail: 'Enter the email of your Firmivra account.',
      },
    });
  });

  it('with no account yet, drops a typed account email and needs none', () => {
    const body = integrationRequestBody({ ...filled, noAccount: true });
    expect(body).toMatchObject({ noAccount: true, accountEmail: '' });
    expect(checkInquiry(body).ok).toBe(true);
    expect(accountStatus(true)).toMatch(/no Firmivra account email is needed/);
    expect(accountStatus(false)).toMatch(/account email is required/);
  });

  it('checks the product website', () => {
    const bad = checkInquiry(integrationRequestBody({ ...filled, websiteUrl: 'ledger.example' }));
    expect(bad).toMatchObject({
      ok: false,
      errors: { websiteUrl: 'Enter a website starting with https://.' },
    });
    expect(
      checkInquiry(integrationRequestBody({ ...filled, websiteUrl: 'https://ledger.example' })).ok,
    ).toBe(true);
  });
});
