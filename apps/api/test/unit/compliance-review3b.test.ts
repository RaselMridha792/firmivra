// Unit tests of Compliance & Deadlines Review 3 (firmivra-team #91, part 2): the four due dates.
import { describe, expect, it } from 'vitest';
import { dueDatesOf, type DueDateFields } from '../../src/compliance/compliance-overview.js';
import { parseDay } from '../../src/compliance/compliance.shared.js';

const d = parseDay;
const fields = (over: Partial<DueDateFields> = {}): DueDateFields => ({
  statutoryDueOn: null,
  dueOn: d('2031-07-08'),
  extensionFiledOn: null,
  extendedDueOn: null,
  paymentDueOn: null,
  ...over,
});

describe('D05: dueDatesOf', () => {
  it('keeps the entered date as the original and moves nothing on a business day', () => {
    expect(dueDatesOf(fields())).toEqual({
      original: { date: '2031-07-08', basis: 'ENTERED' },
      adjusted: { date: null, movedFor: null },
      extendedFiling: { date: null, filedOn: null },
      payment: { date: null, filingExtensionDoesNotApply: false },
    });
  });

  it('prefers the statutory date and moves a Saturday or a Sunday to the Monday', () => {
    const saturday = dueDatesOf(
      fields({ statutoryDueOn: d('2031-03-15'), dueOn: d('2031-03-20') }),
    );
    expect(saturday.original).toEqual({ date: '2031-03-15', basis: 'STATUTORY' });
    expect(saturday.adjusted).toEqual({ date: '2031-03-17', movedFor: 'WEEKEND' });
    expect(dueDatesOf(fields({ dueOn: d('2031-03-16') })).adjusted).toEqual({
      date: '2031-03-17',
      movedFor: 'WEEKEND',
    });
  });

  it('moves a federal holiday, and a holiday weekend past the observed day', () => {
    expect(dueDatesOf(fields({ dueOn: d('2031-07-04') })).adjusted).toEqual({
      date: '2031-07-07',
      movedFor: 'HOLIDAY',
    });
    // 2027-07-04 is a Sunday, observed Monday the 5th: the next business day is the 6th.
    expect(dueDatesOf(fields({ dueOn: d('2027-07-04') })).adjusted).toEqual({
      date: '2027-07-06',
      movedFor: 'WEEKEND',
    });
  });

  it('keeps the payment date apart from a filing extension', () => {
    const dates = dueDatesOf(
      fields({
        extensionFiledOn: d('2031-04-01'),
        extendedDueOn: d('2031-10-15'),
        paymentDueOn: d('2031-04-15'),
      }),
    );
    expect(dates.extendedFiling).toEqual({ date: '2031-10-15', filedOn: '2031-04-01' });
    expect(dates.payment).toEqual({ date: '2031-04-15', filingExtensionDoesNotApply: true });
    expect(dueDatesOf(fields({ extendedDueOn: d('2031-10-15') })).payment).toEqual({
      date: null,
      filingExtensionDoesNotApply: false,
    });
  });
});
