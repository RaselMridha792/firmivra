'use client';

import { AUDIT_LOG_MAX_RANGE_DAYS, type AuditLogPage, AuditLogQuery } from '@firmivra/types';
import { Button, Input, Select } from '@firmivra/ui';
import { CaretDown } from '@phosphor-icons/react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { TEAM } from '../../../setup/_components/shared';
import { dayBounds, dayIn, intervalText, PRESETS, presetDays, type Preset } from './audit-time';

/** The filters a page of the log is asked with; paging adds the cursor. */
export type AuditFilters = Omit<AuditLogQuery, 'cursor' | 'limit'>;

/** What the screen shows beside the filters: the date shortcut and the client's name. */
export interface AuditView {
  filters: AuditFilters;
  /** AL-R03: the date shortcut in force, or 'custom' for typed dates; none for the default. */
  range?: Preset | 'custom';
  /** AL-R04: the chosen client's name, for the active-filter chip (never an email or phone). */
  clientName?: string;
}

const KEYS = ['from', 'to', 'action', 'actorUserId', 'entityType', 'entityId', 'clientId'] as const;
const RANGES = ['day', 'week', 'month', 'year', 'custom'] as const;

/**
 * The filters a link or a reload brings in the address (CD-F15: Compliance opens
 * `?action=compliance.` and `?entityType=compliance_deadline&entityId=<id>`; AL-R05: the log
 * keeps its own filters there, so going back to it keeps them), checked with the contract's own
 * schema; anything it refuses is left out.
 */
export function addressFilters(params: { get: (key: string) => string | null }): AuditFilters {
  const out: AuditFilters = {};
  for (const key of KEYS) {
    if (key === 'from' || key === 'to') continue;
    const value = params.get(key)?.trim();
    if (value && AuditLogQuery.safeParse({ [key]: value }).success) out[key] = value;
  }
  // Both ends of a range, or neither (the contract's own rule).
  const from = params.get('from')?.trim();
  const to = params.get('to')?.trim();
  if (from && to && AuditLogQuery.safeParse({ from, to }).success) {
    out.from = from;
    out.to = to;
  }
  return out;
}

/** The view a link or a reload brings: its filters and the shortcut it was chosen with. */
export function addressView(params: { get: (key: string) => string | null }): AuditView {
  const filters = addressFilters(params);
  const range = RANGES.find((r) => r === params.get('range'));
  return { filters, ...(filters.from && range ? { range } : {}) };
}

/** The address of a view: the filters and the shortcut, nothing else. */
export function viewAddress(view: AuditView): string {
  const q = new URLSearchParams();
  for (const key of KEYS) {
    const value = view.filters[key];
    if (value) q.set(key, value);
  }
  if (view.filters.from && view.range) q.set('range', view.range);
  const text = q.toString();
  return text ? `?${text}` : '';
}

type Draft = {
  range: Preset | 'custom' | null;
  from: string;
  to: string;
  actorUserId: string;
  client: { id: string; name: string } | null;
  action: string;
  entityType: string;
  entityId: string;
};
type DraftErrors = Partial<Record<'from' | 'to' | 'action' | 'entityType' | 'entityId', string>>;

const WHOLE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks the filters with the contract's own schema before any request, so a range over 366 days
 * or a single end shows its message here. Returns the query, or the messages by field. The days
 * are the firm's (R01b), from the first moment of From to the last of To.
 */
function toQuery(
  draft: Draft,
  timeZone: string | undefined,
): { query: AuditFilters } | { errors: DraftErrors } {
  const errors: DraftErrors = {};
  for (const end of ['from', 'to'] as const) {
    if (draft[end] && !WHOLE_DATE.test(draft[end])) errors[end] = 'Enter a whole date';
  }
  if (errors.from || errors.to) return { errors };
  if ((draft.from || draft.to) && !timeZone) {
    return { errors: { from: "The firm's time zone is still loading. Try again in a moment." } };
  }
  const zone = timeZone ?? 'UTC';
  const query: AuditFilters = {
    ...(draft.from ? { from: dayBounds(draft.from, zone).from } : {}),
    ...(draft.to ? { to: dayBounds(draft.to, zone).to } : {}),
    ...(draft.action.trim() ? { action: draft.action.trim() } : {}),
    ...(draft.actorUserId ? { actorUserId: draft.actorUserId } : {}),
    ...(draft.client ? { clientId: draft.client.id } : {}),
    ...(draft.entityType.trim() ? { entityType: draft.entityType.trim() } : {}),
    ...(draft.entityId.trim() ? { entityId: draft.entityId.trim() } : {}),
  };
  const checked = AuditLogQuery.safeParse(query);
  if (checked.success) return { query };
  for (const issue of checked.error.issues) {
    const field = String(issue.path[0] ?? 'to') as keyof DraftErrors;
    errors[field] ??=
      field === 'entityType' ? 'Use lower-case letters and _, like appointment' : issue.message;
  }
  return { errors };
}

