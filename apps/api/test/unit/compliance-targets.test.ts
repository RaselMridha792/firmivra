// Compliance Review 3 (firmivra-team #91), P18 / D05: the firm's internal targets next to the
// official due date. Pure date math: weekends, federal holidays, month, quarter and year ends.
import { describe, expect, it } from 'vitest';
import {
  businessDaysBefore,
  type FirmNow,
  type LeadTimes,
  type TargetFields,
  targetsOf,
} from '../../src/compliance/compliance-targets.js';
import { processingLeadOf } from '../../src/payroll/payroll.shared.js';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const before = (day: string, count: number) =>
  businessDaysBefore(d(day), count).toISOString().slice(0, 10);

const none: LeadTimes = { payrollDays: 0, taxPaymentDays: 0, taxPaymentCutoff: null };
const early: FirmNow = { today: '2026-01-02', time: '09:00' };
const fields = (over: Partial<TargetFields> = {}): TargetFields => ({
  type: 'PAYROLL',
  status: 'UPCOMING',
  source: 'GOVERNMENT',
  statutoryDueOn: null,
  dueOn: d('2026-11-02'),
  extensionFiledOn: null,
  extendedDueOn: null,
  paymentDueOn: null,
  recurrence: null,
  ...over,
});

describe('businessDaysBefore', () => {
  it('counts back over weekends', () => {
    // 2026-10-14 is a Wednesday.
    expect(before('2026-10-14', 1)).toBe('2026-10-13');
    // Monday the 12th is Columbus Day, so two days before Wednesday is Friday the 9th.
    expect(before('2026-10-14', 2)).toBe('2026-10-09');
    // From a Sunday, the business day before is Friday.
    expect(before('2026-10-18', 1)).toBe('2026-10-16');
  });

  it('counts back over holidays observed on another day, and Thanksgiving', () => {
    // Jul 4, 2026 is a Saturday, observed on Friday the 3rd.
    expect(before('2026-07-06', 1)).toBe('2026-07-02');
    // Thanksgiving is Thursday 2026-11-26.
    expect(before('2026-11-27', 1)).toBe('2026-11-25');
  });

  it('crosses month and year ends, and a leap February', () => {
    expect(before('2026-11-02', 1)).toBe('2026-10-30');
    // 2027-01-01 is a Friday holiday and Dec 25, 2026 one too.
    expect(before('2027-01-04', 1)).toBe('2026-12-31');
    expect(before('2027-01-04', 5)).toBe('2026-12-24');
    // 2028-03-01 is a Wednesday; Feb 29, 2028 exists.
    expect(before('2028-03-01', 1)).toBe('2028-02-29');
  });

  it('with no days is the date itself, or the business day before a weekend or holiday', () => {
    expect(before('2026-10-14', 0)).toBe('2026-10-14');
    expect(before('2026-10-17', 0)).toBe('2026-10-16');
    expect(before('2026-12-25', 0)).toBe('2026-12-24');
  });
});

