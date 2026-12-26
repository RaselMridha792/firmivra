import { describe, expect, it } from 'vitest';
import {
  fiscalYearEndText,
  fiscalYearForm,
  fiscalYearRequest,
  liabilityYearText,
} from './fiscal-year';

const saved = {
  clientId: '0199c0f0-1c00-7000-8000-000000000004',
  fiscalYearEndMonth: 6,
  fiscalYearEndDay: 30,
  priorYearTaxYear: 2025,
  hasPriorYearLiability: true,
  updatedAt: null,
};

describe("D02: the client's fiscal year in words", () => {
  it('names the year-end, or says the calendar year applies', () => {
    expect(fiscalYearEndText(saved)).toBe('June 30');
    expect(fiscalYearEndText({ fiscalYearEndMonth: 2, fiscalYearEndDay: null })).toBe(
      'February 29',
    );
    expect(fiscalYearEndText({ fiscalYearEndMonth: null, fiscalYearEndDay: null })).toBe(
      'Not saved (the calendar year applies)',
    );
  });
  it('names the liability year, or why there is none', () => {
    expect(liabilityYearText(saved)).toBe('2025');
    expect(liabilityYearText({ ...saved, hasPriorYearLiability: false })).toBe(
      'No prior-year liability on file',
    );
  });
});

describe('D02: the form sends the contract or says what to fix', () => {
  it('round-trips a saved record', () => {
    expect(fiscalYearRequest(fiscalYearForm(saved), true)).toEqual({
      ok: true,
      body: { fiscalYearEndMonth: 6, fiscalYearEndDay: 30, priorYearTaxYear: 2025 },
    });
  });
  it('clears the day with the month and leaves an empty day to the month end', () => {
    expect(fiscalYearRequest({ month: '', day: '30', year: '' }, false)).toEqual({
      ok: true,
      body: { fiscalYearEndMonth: null, fiscalYearEndDay: null, priorYearTaxYear: null },
    });
    expect(fiscalYearRequest({ month: '9', day: '', year: '' }, false)).toEqual({
      ok: true,
      body: { fiscalYearEndMonth: 9, fiscalYearEndDay: null, priorYearTaxYear: null },
    });
  });
  it('keeps the tax year of a liability on file', () => {
    expect(fiscalYearRequest({ month: '6', day: '30', year: '' }, true)).toEqual({
      ok: false,
      errors: { year: 'The prior-year liability on file needs its tax year' },
    });
    expect(fiscalYearRequest({ month: '4', day: '31', year: '' }, true)).toEqual({
      ok: false,
      errors: {
        year: 'The prior-year liability on file needs its tax year',
        day: 'That month has fewer days',
      },
    });
  });
  it('says what is wrong with each field', () => {
    expect(fiscalYearRequest({ month: '4', day: '31', year: '' }, false)).toEqual({
      ok: false,
      errors: { day: 'That month has fewer days' },
    });
    expect(fiscalYearRequest({ month: '4', day: 'x', year: '25' }, false)).toEqual({
      ok: false,
      errors: { day: 'Use a day of the month (1 to 31)', year: 'Use a four-digit tax year' },
    });
  });
});