/** "7 years" (whole years when the days are), else "400 days". */
function retentionSpan(days: number): string {
  const years = days / 365;
  return Number.isInteger(years) ? `${years} ${years === 1 ? 'year' : 'years'}` : `${days} days`;
}

type Retention = NonNullable<AuditLogPage['retention']>;

/**
 * AL-R12: "Entries are kept for 7 years …". Compliance Review 3, D03: a firm's own period, set in
 * Compliance Settings, is named as the firm's; it removes nothing, a shorter one included.
 */
export function retentionText({ days, source }: Retention): string {
  if (source === 'FIRM') {
    return `Your firm set its audit history period to ${retentionSpan(days)}. Nothing is deleted today, so older entries stay, and the app cannot change or remove one.`;
  }
  return `Entries are kept for ${retentionSpan(days)} under Firmivra's audit retention policy, and the app cannot change or remove one.`;
}

/** AL-R12: how an authorized reader reaches entries older than the default view. */
export function olderEntriesText({ days, source }: Retention): string {
  if (source === 'FIRM') {
    return `To read older entries, choose Custom date range: any dates, up to ${AUDIT_LOG_MAX_RANGE_DAYS} days at a time.`;
  }
  return `To read older entries, choose Custom date range: any dates in the last ${retentionSpan(days)}, up to ${AUDIT_LOG_MAX_RANGE_DAYS} days at a time.`;
}

/** The draft a view starts from: its dates as the firm's days. */
function draftOf(view: AuditView, timeZone: string | undefined, clientName?: string): Draft {
  const f = view.filters;
  const day = (iso: string | undefined) => (iso && timeZone ? dayIn(iso, timeZone) : '');
  return {
    range: f.from ? (view.range ?? 'custom') : null,
    from: day(f.from),
    to: day(f.to),
    actorUserId: f.actorUserId ?? '',
    client: f.clientId ? { id: f.clientId, name: view.clientName ?? clientName ?? 'Client' } : null,
    action: f.action ?? '',
    entityType: f.entityType ?? '',
    entityId: f.entityId ?? '',
  };
}

/** How long typing pauses before the client search runs. */
const SEARCH_PAUSE_MS = 300;

/**
 * AL-R04: the affected-client filter. Searches the firm's clients by name, email or phone (the
 * clients list's own search, which also keeps to the clients this person may see) and shows
 * names only.
 */