describe('targetsOf: payroll lead time', () => {
  const lead = { ...none, payrollDays: 3 };

  it('counts from the official date and leaves that date alone, whatever the lead', () => {
    const plain = targetsOf(fields(), none, early);
    expect(plain).toEqual({
      officialDueOn: '2026-11-02',
      internalTarget: null,
      paymentTarget: null,
    });
    for (const payrollDays of [1, 3, 10, 30]) {
      const t = targetsOf(fields(), { ...lead, payrollDays }, early);
      expect(t.officialDueOn).toBe('2026-11-02');
      expect(t.internalTarget?.officialOn).toBe('2026-11-02');
    }
    expect(targetsOf(fields(), lead, early).internalTarget).toEqual({
      on: '2026-10-28',
      officialOn: '2026-11-02',
      basis: 'PAYROLL_LEAD_TIME',
      leadBusinessDays: 3,
      cutoffTime: null,
      passed: false,
    });
  });

  it('counts from the moved date when the statutory one is a weekend', () => {
    // Saturday Oct 31, officially due Monday Nov 2.
    const t = targetsOf(
      fields({ statutoryDueOn: d('2026-10-31'), dueOn: d('2026-10-31') }),
      { ...none, payrollDays: 1 },
      early,
    );
    expect(t).toMatchObject({ officialDueOn: '2026-11-02', internalTarget: { on: '2026-10-30' } });
  });

  it('applies to payroll deadlines only, and never over a date the firm chose', () => {
    expect(targetsOf(fields({ type: 'TAX_FILING' }), lead, early).internalTarget).toBeNull();
    const chosen = targetsOf(
      fields({ statutoryDueOn: d('2026-11-02'), dueOn: d('2026-10-20') }),
      lead,
      early,
    );
    expect(chosen).toMatchObject({
      officialDueOn: '2026-11-02',
      internalTarget: { on: '2026-10-20', basis: 'FIRM_DATE', leadBusinessDays: null },
    });
  });

  it('has passed only on an open deadline, from the day after it', () => {
    const at = (today: string, status: TargetFields['status'] = 'UPCOMING') =>
      targetsOf(fields({ status }), lead, { today, time: '23:59' }).internalTarget?.passed;
    expect(at('2026-10-28')).toBe(false);
    expect(at('2026-10-29')).toBe(true);
    expect(at('2026-10-29', 'COMPLETED')).toBe(false);
  });
});

describe('targetsOf: the schedule of the client service (D01)', () => {
  const lead: LeadTimes = { payrollDays: 3, taxPaymentDays: 2, taxPaymentCutoff: '15:00' };
  const on = (dayOfMonth: number) => ({
    source: 'PORTAL' as const,
    schedule: { cadence: 'MONTHLY' as const, dayOfMonth },
  });

  it('counts before the date the firm chose and a lead time, never after either date', () => {
    const chosen = fields({ statutoryDueOn: d('2026-11-20'), dueOn: d('2026-11-18') });
    expect(targetsOf(chosen, lead, early, on(10))).toEqual({
      officialDueOn: '2026-11-20',
      internalTarget: {
        on: '2026-11-10',
        officialOn: '2026-11-20',
        basis: 'PORTAL',
        leadBusinessDays: null,
        cutoffTime: null,
        passed: false,
      },
      paymentTarget: null,
    });
    // On the firm's date itself the schedule still says why; after it, the firm's date counts.
    expect(targetsOf(chosen, lead, early, on(18)).internalTarget).toMatchObject({
      on: '2026-11-18',
      basis: 'PORTAL',
    });
    for (const day of [19, 28]) {
      expect(targetsOf(chosen, lead, early, on(day)).internalTarget).toMatchObject({
        on: '2026-11-18',
        officialOn: '2026-11-20',
        basis: 'FIRM_DATE',
      });
    }
    const official = fields({ statutoryDueOn: d('2026-11-20'), dueOn: d('2026-11-20') });
    expect(targetsOf(official, lead, early, on(28)).internalTarget).toMatchObject({
      on: '2026-11-20',
      basis: 'PORTAL',
    });
  });

  it('with no schedule leaves the date the firm chose, then the lead time', () => {
    const none = { source: 'AUTHORITY' as const, schedule: null };
    expect(targetsOf(fields(), lead, early, none)).toEqual(targetsOf(fields(), lead, early));
  });

  it('keeps the payment lead time and cut-off of a deadline that is a payment', () => {
    const t = targetsOf(
      fields({ type: 'ESTIMATED_TAX', dueOn: d('2027-01-15') }),
      lead,
      early,
      on(5),
    );
    expect(t.internalTarget).toMatchObject({ on: '2027-01-05', basis: 'PORTAL' });
    expect(t.paymentTarget).toMatchObject({ on: '2027-01-13', cutoffTime: '15:00' });
  });
});

