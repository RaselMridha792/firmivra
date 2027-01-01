import { describe, expect, it } from 'vitest';
import { maskEmail, maskPhone } from './channel-mask';

// Client Portal Review 3 R15: verified channel destinations, masked. Synthetic data only.
describe('maskEmail', () => {
  it('keeps the first letter and the domain', () => {
    expect(maskEmail('casey@example.test')).toBe('c•••@example.test');
    expect(maskEmail('a@example.test')).toBe('a•••@example.test');
  });

  it('shows nothing of a value that is not an email', () => {
    expect(maskEmail('')).toBe('•••');
    expect(maskEmail('@example.test')).toBe('•••');
    expect(maskEmail('not-an-email')).toBe('•••');
  });
});

describe('maskPhone', () => {
  it('shows a US number as (•••) •••- and its last 4 digits', () => {
    expect(maskPhone('+17705550171')).toBe('(•••) •••-0171');
    expect(maskPhone('(770) 555-0171')).toBe('(•••) •••-0171');
  });

  it('shows any other number as its last 4 digits only', () => {
    expect(maskPhone('+447700900123')).toBe('•••0123');
    expect(maskPhone('12')).toBe('•••');
  });
});
