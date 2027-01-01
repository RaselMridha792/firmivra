import { describe, expect, it } from 'vitest';
import { formValues } from './form-words';

describe('formValues (Templates Review 3 M05)', () => {
  it('fills the link and the due date of an emailed form', () => {
    expect(formValues({ dueOn: '2027-01-31', emailed: true })).toEqual({
      'Organizer Link': 'the link below',
      'Due Date': 'Jan 31, 2027',
    });
  });

  it('fills the year and type of the return the form was sent from (M10)', () => {
    const taxReturn = { taxYear: 2025, title: 'Personal Tax Return' };
    expect(formValues({ dueOn: null, emailed: false, taxReturn })).toEqual({
      'Tax Year': '2025',
      'Return Type': 'Personal Tax Return',
    });
  });

  it('fills nothing it has no value for: no due date, or no email to carry a link', () => {
    expect(formValues({ dueOn: null, emailed: false })).toEqual({});
  });
});
