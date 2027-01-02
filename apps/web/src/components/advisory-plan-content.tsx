import type { MyAdvisoryPlanContent } from '@firmivra/types';
import { Badge, Card } from '@firmivra/ui';
import {
  AREA,
  GOAL_STATUS,
  REC_STATUS,
  SERVICE_STATUS,
  dayText,
} from '../app/portal/[firmSlug]/(client)/services/advisory/_components/advisory-parts';

const row = 'border-t border-divider py-2 first:border-t-0';
const WEBSITE: Record<string, string> = {
  NONE: 'No website yet',
  PLANNED: 'Planned',
  LIVE: 'Live',
  REDESIGN: 'Being redesigned',
};
const REGISTRATION: Record<string, string> = {
  REGISTERED: 'Registered',
  IN_PROGRESS: 'Registration in progress',
  NOT_REGISTERED: 'Not registered yet',
  NOT_APPLICABLE: 'Registration not needed',
  NOT_SURE: 'Registration to be confirmed',
};

/**
 * A business plan in the client's words: the portal shows it, and the firm previews exactly this
 * before it sends a plan for approval (BP-14). `version` only once it was delivered.
 */
export function AdvisoryPlanContent({
  plan: p,
  version,
}: {
  plan: MyAdvisoryPlanContent;
  version?: number;
}) {
  return (
    <>
      {p.revisionSummary ? (
        <Card title="What changed in this version">
          <p className="text-sm whitespace-pre-wrap text-text" data-testid="plan-revision-summary">
            {p.revisionSummary}
          </p>
        </Card>
      ) : null}

      <Card title="Your plan">
        {version === undefined ? null : (
          <p className="mb-3 text-sm text-muted" data-testid="read-only-note">
            Read-only: version {version}, exactly as your firm delivered it.
          </p>
        )}
        {p.summary ? (
          <p className="text-sm whitespace-pre-wrap text-text" data-testid="plan-summary">
            {p.summary}
          </p>
        ) : null}
        {p.focusAreas.length ? (
          <ul className="mt-3 flex flex-col" aria-label="Focus areas" data-testid="plan-focus">
            {p.focusAreas.map((f) => (
              <li key={f.area} className={row}>
                <span className="font-semibold text-heading">{AREA[f.area]}</span>
                <span className="text-sm text-text">: {f.objective}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      {p.sections.map((s) => (
        <Card key={s.key} title={s.title}>
          {s.text ? (
            <p className="text-sm whitespace-pre-wrap text-text" data-testid="plan-section-text">
              {s.text}
            </p>
          ) : (
            <p className="text-sm text-muted">See the goals below.</p>
          )}
        </Card>
      ))}

      <Card title="Goals">
        {p.goals.length ? (
          <ul className="flex flex-col" aria-label="Goals" data-testid="plan-goals">
            {p.goals.map((g) => (
              <li
                key={`${g.title}|${g.targetDate ?? ''}|${g.status}`}
                className={`flex flex-wrap items-center gap-2 ${row}`}
              >
                <span className="min-w-0 flex-1 font-semibold text-heading">{g.title}</span>
                {g.targetDate ? (
                  <span className="text-sm text-muted">By {dayText(g.targetDate)}</span>
                ) : null}
                <Badge tone="info">{GOAL_STATUS[g.status]}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">This version lists no goals.</p>
        )}
      </Card>

      <Card title="Recommendations">
        {p.recommendations.length ? (
          <ul
            className="flex flex-col"
            aria-label="Recommendations"
            data-testid="plan-recommendations"
          >
            {p.recommendations.map((r) => {
              const [label, tone] = REC_STATUS[r.status];
              return (
                <li key={`${r.title}|${r.status}`} className={row}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 font-semibold text-heading">{r.title}</span>
                    <Badge tone={tone}>{label}</Badge>
                  </div>
                  {r.rationale ? <p className="mt-1 text-sm text-text">{r.rationale}</p> : null}
                  {r.impactLabel ? (
                    <p className="mt-1 text-xs text-muted">Expected: {r.impactLabel}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted">This version shares no recommendations.</p>
        )}
      </Card>

      {p.website ? (
        <Card title="Website & Branding">
          <dl className="flex flex-col gap-2 text-sm" data-testid="plan-website">
            {(
              [
                ['Brand identity', p.website.brandIdentity],
                ['Website', p.website.status ? (WEBSITE[p.website.status] ?? null) : null],
                ['Objectives', p.website.objectives],
                ['Planned work', p.website.plannedWork],
              ] as const
            ).map(([label, value]) =>
              value ? (
                <div key={label}>
                  <dt className="font-semibold text-heading">{label}</dt>
                  <dd className="whitespace-pre-wrap text-text">{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </Card>
      ) : null}

      {p.registration ? (
        <Card title="Business registration">
          <p className="text-sm text-text" data-testid="plan-registration">
            {[
              p.registration.status ? REGISTRATION[p.registration.status] : null,
              p.registration.entityType,
              p.registration.jurisdiction,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {p.registration.steps.length ? (
            <ul className="mt-2 flex flex-col" aria-label="Registration steps">
              {p.registration.steps.map((x) => (
                <li key={x.title} className={`flex flex-wrap items-center gap-2 ${row}`}>
                  <span className="min-w-0 flex-1 text-sm text-heading">{x.title}</span>
                  <Badge tone={x.done ? 'success' : 'warning'}>{x.done ? 'Done' : 'To do'}</Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {p.services.length ? (
        <Card title="Services">
          <ul className="flex flex-wrap gap-2" aria-label="Services">
            {p.services.map((s) => (
              <li key={s.name}>
                <Badge tone="info">
                  {s.name} · {SERVICE_STATUS[s.status]}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <p className="text-xs text-muted">{p.disclaimer}</p>
    </>
  );
}
