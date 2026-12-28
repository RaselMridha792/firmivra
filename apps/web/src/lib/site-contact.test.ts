import { describe, expect, it } from 'vitest';
import {
  callbackBody,
  contactBody,
  departmentName,
  EMPTY_CALLBACK_FORM,
  EMPTY_CONTACT_FORM,
  telHref,
} from './site-contact';
import { characterCount, checkInquiry, firstInvalid } from './website-inquiry';

describe('Contact Us (FIR-70 H12)', () => {
  it('links the company phone as a US tel: number', () => {
    expect(telHref('(770) 238-9815')).toBe('tel:+17702389815');
    expect(telHref('+44 20 7946 0000')).toBe('tel:+442079460000');
  });

  it('names each department, Customer Service by default', () => {
    expect(departmentName('billing')).toBe('Billing');
    expect(departmentName('customer-service')).toBe('Customer Service');
  });

  it('says what each empty contact field needs, in the form order', () => {
    const checked = checkInquiry(contactBody(EMPTY_CONTACT_FORM));
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(checked.errors).toEqual({
      name: 'Enter your name.',
      email: 'Enter a valid email address.',
      topic: 'Choose a topic.',
      message: 'Enter your message.',
    });
    expect(firstInvalid(['name', 'firmName', 'email', 'topic', 'message'], checked.errors)).toBe(
      'name',
    );
  });

  it('sends a filled contact form, the optional firm left empty', () => {
    const checked = checkInquiry(
      contactBody({
        ...EMPTY_CONTACT_FORM,
        name: 'Alex Example',
        email: 'alex@example.com',
        topic: 'demo',
        message: 'A demo for three preparers.',
      }),
    );
    expect(checked).toMatchObject({ ok: true, body: { kind: 'CONTACT', topic: 'demo' } });
  });

  it('checks a callback phone and leaves out "No preference"', () => {
    const bad = checkInquiry(callbackBody({ ...EMPTY_CALLBACK_FORM, name: 'Alex', phone: '12' }));
    expect(bad).toMatchObject({ ok: false, errors: { phone: expect.stringMatching(/area code/) } });
    const good = checkInquiry(
      callbackBody({ ...EMPTY_CALLBACK_FORM, name: 'Alex', phone: '555-010-0142' }),
    );
    expect(good.ok).toBe(true);
    expect(good.ok && 'preferredTime' in good.body).toBe(false);
  });

  it('counts characters as the design shows them', () => {
    expect(characterCount('x'.repeat(1234), 2000)).toBe('1,234 / 2,000');
  });
});
