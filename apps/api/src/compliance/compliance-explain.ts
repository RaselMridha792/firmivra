import { CLASSIFICATION_LABEL, classificationOf, type ComplianceRuleInput } from '@firmivra/types';

/** What a rule asks of a client (its stored conditions). */
export interface RuleConditions {
  excludeStatuses: string[];
  entityTypes: string[];
  states: string[];
  services: string[];
  priorYearLiabilityOverCents: number | null;
  criteria: Record<string, unknown>;
  /** The formula the date was counted with (R08), when it came from the client's year-end. */
  countsFrom: { monthsAfterYearEnd: number; day: number } | null;
}

/** The client's recorded values the rule reads. */
export interface ClientInputs {
  id: string;
  status: string;
  accountType: string;
  entityType: string | null;
  state: string | null;
  services: string[];
  priorYearTaxLiabilityCents: number | null;
  priorYearTaxYear: number | null;
  fiscalYearEndMonth: number | null;
  fiscalYearEndDay: number | null;
}

/** Criteria keys the explanation reads as client fields; any other key is checked by hand. */
const READ_CRITERIA = ['fiscalYearEndMonth', 'fiscalYear', 'liabilityTaxYear'];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "ANNUAL_TAX" as "Annual Tax". */
export const words = (code: string) =>
  code
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
const entityText = (text: string) => {
  const c = classificationOf(text);
  return c && c !== 'LLC' ? CLASSIFICATION_LABEL[c] : text.slice(0, 60);
};
const countsFromText = (r: { monthsAfterYearEnd: number; day: number }) =>
  `The year-end the due date counts from (day ${r.day}, ${r.monthsAfterYearEnd} ${
    r.monthsAfterYearEnd === 1 ? 'month' : 'months'
  } after)`;
const dollars = (cents: number) => `$${(cents / 100).toLocaleString('en-US')}`;

/**
 * Red-N3 (Compliance Review 3): each client field a rule reads, in the order it checks them,
 * with what the rule asks, the client's recorded value (null when missing) and where staff update
 * it. Only the fields the rule has a condition on are listed. The decision itself is the one the
 * rule recorded (its reason), never worked out again here.
 */
export function ruleInputsOf(rule: RuleConditions, client: ClientInputs): ComplianceRuleInput[] {
  const edit = (field: string) => ({
    label: `Edit Client > ${field}`,
    href: `/clients/${client.id}?edit=1`,
  });
  const inputs: ComplianceRuleInput[] = [];
  if (rule.excludeStatuses.length > 0) {
    inputs.push({
      field: 'CLIENT_STATUS',
      label: 'Client status',
      ruleAsks: `Not ${rule.excludeStatuses.map(words).join(', ')}`,
      clientValue: words(client.status),
      updateAt: { label: 'Client page > Status', href: `/clients/${client.id}` },
    });
  }
  if (rule.entityTypes.length > 0) {
    inputs.push({
      field: 'ENTITY_TYPE',
      label: 'Entity type',
      ruleAsks: `One of: ${rule.entityTypes.map(entityText).join(', ')}`,
      clientValue: client.entityType ? entityText(client.entityType) : null,
      updateAt: edit('Entity type'),
    });
  }
  if (rule.states.length > 0) {
    inputs.push({
      field: 'STATE',
      label: 'State',
      ruleAsks: `One of: ${rule.states.join(', ')}`,
      clientValue: client.state ? client.state.toUpperCase() : null,
      updateAt: edit('State'),
    });
  }
  if (rule.services.length > 0) {
    inputs.push({
      field: 'SERVICES',
      label: 'Active services',
      ruleAsks: `One of: ${rule.services.map(words).join(', ')}`,
      clientValue: client.services.length > 0 ? client.services.map(words).join(', ') : null,
      updateAt: { label: 'Client page > Services', href: `/clients/${client.id}/services` },
    });
  }
  if (rule.priorYearLiabilityOverCents !== null) {
    inputs.push({
      field: 'PRIOR_YEAR_LIABILITY',
      label: 'Prior year tax liability',
      ruleAsks: `Over ${dollars(rule.priorYearLiabilityOverCents)}`,
      clientValue:
        client.priorYearTaxLiabilityCents === null
          ? null
          : dollars(client.priorYearTaxLiabilityCents),
      updateAt: edit('Prior year tax liability ($)'),
    });
  }
  const liabilityYear = rule.criteria['liabilityTaxYear'];
  if (typeof liabilityYear === 'number') {
    inputs.push({
      field: 'LIABILITY_TAX_YEAR',
      label: 'Tax year of the prior-year liability',
      ruleAsks: String(liabilityYear),
      clientValue: client.priorYearTaxYear === null ? null : String(client.priorYearTaxYear),
      updateAt: edit('Tax year'),
    });
  }
  const fiscalMonth = rule.criteria['fiscalYearEndMonth'] ?? rule.criteria['fiscalYear'];
  if (fiscalMonth !== undefined || rule.countsFrom) {
    const month = Number(fiscalMonth);
    const asks = [
      ...(fiscalMonth === undefined ? [] : [MONTHS[month - 1] ?? String(fiscalMonth)]),
      ...(rule.countsFrom ? [countsFromText(rule.countsFrom)] : []),
    ];
    inputs.push({
      field: 'FISCAL_YEAR_END',
      label: 'Fiscal year end',
      ruleAsks: asks.join('; '),
      clientValue:
        client.fiscalYearEndMonth === null
          ? // An individual files by the calendar year, so a date counted from it misses nothing.
            fiscalMonth === undefined && client.accountType === 'INDIVIDUAL'
            ? 'None saved: the calendar year is used'
            : null
          : `${MONTHS[client.fiscalYearEndMonth - 1] ?? client.fiscalYearEndMonth}${
              client.fiscalYearEndDay ? ` ${client.fiscalYearEndDay}` : ''
            }`,
      updateAt: edit('Fiscal year end'),
    });
  }
  return inputs;
}

/** Red-N3: the rule's other conditions, which this firm's records cannot answer. */
export const manualChecksOf = (criteria: Record<string, unknown>): string[] =>
  Object.keys(criteria)
    .filter((k) => !READ_CRITERIA.includes(k))
    .slice(0, 20);