describe('targetsOf: tax payment lead time and cut-off', () => {
  const lead: LeadTimes = { payrollDays: 5, taxPaymentDays: 2, taxPaymentCutoff: '15:00' };

  it('plans a deadline that is itself a payment from its official due date', () => {
    const t = targetsOf(fields({ type: 'ESTIMATED_TAX', dueOn: d('2027-01-15') }), lead, early);
    expect(t).toEqual({
      officialDueOn: '2027-01-15',
      internalTarget: {
        on: '2027-01-13',
        officialOn: '2027-01-15',
        basis: 'TAX_PAYMENT_LEAD_TIME',
        leadBusinessDays: 2,
        cutoffTime: '15:00',
        passed: false,
      },
      paymentTarget: null,
    });
  });

  it('plans a payment date on file apart from the filing, which an extension never moves', () => {
    const t = targetsOf(
      fields({
        type: 'TAX_FILING',
        dueOn: d('2027-04-15'),
        paymentDueOn: d('2027-04-15'),
        extensionFiledOn: d('2027-04-01'),
        extendedDueOn: d('2027-10-15'),
      }),
      lead,
      early,
    );
    expect(t).toMatchObject({
      officialDueOn: '2027-10-15',
      internalTarget: null,
      paymentTarget: { on: '2027-04-13', officialOn: '2027-04-15' },
    });
  });

  it('keeps an extended payment deadline on its original payment date', () => {
    const t = targetsOf(
      fields({
        type: 'SALES_TAX',
        dueOn: d('2027-04-20'),
        extensionFiledOn: d('2027-04-01'),
        extendedDueOn: d('2027-05-20'),
      }),
      lead,
      early,
    );
    expect(t.internalTarget).toBeNull();
    // Friday the 16th is DC Emancipation Day, which the IRS observes, so it is not counted.
    expect(t.paymentTarget).toMatchObject({ on: '2027-04-15', officialOn: '2027-04-20' });
  });

  it('gives a payroll deadline with a payment date both targets', () => {
    const t = targetsOf(fields({ paymentDueOn: d('2026-11-02') }), lead, early);
    expect(t.internalTarget).toMatchObject({ on: '2026-10-26', basis: 'PAYROLL_LEAD_TIME' });
    expect(t.paymentTarget).toMatchObject({ on: '2026-10-29', basis: 'TAX_PAYMENT_LEAD_TIME' });
  });

  it('passes at the cut-off on the day, by the firm clock', () => {
    const at = (time: string, today = '2027-01-13') =>
      targetsOf(fields({ type: 'ESTIMATED_TAX', dueOn: d('2027-01-15') }), lead, { today, time })
        .internalTarget?.passed;
    expect(at('15:00')).toBe(false);
    expect(at('15:01')).toBe(true);
    expect(at('23:59', '2027-01-12')).toBe(false);
    expect(at('00:00', '2027-01-14')).toBe(true);
  });

  it('with a cut-off and no lead time aims for the official day itself', () => {
    const t = targetsOf(
      fields({ type: 'ESTIMATED_TAX', dueOn: d('2027-01-15') }),
      { ...lead, taxPaymentDays: 0 },
      early,
    );
    expect(t.internalTarget).toMatchObject({ on: '2027-01-15', cutoffTime: '15:00' });
  });
});

describe('processingLeadOf', () => {
  it('reads whole days from 0 to 30 and treats anything else as not set', () => {
    expect(processingLeadOf({ processingLeadBusinessDays: 4, submitDaysBefore: 2 })).toBe(4);
    for (const bad of [null, undefined, {}, [], { processingLeadBusinessDays: '4' }]) {
      expect(processingLeadOf(bad)).toBe(0);
    }
    for (const n of [-1, 1.5, 31, Number.NaN]) {
      expect(processingLeadOf({ processingLeadBusinessDays: n })).toBe(0);
    }
  });
});
