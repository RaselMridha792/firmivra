'use client';

import type { ComplianceSuggestion, ComplianceSuggestionExplanation } from '@firmivra/types';
import { Badge, Button, Modal } from '@firmivra/ui';
import { useState } from 'react';
import { OriginLink } from '../../../../../components/origin-link';
import { api } from '../../../../../lib/api';
import { errorMessage } from '../../../../../lib/errors';
import { useApiQuery } from '../../../../../lib/query';
import { COMPLIANCE_ERRORS, COMPLIANCE_KEY, dayText, stamp, subtle } from './compliance-shared';

const BASIS = {
  FISCAL_YEAR: '(calculated from the client’s saved fiscal year-end).',
  CALENDAR_FALLBACK:
    '(calculated from the calendar year, as this individual has no fiscal year-end saved).',
  UNKNOWN:
    '(calculated from the calendar year until the client’s fiscal year-end is saved, so check it).',
} as const;

function DateSource({ source }: { source: ComplianceSuggestionExplanation['dateSource'] }) {
  const cal = source.calendar;
  return (
    <div className="flex flex-col gap-1 text-sm text-text" data-testid="explain-source">
      <p>
        <span className="font-semibold text-heading">{dayText(source.dueOn)}</span>{' '}
        {source.kind === 'LIBRARY_ENTRY'
          ? `from the library entry “${source.name}”${
              source.fixed
                ? ' (its fixed date).'
                : source.basis
                  ? ` ${BASIS[source.basis]}`
                  : ' (the date given or calculated when the suggestions were made).'
            }`
          : `from the recurring deadline “${source.name}” (the date given or calculated when the suggestions were made).`}
      </p>
      {cal ? (
        <p>
          {cal.name}, {cal.authority}, {cal.effectiveYear} version {cal.version}
          {cal.verifiedAt ? `, verified ${stamp(cal.verifiedAt)}` : ', not verified yet'}.{' '}
          <a href={cal.sourceUrl} target="_blank" rel="noreferrer" className="text-link underline">
            Official source
          </a>
        </p>
      ) : null}
    </div>
  );
}

function Explanation({ data }: { data: ComplianceSuggestionExplanation }) {
  const missing = data.inputs.filter((i) => i.clientValue === null);
  return (
    <div className="flex flex-col gap-4" data-testid="explain-body">
      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-bold text-heading">Rule that decided</h3>
        <p className="text-sm text-text" data-testid="explain-rule">
          “{data.rule.name}” version {data.rule.version}
          {data.rule.currentVersion !== data.rule.version
            ? ` (the rule has changed since: it is now version ${data.rule.currentVersion})`
            : ''}
          .
        </p>
        <p className="text-sm text-muted">{data.reason}</p>
      </section>

      {missing.length > 0 ? (
        <section
          className="flex flex-col gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning"
          data-testid="explain-missing"
          aria-label="Missing client information"
        >
          <p className="font-semibold">Missing information, so staff must review:</p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {missing.map((m) => (
              <li key={m.field}>
                {m.label} is not recorded. Update it in{' '}
                <OriginLink href={m.updateAt.href} className="font-medium underline">
                  {m.updateAt.label}
                </OriginLink>
                .
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-bold text-heading">Client information the rule used</h3>
        {data.inputs.length === 0 ? (
          <p className="text-sm text-muted">
            The rule has no conditions on client information: it applies to every client.
          </p>
        ) : (
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="explain-inputs">
            {data.inputs.map((i) => (
              <div
                key={i.field}
                className="flex min-w-0 flex-col gap-0.5 rounded-lg border border-divider p-3"
                data-testid={`explain-input-${i.field}`}
              >
                <dt className="text-xs font-medium text-muted">{i.label}</dt>
                <dd className="flex flex-col gap-0.5 text-sm">
                  <span className="text-heading">
                    {i.clientValue ?? <Badge tone="warning">Not recorded</Badge>}
                  </span>
                  <span className="text-xs text-muted">Rule asks: {i.ruleAsks}</span>
                  <OriginLink href={i.updateAt.href} className="text-xs text-link underline">
                    Update in {i.updateAt.label}
                  </OriginLink>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {data.manualChecks.length > 0 ? (
          <p className="text-sm text-text" data-testid="explain-manual">
            Staff check by hand: {data.manualChecks.join(', ')}.
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-1">
        <h3 className="text-sm font-bold text-heading">Where the date came from</h3>
        <DateSource source={data.dateSource} />
      </section>
    </div>
  );
}

function ExplanationDialog({
  suggestion,
  onClose,
}: {
  suggestion: ComplianceSuggestion;
  onClose: () => void;
}) {
  const query = useApiQuery([...COMPLIANCE_KEY, 'suggestion', suggestion.id, 'explanation'], () =>
    api.compliance.suggestionExplanation(suggestion.id),
  );
  return (
    <Modal
      open
      title="Why this deadline was suggested"
      subtitle={`${suggestion.name} for ${suggestion.client.displayName}`}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      {query.data ? (
        <Explanation data={query.data} />
      ) : (
        <p className="text-sm text-muted" role={query.isError ? 'alert' : undefined}>
          {query.isError ? errorMessage(query.error, COMPLIANCE_ERRORS) : 'Loading…'}
        </p>
      )}
    </Modal>
  );
}

/**
 * Red-N3 (Compliance Review 3): Why? on a suggested deadline. It shows the rule that decided,
 * each client field the rule read (the client's value, or that it is missing, and where to update
 * it) and the source of the suggested date.
 */
export function ExplainSuggestion({ suggestion }: { suggestion: ComplianceSuggestion }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={subtle}
        aria-label={`Why ${suggestion.name} for ${suggestion.client.displayName}`}
        onClick={() => setOpen(true)}
      >
        Why?
      </button>
      {open ? <ExplanationDialog suggestion={suggestion} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