function ClientFilter({
  value,
  onChange,
}: {
  value: Draft['client'];
  onChange: (client: Draft['client']) => void;
}) {
  const [text, setText] = useState('');
  const listId = useId();
  const typed = text.trim();
  // Each search writes a clients.listed entry into this same log: one search when typing
  // pauses, not one per key.
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(typed), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const found = useApiQuery(['audit-log', 'client-search', term], async () =>
    term.length >= 2 ? api.clients.list({ search: term, status: 'all', limit: 8 }) : null,
  );
  if (value) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium text-heading">Client</span>
        <div className="flex min-h-10 min-w-0 items-center justify-between gap-2 rounded-lg border border-divider bg-canvas px-3">
          <span data-testid="audit-client-chosen" className="min-w-0 truncate text-sm text-text">
            {value.name}
          </span>
          <button
            type="button"
            className="shrink-0 text-sm text-link"
            onClick={() => onChange(null)}
          >
            Change
          </button>
        </div>
      </div>
    );
  }
  const items = found.data?.items ?? [];
  return (
    <div className="relative flex min-w-0 flex-col">
      <Input
        label="Client"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Name, email or phone"
        maxLength={100}
        value={text}
        aria-controls={listId}
        aria-expanded={typed.length >= 2}
        onChange={(e) => setText(e.target.value)}
        data-testid="audit-client-search"
      />
      {typed.length >= 2 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Matching clients"
          className="absolute top-full right-0 left-0 z-20 mt-1 max-h-64 overflow-auto rounded-lg border border-divider bg-surface p-1 shadow-lg"
        >
          {term !== typed || found.isPending ? (
            <li className="px-3 py-2 text-sm text-muted">Searching…</li>
          ) : items.length ? (
            items.map((c) => (
              <li key={c.id} role="option" aria-selected={false}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-canvas"
                  onClick={() => {
                    onChange({ id: c.id, name: c.displayName });
                    setText('');
                  }}
                >
                  <span className="min-w-0 truncate text-text">{c.displayName}</span>
                  <span className="shrink-0 text-xs text-muted">{c.clientNumber}</span>
                </button>
              </li>
            ))
          ) : (
            <li className="px-3 py-2 text-sm text-muted">No client matches.</li>
          )}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Audit Log Review 3, AL-R03 to AL-R05: Date (Day, Week, Month, Year or a custom range, the
 * interval and the firm's zone shown), Employee / Actor and Client first; Action, Record type and
 * Record id under More filters.
 */
export function AuditLogFilters({
  view,
  timeZone,
  retention,
  onApply,
}: {
  /** The view in force (the screen re-mounts this form when it changes). */
  view: AuditView;
  /** The firm's time zone, which the dates are in; undefined while it loads. */
  timeZone: string | undefined;
  /** AL-R12: how long the firm's entries are kept and who set it, from the API. */
  retention: Retention | null;
  onApply: (view: AuditView) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(view, timeZone));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [more, setMore] = useState(
    () => !!(view.filters.action || view.filters.entityType || view.filters.entityId),
  );
  const moreId = useId();
  const team = useApiQuery(TEAM, () => api.team.list());
  const text = (name: 'action' | 'entityType' | 'entityId') => ({
    value: draft[name],
    error: errors[name],
    onChange: (event: { target: { value: string } }) =>
      setDraft({ ...draft, [name]: event.target.value }),
  });

  const apply = (next: Draft) => {
    const result = toQuery(next, timeZone);
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    onApply({
      filters: result.query,
      ...(next.from && next.range ? { range: next.range } : {}),
      ...(next.client ? { clientName: next.client.name } : {}),
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    apply(draft);
  };
  const choose = (preset: Preset) => {
    if (!timeZone) {
      setErrors({ from: "The firm's time zone is still loading. Try again in a moment." });
      return;
    }
    // A shortcut applies at once, with the other filters as they stand.
    apply({ ...draft, range: preset, ...presetDays(preset, dayIn(new Date(), timeZone)) });
  };
  const clear = () => {
    setDraft(draftOf({ filters: {} }, timeZone));
    setErrors({});
    onApply({ filters: {} });
  };
  // A client chosen before a reload is named once the screen has read the name.
  const client =
    draft.client && draft.client.id === view.filters.clientId && view.clientName
      ? { ...draft.client, name: view.clientName }
      : draft.client;
  const zone = timeZone ? ` · ${timeZone}` : '';
  // The dates in force: typed ones say nothing until they are applied, or when they are refused.
  const shown = draftOf(view, timeZone);
  const interval =
    shown.from && shown.to
      ? `Showing ${intervalText(shown.from, shown.to)}${zone}`
      : `Showing the last 30 days (the default view, not how long entries are kept)${zone}`;
  const pill = (on: boolean) =>
    `min-h-9 rounded-full border px-4 text-sm font-medium ${on ? 'border-action bg-action text-on-action' : 'border-border bg-surface text-text hover:bg-canvas'}`;

  return (
    <form onSubmit={submit} noValidate aria-label="Filter the log" className="flex flex-col gap-4">
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 text-sm font-semibold text-heading">Date</legend>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Date shortcuts">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={draft.range === p.id}
              className={pill(draft.range === p.id)}
              onClick={() => choose(p.id)}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={draft.range === 'custom'}
            className={pill(draft.range === 'custom')}
            onClick={() => setDraft({ ...draft, range: 'custom' })}
          >
            Custom date range
          </button>
        </div>
        {draft.range === 'custom' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="From"
              type="date"
              value={draft.from}
              error={errors.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
            <Input
              label="To"
              type="date"
              value={draft.to}
              error={errors.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          </div>
        ) : errors.from || errors.to ? (
          <p role="alert" className="text-sm text-danger">
            {errors.from ?? errors.to}
          </p>
        ) : null}
        <p data-testid="audit-interval" className="text-sm text-muted">
          {interval}
        </p>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label="Employee / Actor"
          value={draft.actorUserId}
          onChange={(e) => setDraft({ ...draft, actorUserId: e.target.value })}
          options={[
            { value: '', label: 'Anyone' },
            ...(team.data ?? []).map((member) => ({
              value: member.user.id,
              label: member.user.name,
            })),
          ]}
        />
        <ClientFilter value={client} onChange={(next) => setDraft({ ...draft, client: next })} />
      </div>
      <div className="min-w-0">
        <button
          type="button"
          aria-expanded={more}
          aria-controls={moreId}
          onClick={() => setMore(!more)}
          className="inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-link"
        >
          More filters
          <CaretDown
            aria-hidden
            weight="bold"
            className={`size-4 transition-transform ${more ? 'rotate-180' : ''}`}
          />
        </button>
        <div id={moreId} hidden={!more} className="mt-3">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Input
              label="Action"
              placeholder="appointment. or client.created"
              maxLength={80}
              {...text('action')}
            />
            <Input
              label="Record type"
              placeholder="appointment"
              maxLength={40}
              {...text('entityType')}
            />
            <Input label="Record id" maxLength={100} {...text('entityId')} />
          </div>
          <p className="mt-2 text-xs text-muted">
            An action that ends with a dot matches every action that starts with it.
          </p>
        </div>
      </div>
      {retention ? (
        <div className="flex flex-col gap-1">
          <p data-testid="audit-retention" className="text-xs text-muted">
            {retentionText(retention)}
          </p>
          <p data-testid="audit-retention-older" className="text-xs text-muted">
            {olderEntriesText(retention)}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Apply filters</Button>
        <Button type="button" variant="secondary" onClick={clear}>
          Clear
        </Button>
      </div>
    </form>
  );
}
