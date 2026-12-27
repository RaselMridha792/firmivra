import { describe, expect, it } from 'vitest';
import { otherServicesNamed } from './agreement-service';

const SERVICES = ['Bookkeeping', 'Payroll Services', 'Tax Planning'];
const named = (text: string, service = 'Bookkeeping') =>
  otherServicesNamed(text, service, SERVICES);

describe('an agreement that speaks of another service (Intake guide A SH-04.3)', () => {
  it('finds it in the text, whatever the title says', () => {
    expect(named('Client Agreement\n\nWe run your PAYROLL twice a month.')).toEqual([
      'Payroll Services',
    ]);
    expect(named('Tax\nplanning meetings are quarterly.')).toEqual(['Tax Planning']);
  });

  it('says nothing when the text names its own service, or none', () => {
    expect(named('Bookkeeping terms. Payroll is a separate service.')).toEqual([]);
    expect(named('Payroll terms.', 'Payroll Services')).toEqual([]);
    expect(named('Fees are due on receipt.')).toEqual([]);
    expect(named('')).toEqual([]);
  });

  it('matches whole words only', () => {
    expect(named('Our payrolling partner helps.')).toEqual([]);
  });
});
