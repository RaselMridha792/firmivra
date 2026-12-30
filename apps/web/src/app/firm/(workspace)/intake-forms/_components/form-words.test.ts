import { describe, expect, it } from 'vitest';
import { formWords } from './form-words';

describe('formWords (Templates Review 3 M05)', () => {
  const words = 'Complete it here: [Organizer Link]. Due [Due Date]. [Tax Year]';

  it('fills the link and the due date of an emailed form, and leaves the rest to staff', () => {
    expect(formWords({ dueOn: '2027-01-31', emailed: true })(words)).toBe(
      'Complete it here: the link below. Due Jan 31, 2027. [Tax Year]',
    );
  });

  it('fills the year and type of the return the form was sent from (M10)', () => {
    const taxReturn = { taxYear: 2025, title: 'Personal Tax Return' };
    expect(
      formWords({ dueOn: null, emailed: false, taxReturn })('[Tax Year] [Return Type] [Due Date]'),
    ).toBe('2025 Personal Tax Return [Due Date]');
  });

  it('leaves a field it has no value for: no due date, or no email to carry a link', () => {
    expect(formWords({ dueOn: null, emailed: false })(words)).toBe(words);
  });
});
